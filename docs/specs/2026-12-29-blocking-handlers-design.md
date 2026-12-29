# Blocking handler threads: design

Date: 2026-12-29. Status: approved.

## Why

Handlers are synchronous, so one that waits (a query, an API call) stops every other connection on its worker. In the [Docker benchmark](../reports/2026-12-29-docker-benchmark-2.md), a 50 ms handler with 4 workers reached 79 requests/s against Fastify's 394. In a prototype, 10 slow clients cut fast requests from about 340,000/s to about 280/s; with 64 separate handler threads they stayed near 229,000/s.

## Goal

An opt-in setting that keeps the server responsive while handlers wait, with no change for app or plugin authors.

```blood
blood_fastify.serve(ListenOptions { port: 3000u16, workers: 4, blocking: 64 })
```

**Not goals:** async handlers, handler timeouts, recovering from a trap, choosing threads per route, or making the queue limit configurable.

**Must not happen:** any change in behavior or speed when `blocking` is 0.

## Behavior

- **`ListenOptions.blocking: u64 = 0`.** 0 keeps today's code path.
- **Above 0:** workers only handle connections and build no app. Each blocking thread builds its own app from `Application`, and runs whole requests: routing, hooks, handler, and error replies. The primary app still owns shared values.
- **`decorate` values** are per blocking thread. `OnClose` runs once per blocking thread plus once for the primary. `OnSharedClose` runs last, once.
- **Replies** match those of `blocking: 0`, for every method and path, except as listed under Limits.
- **Busy:** when every thread is busy, requests queue in arrival order. Each worker admits up to 1,024 unfinished requests, running or queued. Beyond that a client gets a 503 with `Retry-After: 1`.
- **Shutdown:** after `stop`, running and queued requests get `drain_ms`. Then connections drop and queued requests are cancelled without running. `listen` returns once running handlers finish.
- **Errors from `listen`:** `FST_ERR_LISTEN` when `workers + blocking + 2` exceeds the thread limit; the app's own error when it fails to build on a blocking thread, after stopping the other threads. The port opens only once every blocking thread has built its app, so a failed build never leaves a client waiting.

## Approaches

| Approach | Trade-off |
|---|---|
| **Every request runs on a blocking thread (chosen)** | Works on stock Blood 0.0.26. Fast routes were about 20% slower in the prototype. |
| Only `.Service` routes do | Keeps `.Fn` routes fast, but the loop must hold the app, which [anomalyco/blood#10445](https://github.com/anomalyco/blood/issues/10445) refuses to compile. |
| Raise `workers` | Nothing to build, but connections still land on busy workers: 618 requests/s with 64 workers against 1,247 with 64 blocking threads. |
| Stock `http.WorkerPool` | Serves one connection loop per pool, and shares one handler between threads, where we need an app per thread. |

When 10445 is fixed, `.Fn` routes could move back to the loop without changing the option.

## How

- The loop uses `http.serve_exchange_on` with an `Exchange` layer that holds no app and registers `/` and `/*rest` for every method as `.Worker` routes.
- Our own `http.WorkerLane` passes requests to one `Channel` that all blocking threads read. Each loop has an `http.OffloadQueue` that carries replies back. The channel holds `workers * 1024`, so sending never blocks a loop.
- The lane sets no reply size limit (`max_response_bytes` is `std.u64.MAX`). With a limit, the HTTP package drops the connection on a larger reply, which `blocking: 0` would send.
- It reuses `read_request` and `write_response` from `transport.blood`. The new code lives in `blocking.blood`.

## Limits

- Some paths never reach the app, even if a route matches: those with a segment that, once decoded, is `..`, ends in a dot or a space, or contains a control character or a backslash. Examples are `/a/../b`, `/files/name.`, and `/search/a%20`. `pkg/http` does not match them to a catch-all route, and only a matched request can move to another thread. The loop answers them with the standard JSON 404, without running hooks.
- `Content-Type` comes before the app's other headers instead of after them.
- `OPTIONS *` lists the registered methods in `Allow`.
- Slow requests can still occupy every blocking thread. Fast ones then wait in the queue.
- A trap still ends the process.

## Benchmark and docs

- The benchmark server reads `BLOCKING`. New cases: the existing GET, POST, and slow cases with 4 workers and 64 blocking threads, and fast GETs while 10 slow clients run, with and without blocking threads and against Fastify.
- `README.md` and `docs.md` explain when to turn it on, how to size it with a connection pool, and the limits above.
