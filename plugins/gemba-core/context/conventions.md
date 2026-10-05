# Gemba Factory engineering conventions

These apply to every Gemba Factory project. Where the project's own `CLAUDE.md` or `.claude/rules/`
is more specific, the project wins.

## Git
- Branches: `feature/{module}-{description}`, `fix/{module}-{description}`, `infra/{description}`.
- Conventional commits with a module scope: `feat(orders): add tenant-scoped order creation`.
  Types: `feat`, `fix`, `refactor`, `docs`, `test`, `chore`. Subject under 72 characters.
- One logical change per pull request; the description says what was tested.

## Code hygiene
- Follow the project's formatter and linter configuration (`.editorconfig`, ESLint,
  `analysis_options.yaml`, ...) over personal preference.
- No commented-out code in commits.
- No debug prints (`console.log`, `Console.WriteLine`, `print`) in production code; use the
  project's structured logging.
- Keep functions under about 40 lines; extract when longer.
- Meaningful names; single letters only for loop counters.

## Security
- Never commit secrets, keys, connection strings or DSNs.
- Validate input at the boundary; never build SQL by string concatenation.
- Never log passwords, PINs, OTPs, tokens or full request/response bodies.
- Before changing authentication, authorization, tenant scoping, token handling or anything that
  fetches a user-supplied URL, load the `gemba-core:security-baseline` skill.
