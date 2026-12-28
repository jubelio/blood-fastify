# Slow handlers and a real database pool: spike

Date: 2026-12-28. Status: findings and a prototype. No framework code changed.

## Answers

1. **A real Postgres pool works with today's framework**, inside a service layer. It can't be a decoration, so the current advice to open a pool in `decorateShared` is wrong.
2. **Slow handlers do block other requests.** Raising `workers` reduces this but doesn't remove it.
3. **Running `.Service` routes on separate blocking threads fixes it**, with no change for plugin authors. A prototype works, but a Blood 0.0.25 compiler bug stops it building against the stock `pkg/http`.

## Setup

Blood 0.0.25, `pkg/pg`, Postgres 16 in a local container with in-memory storage, 8 cores / 16 threads. Closed-loop keep-alive clients ran on the same machine for 3-4 seconds per case (0.3-7 s in failure tests), one run each. Read the numbers as comparisons, not benchmarks.

## The pool

`pg.Conn` is `linear`. Decorations require a type that can be dropped, so the compiler refuses `pg.Conn`, `Option<pg.Conn>`, `Vec<pg.Conn>` and `pool.Pool<pg.Conn>` in all three kinds of decoration.

A `shareable` service layer can own a `Channel` of connection slots. Taking a slot waits up to a limit, connections open when first needed, and a layer `defer` closes them. No Postgres connections were left after the stops where this was checked.

64 clients, one indexed read per request:

| Workers | Pool | Requests/s | p99 |
|---:|---:|---:|---:|
| 1 | 1 | 14,427 | 5.3 ms |
| 4 | 4 | 45,228 | 2.0 ms |
| 16 | 16 | 79,207 | 2.1 ms |
| 64 | 64 | 65,472 | 3.2 ms |
| 64 | 8 | 62,926 | 3.8 ms |
| 64 | 4 | 41,438 | 4.6 ms |

A thread runs one handler at a time, so with one query at a time per handler a pool larger than the number of handler threads can't be used.

### Failures

| Case | Result |
|---|---|
| Pool of 2, 32 clients, 200 ms queries, 100 ms wait limit | 388 non-200 replies; the server answered normally afterwards |
| Connections killed while idle, no check | 8 failed requests, one per connection, then recovery |
| Same, with `check_idle` on checkout | 0 failed requests; throughput 75,712 against 79,207 |
| Connections killed under load, with the check | 8 failed requests, then recovery |
| `statement_timeout=5000`, 8 s query | 502 after 5.0 s |
| Database frozen for 4 s, no read deadline | Queries hang until it returns. With 4 inline workers, `/fast` also stalled for 4.0 s |
| Same, 500 ms read deadline, inline | Queries fail, but `/fast` still stalled for up to 4.0 s |
| Same, 500 ms read deadline, blocking threads | Queries fail; slowest `/fast` 6.3 ms |

`pkg/pg` has no client-side query timeout. `statement_timeout` can't help when the database or network stops answering. The `ReadDeadline` layer below adds one by wrapping `std.sys.Net`, without changing `pkg/pg`. It limits each read, not the whole query.

## Slow handlers

64 clients on `/fast`, plus clients running a 200 ms query:

| Setup | Slow clients | `/fast` requests/s | `/fast` p99 | `/fast` max |
|---|---:|---:|---:|---:|
| 4 workers | 0 | 518,691 | 0.21 ms | 9.9 ms |
| 4 workers | 1 | 411,525 | 0.20 ms | 413 ms |
| 4 workers | 4 | 159,912 | 0.23 ms | 1,008 ms |
| 4 workers | 8 | 1,074 | 403 ms | 1,008 ms |
| 16 workers | 8 | 524,054 | 0.42 ms | 634 ms |
| 64 workers | 8 | 494,280 | 0.99 ms | 403 ms |
| 128 workers | 8 | 471,350 | 0.98 ms | 404 ms |
| 4 loops + 16 blocking | 0 | 433,980 | 0.31 ms | 6.5 ms |
| 4 loops + 16 blocking | 8 | 428,817 | 0.30 ms | 4.3 ms |
| 4 loops + 16 blocking | 64 | 352,039 | 0.39 ms | 14.4 ms |

