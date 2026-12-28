# Blood-fastify Fastify Object Model Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** Replace the free-function MVP with a Fastify-shaped object model that independent packages can extend with their own types, services, and handlers, and serve it on several threads.

**Architecture:** Typed decorations live in thread-bound boxes read through `DecoratorKey<T>`. Effectful handlers run through chained layers of a `Handlers` service. `Fastify`, `Request`, and `OwnedDecorator` are `linear`, so the compiler enforces cleanup. Each worker thread builds its own app; only `std.sync.Shared` values cross threads.

**Spec:** `docs/specs/2026-12-28-fastify-object-model-design.md` holds every public signature and rule. Do not start until its status is Approved. Threading evidence: `docs/reports/2026-12-28-multithreaded-decorations-spike.md`.

**Tech stack:** Blood 0.0.25, `pkg/http`.

## Global constraints

- Every commit passes `blood check` and `blood test`. Task 1 removes the old API first, because old and new types share one namespace and names.
- For each task: write the listed tests, see them fail, implement, see them pass, commit.
- Locals use `let` (never `let mut`). `loop` and other keywords cannot be names.
- Do not use `?` on an `Option` in a test; use `let .Some(x) = ... else` or `match`.
- For errors returned by a stored `fn`, use `match` and `.Err(e.clone())`, not `?` or a direct return.
- Do not add JSON, schemas, async, streaming, or TLS.
- Every framework service is `pub shareable service`.
- Never pass an app, a stored `fn`, or a build closure into `par_map` or `fork`; Blood rejects it.
- Consume `linear` values in every `match` arm. A `_` arm over `BoxClaim` of a linear type is rejected.

## Review focus

- The first send always wins, and later errors do not replace it.
- A failed registration changes nothing in the parent and releases the child's boxes, including those from nested plugins.
- `register` never exposes hooks, decorations, or error handlers; `registerInline` does.
- Request boxes are released on every path, including errors and 404s.
- `onSend` and `onResponse` run at most once and exactly once respectively.
- No code path creates or releases a box outside `decorators.blood`.
- Request-time lookups never touch a cross-thread box or take a framework lock.
- Shared values are released only after every worker has closed.

## Files

| File | Contents |
|---|---|
| `types.blood` | errors, headers, `InjectOptions`, `Request`, `Reply` |
| `decorators.blood` | keys, `Server`, ownership |
| `handlers.blood` | `Target`, `Hook`, `Handlers`, `Handlers.Empty`, call helpers |
| `router.blood` | path matching and precedence, with captured parameters |
| `lifecycle.blood` | request, error, and response flow (replaces `hooks.blood`) |
| `app.blood` | `Fastify`, routes, dispatch, `ready`, `close` |
| `plugin.blood` | options and registration |
| `transport.blood` | `http.App` layer and `pkg/http` loopback |
| `serve.blood` | `Application`, `ListenOptions`, `listen` |
| `fixtures/*` | independent plugin packages for the workspace test |

---

### Task 1: Clear the old API, add core types

**Files:** delete `app.blood`, `hooks.blood`, `plugin.blood`, `transport.blood`, `fastify_tests.blood`, `examples/*.blood`; rewrite `types.blood`; reduce `router.blood` to `parameter_segment`, `path_matches`, and precedence over path strings.

The deleted tests remain in git at `e490d47`; Task 9 checks each one is covered.

- [ ] Tests: `InjectOptions.new` defaults; `code`, `header`, and `send_text` set fields; a second send returns `FST_ERR_REP_ALREADY_SENT` and keeps the first body; existing path-matching cases; `/users/{id}` captures `id = 42`.
- [ ] Implement `FastifyError`, `Header`, `PathParam`, `InjectOptions`, `Reply`, and the matching helpers. `Request` comes in Task 2, because it needs `Server`.
- [ ] Commit: `replace mvp api with core object model types`

### Task 2: Typed decorations and `Request`

**Files:** create `decorators.blood`; modify `types.blood`.

Ownership core, as prototyped:

