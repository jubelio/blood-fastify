# Docker Benchmark Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** One command that compares blood-fastify with Node Fastify in Docker and leaves no containers behind.

**Architecture:** One multi-stage Dockerfile builds three images: the Blood server, the Fastify server, and the load generator. `run.sh` drives Docker Compose, one server at a time. Measuring, checking, and reporting are small Node scripts in the load image, so the host needs only Docker and bash.

**Tech Stack:** Blood 0.0.25, Node 26.12.1, Fastify 5.12.10, autocannon 9.0.0, Docker Compose v2 or later.

**Spec:** `docs/specs/2026-12-29-docker-benchmark-design.md`

## Global Constraints

- All new code lives in `benchmarks/`. The only other files changed are `workspace.blood`, `README.md`, and `docs/`.
- Base images: `node:26.12.1-trixie-slim` and `debian:trixie-slim`. npm versions are exact, with a committed `package-lock.json` and `npm ci`.
- Image names: `blood-fastify-bench/{blood,fastify,load}`. Every container and network has the label `blood-fastify.bench=true`.
- Both servers run with `seccomp=unconfined`, listen on `127.0.0.1:3000`, and read the worker count from the `WORKERS` environment variable.
- No published ports, volumes, or bind mounts.
- Never run a Docker `prune` command or remove an image outside `blood-fastify-bench/`.
- Load: 100 connections, 5 autocannon workers (20 connections each), 20 s request timeout. Full: 5 s warm-up, 10 s measured, 3 rounds. `--quick`: 1 s, 2 s, 1 round.
- Use the `blood` skill when writing `.blood` files.
- Work on a branch named `docker-benchmark`, not `main`.

## Review Focus

1. **Ctrl-C during a build or a measurement:** no container or network remains, and the exit code is 130. (Task 4)
2. **`io_uring` disabled by the host kernel** (`kernel.io_uring_disabled`): stop with a message naming the cause, with no results. (Task 4)
3. **Fewer than 5 physical cores:** skip the 4-worker cases with a notice; with fewer than 2, stop. (Task 3)
4. **A server that crashes or returns errors mid-run:** the row says `failed`, never a number, and the exit code is 1. (Tasks 3 and 4)
5. **A second `--save` on the same day:** the earlier report is not overwritten. (Task 4)

---

### Task 1: Blood server and image

**Files:**
- Create: `benchmarks/blood_server/package.blood`, `benchmarks/blood_server/main.blood`
- Create: `benchmarks/Dockerfile`, `benchmarks/Dockerfile.dockerignore`
- Modify: `workspace.blood` (add member `"benchmarks/blood_server"`)

**Interfaces:**
- Produces: package and namespace `blood_server`, entry `blood_server.main`; Dockerfile target `blood`.

- [ ] **Step 1: Create the branch, then write failing tests in `main.blood`**

Follow `examples/json` for the manifest and `examples/services` for a `.Service` handler. Using `app.inject`, one test per route:

| Request | Expected |
|---|---|
| `GET /` | 200, `{"hello":"world"}` |
| `POST /` with `{"hello":"ada"}` | 200, `{"hello":"ada"}` |
| `POST /` with `{}` | 400 |
| `GET /slow` | 200, `{"hello":"world"}`, using a fake clock that records one 50 ms sleep |

- [ ] **Step 2: Run `blood test`.** Expected: the new tests fail because the routes are missing.

- [ ] **Step 3: Implement the routes and `main`**

  - One `@derive(std.Json) pub struct Payload { pub hello: str }` serves both directions; POST uses `request.body_as<Payload>()`.
  - `/slow` is a `.Service` handler that calls `std.sys.Clock.sleep(std.time.millis(50))`.
  - `main` calls `blood_fastify.serve` on port 3000. A missing or invalid `WORKERS` prints an error and returns 1, so a run can't silently use the default of one worker per CPU.

- [ ] **Step 4: Run `blood test && blood check && blood lint`.** Expected: all pass.

- [ ] **Step 5: Write the Dockerfile's `blood-build` and `blood` stages**

  - The build context is the repository root. The ignore file excludes `.git`, `.superpowers`, `docs`, `assets`, and `**/node_modules`.
  - `ARG BLOOD_VERSION=0.0.25`. Download `https://github.com/anomalyco/blood/releases/download/v${BLOOD_VERSION}/blood-${BLOOD_VERSION}-linux-<arch>.tar.gz` and verify it with `sha256sum -c`:
    - `amd64` → `x86_64`: `0c5e90877eda2a174500dbe02f37b35b0c5e771a7e60919b3eb42cb517fd7e84`
    - `arm64` → `arm64`: `68a0dd09f4386ee8a39c4120857e015fc94afa1830ca98341bb7a0fb294b2249`
  - Fail the build unless `package.lock` contains `refs/tags/v${BLOOD_VERSION}`.
  - Download the toolchain before `COPY`, so source changes don't download it again.
  - Build `blood_server.main` with `--release`. Install a C toolchain only if the build needs one.
  - The `blood` stage is `debian:trixie-slim` plus the binary, which runs as PID 1.

