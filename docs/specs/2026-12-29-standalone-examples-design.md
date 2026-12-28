# Standalone examples design

Status: Approved
Date: 2026-12-29
Replaces the package layout in `2026-12-28-examples-design.md`.

## Intent

Developers should be able to copy one example folder out of this repository and
use it as the start of their own app. Today all examples share one package, some
share functions, and only `quickstart` can be run.

## Approaches

1. **One app per example (picked):** easy to copy and run; repeats a short manifest.
2. **One larger realistic app:** closer to real use, harder to learn one feature from.
3. **Examples outside the workspace:** allows real Git dependencies, but tests the
   last pushed framework instead of the current checkout.

## Design

- `examples/<name>/` holds `package.blood` and `main.blood` for `quickstart`,
  `routing`, `json`, `lifecycle`, `plugins`, `services`, `threads`, `shutdown`.
  The namespace and package are both `<name>`.
- Each app has a `main` serving on port 3000, keeps its tests, and shares no code.
- The in-memory transport test moves into `routing`.
- `workspace.blood` lists `examples/*`.
- **Copy-out comments:** in the example code, a comment sits directly above each
  exact part that must change when the folder is copied out: the dependency
  `source`, and the `grants` to enable.
- `README.md`, `docs.md` and `examples/README.md` point to the new files.

## Constraints

- Blood refuses a Git dependency on a package in the same workspace, so the
  examples use `source: .Path`.
- `grants` belong in `workspace.blood` or a standalone manifest, so an example
  carries them commented out.
- No framework behavior changes.

## Verification

`blood check`, `blood lint`, all tests, `tools/check_docs.py`; start every app and
send it a request; copy every example out, follow only its comments, and run it.
