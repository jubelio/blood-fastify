# Blood-fastify MVP Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** Build a Blood-native, Fastify-shaped MVP with routing, request/reply, lifecycle hooks, scoped plugins, stdout logging, loopback transport, and migrated Fastify tests.

**Architecture:** Use one Blood package with flat `namespace blood_fastify` source files. Use `pkg/http` for loopback transport. Handlers and hooks are synchronous, non-capturing Blood function values; plugin scopes compose routes and hooks without leaking to parent scopes.

**Tech Stack:** Blood, `pkg/http`, `std.sys.Stdio`, and Blood CLI commands `blood check`, `blood test`, and `blood lint`.

**Spec:** `docs/specs/2026-12-27-blood-fastify-design.md`

## Global Constraints

- Blood is early pre-alpha, with no backward compatibility before 1.0. Its cryptography and TLS are unaudited and not for production use.
- Existing Fastify or Node application/plugin compatibility is excluded.
- MVP logging is limited to stdout; other logging destinations are deferred.
- Only relevant `fastify/fastify` unit tests are migrated; full suite migration is excluded.
- Documents belong directly under `docs/specs`, `docs/plans`, or `docs/reports`, never under plugin-named folders.

## Planner Decisions

These decisions resolve the design review and are subject to plan review:

- MVP handlers and hooks are synchronous, non-capturing function values. Effectful and concurrent request execution is deferred.
- MVP bodies are raw bytes. JSON parsing, schema validation, and schema-based serialization are deferred; validation and serialization lifecycle stages are pass-through.
- MVP transport uses loopback dispatch only. Real socket serving and external binding are deferred.
- Unknown method strings return 404 instead of falling back to GET.
- Header mapping across the `pkg/http` boundary is deferred to later transport work; MVP keeps empty header vectors.
- Sending a reply short-circuits later pre-handler stages. A returned reply with status `>= 500` is the MVP failure signal and routes through `onError`; `send_reply` rejection does not trigger `onError`. On the normal path, `onSend` runs before sending and `onResponse` after sending. If a hook or handler already sent early, skip `onSend` because it would be after the send, but still run `onResponse` once. A second send is rejected by `send_reply`.
- Plugin prefixes compose. Parent hooks run before child hooks. Dependencies remain visible to child scopes. Duplicate routes conflict across all scopes.
- Paths are case-sensitive and trailing slashes are significant.

## File Structure

- `package.blood`: package manifest and dependencies.
- `package.lock`: generated dependency lockfile for the `http` package.
- `types.blood`: `Header`, `Request`, `Reply`, handler function-pointer support, and response constructors.
- `router.blood`: `Route`, `Router`, registration, matching, and conflict detection.
- `hooks.blood`: `Hook`, lifecycle stages, ordering, short-circuiting, and error handling.
- `plugin.blood`: scoped plugin registration and encapsulation.
- `app.blood`: `App`, route registration, plugin registration, and dispatch.
- `logging.blood`: stdout-only logging.
- `transport.blood`: `pkg/http` loopback adapter.
- `fastify_tests.blood`: migrated Fastify behaviors rewritten as Blood tests.

## Review Focus

- Duplicate method/path registration must fail instead of silently replacing a route; pinned by Task 2.
- A second reply send must not produce two responses; pinned by Task 3.
- Child plugin hooks must not leak to parent or sibling scopes; pinned by Task 4.
- Raw request bodies must survive dispatch unchanged; pinned by Tasks 3 and 5.
- MVP logs must be observable on stdout and capturable in tests; pinned by Task 5.

## Task 1: Package and Core Types

**Files:**
- Create: `package.blood`
- Create: `types.blood`

**Interfaces:**
- `Header { name: str, value: str }`
- `Request { method: str, path: str, headers: Vec<Header>, body: Vec<u8> }`
- `Reply { status: u16, headers: Vec<Header>, body: Vec<u8>, sent: bool }`
- Handler values use the direct function-pointer type `fn(Request, Reply) -> Reply`; do not declare a named `Handler` alias.
- `reply_text(status: u16, text: str) -> Reply`
- `send_reply(mut reply: Reply) -> bool`

