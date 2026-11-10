# gemba-orchestrator

A Claude Code mod that drives one feature through **define → architect → implement → review →
test → PR**. It uses the agents the other Gemba plugins ship, and it stops at three human gates:
after the definition, after the architecture plan, and after each story.

## Install

```
/plugin install gemba-orchestrator --marketplace Gemba-Factory/gemba_claude_dev_plugin
```

## Requirements

- Claude Code 2.1.287 or later (the mods API). Developed and tested on 2.1.319.
- `gemba-core` and `gemba-product`, plus the stack plugins your project uses (`gemba-dotnet`,
  `gemba-nextjs`, `gemba-flutter`).
- The GitHub CLI, signed in (`gh auth login`), for team-wide status. Without it the flow still
  works locally.

## Where state lives

| What | Where | Source of truth for |
| --- | --- | --- |
| Definition, stories, acceptance criteria | `docs/features/<slug>/feature.md`, `stories.json` | what the feature is |
| Architecture plan | `docs/features/<slug>/plan.md` | how it is built |
| Implement reports | `docs/features/<slug>/implement/<story>-<layer>-<attempt>.md` | what each layer built, for the next layer and the reviewer |
| Review and test reports | `docs/features/<slug>/reviews/`, `tests/`, and Issue comments | each attempt's verdict |
| Stage, gate, story statuses, holders | one GitHub Issue per feature: `gemba:stage/*` and `gemba:gate/*` labels plus a `gemba-state` block | where it stands |
| Sessions on this machine | the plugin store, one key per session | who else is working here |

## Commands

| Command | What it does |
| --- | --- |
| `/gemba start <slug>` | Binds the session to a feature: creates or loads `docs/features/<slug>/` and its Issue, then opens the pane |
| `/gemba status` | Shows the stage, gate, stories, branch and the other sessions on this repo |
| `/gemba next` | Runs the next stage; `--retry` reruns a failed one, `--retry --force` one that is still running |
| `/gemba approve [note]` | Clears the pending gate and records who approved it on the Issue; `--override` accepts a story that failed its checks after every retry, and the pull request says so |
| `/gemba reject <reason>` | Sends the stage back; the next run gets the reason in its prompt |
| `/gemba done [summary]` / `fail <reason>` | Marks the current stage by hand, for work done outside the flow; a review or test marked done this way is listed in the pull request as not verified |
| `/gemba story <id> claim\|release` | Holds a story for this session; refused while another session holds it |
| `/gemba sessions` | Lists the sessions on this machine and the team's open features |
| `/gemba sync [--push]` | Pulls and pushes the Issue state now (it also runs every 2 minutes); `--push` overwrites the Issue with this session's state |
| `/gemba pane` | Opens or closes the pane |
| `/gemba stop` | Unbinds the session; the feature's state is kept |

Every command answers in text, so the flow also works where no pane is drawn (cloud sessions).

## How a stage runs

- **Define** runs `/gemba-product:define-feature <slug>` in the main conversation, because it asks
  you questions. The definition gate opens once `stories.json` is valid.
- **Architect, implement, review and test** spawn `gemba-core:architect`, the layer agents
  (`backend` → `gemba-dotnet:backend-dev`, `web` → `gemba-nextjs:frontend-dev`, `mobile` →
  `gemba-flutter:flutter-dev`), `gemba-core:code-reviewer` and `gemba-core:test-runner`. Each
  agent ends its answer with a `GEMBA_RESULT: {...}` line. The mod matches the answer to the
  stage by agent id, or by the run token in that line, and writes `plan.md` or the report.
- Each implement answer is saved under `implement/`. The next layer's agent and the reviewer are
  pointed at those reports, so what one layer built reaches the next.
- Implement, review and test chain on their own within a story. A failed review or test goes back
  to implement up to two times. The retry is pointed at the saved report with every finding, and
  redoes only the layers the verdict names (all of them when it names none). Then it stops at the
  story gate, where only `/gemba approve --override` accepts it.
- With `implementMode` set to `main`, the story is implemented in the main conversation with the
  `gemba-core:implement-story` skill and the stack skills, in one run for all its layers. The
  stage ends with the answer that carries the `GEMBA_RESULT` line; turns before it are ordinary
  conversation, and no timeout applies. Review and test stay subagents. The same path is taken
  for a story with no layer and for a layer whose agent cannot start, for example when its stack
  plugin is not installed.
- Stories run in plan order once their dependencies are done, skipping stories another session
  holds. When none is ready, the feature waits and `/gemba next` says who holds what.
- **PR** runs only when every story is done. It pushes the feature branch and opens the pull
  request with `gh pr create`, once the working tree is committed. The description lists the
  stories that passed review and test, and separately every story accepted with `--override` or
  with a stage marked done by hand.
- A stage whose agent has not answered within `stageTimeoutMinutes` is marked failed.

While a gate is pending, the model's `git push` (also `git -C … push`), `gh pr create` and
`gh pr merge` are denied, so the flow can't be skipped by accident. This is a guard against
mistakes, not a security boundary.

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
| `perStoryGate` | `true` | Stop for approval after every story; off, only before the PR |
| `githubSync` | `true` | Keep the feature's GitHub Issue up to date |
| `syncMinutes` | `2` | How often the team's Issues are pulled |
| `stageTimeoutMinutes` | `120` | When an agent that has not answered is marked failed |
| `implementMode` | `agents` | `agents`: one subagent per layer. `main`: the main conversation implements the story |
| `featuresDir` | `docs/features` | Where feature folders live, relative to the repository root (no `..` or absolute paths) |

### Choosing `implementMode`

`agents` gives every layer a fresh context, at the price of a cold start per layer and of
passing everything through reports. `main` keeps the plan, the earlier layers and your
corrections in one context, and runs on the session's model instead of the agents' pinned one.
On a feature with many stories, start a fresh session at a story gate when the conversation gets
long: `/gemba start <slug>` resumes from the files and the Issue. Compare the two modes on the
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
