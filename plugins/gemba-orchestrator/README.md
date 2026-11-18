# gemba-orchestrator

A Claude Code mod that drives one feature through **define → architect → implement → review →
test → final review → PR**. It uses the agents the other Gemba plugins ship. The decisions are
taken while the stories are written: once `stories.json` exists, the plan, every story in the
order of that file, and a final review of the whole feature by a panel of reviewers follow on
their own. The flow stops by itself in three places only: at a story that failed its checks
after every retry, at a final review whose fixes did not resolve its blocking findings, and
before the pull request.

## Install

```
/plugin install gemba-orchestrator --marketplace Gemba-Factory/gemba_claude_dev_plugin
```

## Requirements

- Claude Code 2.1.287 or later (the mods API). Developed and tested on 2.1.319.
- Dynamic workflows, for the final review. They are on for every paid plan; on Pro, switch them
  on in `/config`. Where an organization disables them, set `finalReview` to off.
- `gemba-core` 0.5.0 or later (it ships the final review's workflow, and a test runner that
  keeps to the scope it is given) and `gemba-product`, plus
  the stack plugins your project uses (`gemba-dotnet`, `gemba-nextjs`, `gemba-flutter`).
- The GitHub CLI, signed in (`gh auth login`), for team-wide status. Without it the flow still
  works locally.

## Where state lives

| What | Where | Source of truth for |
| --- | --- | --- |
| Definition, stories, acceptance criteria | `docs/features/<slug>/feature.md`, `stories.json` | what the feature is |
| Architecture plan | `docs/features/<slug>/plan.md` | how it is built |
| Implement reports | `docs/features/<slug>/implement/<story>-<layer>-<attempt>.md` | what each layer built, for the next layer and the reviewer |
| Review and test reports | `docs/features/<slug>/reviews/`, `tests/`, and Issue comments | each attempt's verdict |
| Final review | `docs/features/<slug>/reviews/final/`: `result-<round>.json` as the workflow wrote it, `report-<round>.md` made from it, `fix-<round>.md` from the fixing agent | what the panel found in each round |
| Stage, gate, story statuses, holders | one GitHub Issue per feature: `gemba:stage/*` and `gemba:gate/*` labels plus a `gemba-state` block | where it stands |
| Sessions on this machine | the plugin store, one key per session | who else is working here |

## Commands

| Command | What it does |
| --- | --- |
| `/gemba start <slug>` | Binds the session to a feature: creates or loads `docs/features/<slug>/` and its Issue, then opens the pane. It reads the slug only; anything after it is refused |
| `/gemba status` | Shows the stage, the stories numbered in the order they run, the branch and the other sessions on this repo |
| `/gemba next` | Runs the flow from the current stage: the stages after it follow on their own. `--retry` reruns a failed stage, `--retry --force` one that is still running |
| `/gemba approve --override [note]` | Accepts a story that failed its checks after every retry, or a final review with findings its fixes did not resolve; the pull request says so |
| `/gemba reject <reason>` | Sends it back for another attempt; the next run gets the reason in its prompt |
| `/gemba done [summary]` / `fail <reason>` | Marks the current stage by hand, for work done outside the flow; a review or test marked done this way is listed in the pull request as not verified |
| `/gemba story <id> claim\|release` | Holds a story for this session; refused while another session holds it |
| `/gemba sessions` | Lists the sessions on this machine and the team's open features |
| `/gemba sync [--push]` | Pulls and pushes the Issue state now (it also runs every 2 minutes); `--push` overwrites the Issue with this session's state |
| `/gemba pane` | Opens or closes the pane |
| `/gemba stop` | Unbinds the session; the feature's state is kept |

Every command answers in text, so the flow also works where no pane is drawn (cloud sessions).

## How a stage runs

- **Define** runs `/gemba-product:define-feature <slug>` in the main conversation, because it asks
  you questions. This is where the decisions are taken: once `stories.json` is valid, the
  architect starts, and nothing asks for an approval after it.
- **Architect, implement, review and test** spawn `gemba-core:architect`, the layer agents
  (`backend` → `gemba-dotnet:backend-dev`, `web` → `gemba-nextjs:frontend-dev`, `mobile` →
  `gemba-flutter:flutter-dev`), `gemba-core:code-reviewer` and `gemba-core:test-runner`. Each
  agent ends its answer with a `GEMBA_RESULT: {...}` line. The mod matches the answer to the
  stage by agent id, or by the run token in that line, and writes `plan.md` or the report.
- Each implement answer is saved under `implement/`. The next layer's agent and the reviewer are
  pointed at those reports, so what one layer built reaches the next.