- [ ] **Step 6: Verify the image**

Run: `docker build -f benchmarks/Dockerfile --target blood -t blood-fastify-bench/blood .`, then start it with `--rm -d -e WORKERS=2 --security-opt seccomp=unconfined` and run `ls -l /proc/1/fd` inside it.
Expected: at least 2 links to `anon_inode:[io_uring]`. Repeat without `--security-opt`; expected: none. If this doesn't tell the two apart, stop and revise the check in Task 4. Stop both containers.

- [ ] **Step 7: Commit**, including the spec and this plan: `add the Blood benchmark server and image`

### Task 2: Fastify server

**Files:**
- Create: `benchmarks/fastify_server/{package.json,package-lock.json,app.js,server.js,app.test.js}`
- Modify: `benchmarks/Dockerfile` (target `fastify`)

**Interfaces:**
- Produces: `app.js` exports `build(): FastifyInstance`; `server.js` listens; Dockerfile target `fastify`.

- [ ] **Step 1: Write failing `node:test` tests** using `build().inject`, with the first, second, and fourth rows of Task 1's table. `/slow` must take at least 45 ms in real time.

- [ ] **Step 2: Run them in Docker.** Expected: fail, `build` is not defined.

- [ ] **Step 3: Implement**

  - Use the response schema from `fastify/benchmarks`: a 200 object with a string `hello`. Default Fastify options, so no logger.
  - POST sends `req.body`; `/slow` awaits `setTimeout` from `node:timers/promises` for 50 ms.
  - `WORKERS=1` runs in a single process without `node:cluster`; a higher value forks that many workers. If a worker exits, the primary exits with 1. Reject a missing or invalid value.
  - Set `NODE_ENV=production` in the image.

- [ ] **Step 4: Run the tests again.** Expected: pass.

- [ ] **Step 5: Commit**: `add the Fastify benchmark server`

### Task 3: Load generator

**Files:**
- Create: `benchmarks/load/{package.json,package-lock.json}`
- Create: `benchmarks/load/{cases,topology,check,measure,report}.mjs`
- Test: `benchmarks/load/{topology,report}.test.mjs`
- Modify: `benchmarks/Dockerfile` (target `load`)

**Interfaces:**
- `cases.mjs`: `CASES`, an array of `{ id, method, path, body?, pipelining }` with ids `get-p10`, `get-p1`, `post-p10`, `post-p1`, `slow-p1`.
- `topology.mjs`: `plan(lscpu: string): { workers: number[], server: Record<number, string>, load: string }`, where the strings are cpusets. As a command it reads `lscpu -p=CPU,CORE,SOCKET` and prints shell assignments `WORKER_COUNTS`, `SERVER_CPUS_1`, `SERVER_CPUS_4`, `LOAD_CPUS`.
- `check.mjs`: waits up to 10 s for port 3000, then checks every case. Exits 1 with the difference.
- `measure.mjs <server> <workers> <round> <warmupSeconds> <seconds>`: prints one JSON line per case: `{ server, workers, round, case, rps, p99, cpus, failed }`.
- `report.mjs`: reads those lines on stdin, prints a Markdown table, and exits 1 if any case failed. Exports `render(rows): { markdown: string, failed: boolean }`.

- [ ] **Step 1: Write failing tests**

`topology.test.mjs`, for `plan`:
  - 8 cores / 16 threads, with siblings `n` and `n+8`: `workers` is `[1, 4]`, `server[1]` is `0,8`, `server[4]` is `0,1,2,3,8,9,10,11`, `load` is `4,5,6,7,12,13,14,15`.
  - 4 cores without SMT: `workers` is `[1]`, `server[1]` is `0`, `load` is `1,2,3`.
  - 1 core: throws an error containing `at least 2 physical cores`.
  - Two sockets that reuse core ids: counted as different cores.

`report.test.mjs`, for `render`:
  - Three rounds of 100, 300, and 200 requests/s show 200, the median.
  - Blood at 200 and Fastify at 100 show `2.00x`.
  - A server using 0.5 CPUs with 1 worker is marked `not saturated`; 0.95 is not marked; `slow-p1` is never marked.
  - One failed round makes that server's cell `failed`, omits the ratio, and sets `failed` to true. So does a missing round.

- [ ] **Step 2: Run them in Docker.** Expected: fail, modules missing.

