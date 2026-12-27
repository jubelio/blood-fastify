# Blood-fastify design

Status: Approved
Date: 2026-12-27

## Intent

Build a greenfield, Blood-native web framework inspired by Fastify's principles and structure. It should provide a reusable HTTP application core with routing, request/reply handling, lifecycle hooks, and scoped plugins, using Blood services/layers and `pkg/http`.

This is not a Node compatibility layer. The intent is to give Blood HTTP services a familiar, composable application structure without depending on Node.

## Goals

- Preserve Fastify-like mental model without copying its JavaScript API.
- Provide a minimal vertical slice: register routes, match requests, run hooks, return responses, and compose scoped plugins.
- Use Blood-native types, effects, ownership, and services/layers.
- Make core behavior testable without sockets where `pkg/http` supports loopback calls.

## Non-goals

- Existing Fastify or Node application/plugin compatibility.
- Full Fastify feature parity in the MVP.
- Full Fastify unit test suite migration.
- Production TLS, cryptography, or production readiness.
- JavaScript-style dynamic decorators.

## Anti-goals

- Reimplementing HTTP transport already provided by `pkg/http`.
- Capturing mutable state in stored closures; prefer explicit values and service/layer composition.
- Adding validation or decorators before the core lifecycle is stable.

## Constraints

- Blood is early pre-alpha, with no backward compatibility before 1.0. Its cryptography and TLS are unaudited and not for production use.
- `pkg/http` documentation currently describes `http.serve` as listening on `127.0.0.1`; external binding needs verification.
- Blood stored closures cannot capture, and layers cannot capture a `mut` borrow. Plugin and hook design must respect these rules.
- The working folder is empty and is not a git repository; there are no existing project conventions to preserve.

## Approaches

1. **Blood-first typed core:** use `@derive(http.Api)` services and derived HTTP apps. This is small and idiomatic, but its public API feels less Fastify-shaped. Rejected.
2. **Fastify-shaped Blood framework:** define `App`, `Router`, `Request`, `Reply`, `Hooks`, and `Plugins` over `pkg/http`. This requires more initial framework code, but matches the requested structure. Picked by the user.
3. **Direct `pkg/http` only:** no reusable framework. Rejected because it misses the goal.

## Design

### Public concepts

- **App:** owns the router, application hooks, plugins, and server configuration.
- **Router:** registers method/path routes and matches requests with path parameters.
- **Request / Reply:** explicit request data and response status, headers, and body.
- **Hooks:** ordered lifecycle callbacks around parsing, validation, handler execution, serialization, and response completion.
- **Plugin:** scoped route and hook registration. Child scopes do not leak hooks or decorators to their parent.

### Lifecycle

The default order is:

```text
onRequest -> preParsing -> preValidation -> validation -> preHandler
          -> handler -> preSerialization -> onSend -> onResponse
```

Errors can enter `onError`. Response sending must be guarded so a hook or handler cannot send twice.

### Composition

Use Blood services/layers for dependencies and plugin composition. Avoid dynamic decorators in the MVP. Route groups provide prefixes and scoped hooks.

### MVP scope

- Router with basic method/path matching and path parameters.
- Request/Reply with status, headers, and body.
- Application and route hooks in the lifecycle above.
- Scoped plugins with route prefixes and hook inheritance.
- Integration with `pkg/http` transport and loopback tests.
- Logging limited to stdout for the MVP.
- Migration of relevant `fastify/fastify` unit tests for routing, request/reply, hooks, and plugin encapsulation into Blood tests.

### Deferred scope

- JSON Schema validation and serialization schemas.
- Decorators.
- Additional body parsers, static files, CORS/compression plugins, non-stdout logging destinations, and TLS.

## Verification

- Unit tests for route matching and route conflicts.
- Hook order and short-circuit tests.
- Plugin scope isolation tests.
- Loopback request/response tests.
- Migrated `fastify/fastify` unit tests for MVP behaviors, rewritten as Blood tests.

## Left to the builder

- Exact Blood file and module layout.
- Route pattern grammar and precedence rules.
- Test fixture organization.