- Implement, review and test chain on their own within a story, and a story that passed is
  followed by the next one. A failed review or test goes back to implement up to two times. The
  retry is pointed at the saved report with every finding, and redoes only the layers the verdict
  names (all of them when it names none). After that the flow stops at the story gate: the one
  gate there is. `/gemba approve --override` accepts the story as it is, `/gemba reject <reason>`
  sends it back to implement. What a check runs, and what a retry runs again, is kept in
  proportion to the change: see the next section.
- With `implementMode` set to `main`, the story is implemented in the main conversation with the
  `gemba-core:implement-story` skill and the stack skills, in one run for all its layers. The
  stage ends with the answer that carries the `GEMBA_RESULT` line; turns before it are ordinary
  conversation, and no timeout applies. Review and test stay subagents. The same path is taken
  for a story with no layer and for a layer whose agent cannot start, for example when its stack
  plugin is not installed.
- Stories run in the order of `stories.json`. A story moves back only behind the ones in its
  `dependsOn`, and a story another session holds is skipped. Nothing else reorders them: the
  architect is given the order and plans in it, and `/gemba status` and the pane number the
  stories in it. To change the order, change the file or a story's `dependsOn`. Stories that
  depend on each other in a cycle are refused when the file is read. When no story is ready, the
  feature waits and `/gemba next` says who holds what.
- **Final review** follows the last story on its own; see below.
- **PR** is the one stage a person starts, with `/gemba next`, once the final review has passed and
  the working tree is committed. It pushes the feature branch and opens the pull request with
  `gh pr create`. The description lists the stories that passed review and test, and separately
  every story accepted with `--override` or with a stage marked done by hand.
- A stage whose agent has not answered within `stageTimeoutMinutes` is marked failed.

### Checks in proportion to the change

On a feature of many stories, most of the time goes to waiting for test suites. So a story's
checks cover the story, and a retry runs again only what it changed.

- An implementer builds, applies the formatter to the files it changed, and runs the tests it
  added or changed and the ones that exercise the code it changed. It does not run the whole
  suite, even where the project's `CLAUDE.md` lists it as part of done.
- The test stage of a story runs that story's tests, and the static checks on its files. The
  implement reports name both: nothing is committed between two stories, so `git diff` shows
  the whole feature so far.
- The test stage of the feature's last story runs every suite of the layers the feature touches
  in full, once. A story that breaks a test of an earlier one is therefore found there, at the
  end of the feature, and not at the story that broke it. That is the price of not waiting for
  the whole suite at each story.
- An acceptance criterion that the plan or the story's notes hand to a later story is reported
  as deferred. It does not fail the story it is written under.
- After a failed test, the test of the retry reads the earlier report and runs only what failed
  and what the retry changed.
