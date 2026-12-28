# Blood-fastify Fastify object model design

Status: Approved
Date: 2026-12-28

## Intent

Refactor `blood-fastify` from flat structs and free functions into a
Fastify-shaped object model that **independent packages can extend**. A plugin
author must be able to publish a package that adds routes, hooks, their own
typed decorations, and handlers that perform I/O, without the framework or
other plugins knowing about it.

Requests are served on several threads. Each worker owns a complete app, and
only explicitly shared data crosses threads. Evidence:
`docs/reports/2026-12-28-multithreaded-decorations-spike.md`.

The framework stays a synchronous, raw-byte HTTP core over `pkg/http`. It is
not a Node compatibility layer.

## Goals

- A `fastify()` factory and `Fastify` methods using Fastify vocabulary.
- Typed decorations supplied by any package, on the app and on each request.
- Handlers and hooks that can use Blood services (`needs`).
- Multi-threaded serving through `listen`, with no lock on the request path
  unless a plugin asks for one.
- Conventions and limits documented for external plugin developers.
- Isolated plugins (`register`) and exporting plugins (`registerInline`, the
  `fastify-plugin` equivalent). Both are all-or-nothing.
- Explicit `Result<_, FastifyError>` failures. Status `>= 500` means nothing.
- Cleanup of decorations enforced by the compiler.
- Keep current route matching: static before parameter, case-sensitive,
  significant trailing slashes, duplicates rejected.

## Non-goals

- Compatibility with the existing free-function API or with JavaScript.
- JSON, schemas, serialization, content-type negotiation, body parsers.
- Async handlers, streaming, TLS, production readiness.
- `decorateReply`, route constraints, versioning, plugin version metadata.

## Language constraints

Blood 0.0.25 is pre-alpha. Each point was checked with a prototype.

- A stored `fn` cannot capture or declare `needs`, and a helper cannot
  `provide { std.sys.Host }` itself. Trait methods cannot declare `needs`.
  **A service operation can be implemented by a layer that has `needs`.**
- Layers of the same service chain, and a trailing `..` forwards omitted
  operations. This lets each package contribute its own handlers.
- A generic function cannot be stored directly. Wrap it:
  `{ r => std.hot.box_drop<T>(r) }`.
- An error returned by a stored `fn` counts as borrowed. Use `match` and
  `.Err(e.clone())` rather than `?` or a direct return. Service operations
  returning owned values are declared `from {}`.
- `?` on an `Option` is rejected in tests.
- `fn` values and `linear` structs are not `Shareable`, so a built app cannot
  be used by, or handed to, another thread. Neither can a build function or
  closure; a `shareable` service operation can be called from every worker.
- Workers reach only services declared `shareable`.
- `std.hot` boxes belong to the thread that made them. `box_new_shared` allows
  one user at a time, so it is unsuitable for request-time lookups. A process
  can hold at most 65,535 boxes.
- A plugin parameter typed `|mut Fastify, O| -> ...` accepts plugins with
  `needs`; one typed `fn(...)` does not. A `Storable` value cannot contain a function.

## Approaches

1. **Typed keys plus handler services (picked).** Data lives in a dynamic
   container read through typed keys. Effects live in Blood services.
2. **Typed app state, `Fastify<S>`.** Checked fully at compile time, but every
   plugin must agree on `S`, so independent plugins cannot add types.
3. **Typed container with stored functions only.** The previous draft. Plugins
   could not perform I/O or share decorations with the app.

## Extension model

A plugin package may export:

| Export | Purpose |
|---|---|
| `fn plugin(mut Fastify, O) -> Result<(), FastifyError>` | registers routes, hooks, decorations; may declare `needs` |
| A type and a `DecoratorKey<T>` function | typed data for other packages |
| A `shareable` service with live and fake layers | effectful API, such as `pg.Db` |
| A layer of `Handlers` | implements its effectful handlers |

Rule of thumb: **data is a decoration, I/O is a service.**