- [ ] **Step 1: Initialize repository**

Run: `git init`
Expected: repository created in `/home/luthfi/Projects/blood-fastify`.

- [ ] **Step 2: Write failing core-type test**

Add to `types.blood`:

```blood
test "reply_text initializes reply" {
    let reply = reply_text(201, "created")
    assert reply.status == 201
    assert reply.body == std.bytes.of_str("created")
    assert !reply.sent
}
```

- [ ] **Step 3: Run test to verify it fails**

Run: `blood test types.blood`
Expected: FAIL because `reply_text` is not defined.

- [ ] **Step 4: Implement core types**

Create `package.blood` with `Package { name: "blood-fastify" }`. Implement the types, `reply_text`, and `send_reply` in `types.blood`; set `sent` to `false` and body to `std.bytes.of_str(text)`. `send_reply` returns `false` when `reply.sent` is already `true`; otherwise it sets `sent` to `true` and returns `true`.

- [ ] **Step 5: Run test to verify it passes**

Run: `blood test types.blood`
Expected: PASS.

- [ ] **Step 6: Commit**

```bash
git add package.blood types.blood
git commit -m "add blood-fastify core types"
```

## Task 2: Router

**Files:**
- Create: `router.blood`

**Interfaces:**
- `Route { method: str, path: str, handler: fn(Request, Reply) -> Reply }`
- `router_new() -> Router`
- `router_add(mut r: Router, method: str, path: str, handler: fn(Request, Reply) -> Reply) fails { RouteConflict }`
- `router_match(r: Router, method: str, path: str) -> Option<Route>`

- [ ] **Step 1: Write failing router tests**

Add tests for static matching, `{id}` parameter matching, duplicate route conflict, case sensitivity, and trailing-slash significance. Use a named test handler `hello` that returns `reply_text(200, "ok")`.

```blood
test "matches path parameter" {
    let r = router_new()
    router_add(mut r, "GET", "/users/{id}", hello)?
    assert router_match(r, "GET", "/users/42").is_some()
}
```

- [ ] **Step 2: Run tests to verify they fail**

Run: `blood test router.blood`
Expected: FAIL because router functions are not defined.

- [ ] **Step 3: Implement router**

Store routes in registration order. Match static segments literally and `{name}` segments as one non-empty path segment. Reject duplicate method/path registrations with `RouteConflict`.

- [ ] **Step 4: Run tests to verify they pass**

Run: `blood test router.blood`
Expected: PASS.

- [ ] **Step 5: Commit**

```bash
git add router.blood
git commit -m "add blood-fastify router"
```

## Task 3: Lifecycle Hooks

**Files:**
- Create: `hooks.blood`

**Interfaces:**
- Hook values use the direct function-pointer type `fn(Request, Reply) -> Reply`; do not declare a named `Hook` alias.
- `Lifecycle` fields: `on_request`, `pre_parsing`, `pre_validation`, `validation`, `pre_handler`, `pre_serialization`, `on_error`, `on_send`, and `on_response` as `Vec<fn(Request, Reply) -> Reply>`; `handler` as `fn(Request, Reply) -> Reply`.
- `run_lifecycle(lifecycle: Lifecycle, request: Request, reply: Reply) -> Reply`

- [ ] **Step 1: Write failing lifecycle tests**

Add tests for hook order, short-circuit after reply send, status `>= 500` failure signaling and `onError` response replacement, normal and early-send `onSend`/`onResponse` behavior, and double-send rejection.

- [ ] **Step 2: Run tests to verify they fail**

Run: `blood test hooks.blood`
Expected: FAIL because lifecycle functions are not defined.

- [ ] **Step 3: Implement lifecycle runner**

Run each stage's hook vector in spec order and invoke `Lifecycle.handler` between `preHandler` and `preSerialization`. Treat a returned status `>= 500` as failure and run `on_error` hooks, which may return a replacement reply. Stop pre-handler stages after the first reply send. On the normal path, run `on_send` before sending and `on_response` after sending. After an early send, skip `on_send` and run `on_response` once. Use `send_reply` to reject a second send.