- A retry whose implementers changed no file is not reviewed or tested again. The orchestrator
  compares a fingerprint of the working tree (the feature's own folder left out) taken when the
  check failed with one taken when the implementers are done. When the two are the same, the
  check that failed is asked once to look at its findings again, with what the implementers
  answered. Findings it withdraws let the story go on; one that stands opens the story gate at
  once, whatever retries are left, since another loop would change nothing.

### The final review

Each story was reviewed alone. Once every story is done, the whole feature is read once more, as
the reader of the pull request will read it.

- The mod asks the main conversation to run the `gemba-core:panel-review` workflow on the feature's
  diff. Ten or more reviewers each read it through one lens: correctness, security, the API
  contract, acceptance criteria, test quality, failure paths, integration across the stories,
  maintainability, and per layer the feature touches: tenant isolation, schema and performance,
  the language rules of C#, TypeScript or Dart, and what the user sees. A feature with no layer
  gets second readers on the first lenses, on the other model, to reach ten.
- The reviewers do not see each other's findings. Correctness, security and tenant isolation
  run on Opus; the other lenses on the reviewer agent's own model.
- A finding is blocking only with a concrete failure scenario or a written rule it breaks.
  Blocking findings are merged across lenses, and each is then given to a verifier whose job is
  to refute it. Only what a verifier confirms, or nobody could check, stands.
- The workflow writes one result file. The mod reads it, refuses a file that lost an entry on
  its way to disk, writes the report and posts it to the Issue.
- Nothing left to fix: the PR stage. Findings left: a subagent (`general-purpose`, which loads
  the implement-story skill and the stack skills of the files it touches) fixes every blocking
  finding, and is pointed at the earlier rounds' reports and fixes so it does not undo them. The
  main conversation only runs the panel; it never fixes. The fixing agent has
  `stageTimeoutMinutes`, and is asked once for its verdict line like any other agent.
- After the fixes, the whole panel runs again: every lens, not only the ones that raised the
  findings, since a fix can break what an earlier round passed. This loops until a round leaves
  no blocking finding.
- The loop stops at the panel gate in two cases: the fixing agent changed no file (the tree
  fingerprint taken when the round ended is the same once it is done, so the panel would read the
  same code again), or `finalReviewMaxRounds` rounds have run. There, `/gemba approve --override`
  opens the pull request with the findings listed, and `/gemba reject <reason>` fixes once more.
- A round where fewer reviewers answered than `finalReviewers` asks for fails, a round after
  fixes too; it does not pass as a review. So does a round whose result has not been written
  within `stageTimeoutMinutes`.
- The round, and why a gate is open, travel in the Issue's state, so another session goes on
  from the same place.

The first run of the workflow asks for your approval, like any workflow. Choose "don't ask
again" for it, or add `Workflow(gemba-core:panel-review)` to the project's allow rules, and the
flow runs through. A round reads the whole diff about a dozen times: on a change of a thousand
lines, count on one to one and a half million tokens per round, and a round after fixes is a full
one. `/gemba-core:panel-review` also runs by hand, on any branch, with the feature folder and the
base branch as its input.

### When an agent leaves the verdict line out

An agent that hands back its report without a readable `GEMBA_RESULT` line has done the work, so
the stage is not failed for it:

- The line is read wherever it sits on its line: in backticks, in bold, in a list item.
- The report is saved, and a few seconds later the agent is asked once for the line alone. An
  agent that is still waiting on its own background work is left to finish instead.
- If the agent has stopped and the line still has not come after five minutes, an implement run
  goes on to review, which checks the work whatever the implementer says of it. A plan, a review
  or a test is never read as passed: the stage fails with its report kept, and
  `/gemba next --retry` reruns it. An agent that the ask set back to work is not cut short: it
  keeps the whole `stageTimeoutMinutes`, and nothing reviews the tree while it edits it.
- What the agent writes with a late verdict is added after its first answer, never put in its
  place.
- With `implementMode` set to `main`, a line that cannot be read is asked for again in the
  conversation. An answer with no line at all is ordinary conversation; `/gemba done` ends the
  stage by hand.

While a failed story waits at its gate, the model's `git push` (also `git -C … push`),
`gh pr create` and `gh pr merge` are denied, so the story can't be shipped by accident. This is
a guard against mistakes, not a security boundary.

A feature that an earlier version left waiting at a definition, plan or passed-story gate is
cleared with `/gemba approve`, once; the flow then goes on by itself.

## Team sync

Each transition bumps a revision number in the Issue's `gemba-state` block. A session writes the
Issue only while the Issue still holds the revision that session last saw. Otherwise it loads the
Issue's state, does not apply the command, and asks you to run it again. Clocks play no part.

A developer who starts a feature that already has an Issue takes the Issue's state. Story ids
the local `stories.json` does not know are ignored. A PR stage on the Issue is not taken while
any story is unfinished.

Review and test reports are posted to the Issue with common secret shapes masked (keys, tokens,
passwords, credentials in URLs). Anyone who can edit the Issue can still change its stage or
clear a gate, so keep the repository's write access to the people who may approve.

## Settings

| Option | Default | Meaning |
| --- | --- | --- |
| `finalReview` | `true` | Have the panel of reviewers read the whole feature before the pull request |
| `finalReviewers` | `10` | The least number of reviewers on that panel, in every round |
| `finalReviewMaxRounds` | `5` | How many rounds of the final review run, each after a round of fixes, before the flow stops at the panel gate |
| `githubSync` | `true` | Keep the feature's GitHub Issue up to date |
| `syncMinutes` | `2` | How often the team's Issues are pulled |
| `stageTimeoutMinutes` | `120` | When an agent that has not answered is marked failed |
| `implementMode` | `agents` | `agents`: one subagent per layer. `main`: the main conversation implements the story |
| `featuresDir` | `docs/features` | Where feature folders live, relative to the repository root (no `..` or absolute paths) |

### Choosing `implementMode`

`agents` gives every layer a fresh context, at the price of a cold start per layer and of
passing everything through reports. `main` keeps the plan, the earlier layers and your
corrections in one context, and runs on the session's model instead of the agents' pinned one.
On a feature with many stories, start a fresh session between two stories when the conversation
gets long: `/gemba start <slug>` resumes from the files and the Issue. Compare the two modes on the
same stories before changing the team default.

## Developing

```bash
claude plugin validate plugins/gemba-orchestrator
claude plugin test plugins/gemba-orchestrator
claude --plugin-dir ./plugins/gemba-orchestrator   # hot-reloads on save
```

The engine writes the API types into `.claude-plugin/types/` the first time it loads the mod
from a `--plugin-dir`. After that, `npx tsc -p plugins/gemba-orchestrator` type-checks it.

Two rules of the mods validator shape the code. Pass `$` only as an argument to a `function`
declaration, never inside an object. Read and write state only through the accessors in
`hooks/lib/state.ts`, which hold the atoms.
