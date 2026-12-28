import test from 'node:test'
import assert from 'node:assert/strict'
import { createServer } from 'node:http'
import { once } from 'node:events'
import { CASES, EXPECTED_BODY } from './cases.mjs'
import { fire, isFailed } from './fire.mjs'

/** Run a case for 1 s against a server that hangs up instead of answering every `dropEvery`th request. */
async function failedAgainst (one, dropEvery) {
  let count = 0
  const server = createServer((request, reply) => {
    request.resume()
    if (++count % dropEvery === 0) request.socket.end()
    else reply.setHeader('content-type', 'application/json').end(EXPECTED_BODY)
  }).listen(3000, '127.0.0.1')
  await once(server, 'listening')
  try {
    return isFailed(await fire(one, 1), one)
  } finally {
    server.closeAllConnections()
    server.close()
    await once(server, 'close')
  }
}

for (const one of CASES) {
  test(`${one.id}: dropped connections fail the case, a healthy server passes`, async () => {
    assert.equal(await failedAgainst(one, 50), true)
    assert.equal(await failedAgainst(one, Infinity), false)
  })
}
