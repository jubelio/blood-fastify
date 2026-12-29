const HELLO = '{"hello":"world"}'
const post = { title: 'POST', method: 'POST', path: '/', body: HELLO, connections: 100, warmup: true }
const get = { title: 'GET', method: 'GET', path: '/', connections: 100, warmup: true }
// The extra load of the mixed case. Too small to need load generator threads of its own.
const slowClients = { method: 'GET', path: '/slow', pipelining: 1, connections: 10, workers: 0 }

/** Every case answers 200 with `HELLO`. */
export const EXPECTED_BODY = HELLO

export const CASES = [
  { id: 'get-p10', ...get, pipelining: 10 },
  { id: 'get-p1', ...get, pipelining: 1 },
  { id: 'post-p10', ...post, pipelining: 10 },
  { id: 'post-p1', ...post, pipelining: 1 },
  // A blocking worker answers a batch of connections only once it has served them all: 20 take
  // 1 s, and 100 would take 5 s. It also keeps serving a warm-up's last batch into the
  // measurement, so there is none. A handler that only waits does not need it.
  // `waits`: the server is meant to wait here, so CPU time to spare says nothing.
  { id: 'slow-p1', title: 'Slow (50 ms)', method: 'GET', path: '/slow', pipelining: 1, connections: 20, warmup: false, waits: true },
  // Only the fast requests are measured, while `background` keeps the slow ones coming. A single
  // blocking worker answers so few of them that 2 s can see none. It starts after a pause, in which
  // the server finishes the requests that the slow case left queued, about 1 s of them.
  { id: 'mixed-p1', ...get, title: 'GET while 10 slow clients run', pipelining: 1, warmup: false, waits: true, background: slowClients, minSeconds: 10, pauseSeconds: 2 }
]
