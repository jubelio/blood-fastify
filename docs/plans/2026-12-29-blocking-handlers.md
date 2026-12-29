# Blocking Handler Threads Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** `ListenOptions.blocking` runs requests on separate threads, so a waiting handler no longer stops other connections.

**Architecture:** With `blocking > 0`, workers become connection loops that hold no app. A custom `http.WorkerLane` sends each request through one shared `Channel` to blocking threads, each with its own app. An `http.OffloadQueue` per loop carries replies back.

**Tech Stack:** Blood 0.0.26, stock `pkg/http`, the Docker benchmark in `benchmarks/`.

**Spec:** `docs/specs/2026-12-29-blocking-handlers-design.md`

## Global Constraints

- `blocking: u64 = 0` by default. 0 must take today's code path (`run_worker`, `http.serve_on`), with no change in behavior or speed.
- Thread check: `workers + blocking + 2 > std.tasks.Tasks.carrier_limit()` returns `FST_ERR_LISTEN`, without overflow for huge values.
- At most 1,024 unfinished requests per worker, then 503 with `Retry-After: 1`. The channel holds `workers * 1024`.
- `max_response_bytes` is `std.u64.MAX`.
- No `fn` pointer in the state of any layer around `http.serve_exchange_on` ([anomalyco/blood#10445](https://github.com/anomalyco/blood/issues/10445)).
- Use the `blood` skill for `.blood` files. Finish each task with `blood test`, `blood check`, and `blood lint`.
- Work on `feat/blocking-handlers`. Test ports: 18483 and up.
- A prototype is in the spike report, `docs/reports/2026-12-28-slow-handlers-and-database-pool-spike.md`. Use it for API shapes. It ignores errors and has a reply limit, so do not copy it whole.

## Review Focus

1. **A reply over 16 MiB:** delivered in full, as with `blocking: 0`. (Task 1)
2. **A client that disconnects while its handler runs:** the server keeps serving, and the finished reply goes to nobody else. (Task 2)
3. **`stop` with requests still queued:** they are cancelled after `drain_ms`, never run, and `listen` returns. (Task 2)
4. **The port is taken, or an app fails to build on a blocking thread:** `listen` returns the error and does not hang on threads waiting for work. (Task 2)
5. **Pipelined requests on one connection:** replies arrive in request order. (Task 1)

---

### Task 1: Serve requests on blocking threads

**Files:**
- Create: `blocking.blood`, `blocking_tests.blood`
- Modify: `serve.blood`, `transport.blood`

**Interfaces:**
- Produces: `ListenOptions.blocking: u64 = 0`
- Produces, in `blocking.blood`: `priv fn run_blocking(options: ListenOptions, count: u64, view: SharedView, stop: std.sync.Atomic<bool>) -> Option<FastifyError>`, the counterpart of `run_workers`, with the same `needs`
- Produces, in `transport.blood`: `priv fn answer(app: Fastify, req: http.Request) -> http.Response needs { Handlers }`, the body of `HttpApp.handle` moved out so both paths share it

- [ ] **Step 1: Write failing tests in `blocking_tests.blood`**

  Follow `serve_tests.blood` for starting and stopping a server on a real socket.

  - `"blocking threads give the same replies"`: serve one app with `blocking: 0`, then `blocking: 2`, both with 2 workers. For each request below, assert that status, headers except `Date`, and body are equal:
    - every method in `http.Method` except `Connect`, on `/`, `/items/7?q=a%20b`, and `/nope`
    - a POST with a JSON body, one with invalid JSON, and one with an unsupported content type
    - a route whose hook sets a header, and one whose handler returns an error
    - `/a/../b`, which must return `{"message":"Route GET:/a/../b not found","error":"Not Found","statusCode":404}`
  - `"a large reply arrives whole"`: a 20,000,000 byte reply with `blocking: 1`.
  - `"pipelined replies keep their order"`: one socket sends `GET /slow` (100 ms), `GET /a`, and `GET /b` together; replies arrive in that order.
  - `"a waiting handler does not stop other requests"`: 1 worker, `blocking: 2`. While `/slow` waits 500 ms, `/fast` answers in under 250 ms.
  - `"each blocking thread builds and closes one app"`: 2 workers, `blocking: 3`. `init` once, `close` four times, and `shared` once and last.

- [ ] **Step 2: Run `blood test blocking_tests.blood`.** Expected: refused, because `ListenOptions` has no field `blocking`.

- [ ] **Step 3: Implement**

  - The loop's `Exchange` layer registers `/` and `/*rest` for every method except `Connect` as `.Worker {}`, with a unique id for each. Its `handle` answers unmatched paths with the same 404 body the framework writes. Reuse that code rather than copying the text.
  - `listen` calls `run_blocking` when `blocking > 0`, otherwise `run_workers`.
  - Listener choice, `tick_ms`, `drain_ms`, and error mapping are the same as in `serve_worker`. Share them.
  - Doc comment on the field: `/// Threads that run handlers, so that one that waits does not stop other connections. 0 runs handlers on the workers.`

- [ ] **Step 4: Run `blood test`.** Expected: all pass, including the 143 existing tests.

- [ ] **Step 5: Commit** as `run handlers on separate threads with blocking`.

---

### Task 2: Full queue, shutdown, and failures

**Files:**
- Modify: `blocking.blood`, `serve.blood`
- Test: `blocking_tests.blood`

**Interfaces:**
- Consumes: `run_blocking`
- Produces: `priv const MAX_UNFINISHED: u64 = 1024`, passed to the lane as a parameter, so tests can use a small limit

- [ ] **Step 1: Write the tests**

  - `"a full queue answers 503"`: limit 2, one blocking thread, 4 concurrent `/slow` requests. Two get 200 and two get 503 with `retry-after: 1`. A later request gets 200.
  - `"stop finishes queued requests in time"`: one thread, 3 queued 100 ms requests, `drain_ms: 2000`. All get 200.
  - `"stop cancels queued requests after the drain"`: one thread, 5 queued 300 ms requests that count their runs, `drain_ms: 100`. `listen` returns `.Ok` in under 1 s and at most 2 handlers ran.
  - `"a client that leaves does not disturb others"`: close the socket during `/slow`, then 20 requests on new sockets all get their own replies.
  - `"startup failures return with blocking threads"`: a taken port gives `FST_ERR_LISTEN`; an app that only fails to build outside the primary gives its own code. Each returns within 2 s.
  - `"too many threads is a startup error"`: `workers: 1, blocking: 100000`, and `workers: 1, blocking: std.u64.MAX`, both give `FST_ERR_LISTEN`.
  - `"serve stops on a signal with blocking threads"`: as the existing signal test, with `blocking: 2`.

- [ ] **Step 2: Run them.** Expected: the full-queue, cancel, failure, and overflow tests fail. Any test that already passes must be shown to fail once, by breaking the behavior it covers.

- [ ] **Step 3: Implement**

  - Order at shutdown: join every loop, set a `cancelled` flag, close the channel, join the blocking threads, cancel what is left in the channel. A thread that receives work after `cancelled` is set cancels it without running it.
  - Any failure, on a loop or a blocking thread, sets `stop`. `run_blocking` returns the first error, including one from closing an app.
  - A thread whose app fails to build must not leave requests waiting: the loops stop, and the steps above cancel them.

- [ ] **Step 4: Run `blood test` three times.** Expected: all pass each time, with no test depending on timing luck.

- [ ] **Step 5: Commit** as `handle a full queue, shutdown and failures with blocking threads`.

---

### Task 3: Benchmark

**Files:**
- Modify: `benchmarks/blood_server/main.blood`, `benchmarks/compose.yaml`, `benchmarks/run.sh`, `benchmarks/run_test.sh`, `benchmarks/README.md`
- Modify: `benchmarks/load/{cases,fire,measure,report}.mjs` and their tests

**Interfaces:**
- Consumes: `ListenOptions.blocking`
- Produces: `BLOCKING` environment variable (missing means 0; anything but a number is an error); case `mixed-p1`; server name `blood-blocking` in result rows

- [ ] **Step 1: Write failing tests**

  - Blood server: `BLOCKING` parsing gives 0 when missing, 64 for `64`, and an error for `x`.
  - `report.test.mjs`: rows for `blood-blocking` produce a second table, headed `With 64 blocking threads, 4 workers`, comparing `blocking: 0`, `blocking: 64`, and Fastify in req/s and p99 for each case. A failed or missing round there shows `failed` and fails the report. With no 4-worker runs, there is no second table and no failure.
  - A failure in the background load marks the `mixed-p1` row as failed.

- [ ] **Step 2: Run them.** Expected: they fail.

- [ ] **Step 3: Implement**

  - `mixed-p1`, titled `GET while 10 slow clients run`: the GET case without pipelining, with 10 extra connections requesting `/slow` throughout. Only the fast requests count. It runs for every server. Like the slow case, it has no warm-up and never gets a "not saturated" note.
  - `blood-blocking` is the `blood` service with `BLOCKING=64`. It runs only with 4 workers, inside the existing round and order swapping.
  - Update the note under the tables, and the README's case list and run time.

- [ ] **Step 4: Run** the load tests, the Fastify tests, `benchmarks/run_test.sh`, and `benchmarks/run.sh --quick`. Expected: all pass, both tables print, and no containers are left.

- [ ] **Step 5: Commit** as `benchmark blocking threads`.

---

### Task 4: Docs and a saved report

**Files:**
- Modify: `README.md`, `docs.md`
- Create: a report, written by `benchmarks/run.sh --save`

- [ ] **Step 1: Update the docs**

  - `README.md`: the note on synchronous handlers recommends `blocking` for handlers that wait, instead of raising `workers`.
  - `docs.md`, Threading model: how a request moves with `blocking`, which thread owns `decorate` values, close hook counts, the 503, and shutdown.
  - `docs.md`, Connection pools: size the pool to at most `blocking` when it is on, otherwise to at most `workers`.
  - `docs.md`, Limitations: the slow-handler row points to `blocking`; add a row for `..` paths.
  - `docs.md`, errors: `FST_ERR_LISTEN` counts blocking threads too.

- [ ] **Step 2: Run** `python3 tools/check_docs.py`, `blood test`, `blood check`, and `blood lint`. Expected: all pass. Commit as `document blocking threads`.

- [ ] **Step 3: Run `benchmarks/run.sh --save`** on an idle machine. Expected: exit 0 and no failed cells. With `blocking: 0`, results are within 5% of `docs/reports/2026-12-29-docker-benchmark-2.md`. If not, compare against `main` on the same machine before drawing conclusions, since the Blood version changed too.

- [ ] **Step 4: Add a short reading of the results** to the report and commit as `add a benchmark report with blocking threads`.