```blood
// package pg
pub shareable service Db { fn query(sql: str) -> Result<str, blood_fastify.FastifyError> from {}; }
pub struct Stats { pub queries: u64 }
pub fn stats_key() -> blood_fastify.DecoratorKey<Stats> {
    blood_fastify.decorator_key("pg/stats")
}
pub layer PgHandlers: blood_fastify.Handlers needs { blood_fastify.Handlers, Db } {
    fn has(id: str) -> bool { id == "pg/health" || blood_fastify.Handlers.has(id) }
    fn run(id: str, mut request: blood_fastify.Request, mut reply: blood_fastify.Reply)
        -> Result<(), blood_fastify.FastifyError> {
        if id == "pg/health" { return reply.send_text(Db.query("select 1")?) }
        blood_fastify.Handlers.run(id, mut request, mut reply)
    }
    ..
}

// application package
layer MyApp: blood_fastify.Application needs { pg.Db } {
    fn build(mut app: blood_fastify.Fastify) -> Result<(), blood_fastify.FastifyError> {
        app.registerInline({ a, o => pg.plugin(mut a, o) }, blood_fastify.NoOptions {})
    }
}
provide {
    std.sys.Host, std.tasks.PoolTasks,
    blood_fastify.Handlers.Empty, pg.PgHandlers, pg.Db.Live, MyApp
} {
    blood_fastify.serve(options)
}
```

Tests swap `pg.Db.Live` for `pg.Db.Fake` without touching the plugin.

## Public API

### Errors

```blood
pub struct FastifyError { pub status: u16, pub code: str, pub message: str }
pub fn fastify_error(status: u16, code: str, message: str) -> FastifyError
```

| Code | Meaning |
|---|---|
| `FST_ERR_DUPLICATED_ROUTE` | method and path already registered |
| `FST_ERR_NOT_FOUND_HANDLER_PRESENT` | second not-found handler for a prefix |
| `FST_ERR_ROUTE_PATH` | route path does not start with `/` |
| `FST_ERR_REP_ALREADY_SENT` | second send |
| `FST_ERR_REP_INVALID` | status outside 200-599, or a header HTTP cannot carry |
| `FST_ERR_DEC_INVALID_NAME` | key name lacks a `package/` prefix |
| `FST_ERR_DEC_ALREADY_PRESENT` | name already visible in this scope |
| `FST_ERR_DEC_MISSING` | no decoration with this name |
| `FST_ERR_DEC_IN_USE` | value is already borrowed |
| `FST_ERR_DEC_TYPE` | wrong type, or handle no longer valid |
| `FST_ERR_DEC_BOX` | box allocation failed |
| `FST_ERR_DEC_KIND` | wrong accessor for how the value was decorated |
| `FST_ERR_DEC_SHARED_MISMATCH` | a worker build asked for a shared key the primary build did not create |
| `FST_ERR_LISTEN` | a worker could not bind or serve, or `serve` could not watch for signals |
| `FST_ERR_HOOK_INVALID` | hook not allowed on a route |
| `FST_ERR_HANDLER_MISSING` | no provided layer serves a service ID |

### Decorations

```blood
pub struct DecoratorKey<T> { priv name: str }
pub fn decorator_key<T>(name: str) -> DecoratorKey<T>

pub fn Fastify.decorate<T: std.Storable>(mut app: Fastify, key: DecoratorKey<T>, move value: T) -> Result<(), FastifyError>
pub fn Fastify.decorateShared<T: std.Storable + std.Portable + std.Shareable>(mut app: Fastify, key: DecoratorKey<T>, init: () -> T) -> Result<(), FastifyError>
pub fn Fastify.decorateLocked<T: std.Storable + std.Portable>(mut app: Fastify, key: DecoratorKey<T>, init: () -> T) -> Result<(), FastifyError>
pub fn Fastify.hasDecorator<T>(app: Fastify, key: DecoratorKey<T>) -> bool
pub fn Fastify.requireDecorator<T>(app: Fastify, key: DecoratorKey<T>) -> Result<(), FastifyError>
pub fn Fastify.server(app: Fastify) -> Server
```

| Registration | Instances | Read with | Use for |
|---|---|---|---|
| `decorate` | one per worker | `with`, `with_mut`, `require` | buffers, local counters, plain settings |
| `decorateShared` | one per process | `with_shared` | configuration, atomics |
| `decorateLocked` | one per process, in a mutex | `with_locked` | shared state that must change and cannot use atomics |

All accessors are `Server` methods taking `(key) { value => ... }` and return
`Result<R, FastifyError>`. `with_mut` and `with_locked` pass a mutable value.
`require` clones a per-worker value.