- [ ] **Step 3: Implement**

  - The server gets the first `workers` physical cores with their siblings. The load generator gets every core after the largest server set, so its CPUs are the same for all cases.
  - `check.mjs` compares status, body, and media type (ignoring parameters such as `charset`) with fixed expected values. For pipelined cases it also sends 10 requests in one write over a raw socket and expects 10 replies.
  - `measure.mjs` calls autocannon from code. `cpus` is the server's CPU time divided by elapsed time. The container shares the server's PID namespace, so sum `utime + stime` from `/proc/<pid>/stat` over every process except its own, before and after the measured run.
  - `failed` is true if `errors`, `timeouts`, or `non2xx` is above 0, or if no request completed.
  - A server is saturated when its median `cpus` is at least `0.9 * workers`.
  - Table columns: case, workers, blood-fastify req/s, Fastify req/s, ratio, both p99 values, notes.

- [ ] **Step 4: Run the tests again.** Expected: pass.

- [ ] **Step 5: Commit**: `add the benchmark load generator`

### Task 4: Runner and cleanup

**Files:**
- Create: `benchmarks/compose.yaml`, `benchmarks/run.sh` (executable)
- Test: `benchmarks/run_test.sh` (executable)

**Interfaces:**
- Consumes: the three Dockerfile targets and the commands from Task 3.
- Produces: `run.sh [--quick] [--save]` and `run.sh clean`.

- [ ] **Step 1: Write `run_test.sh`**

After each case, assert that `docker ps -aq --filter label=blood-fastify.bench=true` and the matching `docker network ls` are empty:
  - `--quick` exits 0 and prints a table with every case.
  - SIGINT to the process group during a measurement exits 130.
  - With `BENCH_SECCOMP=builtin`, it exits 1, mentions `io_uring`, and prints no table.
  - Killing the server container during a measurement exits 1.
  - An unknown option exits 2 with usage.
  - `clean` removes the three images and leaves `node:26.12.1-trixie-slim` in place.

- [ ] **Step 2: Run it.** Expected: fails, `run.sh` is missing.

- [ ] **Step 3: Write `compose.yaml`**

  - Services `blood`, `fastify`, `load-blood`, and `load-fastify`. Each load service uses `network_mode: service:<server>` and `pid: service:<server>`.
  - `cpuset` and `WORKERS` come from variables set by `run.sh`. Servers use `security_opt: ["seccomp=${BENCH_SECCOMP:-unconfined}"]`.
  - `fastify` sets `init: true`, so stopping it also stops its cluster workers.

- [ ] **Step 4: Write `run.sh`**

  - Use the project name `blood-fastify-bench-$$`. An `EXIT` trap runs `docker compose down --volumes --remove-orphans`; `INT` exits 130 and `TERM` exits 143.
  - Order: build, read the topology, then for each round, worker count, and server: start, check, measure, remove. Swap the server order every round.
  - After Blood passes its check, count the `io_uring` links in `/proc/1/fd`. If there are fewer than `WORKERS`, stop with a message naming seccomp and `kernel.io_uring_disabled`.
  - Progress goes to stderr and the table to stdout. If a server dies, record its cases as failed, continue, and still print the table.
  - `--save` writes `docs/reports/YYYY-MM-DD-docker-benchmark.md`, adding `-2`, `-3`, and so on if it exists. Include the commit and whether the tree was dirty, CPU model, kernel, versions, settings, and the table. `--quick --save` is refused with exit 2, because a quick run isn't a result.
  - `clean` removes labelled containers and networks left by a killed run, then the three images. It succeeds when there is nothing to remove.

- [ ] **Step 5: Run `benchmarks/run_test.sh`.** Expected: all pass.

- [ ] **Step 6: Check `--save` twice** in a temporary clone. Expected: two reports, the first unchanged.

- [ ] **Step 7: Commit**: `add the benchmark runner`

### Task 5: Documentation and first result

**Files:**
- Create: `benchmarks/README.md`, `docs/reports/<date>-docker-benchmark.md`
- Modify: `README.md` (link under "Learn more")

- [ ] **Step 1: Write `benchmarks/README.md`**: requirements, the commands, what each case measures, how to read `not saturated`, what cleanup leaves behind, that `seccomp=unconfined` is used and why, and how to update the Blood version and checksums. State that results from different machines can't be compared, and that the slow case shows the cost of synchronous handlers.

- [ ] **Step 2: Run `benchmarks/run.sh --save`** on an otherwise idle machine. Expected: exit 0, no failed cases, no containers left.

- [ ] **Step 3: Add a short reading of the results to the report**, including the cases where Fastify wins and any marked `not saturated`. Put no performance claim in the main README.

- [ ] **Step 4: Run `blood test && blood check && blood lint && python3 tools/check_docs.py`.** Expected: all pass.

- [ ] **Step 5: Commit**: `document the benchmark and add the first report`
