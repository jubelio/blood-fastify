# Multi-threaded decorations spike

Date: 2026-12-28
Question: are decorations limited to one thread, and what does that cost a multi-threaded request handler?
Setup: Blood 0.0.25, Ryzen 7 5700G (8 cores, 16 threads), prototypes outside this repository.

## Findings

1. **Confirmed: thread-bound boxes fail on other threads.** With 8 workers, 700,000 of 800,000 claims returned `Invalid`.
2. **`std.hot.box_new_shared` is not a fix.** It allows one user at a time: 701,433 of 800,000 claims returned `Busy`.
3. **A built app cannot cross threads.** `fn` values and `linear` structs are not `Shareable`, so `par_map` rejects capturing them (`worker_violation`). This holds however decorations are stored.
4. **Workers reach only `shareable` services.** `Handlers`, and every plugin service used by a handler, must be declared `pub shareable service`.
5. **`http.serve_sharded_until` does not fit.** It takes an `http.Handler`, and trait methods cannot declare `needs`. One `http.serve_on` per worker, each with its own `SO_REUSEPORT` listener, works.

## Working design

- Build a primary app once, then run the same plugin code once per worker, on that worker's thread.
- `decorate(key, value)`: a private value per worker. No locks.
- `decorateShared(key) { => value }`: one value for the process. `init` runs only in the primary build. `T` must be `Portable + Shareable`.
- The primary keeps a cross-thread box holding `std.sync.Shared<T>`. While building, each worker claims it briefly, copies the handle with `share()`, and stores the copy in its own thread-bound box. Requests touch only the local copy.
- Workers capture only a plain list of names and handles, which is `Shareable`.
- The primary closes after all workers have finished.

## Lookup scaling

Best of three, millions of operations per second, all threads combined.

| Lookup only | 1 | 2 | 4 | 8 | 16 |
|---|---:|---:|---:|---:|---:|
| Per-worker value | 27 | 54 | 104 | 200 | 229 |
| Shared, read | 29 | 53 | 107 | 219 | 242 |
| Shared, atomic counter | 26 | 34 | 57 | 60 | 72 |
| One mutex (no key lookup) | 165 | 57 | 31 | 23 | 16 |
| One cross-thread box | 31 | 10 | 5 | 2.7 | 1.8 |

With about 0.45 microseconds of work per operation:

| With work | 1 | 2 | 4 | 8 | 16 |
|---|---:|---:|---:|---:|---:|
| No decoration | 2.26 | 4.45 | 8.82 | 17.4 | 25.8 |
| Per-worker value | 2.05 | 3.84 | 8.16 | 16.3 | 22.9 |
| Shared, read | 2.04 | 3.84 | 8.03 | 16.1 | 22.8 |
| Shared, atomic counter | 2.07 | 3.75 | 7.89 | 15.5 | 22.5 |
| One mutex | 2.16 | 3.98 | 8.40 | 16.4 | 13.3 |
| One cross-thread box | 2.16 | 3.85 | 7.43 | 2.28 | 1.36 |

A lookup costs about 35 to 50 ns.

## Real sockets

`GET /users` through `http.serve_on`, a `Handlers` layer, a fake plugin service that reads the clock, a shared decoration read, and a shared atomic counter. 96 keep-alive connections, one 3-second run each.

| Workers | Requests/s | Failed | Shared counter equals client count |
|---:|---:|---:|---|
| 1 | 196,586 | 0 | yes |
| 2 | 352,160 | 0 | yes |
| 4 | 571,321 | 0 | yes |
| 8 | 680,208 | 0 | yes |

The load client ran on the same machine, so the 8-worker figure probably understates the server. These are single runs of a minimal prototype, not framework performance.

## Consequences for the spec

- Make multi-threaded serving a goal, with a `listen`-style API taking the build function and worker count.
- Add `decorateShared`. State that plugin functions run once for the primary and once per worker.
- Rename `registerShared` (for example `registerInline`), so "shared" only means shared between threads.
- Make `Handlers` `shareable`, and require it of plugin services.
- Run `OnClose` once per worker, and add a once-per-process hook for shared values.
- Replace the `serve_sharded_until` note under Known limits.

## Limits and untested areas

- Handlers are synchronous. A slow handler blocks every other connection on its worker.
- Borrowing the same shared key again inside its own callback still fails as in use.
- Not tested: mutex-backed decorations read by key, request decorations under threads, a real database pool, uneven connection distribution, and failure of one worker.
