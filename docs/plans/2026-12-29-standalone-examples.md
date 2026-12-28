# Standalone examples plan

Spec: `docs/specs/2026-12-29-standalone-examples-design.md`

- [x] Move each `examples/NAME.blood` to `examples/NAME/main.blood` in `namespace NAME`, with its own `package.blood`; fold `transport` into `routing`; list `examples/*` in `workspace.blood`.
- [x] Give each app an `Application` layer, a `main` on port 3000, and its own copies of shared helpers.
- [x] Put a copy-out comment directly above the dependency `source` and the commented-out `grants`.
- [x] Update markers, snippets, commands and links in `README.md`, `docs.md` and `examples/README.md`.
- [x] Run `blood check`, `blood lint`, `blood test`, `tools/check_docs.py`; request each running app; repeat for copies that follow only the comments.
