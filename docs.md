# blood-fastify guide

Blood and this framework are pre-alpha. Every Blood snippet here is copied from a
tested file, except signature lists and examples marked wrong.

- [Quickstart](#quickstart)
- [Public API](#public-api)
- [Lifecycle](#lifecycle)
- [Scoping](#scoping)
- [Building a plugin package](#building-a-plugin-package)
- [Threading model](#threading-model): [blocking threads](#blocking-threads)
- [Contract for external developers](#contract-for-external-developers):
  [conventions](#conventions), [limitations](#limitations),
  [measured guidance](#measured-guidance), [not yet proven](#not-yet-proven)
- [Error codes](#error-codes)
- [Differences from Fastify](#differences-from-fastify)

## Quickstart

A handler reads the request and fills in the reply. An `Application` layer
registers the routes.

<!-- source: examples/quickstart/main.blood#quickstart -->
```blood
priv fn hello(mut request: blood_fastify.Request, mut reply: blood_fastify.Reply) -> Result<(), blood_fastify.FastifyError> {
    let name = request.param("name") ?? "world"
    reply.send_text("hello $name")
}

/// `serve` builds the app once per worker, so building lives in a layer.
pub layer Hello: blood_fastify.Application {
    fn build(mut app: blood_fastify.Fastify) -> Result<(), blood_fastify.FastifyError> {
        app.get("/", .Fn(hello))?
        app.get("/hello/{name}", .Fn(hello))
    }
}
```

`inject` runs a request in memory, so most tests need no server:

<!-- source: examples/quickstart/main.blood#inject -->
```blood
test "hello answers by name" {
    provide { blood_fastify.Handlers.Empty, Hello } {
        let app = blood_fastify.fastify()
        assert blood_fastify.Application.build(mut app).is_ok()
        let reply = app.inject(blood_fastify.InjectOptions.new("GET", "/hello/ada"))
        assert reply.status == 200
        assert reply.body == std.bytes.of_str("hello ada")
        assert blood_fastify.Fastify.close(move app).is_ok()
    }
}
```

`serve` runs the same application on several threads until Ctrl-C or SIGTERM, then
finishes open connections and closes:

<!-- source: examples/quickstart/main.blood#main -->
```blood
pub fn main() -> u8 {
    provide { std.sys.Host, std.tasks.PoolTasks, blood_fastify.Handlers.Empty, Hello } {
        match blood_fastify.serve(blood_fastify.ListenOptions { port: 3000u16 }) {
            .Ok(_) => 0
            .Err(error) => {
                std.sys.Stdio.eprintln("${error.code}: ${error.message}")
                1
            }
        }
    }
}
```

To decide yourself when the server stops, call `listen(options, stop)` and set
`stop` to true. `serve` is `listen` plus the signal handling.

It is `blood_fastify.serve(options)`, not a method on an app: an app belongs to one
thread, so each worker, or [blocking thread](#blocking-threads), builds its own
from the `Application` layer.

## Public API

### App

<!-- source: none (signature list) -->
```blood
pub fn fastify() -> Fastify
pub fn Fastify.get(mut app: Fastify, path: str, handler: RequestTarget) -> Result<(), FastifyError>
// post, put, patch, delete, head and options are the same.
pub fn Fastify.route(mut app: Fastify, options: RouteOptions) -> Result<(), FastifyError>
pub fn Fastify.addHook(mut app: Fastify, hook: Hook)
pub fn Fastify.setErrorHandler(mut app: Fastify, handler: ErrorTarget)
pub fn Fastify.setNotFoundHandler(mut app: Fastify, handler: RequestTarget) -> Result<(), FastifyError>
pub fn Fastify.register(mut app: Fastify, plugin, options) -> Result<(), FastifyError>
pub fn Fastify.registerInline(mut app: Fastify, plugin, options) -> Result<(), FastifyError>
pub fn Fastify.server(app: Fastify) -> Server
pub fn Fastify.ready(app: Fastify) -> Result<(), FastifyError>
pub fn Fastify.inject(app: Fastify, options: InjectOptions) -> Reply
pub fn Fastify.close(move app: Fastify) -> Result<(), FastifyError>
pub fn dispatch_loopback(app: Fastify, options: InjectOptions) -> Reply
pub fn serve(options: ListenOptions) -> Result<(), FastifyError>
pub fn listen(options: ListenOptions, stop: std.sync.Atomic<bool>) -> Result<(), FastifyError>
```

`Fastify` is a `linear` value: the compiler makes you close every app exactly
once, on every path. That is also why tests here use `assert x.is_ok()` rather
than `x?` while an app is open.

- `ready` checks that every `.Service` handler has a provided layer.
- `inject` calls the router directly. `dispatch_loopback` also goes through the
  HTTP adapter that `listen` uses, still in memory:

<!-- source: examples/routing/main.blood#loopback -->
```blood
let options = blood_fastify.InjectOptions.new("POST", "/echo")
options.body = [0u8, 255u8, 128u8]
let reply = blood_fastify.dispatch_loopback(app, options)
assert reply.status == 201
assert reply.body == [0u8, 255u8, 128u8]
```

### Routes

<!-- source: examples/routing/main.blood#routes -->
```blood
app.get("/users/{id}", .Fn(show_user))?
app.get("/users/me", .Fn(show_me))?
app.post("/echo", .Fn(echo))?
app.setNotFoundHandler(.Fn(missing))
```

`{name}` matches one whole path segment. A static segment beats a parameter, in
either order of registration. Matching is case-sensitive and a trailing slash
matters. Registering the same method and path twice is an error, even with
different parameter names. Every path starts with `/`; inside a plugin, an empty
path means the prefix itself.

A not-found handler covers its scope's prefix, on whole segments: `/api` covers
`/api/x`, not `/apiary`. The longest prefix wins.

### Request and reply

| Request | |
|---|---|
| `method`, `path` | `path` excludes the query string |
| `body` | the parsed body, a `std.json.Value`: see [JSON](#json) |
| `body_as<T>()` | the parsed body as your own type |
| `raw_body` | the bytes that were sent |
| `query` | raw text after `?`, not decoded |
| `param(name)` | a path parameter, not decoded |
| `headers`, `header(name)` | in order with repeats; the lookup ignores case |
| `server` | the decorations visible to this route |
| `decorate`, `has`, `with`, `with_mut`, `require` | values that belong to this request |

| Reply | |
|---|---|
| `code(status)`, `header(name, value)` | set the status, add a header |
| `send(value)` | finish the reply with JSON, as `application/json; charset=utf-8` unless a `content-type` is set |
| `send_text(text)` | finish the reply, as `text/plain; charset=utf-8` unless a `content-type` is set |
| `send_bytes(bytes)` | finish the reply; without a `content-type`, clients get `application/octet-stream` |
| `is_sent()`, `lateError()` | inspect it |

A handler that returns `.Ok(())` without sending answers with the reply as it
stands. That is how to send an empty 204.

Set the status and headers **before** sending: `code` and `header` do nothing
afterwards. Use these methods and not the reply's fields, which have no such guard.

The status must be 200 to 599. The HTTP layer sets `content-length`, `connection`,
`transfer-encoding`, `trailer`, and `upgrade` itself, so a handler cannot. A reply
that breaks these rules, or has a malformed header, becomes an
`FST_ERR_REP_INVALID` error and goes to your error handler. Take care when copying
headers from another response.

### JSON

<!-- source: examples/json/main.blood#json -->
```blood
@derive(std.Json)
pub struct NewUser { pub name: str, pub age: u8 = 18 }

@derive(std.Json)
pub struct User { pub id: u64, pub name: str }

priv fn create_user(mut request: blood_fastify.Request, mut reply: blood_fastify.Reply) -> Result<(), blood_fastify.FastifyError> {
    // A wrong shape is a 400, sent by the error handler.
    let user = request.body_as<NewUser>()?
    reply.code(201)
    reply.send(User { id: 1, name: user.name })
}
```

In a test, `payload` sends JSON and `Reply.json` reads it:

<!-- source: examples/json/main.blood#json-inject -->
```blood
let options = blood_fastify.InjectOptions.new("POST", "/users")
options.payload(NewUser { name: "ada", age: 36 })
let reply = app.inject(options)
assert reply.status == 201
assert reply.json<User>() is .Ok(user) && user.name == "ada"
```

The body is parsed after the `PreParsing` hooks and before the `PreValidation`
hooks, so a malformed body never reaches your handler. This also happens on
unmatched routes.

| Request | `body` |
|---|---|
| `application/json` | the value; empty or malformed text is a 400 |
| `text/plain` | a `Str` |
| another content type, or none | `Null`; read `raw_body` |
| any `GET`, `HEAD`, or `TRACE` | `Null` |

`body_as` fails with a 400 if the shape is wrong, and with a 415 if there is a
body but its content type is missing or not parsed. It converts `body` each time, so call it once.
Fields with a default or an `Option` type may be missing, and unknown keys are
skipped. See `blood show --docs std.Json` for the rules and for renaming keys.

**Upgrading from a version without JSON:** `request.body` used to be the bytes, which
are now `request.raw_body`. Default error and not-found replies used to be plain
text and are now JSON, which the compiler cannot point out to you.

`send("hi")` sends the JSON string `"hi"`, with its quotes. Use `send_text` for
plain text.

### Decorations

<!-- source: examples/threads/main.blood#kinds -->
```blood
@derive(Copy)
priv struct Seen { pub requests: u64 }
priv fn seen_key() -> blood_fastify.DecoratorKey<Seen> { blood_fastify.decorator_key("threads/seen") }

priv struct Total { pub requests: std.sync.Atomic<u64> }
priv fn total_key() -> blood_fastify.DecoratorKey<Total> { blood_fastify.decorator_key("threads/total") }

priv struct Visitors { pub names: Vec<str> }
priv fn visitors_key() -> blood_fastify.DecoratorKey<Visitors> { blood_fastify.decorator_key("threads/visitors") }

priv fn visit(mut request: blood_fastify.Request, mut reply: blood_fastify.Reply) -> Result<(), blood_fastify.FastifyError> {
    // This worker only.
    request.server.with_mut(seen_key()) { seen => seen.requests += 1 }?
    // Every worker, no lock.
    request.server.with_shared(total_key()) { total => let _ = total.requests.fetch_add(1u64, .Relaxed) }?
    // Every worker, one at a time. Keep this short.
    let name = request.param("name") ?? "?"
    request.server.with_locked(visitors_key()) { visitors => visitors.names.push(name.clone()) }?
    reply.send_text("welcome")
}

priv fn count_visits(mut app: blood_fastify.Fastify) -> Result<(), blood_fastify.FastifyError> {
    app.decorate(seen_key(), Seen { requests: 0 })?
    app.decorateShared(total_key()) { => Total { requests: std.sync.Atomic.new(0u64) } }?
    app.decorateLocked(visitors_key()) { => Visitors { names: [] } }?
    app.get("/visit/{name}", .Fn(visit))
}
```

| Register with | Copies | Read with | Use for |
|---|---|---|---|
| `decorate` | one per worker or [blocking thread](#blocking-threads) | `with`, `with_mut`, `require` | buffers, local counters, plain settings |
| `decorateShared` | one per process | `with_shared` | configuration, atomics |
| `decorateLocked` | one per process, in a mutex | `with_locked` | shared state that must change and cannot use atomics |

A callback borrows the value; `require` returns a clone. The key carries the
type, so callbacks are fully checked by the compiler. Whether the decoration was
registered is checked when the code runs.

If the result type of a callback cannot be inferred, annotate it:
`let n: u64 = server.with(key) { v => v.n }?`.

Decorations cannot hold `linear` values, such as `pg.Conn`. Keep connections in a
service layer: see [Connection pools](#connection-pools).

## Lifecycle

```text
onRequest -> preParsing -> (body is parsed) -> preValidation -> validation
          -> preHandler -> handler -> preSerialization -> onSend -> onResponse
```

<!-- source: examples/lifecycle/main.blood#hooks -->
```blood
priv fn require_token(mut request: blood_fastify.Request, mut reply: blood_fastify.Reply) -> Result<(), blood_fastify.FastifyError> {
    if request.header("authorization").is_some() {
        return .Ok(())
    }
    // Sending here skips the handler. `OnSend` hooks still run.
    reply.code(401)
    reply.send_text("token required")
}

priv fn add_newline(request: blood_fastify.Request, payload: Vec<u8>) -> Result<Vec<u8>, blood_fastify.FastifyError> {
    let result = payload.clone()
    result.push('\n')
    .Ok(result)
}

priv fn sell(mut request: blood_fastify.Request, mut reply: blood_fastify.Reply) -> Result<(), blood_fastify.FastifyError> {
    .Err(blood_fastify.fastify_error(409, "SHOP_SOLD_OUT", "sold out"))
}

priv fn explain(error: blood_fastify.FastifyError, mut request: blood_fastify.Request, mut reply: blood_fastify.Reply) -> Result<(), blood_fastify.FastifyError> {
    reply.code(error.status)
    reply.send_text("${error.code}: ${error.message}")
}

priv fn shop(mut app: blood_fastify.Fastify) -> Result<(), blood_fastify.FastifyError> {
    // Hooks and error handlers first: a route keeps what it saw when it was added.
    app.addHook(.OnRequest(.Fn(require_token)))
    app.addHook(.OnSend(.Fn(add_newline)))
    app.setErrorHandler(.Fn(explain))
    app.post("/buy", .Fn(sell))
}
```

1. A hook before the handler can send. The remaining stages and the handler are
   skipped, but **`OnSend` still runs**.
2. **The first send wins**, including its status and headers. A second send returns
   `FST_ERR_REP_ALREADY_SENT` and changes nothing. An error after a send keeps the sent response and is
   available to `OnResponse` as `reply.lateError()`.
3. An `Err` before a send goes to the `OnError` observers, then to the error
   handlers, innermost scope first. A handler that returns `Err` passes that
   error outward. The built-in handler comes last.
4. Each error handler starts with a fresh reply, so headers set before the
   failure are gone.
5. `PreSerialization` and `OnSend` each run at most once. If `OnSend` fails, its
   error response is not passed to `OnSend` again.
6. `OnResponse` runs exactly once and cannot change the reply.

`OnError` hooks can be called twice for one request, when `PreSerialization` or
`OnSend` fails after an earlier error was handled.

The built-in handler answers with JSON, as Fastify does:

```json
{"statusCode":409,"code":"SHOP_SOLD_OUT","error":"Conflict","message":"sold out"}
```

**It sends `error.message` to the client.** Set your own
error handler if messages may contain internal details.

## Scoping

| | `register` | `registerInline` |
|---|---|---|
| Routes and not-found handlers | added | added |
| Hooks, decorations, error handlers | private to the plugin | also apply to the caller |
| `prefix` from the options | applied | ignored |

<!-- source: examples/plugins/main.blood#scoping -->
```blood
@derive(Copy)
priv struct Limits { pub max_items: u64 }
priv fn limits_key() -> blood_fastify.DecoratorKey<Limits> { blood_fastify.decorator_key("plugins/limits") }

@derive(Copy)
priv struct ShopOptions { pub max_items: u64 }
impl blood_fastify.PluginOptions for ShopOptions {
    fn prefix(o: ShopOptions) -> str { "/shop" }
}

priv fn limits_plugin(mut app: blood_fastify.Fastify, options: ShopOptions) -> Result<(), blood_fastify.FastifyError> {
    app.decorate(limits_key(), Limits { max_items: options.max_items })
}

priv fn show_limit(mut request: blood_fastify.Request, mut reply: blood_fastify.Reply) -> Result<(), blood_fastify.FastifyError> {
    let limits = request.server.require(limits_key())?
    reply.send_text("max ${limits.max_items}")
}

priv fn shop_plugin(mut app: blood_fastify.Fastify, options: ShopOptions) -> Result<(), blood_fastify.FastifyError> {
    app.requireDecorator(limits_key())?
    app.get("/limit", .Fn(show_limit))
}
```

<!-- source: examples/plugins/main.blood#register -->
```blood
// Private: the decoration disappears with the plugin's scope.
assert app.register(limits_plugin, options).is_ok()
assert !app.hasDecorator(limits_key())
assert app.register(shop_plugin, options).is_err()
// Inline: later plugins can use it.
assert app.registerInline(limits_plugin, options).is_ok()
assert app.register(shop_plugin, options).is_ok()
assert text_of(app, "GET", "/shop/limit") == "200 max 3"
```

`registerInline` is the equivalent of the `fastify-plugin` package. If a plugin
returns `Err`, everything it did is undone, including plugins it registered
itself.

**Order matters.** A route keeps the hooks, decorations, and error handlers that
exist when it is added. Register plugins and hooks first, then routes.

## Building a plugin package

A plugin package can export four things:

| Export | For |
|---|---|
| a plugin function | registering routes, hooks, and decorations |
| types and typed keys | data that other packages read |
| a service, with live and fake layers | I/O that other packages' handlers can use |
| a layer of `Handlers` | the package's own handlers that use services |

This section builds `pg`, a stand-in for a database plugin. Its full source is in
[`fixtures/pg`](fixtures/pg).

**1. The manifest.** Replace the path with your source for `blood_fastify`:

```text
Package {
    name: "fixture-pg"
    deps: [
        Dep { name: "blood_fastify", source: .Path { path: "../.." }, caps: [.Clock, .Fs, .Net, .Process, .Random, .Scheduler, .Stdio] }
    ]
}
```

For a downloaded `blood_fastify`, the application also needs `grants` for the
HTTP packages below it: see [Install](README.md#install).

If others will download your plugin, don't put a hyphen in its name. Blood only
fetches packages named in lower-case words, such as `pg` or `my_plugin`.

**2. A service for the I/O.** Handlers in any package can use `pg.Db`, and tests
can swap in the fake:

<!-- source: fixtures/pg/pg.blood#service -->
```blood
/// What this package offers to other packages' handlers.
pub shareable service Db {
    fn query(sql: str) -> Result<str, blood_fastify.FastifyError> from {};
}

pub layer Db.Live: Db needs { std.sys.Clock } {
    fn query(sql: str) -> Result<str, blood_fastify.FastifyError> { .Ok("live@${std.sys.Clock.now()}:$sql") }
}

/// For tests: answers without a database, and fails on "bad".
pub layer Db.Fake: Db {
    fn query(sql: str) -> Result<str, blood_fastify.FastifyError> {
        if sql == "bad" {
            return .Err(blood_fastify.fastify_error(502, "PG_QUERY", "query failed: $sql"))
        }
        .Ok("fake:$sql")
    }
}
```

**3. Typed keys for the data**, one per kind of decoration:

<!-- source: fixtures/pg/pg.blood#keys -->
```blood
/// Per worker: cheap to change, but every worker has its own count.
@derive(Copy)
pub struct Stats { pub queries: u64 }
pub fn stats_key() -> blood_fastify.DecoratorKey<Stats> { blood_fastify.decorator_key("pg/stats") }

/// Shared by the whole process, without a lock.
pub struct Totals { pub queries: std.sync.Atomic<u64> }
pub fn totals_key() -> blood_fastify.DecoratorKey<Totals> { blood_fastify.decorator_key("pg/totals") }

/// Shared by the whole process, behind a mutex.
pub struct Recent { pub statements: Vec<str> }
pub fn recent_key() -> blood_fastify.DecoratorKey<Recent> { blood_fastify.decorator_key("pg/recent") }
```

**4. The plugin function**, with its options:

<!-- source: fixtures/pg/pg.blood#plugin -->
```blood
@derive(Copy)
pub struct Options { pub keep_recent: bool }
impl blood_fastify.PluginOptions for Options {}

pub fn plugin(mut app: blood_fastify.Fastify, options: Options) -> Result<(), blood_fastify.FastifyError> {
    app.decorate(stats_key(), Stats { queries: 0 })?
    // These two run once per process, however many workers there are.
    app.decorateShared(totals_key()) { => Totals { queries: std.sync.Atomic.new(0u64) } }?
    if options.keep_recent {
        app.decorateLocked(recent_key()) { => Recent { statements: [] } }?
    }
    app.get("/pg/health", .Service("pg/health"))
}
```

**5. A helper that other packages can call.** Stored handlers cannot use
services, but ordinary functions can:

<!-- source: fixtures/pg/pg.blood#helper -->
```blood
/// Run a query and count it. Handlers in any package can call this.
pub fn run_query(server: blood_fastify.Server, sql: str) -> Result<str, blood_fastify.FastifyError> needs { Db } {
    let rows = Db.query(sql)?
    server.with_mut(stats_key()) { stats => stats.queries += 1 }?
    server.with_shared(totals_key()) { totals => let _ = totals.queries.fetch_add(1u64, .Relaxed) }?
    if server.has(recent_key()) {
        server.with_locked(recent_key()) { recent => recent.statements.push(sql.clone()) }?
    }
    .Ok(rows)
}
```

**6. The `Handlers` layer.** It serves the IDs used in `.Service(...)` and passes
everything else on:

<!-- source: fixtures/pg/pg.blood#handlers -->
```blood
pub layer PgHandlers: blood_fastify.Handlers needs { blood_fastify.Handlers, Db } {
    fn has(id: str) -> bool { id == "pg/health" || blood_fastify.Handlers.has(id) }
    fn run(id: str, mut request: blood_fastify.Request, mut reply: blood_fastify.Reply) -> Result<(), blood_fastify.FastifyError> {
        if id == "pg/health" {
            let rows = run_query(request.server, "select 1")?
            return reply.send_text(rows)
        }
        blood_fastify.Handlers.run(id, mut request, mut reply)
    }
    // Forward every operation this layer does not implement.
    ..
}
```

**7. A test**, using the fake:

<!-- source: fixtures/pg/pg_tests.blood#tests -->
```blood
test "health runs a query through the fake database" {
    provide { blood_fastify.Handlers.Empty, Db.Fake, PgHandlers } {
        let app = blood_fastify.fastify()
        assert app.registerInline(plugin, Options { keep_recent: true }).is_ok()
        assert app.ready().is_ok()
        let reply = app.inject(blood_fastify.InjectOptions.new("GET", "/pg/health"))
        assert reply.status == 200
        assert reply.body == std.bytes.of_str("fake:select 1")
        assert blood_fastify.Fastify.close(move app).is_ok()
    }
}
```

A second package can attach its own type to each request:

<!-- source: fixtures/auth/auth.blood#auth -->
```blood
pub struct User { pub name: str }
pub fn user_key() -> blood_fastify.DecoratorKey<User> { blood_fastify.decorator_key("auth/user") }

/// Attach the user to the request, or answer 401. Later hooks and the handler
/// read it with `request.with(auth.user_key())`.
priv fn authenticate(mut request: blood_fastify.Request, mut reply: blood_fastify.Reply) -> Result<(), blood_fastify.FastifyError> {
    match request.header("x-user") {
        .Some(name) => request.decorate(user_key(), User { name: name.clone() })
        .None => {
            reply.code(401)
            reply.send_text("who are you?")
        }
    }
}

/// Use `registerInline`, before the routes that need a user.
pub fn plugin(mut app: blood_fastify.Fastify, options: blood_fastify.NoOptions) -> Result<(), blood_fastify.FastifyError> {
    app.addHook(.OnRequest(.Fn(authenticate)))
    .Ok(())
}
```

An application then combines them. `pg` and `auth` know nothing of each other:

<!-- source: fixtures/app/app.blood#app -->
```blood
/// One handler that uses two packages that do not know about each other.
priv fn users(mut request: blood_fastify.Request, mut reply: blood_fastify.Reply) -> Result<(), blood_fastify.FastifyError> needs { pg.Db } {
    let name: str = request.with(auth.user_key()) { user => user.name.clone() }?
    let rows = pg.run_query(request.server, "users")?
    reply.send_text("$name $rows")
}

pub layer AppHandlers: blood_fastify.Handlers needs { blood_fastify.Handlers, pg.Db } {
    fn has(id: str) -> bool { id == "app/users" || blood_fastify.Handlers.has(id) }
    fn run(id: str, mut request: blood_fastify.Request, mut reply: blood_fastify.Reply) -> Result<(), blood_fastify.FastifyError> {
        if id == "app/users" { return users(mut request, mut reply) }
        blood_fastify.Handlers.run(id, mut request, mut reply)
    }
    ..
}

pub fn build(mut app: blood_fastify.Fastify) -> Result<(), blood_fastify.FastifyError> {
    app.registerInline(pg.plugin, pg.Options { keep_recent: false })?
    app.registerInline(auth.plugin, blood_fastify.NoOptions {})?
    app.get("/users", .Service("app/users"))
}

pub layer App: blood_fastify.Application {
    fn build(mut app: blood_fastify.Fastify) -> Result<(), blood_fastify.FastifyError> { build(mut app) }
}
```

The application provides every plugin's layers, inner ones last:
`provide { std.sys.Host, std.tasks.PoolTasks, blood_fastify.Handlers.Empty, pg.Db.Live, pg.PgHandlers, AppHandlers, App }`.

A plugin function can use services too, for example to read a file. Wrap it when
registering: `app.registerInline({ a, o => pg.plugin(mut a, o) }, options)`.

### Connection pools

A connection pool belongs in the plugin's service layer, not in a decoration. The
compiler refuses to store a `pkg/pg` connection, or a pool of them, in any
decoration. One layer serves all threads, so the pool is shared.

- **Hold the connections in a `std.sync.Channel`.** Take one with `recv_timeout`,
  send it back after the query, and answer 503 when the wait runs out. Close them
  all in a layer `defer`.
- **Size it to `blocking` at most, or to `workers` when `blocking` is 0.** Each of
  those threads runs one handler at a time, so with one connection per handler,
  extra connections are never used.
- **Replace broken connections.** `check_idle` before use catches those that
  closed while idle. A query can still fail if its connection drops during it.
- **Limit every wait.** `statement_timeout` stops slow queries. It cannot help
  when the server stops answering, which needs a read deadline.

The [spike report](docs/reports/2026-12-28-slow-handlers-and-database-pool-spike.md)
has a prototype pool and read deadline for `pkg/pg`, with measurements. They are
not part of this package.

## Threading model

`listen` runs these steps. `serve` does the same, and sets `stop` on Ctrl-C or
SIGTERM:

1. Build the **primary** app with `Application.build`, which runs every
   `decorateShared` and `decorateLocked` initializer. Then check `ready`. An error
   here is returned before any port is opened.
2. Start the workers, one per CPU by default. Asking for more than the CPU count
   works, up to the [largest size](#blocking-threads); beyond it `listen` returns an
   error. Each builds **its own app** from the same `build`, reusing the primary's
   shared values, and serves connections.
   With [`blocking`](#blocking-threads), the blocking threads build the apps instead.
3. Run until `stop` is true. If a worker fails, the others stop too and `listen`
   returns the first error.
4. Each worker finishes its open connections, runs its `OnClose` hooks, and closes
   its app. With `blocking`, each blocking thread does the last two.
5. After every worker and blocking thread has finished, the primary runs its
   `OnClose` hooks, then the `OnSharedClose` hooks, and releases the shared values.

| Runs once per process | Runs once per worker or blocking thread, plus once for the primary |
|---|---|
| shared and locked initializers | `Application.build` and every plugin function |
| `OnSharedClose` hooks | `OnClose` hooks |

Within a scope the latest close hook runs first, and plugins close before the
scope that registered them. All close hooks run even if one fails.

With one worker, `listen` takes the port exclusively. With several, they share it
through `SO_REUSEPORT`, so a second server started by the same user on that port
is not reported as an error.

### Blocking threads

With `ListenOptions.blocking` above 0, as in
`ListenOptions { port: 3000u16, workers: 4, blocking: 64 }`, workers only handle
connections, and that many separate threads run the requests: routing, hooks,
handlers, and error replies.

**When to turn it on:** when handlers wait, on a query or an API call. Every
request then runs on a blocking thread, not only slow ones, so fast routes get
slower. A handler that waits is no faster, but many can wait at the same time, so
the server completes far more of those requests. [The
benchmarks](benchmarks/README.md) measure both.

**What size:** about the number of requests you expect to be waiting at the same
time, and no more than the database or service behind them accepts. Slow requests
can still fill all of them, and fast ones then wait.

**The largest size:** `workers` plus `blocking` can be at most the thread limit
minus 2, or `listen` returns an error. `workers: 0` counts as one per CPU. The
limit, `std.tasks.Tasks.carrier_limit()`, depends on the machine: usually 254 on up
to 16 CPUs, more on larger ones, and less where the host or container limits
threads.

What changes:

- **Apps.** Each blocking thread builds its own app, and workers build none. So
  where this guide, or a comment in its snippets, says "per worker" about apps,
  values, or hooks, read "per blocking thread".
- **Queue.** When every blocking thread is busy, requests wait in arrival order.
  Each worker accepts up to 1,024 unfinished requests, running or queued. Beyond
  that a client gets a 503 with `Retry-After: 1` and a plain text body instead of
  the usual JSON error, and no hooks run.
- **Clients that leave.** A queued request still runs, and its reply is dropped. A
  handler that writes data must not assume that the client is still there.
- **Startup.** The port opens only once every blocking thread has built its app. If
  a build fails, the port never opens and `listen` returns the app's error.
  `listen` checks the total number of threads, not how many are free. If your
  program keeps many threads busy, startup can wait, with the port closed and no
  message, until threads free up or `stop` is set.
- **Shutdown.** After `stop`, running and queued requests get `drain_ms`. Then
  connections drop and queued requests are cancelled without running. `listen`
  still waits for handlers that are running.
- **Replies** are those of `blocking: 0`, except for some
  [paths](#limitations), the position of `Content-Type` among the headers, the
  `Allow` header of `OPTIONS *`, and an added `Connection: close` when the client has
  already closed its sending side.

## Contract for external developers

These conventions and limitations are part of the public interface.

### Conventions

**1. Data is a decoration, I/O is a service.** See the `keys` and `service` steps
in [Building a plugin package](#building-a-plugin-package).

**2. Expect your plugin function to run once per worker or blocking thread, plus
once at startup.**
Register the same things every time. Do not base registration on time,
randomness, or a counter.

<!-- source: none (wrong: workers can register different routes) -->
```blood
if std.sys.Clock.now() % 2 == 0 {
    app.get("/sometimes", .Fn(handler))?
}
```

**3. Put one-time work inside `decorateShared` or `decorateLocked`.** Code
elsewhere in the plugin repeats for every worker or blocking thread.

<!-- source: none (wrong: reads the file once per worker, plus once) -->
```blood
let limits = read_limits("limits.json")?
app.decorate(limits_key(), limits)?
```

The correct form runs the initializer once:

<!-- source: fixtures/pg/pg.blood#plugin -->
```blood
@derive(Copy)
pub struct Options { pub keep_recent: bool }
impl blood_fastify.PluginOptions for Options {}

pub fn plugin(mut app: blood_fastify.Fastify, options: Options) -> Result<(), blood_fastify.FastifyError> {
    app.decorate(stats_key(), Stats { queries: 0 })?
    // These two run once per process, however many workers there are.
    app.decorateShared(totals_key()) { => Totals { queries: std.sync.Atomic.new(0u64) } }?
    if options.keep_recent {
        app.decorateLocked(recent_key()) { => Recent { statements: [] } }?
    }
    app.get("/pg/health", .Service("pg/health"))
}
```

**4. Choose the narrowest decoration:** `decorate`, then `decorateShared` with
atomics, then `decorateLocked`. [Decorations](#decorations) shows all three.

**5. Export typed key functions**, such as `stats_key()`. Do not make users repeat
the name string.

<!-- source: fixtures/pg/pg.blood#keys -->
```blood
/// Per worker: cheap to change, but every worker has its own count.
@derive(Copy)
pub struct Stats { pub queries: u64 }
pub fn stats_key() -> blood_fastify.DecoratorKey<Stats> { blood_fastify.decorator_key("pg/stats") }

/// Shared by the whole process, without a lock.
pub struct Totals { pub queries: std.sync.Atomic<u64> }
pub fn totals_key() -> blood_fastify.DecoratorKey<Totals> { blood_fastify.decorator_key("pg/totals") }

/// Shared by the whole process, behind a mutex.
pub struct Recent { pub statements: Vec<str> }
pub fn recent_key() -> blood_fastify.DecoratorKey<Recent> { blood_fastify.decorator_key("pg/recent") }
```

**6. Prefix decoration names and handler IDs with your package name:** `pg/stats`,
`pg/health`. Decoration names without a prefix are refused.

**7. Declare services `pub shareable service`**, with owned results marked
`from {}`. Workers and blocking threads cannot reach a service that is not
shareable. Ship a live and a fake layer.

<!-- source: examples/services/main.blood#services -->
```blood
/// Anything a handler does outside its own memory goes through a service.
pub shareable service Mailer {
    fn send(to: str) -> Result<(), blood_fastify.FastifyError> from {};
}

pub layer Mailer.Fake: Mailer {
    fn send(to: str) -> Result<(), blood_fastify.FastifyError> {
        if to.contains("@") { .Ok(()) } else { .Err(blood_fastify.fastify_error(422, "MAIL_ADDRESS", "bad address $to")) }
    }
}

pub layer MailHandlers: blood_fastify.Handlers needs { blood_fastify.Handlers, Mailer } {
    fn has(id: str) -> bool { id == "services/invite" || blood_fastify.Handlers.has(id) }
    fn run(id: str, mut request: blood_fastify.Request, mut reply: blood_fastify.Reply) -> Result<(), blood_fastify.FastifyError> {
        if id == "services/invite" {
            Mailer.send(request.param("to") ?? "")?
            return reply.send_text("invited")
        }
        blood_fastify.Handlers.run(id, mut request, mut reply)
    }
    ..
}
```

**8. In your `Handlers` layer, forward what you do not own.** `has` and `run` call
the outer `Handlers`, and `..` forwards the operations you leave out. Without
this, every plugin outside yours stops working.

<!-- source: none (wrong: hides every other package's handlers) -->
```blood
fn has(id: str) -> bool { id == "pg/health" }
```

**9. Call `requireDecorator` first** for decorations your plugin depends on, so a
missing one fails at startup and not during a request. `shop_plugin` in
[Scoping](#scoping) does this.

**10. Say in your README** which layers users must provide, which keys you export,
and whether to use `register` or `registerInline`. For example:

```text
Provide pg.Db.Live and pg.PgHandlers. Register with registerInline, before your
routes. Exports stats_key() (per worker), totals_key() (shared), and recent_key()
(locked, only with keep_recent).
```

**11. Release per-worker resources in `OnClose` and shared ones in
`OnSharedClose`.**

<!-- source: examples/shutdown/main.blood#shutdown -->
```blood
/// Reports the totals. `OnClose` runs on every worker with that worker's values;
/// `OnSharedClose` runs once, after every worker has finished.
priv layer ReportHandlers: blood_fastify.Handlers needs { blood_fastify.Handlers, std.sys.Stdio } {
    fn has(id: str) -> bool {
        id == "shutdown/worker-done" || id == "shutdown/all-done" || blood_fastify.Handlers.has(id)
    }
    fn close(id: str, server: blood_fastify.Server) -> Result<(), blood_fastify.FastifyError> {
        if id == "shutdown/worker-done" {
            let seen = server.require(seen_key())?
            std.sys.Stdio.eprintln("worker served ${seen.requests}")
            return .Ok(())
        }
        if id == "shutdown/all-done" {
            let total: u64 = server.with_shared(total_key()) { t => t.requests.load(.Relaxed) }?
            std.sys.Stdio.eprintln("all served $total")
            return .Ok(())
        }
        blood_fastify.Handlers.close(id, server)
    }
    ..
}

priv fn report_visits(mut app: blood_fastify.Fastify) -> Result<(), blood_fastify.FastifyError> {
    count_visits(mut app)?
    app.addHook(.OnClose(.Service("shutdown/worker-done")))
    app.addHook(.OnSharedClose(.Service("shutdown/all-done")))
    .Ok(())
}
```

### Limitations

| Limitation | What to do |
|---|---|
| Handlers are synchronous. By default a slow one blocks every other connection on its worker. | Keep handlers short and set timeouts on I/O. For handlers that wait, set [`blocking`](#blocking-threads). Raising `workers` only makes this rarer: connections can still land on a busy worker. |
| `pkg/pg` has no timeout for a query once connected. A frozen database holds the worker or blocking thread until it answers. | Set `statement_timeout` for slow queries, and add a read deadline for a server that stops answering. See [Connection pools](#connection-pools). |
| A trap in a handler, such as an out-of-range index, ends the whole process with status 101. | Use operations that return errors for request data, and run the server under a supervisor that restarts it. |
| Shared values must be `Portable` and `Shareable`; locked values must be `Portable`. | The compiler checks this. Use atomics or `decorateLocked` for changing state. |
| A mutex used by every request gets slower as threads are added. | Use atomics, or per-worker values combined later. Never do I/O in `with_locked`. |
| Per-worker values differ between workers, and between blocking threads. | Never use `decorate` for sessions, rate limits, or caches that must agree. |
| A key cannot be borrowed again inside its own callback. | Copy out what you need first. |
| Stored handlers cannot use services or capture variables. | Use `.Service("package/name")`. |
| Decorations cannot contain functions. | Export a package function or a service. |
| A missing plugin layer is not a compile error. | Call `ready` in a test. `listen` calls it at startup. |
| Hooks and decorations added after a route do not affect it. | Register plugins and hooks before routes. |
| Live decorations share a limit of 65,535 boxes per process, including per-request ones. | Avoid many small request decorations; use one struct. |
| Connections are spread by the operating system, not by load. | Do not assume equal traffic per worker. |

These come from the HTTP layer. Requests refused there never reach your hooks, so
access logs written in `OnResponse` do not show them:

| Limitation | What to do |
|---|---|
| `HEAD` is not answered by the `GET` route. | Register `app.head` too, for example for health checks. |
| A request body over 1 MiB gets 413. This cannot be changed yet. | Upload large files elsewhere. |
| A path containing `%2F` gets 400. | Put such values in the query string. |
| A target or header that is not UTF-8 gets 400. | Encode the value. |
| An unknown method gets 501, and `OPTIONS *` gets 204. | Use the standard methods. |
| With [`blocking`](#blocking-threads), a path with a segment that, once decoded, is `..`, ends in a dot or a space, or contains a control character or a backslash gets the standard JSON 404, even if a route matches. Examples are `/a/../b`, `/files/name.`, and `/search/a%20`. | Keep such values out of paths; put them in the query string. |

A test for the missing-layer case:

<!-- source: fixtures/app/app_tests.blood#ready -->
```blood
test "every plugin layer is provided" {
    // PgHandlers is missing here, so `ready` reports it.
    provide { blood_fastify.Handlers.Empty, pg.Db.Fake, AppHandlers } {
        let app = blood_fastify.fastify()
        assert build(mut app).is_ok()
        match app.ready() {
            .Ok(_) => { assert false }
            .Err(error) => { assert error.code == "FST_ERR_HANDLER_MISSING" }
        }
        assert blood_fastify.Fastify.close(move app).is_ok()
    }
}
```

### Measured guidance

On an 8-core, 16-thread Ryzen 7 5700G, lookups took about 35 to 50 ns. Per-worker
and shared reads grew about 8 times from 1 to 16 threads, and a shared atomic
counter about 2.7 times. A mutex with no other work fell to a tenth.

These are prototype measurements, not framework benchmarks. See the
[spike report](docs/reports/2026-12-28-multithreaded-decorations-spike.md).

### Not yet proven

These have no test yet, so do not rely on them:

- a real database pool (it worked in a spike, but this repository has no test for it)
- long-running load
- uneven connection distribution
- recovery after a worker traps, which needs a supervisor

## Error codes

Framework errors have status 500, except those about the request body, which show
their status below. Your own codes should use your package's prefix.

| Code | Likely cause | Fix |
|---|---|---|
| `FST_ERR_DUPLICATED_ROUTE` | the method and path are already registered, perhaps by a plugin | remove one, or register the plugin with a prefix |
| `FST_ERR_ROUTE_PATH` | the path does not start with `/` | add the slash |
| `FST_ERR_NOT_FOUND_HANDLER_PRESENT` | second not-found handler for the same prefix | keep one per prefix |
| `FST_ERR_HOOK_INVALID` | a close hook in `RouteOptions.hooks` | use `app.addHook` |
| `FST_ERR_REP_ALREADY_SENT` | the reply was sent twice | return after sending |
| `FST_ERR_REP_INVALID` | a status outside 200 to 599, or a header that cannot be sent | see [Request and reply](#request-and-reply) |
| `FST_ERR_REP_NOT_JSON` | `Reply.json` in a test could not read the reply as that type | check the status and the type |
| `FST_ERR_CTP_EMPTY_JSON_BODY` (400) | the content type is JSON but there is no body | send a body, or no content type |
| `FST_ERR_CTP_INVALID_JSON_BODY` (400) | the body is not valid JSON, or is nested more than 128 deep | fix the client |
| `FST_ERR_CTP_INVALID_MEDIA_TYPE` (415) | `body_as` was used on a body whose content type is missing or not parsed | send `application/json`, or read `raw_body` |
| `FST_ERR_VALIDATION` (400) | the body does not have the shape that `body_as` asked for | the message names the field |
| `FST_ERR_DEC_INVALID_NAME` | the key name is not `package/name` | add your package prefix |
| `FST_ERR_DEC_ALREADY_PRESENT` | the name is visible in this scope; shared and locked names must be unique in the whole app | register the plugin once, at the outermost scope that needs it |
| `FST_ERR_DEC_MISSING` | the plugin was not registered, was registered later, or used `register` | use `registerInline`, before the routes |
| `FST_ERR_DEC_KIND` | wrong accessor, such as `with` on a shared value | match the accessor to the [kind](#decorations) |
| `FST_ERR_DEC_IN_USE` | the key was borrowed inside its own callback | copy out what you need first |
| `FST_ERR_DEC_TYPE` | two packages use one name with different types, or the app is closed | use the owner's key function |
| `FST_ERR_DEC_BOX` | the process ran out of boxes | use fewer, larger decorations |
| `FST_ERR_DEC_SHARED_MISMATCH` | a worker or blocking thread registered a shared value that the primary did not | make registration the same every time |
| `FST_ERR_HANDLER_MISSING` | no provided layer serves a `.Service` ID | provide the plugin's `Handlers` layer |
| `FST_ERR_LISTEN` | the port is in use or not permitted, there are too many workers and blocking threads, or `serve` could not watch for signals | read the message |

## Differences from Fastify

| Topic | Fastify | Here | Reason |
|---|---|---|---|
| Hooks added after a route | apply to it | do not | routes are snapshots; add hooks first |
| `preSerialization` | gets the object; skipped for strings and buffers | gets the encoded bytes; always runs | reply bodies are always bytes |
| Unknown content types | 415 | `body` is `Null` and the bytes are in `raw_body` | there are no custom parsers |
| `send` with a string | plain text | a quoted JSON string | use `send_text` |
| `validation` hook | none | exists | there are no schemas |
| Function decorations | supported | use functions or services | decorations cannot contain functions |
| `HEAD` for a `GET` route | added automatically | register it | not built yet |
| `decorateReply` | supported | none | use a request decoration |
| Instance access | `this` | `request.server` | no captured context |
| Effects in handlers | anywhere | through `Handlers` layers | Blood effect rules |
| Second send | logged | returned and recorded | no built-in logger |
| Path parameters | `:id` | `{id}` | the same form as `pkg/http` |
| Async, streaming, schemas | supported | none | not built yet |
