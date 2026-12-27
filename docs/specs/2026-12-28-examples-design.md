# Blood-fastify examples design

Status: Approved
Date: 2026-12-28

## Intent

Add a focused `examples/` folder containing runnable Blood code that demonstrates the framework's existing MVP features. The examples are developer documentation and executable checks, not a second framework implementation.

## Goals

- Cover static and parameter routing, request/reply values, lifecycle hooks, plugin scopes, loopback transport, and stdout logging.
- Keep each example small and focused enough to read independently.
- Use the existing `blood_fastify` package and namespace so the examples exercise the real public API.
- Provide commands for running the examples and tests.

## Non-goals and constraints

- Do not add JSON parsing, schema validation, decorators, real socket serving, or other deferred MVP features.
- Do not change framework behavior or add dependencies.
- Handlers and hooks remain synchronous, non-capturing Blood function values; request and response bodies remain raw bytes.
- Examples live in a plain subfolder without another `package.blood`, matching the existing flat package layout.

## Approaches

1. **Focused files in `examples/` (picked):** separate Blood files for routing, lifecycle, plugins, and transport, plus a README. This keeps examples navigable and lets each be checked directly with `blood test`.
2. **Standalone example packages:** each example would have its own manifest and dependency setup. This was rejected because it duplicates package configuration and makes the examples harder to run against this checkout.
3. **One combined example file:** this was rejected because it mixes unrelated features and is harder to navigate.

## Proposed files

- `examples/README.md`: feature overview, limitations, and run commands.
- `examples/routing.blood`: routing and request/reply examples.
- `examples/lifecycle.blood`: hook ordering, early-send short-circuiting, and error recovery.
- `examples/plugins.blood`: nested prefixes, hook encapsulation, and route-level hooks.
- `examples/transport.blood`: loopback dispatch and captured stdout logging.

Each Blood file uses `namespace blood_fastify` and includes small handlers/hooks plus inline `test` blocks so the examples are executable rather than illustrative-only snippets.

## Verification

Run the focused example tests during development, then finish with `blood check`, `blood lint`, and the full `blood test` suite. Report any pre-existing failures separately from failures introduced by the examples.

## Left to the builder

Exact handler names, assertion values, and README wording will be settled while implementing the examples.