p99 understates blocking here: a blocked client sends few requests, so its slow ones are a tiny share of the total. Use the max column.

More workers don't fully help because the system assigns connections without knowing which worker is busy. With 64 clients all running 50 ms queries (ideal 1,280 requests/s):

| Setup | Requests/s |
|---|---:|
| 64 workers | 618 |
| 128 workers | 646 |
| 4 loops + 64 blocking threads | 1,247 |

Short queries didn't get slower: 78,897 requests/s with 4 loops and 16 blocking threads, against 79,207 with 16 workers.

### Shutdown

- **Inline:** SIGINT during a 3 s query with a 300 ms drain waited for the query (exit after 2.7 s), and the client got its reply.
- **Blocking threads:** the same case dropped the client's connection at the drain limit, but the process still waited 2.7 s for the query. With a 5 s drain, a 2 s query got its reply.

### Traps

A handler that trapped ended the whole process with status 101, dropping every connection. `pkg/http` documents the same for its worker pool, so blocking threads wouldn't change this. A supervisor must restart the server.

## The blocking-thread design

- Connection loops handle HTTP and `.Fn` routes. `.Service` routes go through a queue to blocking threads.
- Every blocking thread builds its own app, as workers do today, so plugin code and decorations need no changes. A `.Service` route's hooks run on that thread too.
- It uses `pkg/http`'s `WorkerLane` and `OffloadQueue`. The stock `WorkerPool` serves one loop at a time and has no per-thread app, so the prototype has its own lane.
- `.Fn` handlers still run on the loop, so CPU-heavy ones still block it.
- `decorate` values get one copy per blocking thread as well as per loop.

