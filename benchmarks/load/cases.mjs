const HELLO = '{"hello":"world"}'
const post = { title: 'POST', method: 'POST', path: '/', body: HELLO, connections: 100, warmup: true }
const get = { title: 'GET', method: 'GET', path: '/', connections: 100, warmup: true }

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
  { id: 'slow-p1', title: 'Slow (50 ms)', method: 'GET', path: '/slow', pipelining: 1, connections: 20, warmup: false }
]