```blood
pub linear struct OwnedDecorator { priv raw: u64, priv drop_fn: fn(u64) -> () }
priv fn OwnedDecorator.release(move o: OwnedDecorator) {
    let OwnedDecorator { raw, drop_fn } = move o
    drop_fn(raw)
}
priv fn release_all(move owned: Vec<OwnedDecorator>) {
    owned.drain_with { move o => OwnedDecorator.release(move o) }
}
// storing: owned.push_linear(OwnedDecorator { raw: raw, drop_fn: { r => std.hot.box_drop<T>(r) } })
```

Use `std.hot.try_box_new` to store and `std.hot.try_box_claim` with `try_box_put` to borrow. Map `.Busy` to `FST_ERR_DEC_IN_USE` and `.Invalid` to `FST_ERR_DEC_TYPE`. If the callback cannot run between claim and put, use `try_with_box_mut` and classify a `.None` with `try_box_claim`, putting back any claimed value.

- [ ] Tests: `with_mut` changes persist; `require` returns a copy; missing, duplicate, wrong-type, in-use, and unprefixed-name errors; one key works on app and request stores independently; 70,000 create-and-release cycles succeed.
- [ ] Implement `DecoratorKey`, `Server`, a shared private `put`, the linear `Request`, and its methods.
- [ ] Commit: `add typed decorations with linear ownership`

### Task 3: Shared and locked decorations

**Files:** modify `decorators.blood`.

**Produces:** private `SharedView` (plain names and handles, so workers can capture it), private `put_shared` and `put_locked`, and `Server.with_shared` and `Server.with_locked`. Task 6 exposes them as `Fastify` methods.

The primary stores a master handle with `std.hot.try_box_new_shared`. Every app, including the primary, stores its own copy with `std.hot.try_box_new`:

```blood
priv fn take_handle<H: std.Portable + std.Storable + ?Discard>(raw: u64, dup: |H| -> H from {}) -> Option<H> {
    while true {
        match std.hot.try_box_claim<H>(raw) {
            .Claimed(s) => {
                let mine = dup(s)
                std.hot.box_put<H>(raw, move s)
                return .Some(move mine)
            }
            .Busy => {}                       // only while workers build
            .Invalid => { return .None }
        }
    }
    .None
}
// shared: H = std.sync.Shared<T>;                  dup = { s => s.share() }; free with Shared.release
// locked: H = std.sync.Shared<std.sync.Mutex<T>>;  dup = { s => s.share() }; free with Shared.release_mutex
```

`Shared.with_mutex` cannot be called inside a `try_with_box` closure (`block_expand`). For `with_locked`, claim the local handle, call `with_mutex`, then `box_put` it back.

- [ ] Tests on `std.tasks.PoolTasks` with 8 workers: `init` runs once; 800,000 shared atomic increments counted exactly; 160,000 locked inserts all present; per-worker values stay separate; wrong accessor gives `FST_ERR_DEC_KIND`; key absent from the primary gives `FST_ERR_DEC_SHARED_MISMATCH`; repeated shared name across sibling scopes is rejected; nested borrow gives `FST_ERR_DEC_IN_USE`.
- [ ] Commit: `add shared and locked decorations`

### Task 4: Handler targets and the `Handlers` service

**Files:** create `handlers.blood`.

- [ ] Tests: `.Fn` and `.Service` both run; `Handlers.Empty` returns `FST_ERR_HANDLER_MISSING`; two chained layers each serve their own ID; a layer implementing only `has` and `run` forwards the rest with `..`; a handler reaches `std.sys.Clock.Fixed` through a layer.
- [ ] Implement `Target<F>`, `Hook`, the service with `from {}` on owned results, the empty layer, and one private call helper per handler kind:

```blood
priv fn call_request(target: Target<fn(mut Request, mut Reply) -> Result<(), FastifyError>>, mut request: Request, mut reply: Reply) -> Result<(), FastifyError> needs { Handlers } {
    match target {
        .Fn(f) => match f(mut request, mut reply) {
            .Ok(_) => .Ok(())
            .Err(e) => .Err(e.clone())
        }
        .Service(id) => Handlers.run(id, mut request, mut reply)
    }
}
```

- [ ] Commit: `add service-backed handler targets`

### Task 5: Lifecycle