- `init` runs once, in the primary build. Expensive or one-time work, such as
  reading a file, belongs there and may use services.
- Decorations cannot hold `linear` values, so a connection pool belongs in a
  service layer (corrected after the database pool spike).
- The primary holds each shared value as `std.sync.Shared<T>` (or
  `Shared<Mutex<T>>`) in a cross-thread box. Each worker copies the handle once
  while building, into its own box. Requests never touch the cross-thread box.
- Shared and locked names are unique across the **whole app**, including
  sibling scopes, because workers find them by name.
- The key's owner supplies `T`, so callbacks are fully type-checked. Whether
  the plugin was registered is a runtime check.
- Borrowing a key again inside its own callback returns `FST_ERR_DEC_IN_USE`,
  for every kind. `std.hot.try_box_claim` distinguishes this from a wrong type.
- Names must look like `package/name`.
- A plugin calls `requireDecorator` first to declare a dependency.
- A `Storable` value cannot contain functions. Export package functions, or a
  service, instead.

### Request and Reply

```blood
pub struct InjectOptions { pub method: str, pub path: str, pub headers: Vec<Header>, pub body: Vec<u8> }
pub fn InjectOptions.new(method: str, path: str) -> InjectOptions

pub linear struct Request {
    pub method: str, pub path: str, pub query: str, pub params: Vec<PathParam>
    pub headers: Vec<Header>, pub body: Vec<u8>, pub server: Server
    priv locals: Server, priv owned: Vec<OwnedDecorator>
}
pub fn Request.decorate<T: std.Storable>(mut request: Request, key: DecoratorKey<T>, move value: T) -> Result<(), FastifyError>
// Request.has, with, with_mut and require mirror Server.
// Request.param(name) and Request.header(name) look up one value.

pub struct Reply {
    pub status: u16, pub headers: Vec<Header>, pub body: Vec<u8>
    priv sent: bool, priv late_error: Option<FastifyError>
}
pub fn Reply.code(mut reply: Reply, status: u16)
pub fn Reply.header(mut reply: Reply, name: str, value: str)
pub fn Reply.send_text(mut reply: Reply, text: str) -> Result<(), FastifyError>
pub fn Reply.send_bytes(mut reply: Reply, bytes: Vec<u8>) -> Result<(), FastifyError>
pub fn Reply.is_sent(reply: Reply) -> bool
pub fn Reply.lateError(reply: Reply) -> Option<FastifyError>
```

Only the framework creates a `Request`. It is `linear` because it owns its
request decorations, which the framework releases after `onResponse`. An auth
hook can therefore attach its own `User` type for later hooks and the handler.

### Handlers

```blood
// Blood has no type aliases, so there is one enum per signature. Each has the
// cases Fn(fn(...)) and Service(str).
pub enum RequestTarget    // fn(mut Request, mut Reply) -> Result<(), FastifyError>
pub enum PayloadTarget    // fn(Request, Vec<u8>) -> Result<Vec<u8>, FastifyError>
pub enum ErrorTarget      // fn(FastifyError, mut Request, mut Reply) -> Result<(), FastifyError>
pub enum ErrorObserver    // fn(FastifyError, Request) -> ()
pub enum ResponseObserver // fn(Request, Reply) -> ()
pub enum CloseTarget      // fn(Server) -> Result<(), FastifyError>

pub shareable service Handlers {
    fn has(id: str) -> bool;
    fn run(id: str, mut request: Request, mut reply: Reply) -> Result<(), FastifyError> from {};
    fn transform(id: str, request: Request, payload: Vec<u8>) -> Result<Vec<u8>, FastifyError> from {};
    fn handle_error(id: str, error: FastifyError, mut request: Request, mut reply: Reply) -> Result<(), FastifyError> from {};
    fn observe_error(id: str, error: FastifyError, request: Request);
    fn observe_response(id: str, request: Request, reply: Reply);
    fn close(id: str, server: Server) -> Result<(), FastifyError> from {};
}
pub layer Handlers.Empty: Handlers
```

`.Fn(f)` is for pure handlers. `.Service("pkg/name")` runs through the provided
`Handlers` layers. `Handlers.Empty` ends the chain: `has` is false and fallible
operations return `FST_ERR_HANDLER_MISSING`. IDs use the `package/name` form.
If two layers claim an ID, the one closest to the body wins.

