const HELLO = '{"hello":"world"}'
const post = { title: 'POST', method: 'POST', path: '/', body: HELLO, connections: 100 }
const get = { title: 'GET', method: 'GET', path: '/', connections: 100 }

/** Every case answers 200 with `HELLO`. */
export const EXPECTED_BODY = HELLO

export const CASES = [
  { id: 'get-p10', ...get, pipelining: 10 },
  { id: 'get-p1', ...get, pipelining: 1 },
  { id: 'post-p10', ...post, pipelining: 10 },
  { id: 'post-p1', ...post, pipelining: 1 },
  // A blocking worker answers a batch of connections only once it has served them all, so
  // 100 would take 5 s a batch: too long for a short run, and it would outlast the warm-up.
  { id: 'slow-p1', title: 'Slow (50 ms)', method: 'GET', path: '/slow', pipelining: 1, connections: 20 }
]
