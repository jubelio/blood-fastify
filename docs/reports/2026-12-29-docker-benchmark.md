# Docker benchmark

Date: 2026-12-29. Written by `benchmarks/run.sh --save`.

- Commit: 801c3aa
- CPU: AMD Ryzen 7 5700G with Radeon Graphics
- Kernel: 7.4.0-6-cachyos
- Container runtime: Kiri 27.5.1
- Blood 0.0.25, Node 26.12.1, Fastify 5.12.10, autocannon 9.0.0

| Case | Workers | Pipelining | blood-fastify req/s | Fastify req/s | Ratio | blood-fastify p99 | Fastify p99 | Notes |
|---|---:|---:|---:|---:|---:|---:|---:|---|
| GET | 1 | 10 | 521,090 | 126,304 | 4.13x | 2 ms | 10 ms |  |
| GET | 1 | 1 | 208,296 | 101,093 | 2.06x | 0 ms | 1 ms |  |
| POST | 1 | 10 | 430,296 | 62,480 | 6.89x | 2 ms | 30 ms |  |
| POST | 1 | 1 | 191,052 | 57,926 | 3.30x | 1 ms | 2 ms |  |
| Slow (50 ms) | 1 | 1 | 18 | 394 | 0.05x | 1905 ms | 51 ms |  |
| GET | 4 | 10 | 747,696 | 397,919 | 1.88x | 2 ms | 5 ms | blood-fastify not saturated |
| GET | 4 | 1 | 423,910 | 291,948 | 1.45x | 0 ms | 0 ms | blood-fastify not saturated |
| POST | 4 | 10 | 704,246 | 221,845 | 3.17x | 2 ms | 9 ms | blood-fastify not saturated |
| POST | 4 | 1 | 424,908 | 202,766 | 2.10x | 0 ms | 1 ms | blood-fastify not saturated |
| Slow (50 ms) | 4 | 1 | 79 | 395 | 0.20x | 701 ms | 51 ms |  |

**Blood used its `Poll` event loop**, because `io_uring` was unavailable in this container. These numbers do not show its default loop on Linux.

Median of 3 round(s) of 10 s, each after 5 s of warm-up. 100 connections; 20 for the slow case.

## Reading

- **Small, fast handlers:** with 1 worker, blood-fastify served 2.1 to 3.3 times as
  many requests as Fastify without pipelining. The 4.1 and 6.9 times with pipelining
  say little about real clients, which rarely pipeline.
- **Handlers that wait:** Fastify wins clearly, 394 requests/s against 18 with
  1 worker and 395 against 79 with 4. A blood-fastify worker is blocked while a
  handler waits. More connections would widen the gap, because Fastify's limit here
  is the 20 connections.
- **4 workers:** blood-fastify had CPU time to spare in every fast case, so those
  numbers are lower bounds and the ratios are not reliable. This run does not show
  whether the load generator or uneven connections set the limit.
- **Not measured:** the `io_uring` loop, many routes, hooks, large bodies, and real I/O.