### Routes, hooks, and scoped handlers

```blood
pub struct RouteOptions {
    pub method: str, pub path: str
    pub handler: RequestTarget
    pub hooks: Vec<Hook>
}
pub fn Fastify.route(mut app: Fastify, options: RouteOptions) -> Result<(), FastifyError>
// get, post, put, patch, delete, head, options: (mut app, path, handler: RequestTarget)

pub enum Hook {
    // request hooks: RequestTarget
    OnRequest(..) PreParsing(..) PreValidation(..) Validation(..) PreHandler(..)
    // payload hooks: PayloadTarget
    PreSerialization(..) OnSend(..)
    OnError(ErrorObserver)
    OnResponse(ResponseObserver)
    OnClose(CloseTarget)        // every app instance
    OnSharedClose(CloseTarget)  // once per process
}
pub fn Fastify.addHook(mut app: Fastify, hook: Hook)
pub fn Fastify.setErrorHandler(mut app: Fastify, handler: ErrorTarget)
pub fn Fastify.setNotFoundHandler(mut app: Fastify, handler: RequestTarget) -> Result<(), FastifyError>
```

`OnClose` and `OnSharedClose` in `RouteOptions.hooks` are rejected with `FST_ERR_HOOK_INVALID`.

### Plugins, dispatch, serving, and close

```blood
pub trait PluginOptions { fn prefix(o: Self) -> str { "" } }
pub struct NoOptions {}
pub fn Fastify.register<O: PluginOptions>(mut app: Fastify, plugin: |mut Fastify, O| -> Result<(), FastifyError> from {}, options: O) -> Result<(), FastifyError>
pub fn Fastify.registerInline<O: PluginOptions>(mut app: Fastify, plugin: |mut Fastify, O| -> Result<(), FastifyError> from {}, options: O) -> Result<(), FastifyError>

pub fn Fastify.ready(app: Fastify) -> Result<(), FastifyError> needs { Handlers }
pub fn Fastify.inject(app: Fastify, options: InjectOptions) -> Reply needs { Handlers }
pub fn dispatch_loopback(app: Fastify, options: InjectOptions) -> Reply needs { Handlers }
pub fn Fastify.close(move app: Fastify) -> Result<(), FastifyError> needs { Handlers }

pub shareable service Application {
    fn build(mut app: Fastify) -> Result<(), FastifyError> from {};
}
pub struct ListenOptions { pub addr: u32, pub port: u16, pub workers: u64, pub drain_ms: u64 }
pub fn serve(options: ListenOptions) -> Result<(), FastifyError>
    needs { Application, Handlers, std.tasks.Tasks, std.sys.Net, std.sys.Poll, std.sys.Clock, std.sys.Signals }
pub fn listen(options: ListenOptions, stop: std.sync.Atomic<bool>) -> Result<(), FastifyError>
    needs { Application, Handlers, std.tasks.Tasks, std.sys.Net, std.sys.Poll, std.sys.Clock }
```

A pure plugin can be passed by name. One with `needs` is wrapped:
`app.register({ a, o => pg.plugin(mut a, o) }, options)`.

`fastify()` gives a standalone app for tests and `inject`. It acts as both
primary and worker, so all decoration kinds work on it.

## Lifecycle

```text
onRequest -> preParsing -> preValidation -> validation -> preHandler
          -> handler -> preSerialization -> onSend -> onResponse
```

1. A pre-handler hook that sends skips the remaining pre-handler stages, the
   handler, and `preSerialization`. **`onSend` still runs.**
2. A handler returning `.Ok(())` without sending sends the reply as it stands.
3. **The first send wins**, including status and headers: `code` and `header` do
   nothing afterwards. A later send returns `FST_ERR_REP_ALREADY_SENT` and
   changes nothing. Any `Err` returned after a send, including that one, keeps
   the sent response, skips the error path, and is recorded in
   `reply.lateError()` for `onResponse`.
4. An `Err` before any send runs the `onError` observers with the original error,
   then the error handlers, innermost scope first. A later `preSerialization` or
   `onSend` failure (rule 6) is a new error, so the observers run for it too.
