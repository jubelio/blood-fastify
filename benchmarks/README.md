# Benchmarks

Compares blood-fastify with Node [Fastify](https://fastify.dev) in Docker. You
need Docker with Compose, bash, and at least 2 physical cores (5 for every case).
Blood, Node, and the load generator are inside the images.

```sh
benchmarks/run.sh              # the full comparison, about 21 minutes
benchmarks/run.sh --quick      # about 2.5 minutes, to check that it works
benchmarks/run.sh --save       # also write a report to docs/reports/
benchmarks/run.sh --allow-poll # measure even without io_uring, see below
benchmarks/run.sh clean        # remove the images
```

Close other programs before a full run. Numbers from different machines, or from
`--quick`, can't be compared.

## What it measures

| Case | Request | Shows |
|---|---|---|
| GET | `/` returns a small JSON object | routing and JSON output |
| POST | `/` parses and returns a small JSON body | the same, plus JSON input |
| Slow | `/slow` waits 50 ms | the cost of synchronous handlers |
| GET while 10 slow clients run | GETs on `/`, while 10 more connections request `/slow` | how much slow requests hold up fast ones |

GET and POST follow [fastify/benchmarks](https://github.com/fastify/benchmarks),
which sends 10 pipelined requests at a time. Real clients rarely do that, so each
also runs without pipelining.

The last case counts only the fast requests, without pipelining. It is measured for
at least 10 s, also with `--quick`.

By default, a blood-fastify worker serves one request at a time, while Fastify
serves others as it waits. Fastify wins the slow case by a wide margin. If your
handlers wait on a database or another service, the last two cases are closer to
your app than the others are. The number of the last case can differ a lot between
runs, likely because of which workers the slow connections reach: a worker that got
none would stay fast.

Each case runs with 1 worker and with 4. Fastify uses `node:cluster` for 4. With 4
workers, blood-fastify also runs with `blocking: 64`, which runs the
handlers on 64 threads of their own. A second table compares that with `blocking: 0`
and Fastify. Before measuring, the script checks that all servers give the same
answers.

## Reading the table

- **Numbers** are the median of all rounds.
- **not saturated:** the server had CPU time to spare, so something else set the
  limit: the load generator, or connections spread unevenly between workers. Read
  the number as "at least this much".
- **failed:** a round had errors or never finished. `run.sh` then exits with 1.

## `io_uring`

Blood's HTTP server uses `io_uring` on Linux, and quietly switches to a different
event loop, `Poll`, where it can't. Docker's default seccomp profile blocks
`io_uring`, so both servers run with `seccomp=unconfined`. They have no network
access beyond their own loopback.

Some container runtimes and hosts block `io_uring` anyway. `run.sh` then stops,
unless you pass `--allow-poll`, which marks the results.

## Cleanup

Containers are removed when the script ends, fails, or is stopped with Ctrl-C. It
publishes no ports and creates no networks or volumes. If it was killed outright,
`run.sh clean` removes what is left.

`clean` leaves Docker's build cache, and any `node` and `debian` base images, because
other projects may use them.

## Changing it

- **Blood version:** `run.sh` builds with the version in `package.lock`. When that
  changes, update `BLOOD_VERSION` and both checksums in `Dockerfile` from the
  release's `SHA256SUMS.txt`. The build fails until they match.
- **Tests:** `benchmarks/run_test.sh` runs the script against real containers and
  removes the images at the end.
