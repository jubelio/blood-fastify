# Docker benchmark

Date: 2026-12-29. Written by `benchmarks/run.sh --save`.

- Commit: 07fed84
- CPU: AMD Ryzen 7 5700G with Radeon Graphics
- Kernel: 7.4.0-6-cachyos
- Container runtime: CachyOS 29.10.2
- Blood 0.0.25, Node 26.12.1, Fastify 5.12.10, autocannon 9.0.0

| Case | Workers | Pipelining | blood-fastify req/s | Fastify req/s | Ratio | blood-fastify p99 | Fastify p99 | Notes |
|---|---:|---:|---:|---:|---:|---:|---:|---|
| GET | 1 | 10 | 544,755 | 128,065 | 4.25x | 2 ms | 10 ms |  |
| GET | 1 | 1 | 234,459 | 104,201 | 2.25x | 0 ms | 1 ms |  |
| POST | 1 | 10 | 454,752 | 63,661 | 7.14x | 2 ms | 29 ms |  |
| POST | 1 | 1 | 215,385 | 56,759 | 3.79x | 0 ms | 2 ms |  |
| Slow (50 ms) | 1 | 1 | 18 | 395 | 0.05x | 8295 ms | 51 ms |  |
| GET | 4 | 10 | 754,292 | 400,241 | 1.88x | 2 ms | 6 ms | blood-fastify not saturated |
| GET | 4 | 1 | 427,526 | 301,978 | 1.42x | 0 ms | 0 ms |  |
| POST | 4 | 10 | 731,132 | 226,732 | 3.22x | 2 ms | 8 ms | blood-fastify not saturated |
| POST | 4 | 1 | 422,199 | 203,448 | 2.08x | 0 ms | 1 ms |  |
| Slow (50 ms) | 4 | 1 | 79 | 394 | 0.20x | 452 ms | 51 ms |  |

Median of 3 round(s) of 10 s, each after 5 s of warm-up. 100 connections; 20 and no warm-up for the slow case.

## Reading

Blood used `io_uring`, its default loop on Linux. The
[first report](2026-12-29-docker-benchmark.md) measured the `Poll` loop on the same
machine, under a different container runtime.

- **Small, fast handlers:** with 1 worker, blood-fastify served 2.3 times (GET) and
  3.8 times (POST) as many requests as Fastify without pipelining.
- **Against the first report:** blood-fastify gained 13% in those two cases, and
  Fastify 4% and 1%. That suggests `io_uring` helps, but the runtime changed as well,
  so this is not a clean comparison of the two loops.
- **Handlers that wait:** nothing changed. Fastify wins clearly, 395 requests/s
  against 18 with 1 worker and 394 against 79 with 4, because a waiting handler
  blocks its blood-fastify worker.
- **Slowest replies:** with 1 worker, the slow case's p99 was 8.3 s here against
  1.9 s in the first report. Some connections waited far longer than the 1 s that
  taking turns would give. The cause was not investigated.
- **4 workers:** blood-fastify used nearly all its CPU time without pipelining, so
  1.4 times (GET) and 2.1 times (POST) are fair ratios. With pipelining its numbers
  are lower bounds.
- **Not measured:** many routes, hooks, large bodies, and real I/O.
