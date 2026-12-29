import autocannon from 'autocannon'

export const fire = ({ method, path, body, pipelining, connections, workers = 5 }, duration) => autocannon({
  url: `http://127.0.0.1:3000${path}`,
  method,
  body,
  headers: body ? { 'content-type': 'application/json' } : {},
  pipelining,
  connections,
  ...(workers > 0 && { workers }),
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

/** How long to measure a case when a run asks for `seconds`. */
export const measuredSeconds = ({ minSeconds = 0 }, seconds) => Math.max(Number(seconds), minSeconds)

/** Run a case, with its background load around it, and say whether either load failed. */
export async function fireCase (one, duration) {
  // It runs until stopped, which autocannon only supports without its own threads.
  const background = one.background && fire(one.background, 3600)
  let result
  try {
    result = await fire(one, duration)
  } finally {
    background?.stop()
  }
  const backgroundFailed = background ? isFailed(await background, one.background) : false
  return { result, failed: isFailed(result, one) || backgroundFailed }
}