**Blocker:** Blood 0.0.25 refuses `http.serve_exchange_on` with `UseUninit` at `server/uring_stream.blood:813` when a layer it uses holds `fn` pointers in its state. `Fastify` does, because it stores handlers. See [Compiler bug](#compiler-bug). The prototype used a scratch copy of `pkg/http` with the io_uring branch removed. In that build `/fast` reached 432,740 requests/s without offloading and 433,980 with it, against 518,691 in the stock build.

## Recommendations

1. Correct `docs.md` and the spec: a pool belongs in a service layer, not in `decorateShared`.
2. Document pool sizing, `statement_timeout`, read deadlines, checking idle connections, and that a trap ends the process.
3. Keep the "raise `workers`" advice, but say that it only reduces blocking.
4. Add a `blocking` option to `listen` once the compiler accepts that path, or accept a patched copy until then. The compiler error is reported as [anomalyco/blood#10445](https://github.com/anomalyco/blood/issues/10445).

## Compiler bug

`http.serve_exchange_on` compiles in a small program. Adding one `fn` pointer to the state of the `Exchange` layer makes it fail:

```blood
struct App { run: Vec<fn(u64) -> u64> }

layer Hello(app: view App): http.Exchange {
    fn routes(mut b: http.RouterBuilder) fails { http.RouteConflict } { b.add(.Get, "/", 0)? }
    fn handle(meta: http.RequestMeta, mut req: http.Request, body: http.CompletedBody) -> http.Outcome { .Reply(http.Response.text(200, "x")) }
}
```

The program that was built also gave `Hello` a `needs` clause for a small service. The same program with `Vec<str>`, eight `Vec` fields, or twelve `u64` fields instead of the `fn` pointers compiles. Two workarounds failed: moving the app behind a second service gives the same error, and `std.hot` boxes refuse types that contain `fn` values.

## Upstream status

Checked 2026-12-28 against `anomalyco/blood`:

- **0.0.25 is the latest release.** 0.0.26 is being prepared on `main`.
- **This compiler bug:** filed as [anomalyco/blood#10445](https://github.com/anomalyco/blood/issues/10445), after finding no matching report or fix in issues and commit titles. Issue 1684 (open) is similar: `UseUninit` involving a struct that holds an `fn` pointer. Unreleased compiler code was not built or tested.
- **No query timeout in `pkg/pg`:** issue 3804, open.
- **A trap in one handler ends the server:** issue 960, open.
- **Unreleased `pkg/http` fixes** include stricter read deadlines for partial request headers and different parameter names on different routes.

## Not tested

Database restart or refused connections, TLS to Postgres, transactions, a remote database, runs longer than a few seconds, a full blocking queue, and a trap on a blocking thread.

## Prototype source

### Pool and read deadline

```blood
namespace spike

pub shareable service Db {
    fn query(sql: str, param: str) -> Result<str, blood_fastify.FastifyError> from {};
}

@derive(Copy)
pub struct PoolOptions { pub size: u64, pub wait_ms: u64, pub check: bool }

/// `size` slots, each an open connection or `.None` until it is needed.
pub layer Db.Pool(size: u64, wait_ms: u64, check: bool): Db needs { std.sys.Net, std.sys.Dns, std.sys.Poll, std.sys.Clock, std.sys.Random, std.sys.TlsRoots } {
    let slots: std.sync.Channel<Option<pg.Conn>> = open_slots(size)
    defer close_slots(move slots)

    fn query(sql: str, param: str) -> Result<str, blood_fastify.FastifyError> {
        match std.sync.Channel.recv_timeout(slots, wait_ms * 1000000) {
            .Err(_) => .Err(blood_fastify.fastify_error(503, "PG_POOL_TIMEOUT", "no free connection"))
            .Ok(slot) => {
                let (after, result) = run_on(move slot, check, sql, param)
                match std.sync.Channel.send(slots, move after) {
                    .Ok(_) => {}
                    .Err(refused) => { drop_refused(move refused) }
                }
                result
            }
        }
    }
}

priv fn open_slots(size: u64) -> std.sync.Channel<Option<pg.Conn>> needs { std.sys.Net, std.sys.Poll } {
    let slots = std.sync.Channel.new<Option<pg.Conn>>(size)
    for _ in 0..size {
        match std.sync.Channel.send(slots, .None) { .Ok(_) => {}, .Err(refused) => { drop_refused(move refused) } }
    }
    slots
}

priv fn config() -> pg.Config {
    pg.Config { host: "127.0.0.1", port: 55432u16, user: "postgres", password: "spike", database: "spike", sslmode: .Disable, connect_timeout_ms: 1000, options: "-c statement_timeout=5000" }
}

priv fn drop_slot(move slot: Option<pg.Conn>) needs { std.sys.Net, std.sys.Poll } {
    match move slot { .Some(conn) => pg.Conn.close(move conn), .None => {} }
}
priv fn drop_refused(move refused: std.sync.SendError<Option<pg.Conn>>) needs { std.sys.Net, std.sys.Poll } {
    match move refused { .Full { item } => drop_slot(move item), .Closed { item } => drop_slot(move item) }
}
priv fn close_slots(move slots: std.sync.Channel<Option<pg.Conn>>) needs { std.sys.Net, std.sys.Poll } {
    std.sync.Channel.close_drain(move slots) { move slot => drop_slot(move slot) }
}

/// Connect if needed, run one query, and give back the connection if it is still usable.
priv fn run_on(move slot: Option<pg.Conn>, check: bool, sql: str, param: str) -> (Option<pg.Conn>, Result<str, blood_fastify.FastifyError>) needs { std.sys.Net, std.sys.Dns, std.sys.Poll, std.sys.Clock, std.sys.Random, std.sys.TlsRoots } {
    let ready: Result<pg.Conn, pg.Error> = match move slot {
        .Some(conn) => checked(move conn, check)
        .None => dial()
    }
    match move ready {
        .Err(error) => (.None, .Err(blood_fastify.fastify_error(503, "PG_CONNECT", "$error")))
        .Ok(conn) => {
            let result: Result<str, blood_fastify.FastifyError> = try {
                let rows = conn.query(sql, [pg.Param.text(param)], sql.len(), .Auto)?
                .Ok(first_text(rows))
            } catch { error => .Err(blood_fastify.fastify_error(502, "PG_QUERY", "$error")) }
            if conn.is_closed() {
                pg.Conn.close(move conn)
                (.None, result)
            } else {
                (.Some(move conn), result)
            }
        }
    }
}

priv fn dial() -> Result<pg.Conn, pg.Error> needs { std.sys.Net, std.sys.Dns, std.sys.Poll, std.sys.Clock, std.sys.Random, std.sys.TlsRoots } {
    try pg.connect(config())
}

/// With `check`, replace a connection that the server dropped while it was idle.
priv fn checked(move conn: pg.Conn, check: bool) -> Result<pg.Conn, pg.Error> needs { std.sys.Net, std.sys.Dns, std.sys.Poll, std.sys.Clock, std.sys.Random, std.sys.TlsRoots } {
    if !check || conn.check_idle() { return .Ok(move conn) }
    pg.Conn.close(move conn)
    dial()
}

priv fn first_text(rows: pg.QueryResult) -> str {
    if rows.rows.is_empty() { return "none" }
    match rows.rows[0][0] { .Some(bytes) => std.bytes.to_str(bytes) ?? "binary", .None => "null" }
}

/// Fail a read that gets nothing within `ms`. pkg/pg then closes the connection.
pub layer ReadDeadline(ms: u64): std.sys.Net needs { std.sys.Net, std.sys.Poll } {
    fn recv_upto(fd: std.os.Fd, mut into: std.bytes.Bytes, max_bytes: u64) -> u64 fails { std.sys.IoError } {
        if std.sys.Net.readable(fd)? == 0 && !wait_readable(fd, ms)? {
            fail std.sys.IoError { kind: .TimedOut, path: "read" }
        }
        std.sys.Net.recv_upto(fd, mut into, max_bytes)?
    }
    ..
}

priv fn wait_readable(fd: std.os.Fd, ms: u64) -> bool needs { std.sys.Poll } fails { std.sys.IoError } {
    let poller = std.sys.Poll.open()?
    defer std.sys.Poll.close(mut poller)?
    std.sys.Poll.register(mut poller, fd.borrow().raw_fd(), std.sys.Token { raw: 1 }, std.sys.Interest.of(.Readable))?
    let events: Vec<std.sys.PollEvent> = []
    std.sys.Poll.wait(mut poller, mut events, .Some(ms * 1000000))? > 0
}
```

### Handlers that use it

```blood
pub layer DbHandlers: blood_fastify.Handlers needs { blood_fastify.Handlers, Db } {
    fn has(id: str) -> bool { id.starts_with("db/") || blood_fastify.Handlers.has(id) }
    fn run(id: str, mut request: blood_fastify.Request, mut reply: blood_fastify.Reply) -> Result<(), blood_fastify.FastifyError> {
        if id == "db/user" {
            let name = Db.query("select name from users where id = $$1::int", request.param("id") ?? "")?
            return reply.send_text(name)
        }
        if id == "db/sleep" {
            let _ = Db.query("select pg_sleep($$1::float8 / 1000)::text", request.param("ms") ?? "")?
            return reply.send_text("slept")
        }
        blood_fastify.Handlers.run(id, mut request, mut reply)
    }
    ..
}
```

### Blocking threads

This file sat inside the framework package.

```blood
namespace blood_fastify

// SPIKE: routes whose handler is `.Service` run on blocking threads, each with its
// own app. Everything else runs on the connection loops.

priv linear struct Work { job: http.OffloadJob<http.Outcome>, req: http.Request }

priv layer OffloadLane(work: view std.sync.Channel<Work>, limit: u64): http.WorkerLane {
    let queue: std.sync.Shared<std.sync.Mutex<Option<http.OffloadQueue<http.Outcome>>>> = std.sync.Shared.new_mutex<Option<http.OffloadQueue<http.Outcome>>>(.None)
    defer release_queue(move queue)

    fn is_active() -> bool { true }
    fn is_closed() -> bool { std.sync.Channel.is_closed(work) }
    fn max_response_bytes() -> u64 { 8388608 }
    fn claim_reactor(reactor_id: u64, move wake: http.OffloadWake) -> bool {
        let made: Option<http.OffloadQueue<http.Outcome>> = .Some(http.OffloadQueue.with_wake<http.Outcome>(http.OffloadOptions { max_in_flight: limit }, move wake))
        std.sync.Shared.with_mutex(queue) { mut slot => std.mem.swap(mut slot, mut made) }
        drop_queue(move made)
        true
    }
    fn release_reactor(reactor_id: u64) {
        let old: Option<http.OffloadQueue<http.Outcome>> = .None
        std.sync.Shared.with_mutex(queue) { mut slot => std.mem.swap(mut slot, mut old) }
        drop_queue(move old)
    }
    fn try_submit(reactor_id: u64, conn: http.ConnId, meta: http.RequestMeta, move req: http.Request, move body: http.CompletedBody) -> Result<(), (http.Overloaded, http.Request)> {
        let admitted: Result<http.OffloadJob<http.Outcome>, http.Overloaded> = std.sync.Shared.with_mutex(queue) { mut slot =>
            match slot { .Some(q) => try http.OffloadQueue.try_submit(q, conn), .None => .Err(http.Overloaded { in_flight: limit, max_in_flight: limit, retry_after_secs: .Some(1) }) }
        }
        match move admitted {
            .Err(full) => .Err((full, move req))
            .Ok(job) => match std.sync.Channel.send(work, Work { job: move job, req: move req }) {
                .Ok(_) => .Ok(())
                .Err(refused) => .Err((http.Overloaded { in_flight: limit, max_in_flight: limit, retry_after_secs: .Some(1) }, cancel_refused(move refused)))
            }
        }
    }
    fn drain_into(reactor_id: u64, mut out: Vec<http.OffloadResult<http.Outcome>>) -> u64 {
        std.sync.Shared.with_mutex(queue) { mut slot => match slot { .Some(q) => http.OffloadQueue.drain_into(q, mut out), .None => 0u64 } }
    }
    fn in_flight() -> u64 {
        std.sync.Shared.with_mutex(queue) { mut slot => match slot { .Some(q) => http.OffloadQueue.in_flight(q), .None => 0u64 } }
    }
}

priv fn drop_queue(move queue: Option<http.OffloadQueue<http.Outcome>>) {
    match move queue { .Some(q) => http.OffloadQueue.close_drain(move q) { move item => let _ = item }, .None => {} }
}
priv fn release_queue(move queue: std.sync.Shared<std.sync.Mutex<Option<http.OffloadQueue<http.Outcome>>>>) {
    std.sync.Shared.release_mutex_with(move queue) { move slot => drop_queue(move slot) }
}
priv fn cancel_refused(move refused: std.sync.SendError<Work>) -> http.Request {
    match move refused { .Full { item } => cancel_work(move item), .Closed { item } => cancel_work(move item) }
}
priv fn cancel_work(move item: Work) -> http.Request {
    let Work { job, req } = move item
    http.OffloadJob.cancel(move job)
    req
}

priv layer OffloadExchange(app: view Fastify): http.Exchange needs { Handlers } {
    fn routes(mut b: http.RouterBuilder) fails { http.RouteConflict } {
        for i in 0..app.routes.len() {
            let method = http.derive.method_named(app.routes[i].method) ?? .Get
            let plan: http.BodyPlan = if app.routes[i].handler is .Service(_) { .Worker {} } else { .Buffer {} }
            b.add_with_plan(method, app.routes[i].path, i.to_u32(), plan)?
        }
    }
    fn handle(meta: http.RequestMeta, mut req: http.Request, body: http.CompletedBody) -> http.Outcome { .Reply(answer(app, req)) }
}

priv fn answer(app: Fastify, req: http.Request) -> http.Response needs { Handlers } {
    let .Some(options) = read_request(req) else { return http.Response.text(400, "not UTF-8") }
    write_response(app.inject(options))
}

/// Like `listen`, with `blocking` extra threads for `.Service` routes.
pub fn listen_offload(options: ListenOptions, blocking: u64, stop: std.sync.Atomic<bool>) -> Result<(), FastifyError> needs { Application, Handlers, std.tasks.Tasks, std.sys.Net, std.sys.Poll, std.sys.Clock } {
    let primary = fastify()
    if start_primary(mut primary) is .Err(error) {
        let _ = Fastify.close(move primary)
        return .Err(error)
    }
    run_offload(options, blocking, shared_view(primary.decorations), stop)
    Fastify.close(move primary)
}

priv fn run_offload(options: ListenOptions, blocking: u64, view: SharedView, stop: std.sync.Atomic<bool>) needs { Application, Handlers, std.tasks.Tasks, std.sys.Net, std.sys.Poll, std.sys.Clock } {
    let work = std.sync.Channel.new<Work>(4096)
    scope {
        let loops = Vec.new_linear<std.tasks.Task<(), std.tasks.NoError>>()
        let threads = Vec.new_linear<std.tasks.Task<(), std.tasks.NoError>>()
        for _ in 0..blocking { threads.push_linear(fork { blocking_thread(view, work) }) }
        for _ in 0..options.workers { loops.push_linear(fork { connection_loop(options, view, work, stop) }) }
        for t in move loops { std.tasks.Task.join_ok<()>(move t) }
        std.sync.Channel.close(work)
        for t in move threads { std.tasks.Task.join_ok<()>(move t) }
    }
    std.sync.Channel.close_drain(move work) { move item =>
        let Work { job, req } = move item
        http.OffloadJob.cancel(move job)
        let _ = req
    }
}

priv fn blocking_thread(view: SharedView, work: std.sync.Channel<Work>) needs { Application, Handlers } {
    let app = app_with(decorations_worker(view))
    if Application.build(mut app).is_ok() { take_work(app, work) }
    let _ = Fastify.close(move app)
}

priv fn take_work(app: Fastify, work: std.sync.Channel<Work>) needs { Handlers } {
    while true {
        let next: Result<Work, std.sync.ChannelClosed> = try std.sync.Channel.recv(work)
        match move next {
            .Err(_) => { return }
            .Ok(item) => {
                let Work { job, req } = move item
                let reply: http.Outcome = .Reply(answer(app, req))
                let _ = http.OffloadJob.complete(move job, move reply)
            }
        }
    }
}

priv fn connection_loop(options: ListenOptions, view: SharedView, work: std.sync.Channel<Work>, stop: std.sync.Atomic<bool>) needs { Application, Handlers, std.sys.Net, std.sys.Poll, std.sys.Clock } {
    let app = app_with(decorations_worker(view))
    if Application.build(mut app).is_ok() { serve_loop(app, options, work, stop) }
    let _ = Fastify.close(move app)
}

priv layer StopTicker(stop: view std.sync.Atomic<bool>): http.Ticker {
    fn on_tick(now: u64) -> http.TickAction { if is_stopped(stop) { .Stop } else { .Continue } }
}
priv fn is_stopped(stop: std.sync.Atomic<bool>) -> bool { stop.load(.Acquire) }

priv fn serve_loop(app: Fastify, options: ListenOptions, work: std.sync.Channel<Work>, stop: std.sync.Atomic<bool>) needs { Handlers, std.sys.Net, std.sys.Poll, std.sys.Clock } {
    provide { http.SseHub.None, http.PipeLane.None, OffloadExchange(app), OffloadLane(work, 1024), StopTicker(stop) } {
        try {
            let listener = http.listen_reuseport_on(options.addr, options.port)?
            defer std.sys.Net.close_quiet(move listener)
            http.serve_exchange_on(listener, http.ServeOptions { tick_ms: .Some(STOP_POLL_MS), drain_ms: options.drain_ms })?
        } catch { _ => { let _ = dbg("loop failed") } }
    }
}
```