5. An error handler that succeeds supplies the response. One that returns `Err`
   passes its error to the next outer handler. The built-in default is last and
   sends `error.status` and `error.message`. Each handler starts from a fresh
   reply.
6. `preSerialization` and `onSend` each run at most once per request. An `Err`
   from either discards the response and enters step 4. An `onSend` failure's
   replacement skips `onSend`, so failures cannot loop.
7. `onResponse` runs exactly once and cannot change the reply.

## Scopes and ownership

- `Fastify` and `OwnedDecorator` are `linear`: forgetting `close`, copying, or
  closing twice is a compile error.
- A scope holds its prefix, hooks, error-handler chain, decoration lookups,
  routes, not-found entries, close hooks, and owned decorations.
- Registration builds a child from the parent's visible state with nothing
  owned, then runs the plugin.
  - **Failure:** release the child's decorations; the parent is unchanged.
  - **`register` success:** the parent gains routes, not-found entries, close
    hooks, and ownership. Hooks, decorations, and error handlers stay private.
  - **`registerInline` success:** as above, and the parent also takes the
    child's hooks, decoration lookups, and error handlers. The plugin's prefix
    is ignored, as with `fastify-plugin`.
- A route captures its scope's hooks, decorations, and error handlers when it
  is registered.
- A not-found handler applies to its prefix and is chosen by longest match on
  whole segments: `/api` matches `/api/x`, not `/apiary`. A second handler for
  the same prefix is rejected, including from a child without a prefix.
  Unmatched requests otherwise use the root scope's hooks and the default 404.
- `close` runs child-scope hooks before their parent's, and the latest
  registered first within a scope. Each hook sees its scope's final decorations.
  It continues past errors, releases decorations last, and returns the first error.
- `ready` checks that a layer serves every `.Service` ID used by routes, hooks,
  and handlers.

## Threading

`listen` does the following:

1. Build the **primary** app with `Application.build`. This runs every shared
   `init`. Check it with `ready`. Any error stops startup before binding.
2. Start `workers` tasks (`0` means `Tasks.width()`), one fork each: `par_map`
   would run only `width` of them. More than `Tasks.carrier_limit()` allows is an
   error before building. Each builds its own app
   from the same `build`, opens a listener (`SO_REUSEPORT` when there are several
   workers, exclusive when there is one), and calls `http.serve_on`.
3. Run until `stop` is true. If a worker fails to build, bind, or serve, set
   `stop` so the others drain, and return the first error.
4. Each worker runs its `OnClose` hooks and closes its app on its own thread.
5. After every worker has finished, the primary runs its `OnClose` hooks, then
   `OnSharedClose` hooks, and releases the shared values.

`serve` wraps `listen` for programs that stop on Ctrl-C or SIGTERM. It opens the
signal watcher before starting workers, so they inherit it, and sets `stop` when a
signal arrives.

`http.serve_sharded_until` is not used: its handler trait cannot declare
`needs`.

Plugin code therefore runs `workers + 1` times and must register the same
things each time. A shared key the primary did not create fails that worker
with `FST_ERR_DEC_SHARED_MISMATCH`.

## Transport

`dispatch_loopback` and `listen` use the same `http.App` layer, which borrows
the app (`app: view Fastify`) and needs `Handlers`. It preserves raw bodies and
carries headers both ways, which the current adapter drops. `request.headers`
is parsed from the `head.headers` span of the `http.Request` receive buffer, in
order and with repeats kept. `send_text` adds a `text/plain; charset=utf-8` content
type when none is set.

A reply that HTTP cannot carry (a status outside 200-599, or a header that
`http.HeaderBuf` rejects) is an `FST_ERR_REP_INVALID` error found in the lifecycle,
so `inject` and hooks see what the client gets. It enters step 4 even if the reply
was sent. `pkg/http` answers unknown methods with 501 before the app sees them, and
`dispatch_loopback` does the same. Known methods without a route use the not-found
lifecycle.

## Differences from Fastify

| Topic | Fastify | Here | Reason |
|---|---|---|---|
| Hooks added after a route | apply to it | do not | routes are snapshots; add hooks first |
| `preSerialization` | skipped for strings and buffers | always runs | bodies are always bytes |
| `validation` hook | none | exists | kept from the MVP; there are no schemas |
| Function decorations | supported | use functions or services | `Storable` limit |
| Instance access | `this` | `request.server` | no captured context |
| Effects in handlers | anywhere | through `Handlers` layers | Blood effect rules |
| Second send | logged | returned and recorded | no built-in logger |