**Files:** create `lifecycle.blood`.

**Produces:** private `run_lifecycle(hooks, handler, error_handlers, mut request) -> Reply needs { Handlers }`. `error_handlers` is ordered outermost to innermost.

- [ ] Tests, one per numbered lifecycle rule in the spec, plus:
  - full stage order, with `onSend` transforming the body;
  - early send skips the handler and still runs `onSend`;
  - status 500 returned normally does not reach `onError`;
  - send, then `Err`: the response survives and `lateError` is set;
  - `Err` before send: observers run once, innermost handler first, then outer, then default;
  - `onSend` failure produces one error response without rerunning `onSend`;
  - `onResponse` runs once on normal, early, and error paths.
- [ ] Implement as small stage functions rather than one long function.
- [ ] Commit: `add explicit request lifecycle`

### Task 6: `Fastify` and plugins

**Files:** create `app.blood`, `plugin.blood`.

Registration core, as prototyped:

```blood
let child = child_scope(app, prefix)          // cloned visible state, nothing owned
let outcome = plugin(mut child, options)   // plugin is a closure parameter, not a stored fn
let Fastify { owned, .. } = move child        // bind the other fields to commit too
match move outcome {
    .Ok(_) => {
        // commit fields for register or registerInline, then:
        owned.drain_with { move o => app.owned.push_linear(move o) }
        .Ok(())
    }
    .Err(e) => {
        release_all(move owned)
        .Err(e)
    }
}
```

Keep two ordered close lists per scope: its own hooks, and those already collected from children. On commit, an isolated child's ordered list goes before the parent's collected list; a shared child's own hooks join the parent's own.

- [ ] App tests: each route method; duplicate route; captured parameters; static precedence; route hooks after scope hooks; hooks added later do not affect existing routes; `OnClose` rejected on a route.
- [ ] Plugin tests: nested prefixes; `register` isolation from parent and sibling; `registerInline` exports hooks, decorations, and error handlers and ignores prefix; `requireDecorator` failure; failed registration, including one with a successful nested plugin, leaves the parent unchanged and usable.
- [ ] Not-found tests: longest whole-segment match, `/api` not matching `/apiary`, duplicate prefix rejected, root default.
- [ ] Close tests: child before parent, latest first within a scope, continues after an error, returns the first error, decorations still readable inside close hooks.
- [ ] Registration tests: a plugin with `needs` works through `{ a, o => plugin(mut a, o) }`; a pure plugin works by name; a failed plugin releases its shared masters; shared names stay unique across sibling scopes.
- [ ] Close-order test: `OnClose`, then `OnSharedClose`, then values released.
- [ ] `ready` test: finds a missing ID in a route, a hook, an error handler, and a not-found handler.
- [ ] Commit: `add fastify scopes and plugin registration`

### Task 7: HTTP adapter and loopback

**Files:** create `transport.blood`.

- [ ] Tests: raw bytes round-trip; request and response headers round-trip in order with repeats kept; an invalid response header gives 500; unknown method uses the not-found lifecycle; a `.Service` handler works through loopback.
- [ ] Implement one `priv layer HttpApp(app: view Fastify, ...): http.App needs { Handlers }`, reused by Task 8. Parse request headers from `req.rx` using the `req.head.headers` span. Set outgoing headers with `ClientRequest.with_added_header`, whose failure is `http.InvalidHeader`. Build response headers with `http.HeaderBuf.push`, which returns `false` when rejected, and read them back with `ClientHeaders.entries`.
- [ ] Commit: `add http adapter and loopback transport`

### Task 8: Multi-threaded `listen`

**Files:** create `serve.blood`.

`Application` is a service because Blood will not pass a build function to workers. Per worker, as prototyped:

```blood
let app = worker_app(view)                          // view: SharedView from the primary
let built = Application.build(mut app)
// if built: let fd = http.listen_reuseport_on(addr, port)?
//           defer std.sys.Net.close_quiet(move fd)
//           provide { HttpApp(app, ...) } {
//               http.serve_on(fd, options) { _ => if stop.load(.Acquire) { .Stop } else { .Continue } }?
//           }
// then close the worker app on this thread
```

