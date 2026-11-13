# Gemba Factory Claude Code plugins

The shared skills, agents and conventions Gemba Factory uses with Claude Code, across product and
engineering work. This repository is a plugin marketplace: each project enables the plugins that
match its stack.

## Plugins

| Plugin | Skills | Agents |
|--------|--------|--------|
| `gemba-core` | `security-baseline`, `api-design` (the wire contract every stack shares), `implement-story`, the `panel-review` workflow (a feature's final review by ten or more reviewers), plus always-on conventions (git, code hygiene, security) | `architect`, `code-reviewer`, `test-runner` |
| `gemba-product` | `define-feature` (feature definition, user stories, acceptance criteria, tracker artifact) | |
| `gemba-dotnet` | `backend-conventions`, `csharp-quality`, `database`, `design-schema`, `new-api-endpoint`, `new-entity`, `check-tenant-isolation`, `add-audit-logging` | `backend-dev` |
| `gemba-nextjs` | `frontend-conventions`, `typescript-quality`, `ui-feedback`, `new-page`, `modernize-ui`, `setup-i18n` | `frontend-dev` |
| `gemba-flutter` | `flutter-conventions`, `dart-quality`, `networking`, `testing`, `flavors`, `new-feature` | `flutter-dev` |
| `gemba-orchestrator` | `/gemba` command, pane and hooks that drive a feature through define → architect → implement → review → test → final review → PR, story by story in the order they were written, with GitHub Issue status ([details](plugins/gemba-orchestrator/README.md)) | uses the agents above |

Skills are invoked as `/{plugin}:{skill}` and agents addressed as `{plugin}:{agent}`. The three
stack plugins depend on `gemba-core`. `gemba-orchestrator` depends on `gemba-core` and
`gemba-product`, needs Claude Code 2.1.287 or later, and uses an authenticated `gh` for team-wide
status.

## Use it in a project

Add this to the project's `.claude/settings.json` and commit it. Teammates are prompted to install
the marketplace and plugins when they trust the folder.

```json
{
  "extraKnownMarketplaces": {
    "gemba-factory": {
      "source": {
        "source": "github",
        "repo": "Gemba-Factory/gemba_claude_dev_plugin"
      }
    }
  },
  "enabledPlugins": {
    "gemba-core@gemba-factory": true,
    "gemba-product@gemba-factory": true,
    "gemba-dotnet@gemba-factory": true,
    "gemba-nextjs@gemba-factory": true,
    "gemba-flutter@gemba-factory": true,
    "gemba-orchestrator@gemba-factory": true
  }
}
```

Keep only the stack plugins the project uses.

To install by hand instead:

```bash
claude plugin marketplace add Gemba-Factory/gemba_claude_dev_plugin
claude plugin install gemba-core@gemba-factory
claude plugin install gemba-product@gemba-factory
```

The repository is private, so each machine needs git access to it.

## What belongs here

- **Here**: conventions and workflows that hold for every Gemba Factory project on a given stack.
- **In the project's own `.claude/`**: anything specific to one product, such as domain rules,
  module knowledge and project agents. Project instructions take precedence over these plugins.

## Repository layout

```
.claude-plugin/marketplace.json     # the list of plugins
plugins/
  {plugin}/
    .claude-plugin/plugin.json      # name, version, description
    skills/{skill}/SKILL.md         # skills, invoked as /{plugin}:{skill} or loaded by description
    agents/{agent}.md               # subagents, addressed as {plugin}:{agent}
    workflows/{name}.js             # workflows, run as /{plugin}:{name} (gemba-core)
    hooks/hooks.json                # hooks (a mod lists its TypeScript module here)
    context/                        # text injected at session start (gemba-core)
    tests/                          # mod tests, run by `claude plugin test` (gemba-orchestrator)
    evals/{case}/                   # eval cases: prompt.md and graders/, run by `claude plugin eval`
```

## Skills first, subagents where they earn it

A rule or a procedure is a skill, so the main conversation and every agent read the same text.
An agent file holds only what is particular to running in a separate context: its tools, its
model and a few lines of role. Do not restate a skill's rules in an agent.

A subagent is worth its cold start when its context should be separate on purpose:

- `code-reviewer` and `test-runner` judge code they did not write, and their output is thrown
  away after the verdict. They are limited to read-only tools plus Bash; "do not modify files" is
  an instruction to them, not something the tools enforce.
- `architect` reads widely and returns one file, the plan.
- The three stack agents exist for parallel or isolated implementation. The orchestrator can
  also implement a story in the main conversation (`implementMode`), which keeps the plan, the
  earlier layers and the user's corrections in one context.

Plugins cannot ship `.claude/rules/` files or a `CLAUDE.md`. Shared rules are therefore written as
skills, which load when their description matches the task. The few rules that must always apply
live in `plugins/gemba-core/context/conventions.md`, injected by a `SessionStart` hook; keep that
file short, because every session pays for it.

## Contributing

1. Work on a branch and test locally:

   ```bash
   claude plugin validate .
   claude --plugin-dir ./plugins/gemba-core
   ```

   For `gemba-orchestrator`, also run its tests:

   ```bash
   claude plugin validate plugins/gemba-orchestrator
   claude plugin test plugins/gemba-orchestrator
   ```

   When you change a skill or an agent, run that plugin's evals before and after. They cost
   model calls, so they are not part of CI:

   ```bash
   claude plugin eval plugins/gemba-dotnet --runs 3
   claude plugin eval plugins/gemba-dotnet --case "entity-*" --runs 1   # one case while iterating
   ```

   Each case runs with and without the plugin and reports the difference. Read the cases whose
   verdict flipped, not only the average. Add a case whenever a review catches something a
   skill should have prevented.

2. Bump `version` in the plugin's `plugin.json`. Users stay on the installed version until it
   changes, so an edit without a bump does not reach them.
3. Open a pull request. Write skill descriptions carefully: the description is what decides when
   Claude loads the skill.