- [ ] **Step 4: Run tests to verify they pass**

Run: `blood test hooks.blood`
Expected: PASS.

- [ ] **Step 5: Commit**

```bash
git add hooks.blood
git commit -m "add blood-fastify lifecycle hooks"
```

## Task 4: Plugins and App

**Files:**
- Create: `plugin.blood`
- Create: `app.blood`

**Interfaces:**
- `app_new() -> App`
- `app_register_route(mut app: App, method: str, path: str, handler: fn(Request, Reply) -> Reply) fails { RouteConflict }`
- `app_register_plugin(mut app: App, prefix: str, plugin: Plugin) fails { RouteConflict }`
- `app_dispatch(app: App, request: Request) -> Reply`

- [ ] **Step 1: Write failing plugin/app tests**

Add tests for prefix composition, parent-before-child hook order, child hook isolation from parent and sibling scopes, and duplicate-route conflicts across scopes.

- [ ] **Step 2: Run tests to verify they fail**

Run: `blood test plugin.blood app.blood`
Expected: FAIL because app/plugin functions are not defined.

- [ ] **Step 3: Implement plugins and app**

Register plugin routes under composed prefixes. Inherit parent hooks and append child hooks. Keep child registrations isolated from parent and sibling scopes. For dispatch, select the route handler, place it in `Lifecycle.handler`, and call `run_lifecycle`.

- [ ] **Step 4: Run tests to verify they pass**

Run: `blood test plugin.blood app.blood`
Expected: PASS.

- [ ] **Step 5: Commit**

```bash
git add plugin.blood app.blood
git commit -m "add blood-fastify plugins and app"
```

## Task 5: Loopback Transport and Stdout Logging

**Files:**
- Modify: `package.blood`
- Create: `logging.blood`
- Create: `transport.blood`
- Create: `package.lock`

**Interfaces:**
- `log_stdout(message: str) needs { std.sys.Stdio } fails { std.sys.IoError }`
- `dispatch_loopback(app: App, request: Request) -> Reply`

- [ ] **Step 1: Write failing transport/logging tests**

Add a loopback dispatch test that preserves the raw request body. Add an unknown-method test proving a 404 response and no GET route invocation. Add a logging test using `provide { std.sys.Stdio.Capture }` and assert `std.sys.Stdio.Capture.stdout_text()` contains the expected message.

- [ ] **Step 2: Run tests to verify they fail**

Run: `blood test logging.blood transport.blood`
Expected: FAIL because transport/logging functions are not defined.

- [ ] **Step 3: Implement transport and logging**

Add this dependency to `package.blood` and add `.Stdio` to package capabilities:

```blood
Dep { name: "http", source: .Blood, caps: [.Clock, .Fs, .Net, .Process, .Random, .Scheduler] }
```

Run `blood pkg lock` and include `package.lock`. Implement `dispatch_loopback` through `pkg/http` loopback calls; unknown method strings return `reply_text(404, "not found")` rather than falling back to GET. Implement `log_stdout` with `std.sys.Stdio.write_out`.

- [ ] **Step 4: Run tests to verify they pass**

Run: `blood test logging.blood transport.blood`
Expected: PASS.

- [ ] **Step 5: Commit**

```bash
git add package.blood package.lock logging.blood transport.blood
git commit -m "add blood-fastify loopback transport and stdout logging"
```

## Task 6: Migrate Related Fastify Tests

**Files:**
- Create: `fastify_tests.blood`

- [ ] **Step 1: Port relevant Fastify unit tests**

Select `fastify/fastify` tests covering routing, request/reply, lifecycle hooks, and plugin encapsulation. Rewrite them as Blood tests in `fastify_tests.blood`; do not copy JavaScript tests unchanged.

- [ ] **Step 2: Run migrated tests**

Run: `blood test fastify_tests.blood`
Expected: PASS.

- [ ] **Step 3: Run finish gate**

Run: `blood check`, `blood lint`, and `blood test`
Expected: all pass.

- [ ] **Step 4: Commit**

```bash
git add fastify_tests.blood
git commit -m "migrate related fastify tests to blood"
```