Run workers with `std.tasks.par_map`, set `tick_ms` so `stop` is noticed, and catch errors inside the worker so that its app is always closed.

- [ ] Tests: a primary build failure or failed `ready` returns before binding; `init` runs once with 4 workers; `OnClose` runs on every app instance and `OnSharedClose` once, last; a worker that fails to build stops the others and returns its error; `stop` drains cleanly.
- [ ] Socket test on an unused port: real requests with 1 and 4 workers, none failed, shared counter equal to requests sent. Keep it to a few seconds. Report throughput but do not assert on it.
- [ ] Commit: `add multi-threaded listen`

### Task 9: Independent plugin packages and migrated tests

**Files:** create `workspace.blood` (`members: [".", "fixtures/*"]`), `fixtures/pg`, `fixtures/auth`, `fixtures/app`, and `fastify_tests.blood`.

Fixture manifests leave out `caps`, because a package cannot grant `blood-fastify` more than its own ceiling. The root/fixture layout was checked with the current code.

- [ ] `fixtures/pg` exports a `Db` service with live and fake layers, a decoration, a plugin, and a `Handlers` layer. `fixtures/auth` attaches a `User` to the request. Neither depends on the other.
- [ ] `fixtures/app` tests: a handler uses the `User`, a `pg` decoration, and `pg.Db` in one request; swapping the fake for the live layer needs no plugin change; leaving out the `pg` layer fails `ready`; the same app serves correctly with 4 workers.
- [ ] Port the behaviors from `git show e490d47:fastify_tests.blood`, keeping the upstream references. List any deleted test that is intentionally not carried over, with the reason, in the commit message.
- [ ] Commit: `prove independent plugins and migrate fastify tests`

### Task 10: Documentation and examples

**Files:** create `README.md`, `docs.md`, `tools/check_docs.py`; rewrite `examples/*.blood` and `examples/README.md`.

- [ ] `README.md`: overview, quickstart, link to `docs.md`.
- [ ] `docs.md`, in this order:
  1. Quickstart, public API, lifecycle, scoping.
  2. **Building a plugin package:** a complete package with a typed key, a decoration of each kind, a `shareable` service with live and fake layers, a `Handlers` layer, and tests.
  3. **Threading model:** what runs per worker, what runs once, and shutdown order.
  4. **Conventions**, **Limitations**, **Measured guidance**, and **Not yet proven**, carried over in full from "Contract for external developers" in the spec. Give every convention a short, correct example and, where useful, the wrong version beside it.
  5. Error codes, each with its likely cause and fix.
  6. Differences from Fastify.
- [ ] Create `tools/check_docs.py` (standard library only). Tested files in `fixtures/` or `examples/` mark regions with `// docs:start NAME` and `// docs:end NAME`. Each `blood` block in `docs.md` and `README.md` is preceded by `<!-- source: PATH#NAME -->` and must equal that region after removing common indentation. The script exits 1, naming the block, on a mismatch, a missing region, or an unmarked `blood` block. Signature listings and deliberately wrong examples use `<!-- source: none (REASON) -->`.
- [ ] Prove the check works: it passes, then fails after a one-character change to a copy of a snippet.
- [ ] Link the contract from the top of `README.md` and state there that Blood is pre-alpha and handlers are synchronous.
- [ ] Check `docs.md` against the spec's contract line by line. Remove an item from "Not yet proven" only with a test that proves it.
- [ ] Examples with inline tests: `routing`, `lifecycle`, `plugins`, `transport`, a new `services` example with a `.Service` handler and a fake layer, and a new `threads` example showing per-worker, shared, and locked decorations. `examples/README.md` links to `../docs.md`.
- [ ] Commit: `document object model and plugin authoring`

### Task 11: Final verification

- [ ] `BLOOD_NO_VERDICT_CACHE=1 blood test`
- [ ] `blood check`
- [ ] `blood lint`
- [ ] `python3 tools/check_docs.py`
- [ ] Run the 1 and 4 worker socket test from Task 8 again.
- [ ] Compare the implementation with every rule in the spec and report exact results, including anything skipped.
