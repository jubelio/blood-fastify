# Docker benchmark design

Status: Approved
Date: 2026-12-29

## Intent

Developers should be able to compare blood-fastify with Node Fastify using one
command, without installing Blood, Node, or a load tool, and without leaving
containers behind.

## Approaches

1. **Docker Compose with separate server and load containers (picked):** clean
   CPU separation and cleanup; needs a little more setup.
2. **One container for everything:** simpler, but the server and the load
   generator cannot be given separate CPUs cleanly.
3. **Blood on the host, Fastify in Docker:** compares two different environments
   and needs a local Blood toolchain.

## Design

- **Files:** everything lives in `benchmarks/`: both servers, the Compose file,
  and `run.sh`. The Blood app is a workspace member and uses `source: .Path`, so
  it is built from the current checkout and covered by `blood check`.
- **Commands:**
  - `run.sh`: build, check, measure, and print a table.
  - `run.sh --quick`: a short pass to check that everything works.
  - `run.sh --save`: also write a report to `docs/reports/`.
  - `run.sh --allow-poll`: measure even where `io_uring` is unavailable.
  - `run.sh clean`: remove the images this benchmark built.
- **Cases:** each runs with 1 and 4 workers. Fastify uses `node:cluster` for 4.

  | Case | Request | Pipelining |
  |---|---|---|
  | GET | `/` returns `{"hello":"world"}` | 10 and 1 |
  | POST | `/` echoes the parsed JSON body | 10 and 1 |
  | Slow | `/slow` waits 50 ms, then returns the GET body | 1 |

- **Servers:** Fastify keeps the response schemas from `fastify/benchmarks`. Its
  slow handler awaits; Blood's blocks its worker, as handlers do today.
- **Load:** `autocannon` with several workers and 100 connections, or 20 for
  the slow case. Each case but the slow one gets a warm-up, and all get three
  measured rounds, alternating between servers.

## Constraints

- **`io_uring`:** Blood's HTTP server uses it on Linux and silently falls back to
  `Poll` when it is unavailable. Docker's default seccomp profile blocks it, so
  both servers run with `seccomp=unconfined`. The script stops if `io_uring` is
  still not in use. Some container runtimes block `io_uring` whatever the profile
  says (Kiri does). `run.sh --allow-poll` measures the `Poll` loop there and labels
  the results.
- Blood is built with `--release`, using the version in `package.lock` (0.0.25),
  and the downloaded toolchain is checked against its published SHA-256.
- Only one server runs at a time.
- Servers and load generator use separate physical cores, including SMT siblings.
  They are pinned with `taskset`, because some runtimes ignore Docker's `cpuset`.
- The load container shares the server's network namespace, so traffic stays on
  loopback. No host ports are published and no volumes are used.
- Containers and the network are removed on success, failure, and Ctrl-C. Images
  stay until `run.sh clean`. The shared build cache and base images are never
  removed, because other projects may use them.

## Validity checks

- Before measuring, both servers must return the same status, content type, and
  body for every case.
- Any errors, timeouts, or non-2xx replies fail the case.
- The table flags results where the server did not use nearly all its CPUs, except
  for the slow case, which is expected to be idle.

## Out of scope

CI, other frameworks, and a case with many routes and hooks.

## Verification

Run `--quick` and a full run; check that no containers or networks remain after
success, a forced failure, and Ctrl-C; check that `clean` removes only this
benchmark's images; run `blood check`, `blood lint`, and `blood test`.
