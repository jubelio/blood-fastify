# Project instructions

## Spec, plan, and report locations

Save every spec, plan, and report directly in these categorized folders:

- Specs / designs: `docs/specs/YYYY-MM-DD-<topic>-design.md`
- Plans: `docs/plans/YYYY-MM-DD-<topic>.md`
- Reports: `docs/reports/YYYY-MM-DD-<topic>.md`

Do not place documents under tool-named, plugin-named, or nested folders such as `docs/superpowers/...`. These paths override default paths from skills or plugins. Create a missing folder when first needed.

## Branch names

Name every new branch `<type>/<short-description>`, in lowercase with hyphens, such as `feat/blocking-handlers`. Never commit directly to `main`.

| Prefix | Use for |
|---|---|
| `feat/` | New features |
| `fix/` | Bug fixes |
| `docs/` | Documentation only |
| `refactor/` | Code changes that keep behavior the same |
| `perf/` | Performance improvements |
| `test/` | Tests only |
| `chore/` | Dependencies, tooling, and maintenance |