## Contract for external developers

`docs.md` must contain this section in full, with a runnable example for each
convention. It is part of the public interface.

### Conventions

1. **Data is a decoration, I/O is a service.**
2. **Expect your plugin function to run once per worker, plus once at startup.**
   Register the same things every time. Do not base registration on time,
   randomness, or a counter.
3. **Put one-time work inside `decorateShared` or `decorateLocked`.** Code
   elsewhere in the plugin repeats for every worker.
4. **Choose the narrowest decoration:** `decorate`, then `decorateShared` with
   atomics, then `decorateLocked`.
5. **Export typed key functions**, such as `stats_key()`. Do not make users
   repeat the name string.
6. **Prefix decoration names and handler IDs with your package name:**
   `pg/stats`, `pg/health`.
7. **Declare services `pub shareable service`**, with owned results marked
   `from {}`. Ship a live and a fake layer.
8. **In your `Handlers` layer, forward what you do not own:** `has` and `run`
   call the outer `Handlers`, and `..` forwards the other operations.
9. **Call `requireDecorator` first** for decorations your plugin depends on.
10. **Say in your README** which layers users must provide, which keys you
    export, and whether to use `register` or `registerInline`.
11. **Release per-worker resources in `OnClose` and shared ones in
    `OnSharedClose`.**

### Limitations

| Limitation | What to do |
|---|---|
| Handlers are synchronous. A slow one blocks every other connection on its worker. | Keep handlers short and set timeouts on I/O. Raising `workers` makes this rarer but does not remove it: connections can still land on a busy worker. |
| `pkg/pg` has no timeout for a query once connected. A frozen database holds the worker until it answers. | Set `statement_timeout` for slow queries, and add a read deadline for a server that stops answering. See "Connection pools" in `docs.md`. |
| A trap in a handler, such as an out-of-range index, ends the whole process with status 101. | Use operations that return errors for request data, and run the server under a supervisor that restarts it. |
| Shared values must be `Portable` and `Shareable`; locked values must be `Portable`. | The compiler checks this. Use atomics or `decorateLocked` for changing state. |
| A mutex used by every request gets slower as threads are added. | Use atomics, or per-worker values combined later. Never do I/O in `with_locked`. |
| Per-worker values differ between workers. | Never use `decorate` for sessions, rate limits, or caches that must agree. |
| A key cannot be borrowed again inside its own callback. | Copy out what you need first. |
| Stored handlers cannot use services or capture variables. | Use `.Service("package/name")`. |
| Decorations cannot contain functions. | Export a package function or a service. |
| A missing plugin layer is not a compile error. | Call `ready` in a test. `listen` calls it at startup. |
| Hooks and decorations added after a route do not affect it. | Register plugins and hooks before routes. |
| Live decorations share a limit of 65,535 boxes per process, including per-request ones. | Avoid many small request decorations; use one struct. |
| Connections are spread by the operating system, not by load. | Do not assume equal traffic per worker. |

### Measured guidance

On an 8-core, 16-thread Ryzen 7 5700G, lookups took about 35 to 50 ns.
Per-worker and shared reads grew about 8 times from 1 to 16 threads, and a
shared atomic counter about 2.7 times. A mutex with no other work fell to a
tenth. Quote these as prototype measurements, not framework benchmarks.

### Not yet proven

State these in `docs.md` until tested: a real database pool, long-running
load, uneven connection distribution, and a worker trapping.

## Verification

- `BLOOD_NO_VERDICT_CACHE=1 blood test`, `blood check`, `blood lint`.
- A workspace test in which separate plugin packages supply their own types,
  services, and handlers.
- Threaded tests: `init` runs once, shared counts are exact, per-worker values
  stay separate, and one failing worker stops the rest.
- A short socket load test with 1 and 4 workers and no failed requests.
- A check that `docs.md` covers every convention and limitation above.
- `python3 tools/check_docs.py`: every Blood snippet in `docs.md` and `README.md`
  matches a marked region of a tested source file.
