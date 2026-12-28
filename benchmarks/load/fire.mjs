import autocannon from 'autocannon'

export const fire = ({ method, path, body, pipelining, connections }, duration) => autocannon({
  url: `http://127.0.0.1:3000${path}`,
  method,
  body,
  headers: body ? { 'content-type': 'application/json' } : {},
  pipelining,
  connections,
  workers: 5,
  duration: Number(duration),
  timeout: 20
})

/**
 * Whether any request went wrong. autocannon reconnects without reporting an error when a
 * server hangs up, so also compare the requests sent with the replies. Those still open at
 * the end are not lost.
 */
export function isFailed (result, { connections, pipelining }) {
  const lost = result.requests.sent - result['2xx'] > connections * pipelining
  return lost || result.errors > 0 || result.timeouts > 0 || result.non2xx > 0 || result['2xx'] === 0
}
