# Docker benchmark

Date: 2026-12-29. Written by `benchmarks/run.sh --save`.

- Commit: dbee2cc
- CPU: AMD Ryzen 7 5700G with Radeon Graphics
- Kernel: 7.4.0-6-cachyos
- Container runtime: Kiri 27.5.1
- Blood 0.0.25, Node 26.12.1, Fastify 5.12.10, autocannon 9.0.0

| Case | Workers | Pipelining | blood-fastify req/s | Fastify req/s | Ratio | blood-fastify p99 | Fastify p99 | Notes |
|---|---:|---:|---:|---:|---:|---:|---:|---|
| GET | 1 | 10 | 518,104 | 118,880 | 4.36x | 3 ms | 12 ms |  |
| GET | 1 | 1 | 207,212 | 99,821 | 2.08x | 0 ms | 1 ms |  |
| POST | 1 | 10 | 437,332 | 58,362 | 7.49x | 2 ms | 33 ms |  |
| POST | 1 | 1 | 190,905 | 56,048 | 3.41x | 1 ms | 2 ms |  |
| Slow (50 ms) | 1 | 1 | 20 | 396 | 0.05x | 1905 ms | 51 ms |  |
| GET | 4 | 10 | 715,672 | 360,072 | 1.99x | 2 ms | 6 ms | blood-fastify not saturated |
| GET | 4 | 1 | 414,594 | 283,492 | 1.46x | 0 ms | 1 ms | blood-fastify not saturated |
| POST | 4 | 10 | 710,180 | 222,038 | 3.20x | 2 ms | 9 ms | blood-fastify not saturated |
| POST | 4 | 1 | 414,761 | 198,983 | 2.08x | 0 ms | 1 ms | blood-fastify not saturated |
| Slow (50 ms) | 4 | 1 | 80 | 396 | 0.20x | 701 ms | 51 ms |  |

**Blood used its `Poll` event loop**, because `io_uring` was unavailable in this container. These numbers do not show its default loop on Linux.

Median of 3 round(s) of 10 s, each after 5 s of warm-up. 100 connections; 20 and no warm-up for the slow case.

## Reading

- **Small, fast handlers:** with 1 worker, blood-fastify served 2.1 times (GET) and
  3.4 times (POST) as many requests as Fastify without pipelining. The 4.4 and 7.5
  times with pipelining say little about real clients, which rarely pipeline.
- **Handlers that wait:** Fastify wins clearly, 396 requests/s against 20 with
  1 worker and 396 against 80 with 4. A blood-fastify worker is blocked while a
  handler waits. More connections would widen the gap, because Fastify's limit here
  is the 20 connections.
- **4 workers:** blood-fastify had CPU time to spare in every fast case, so those
  numbers are lower bounds and the ratios are not reliable. This run does not show
  whether the load generator or uneven connections set the limit.
- **Not measured:** the `io_uring` loop, many routes, hooks, large bodies, and real I/O.
