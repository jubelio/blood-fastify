# Docker benchmark

Date: 2026-12-29. Written by `benchmarks/run.sh --save`.

- Commit: eddbb85
- CPU: AMD Ryzen 7 5700G with Radeon Graphics
- Kernel: 7.4.0-6-cachyos
- Container runtime: CachyOS 29.10.2
- Blood 0.0.26, Node 26.12.1, Fastify 5.12.10, autocannon 9.0.0

| Case | Workers | Pipelining | blood-fastify req/s | Fastify req/s | Ratio | blood-fastify p99 | Fastify p99 | Notes |
|---|---:|---:|---:|---:|---:|---:|---:|---|
| GET | 1 | 10 | 547,423 | 125,914 | 4.35x | 3 ms | 10 ms |  |
| GET | 1 | 1 | 233,891 | 101,096 | 2.31x | 0 ms | 1 ms |  |
| POST | 1 | 10 | 450,431 | 62,027 | 7.26x | 2 ms | 28 ms |  |
| POST | 1 | 1 | 213,733 | 57,613 | 3.71x | 0 ms | 2 ms |  |
| Slow (50 ms) | 1 | 1 | 18 | 394 | 0.05x | 8301 ms | 51 ms |  |
| GET while 10 slow clients run | 1 | 1 | 110 | 101,694 | 0.00x | 6712 ms | 1 ms |  |
| GET | 4 | 10 | 751,884 | 399,352 | 1.88x | 2 ms | 5 ms | blood-fastify not saturated |
| GET | 4 | 1 | 423,826 | 280,741 | 1.51x | 0 ms | 0 ms |  |
| POST | 4 | 10 | 742,365 | 223,140 | 3.33x | 2 ms | 10 ms | blood-fastify not saturated |
| POST | 4 | 1 | 416,463 | 203,358 | 2.05x | 0 ms | 1 ms |  |
| Slow (50 ms) | 4 | 1 | 79 | 395 | 0.20x | 402 ms | 51 ms |  |
| GET while 10 slow clients run | 4 | 1 | 1,068 | 290,183 | 0.00x | 251 ms | 1 ms |  |

### With 64 blocking threads, 4 workers

| Case | Pipelining | blocking: 0 req/s | blocking: 64 req/s | Fastify req/s | blocking: 0 p99 | blocking: 64 p99 | Fastify p99 | Notes |
|---|---:|---:|---:|---:|---:|---:|---:|---|
| GET | 10 | 751,884 | 353,546 | 399,352 | 2 ms | 4 ms | 5 ms | blocking: 0 not saturated |
| GET | 1 | 423,826 | 313,550 | 280,741 | 0 ms | 0 ms | 0 ms |  |
| POST | 10 | 742,365 | 338,890 | 223,140 | 2 ms | 4 ms | 10 ms | blocking: 0 not saturated |
| POST | 1 | 416,463 | 306,305 | 203,358 | 0 ms | 0 ms | 1 ms |  |
| Slow (50 ms) | 1 | 79 | 396 | 395 | 402 ms | 50 ms | 51 ms |  |
| GET while 10 slow clients run | 1 | 1,068 | 313,160 | 290,183 | 251 ms | 0 ms | 1 ms |  |

Median of 3 round(s) of 10 s, each after 5 s of warm-up. 100 connections; 20 for the slow case. The case with slow clients adds 10 of them. Neither of those two has a warm-up, and the one with slow clients runs for at least 10 s.

## Reading

This is the first report with `ListenOptions.blocking`. Blood used `io_uring`, and
4 workers served each case of the second table.

- **Handlers that wait:** with 64 blocking threads, blood-fastify served 396
  requests/s, level with Fastify's 395 and 5 times the 79 it serves without them. The
  most that 20 connections allow is 400, so this case cannot tell the two apart.
- **Fast requests beside slow ones:** 313,160 requests/s with blocking threads, 8%
  more than Fastify. Without them it was 1,068.
- **The cost:** fast routes without pipelining served 26% fewer requests, for both
  GET and POST, because every request changes threads. That is still 1.1 times (GET)
  and 1.5 times (POST) as many as Fastify. With pipelining the loss is more than
  half, and Fastify is ahead for GET.
- **`blocking: 0` is unchanged:** every case of the
  [previous report](2026-12-29-docker-benchmark-2.md) is within 2% of it in requests/s, although
  Blood went from 0.0.25 to 0.0.26. Fastify's GET with 4 workers and no pipelining
  was 7% lower than in that report, which raises the ratio there.
- **An unstable number:** the case with slow clients, 4 workers and `blocking: 0`
  gave anything from about 1,000 to 210,000 requests/s in short trial runs. The
  likely reason is that a worker which gets no slow client stays fast. Do not read
  1,068 as typical.
- **Slowest replies:** with 1 worker and `blocking: 0`, the slow case's p99 was again
  about 8.3 s. The cause was not investigated.
- **Not measured:** other numbers of blocking threads, more slow requests than
  blocking threads, many routes, hooks, large bodies, and real I/O.
