import test from 'node:test'
import assert from 'node:assert/strict'
import { createServer } from 'node:http'
import { once } from 'node:events'
import { setTimeout as sleep } from 'node:timers/promises'
import { CASES, EXPECTED_BODY } from './cases.mjs'
import { fireCase, measuredSeconds } from './fire.mjs'

/** Drops every `count`th request for `path`, or for any path. */
function every (count, path) {
  let seen = 0
  return (request) => (!path || request.url === path) && ++seen % count === 0
}

/** Run a case for 1 s against a server that hangs up instead of answering what `drops` picks. */
async function failedAgainst (one, drops) {
  const server = createServer((request, reply) => {
    request.resume()
    if (drops(request)) request.socket.end()
    else reply.setHeader('content-type', 'application/json').end(EXPECTED_BODY)
  }).listen(3000, '127.0.0.1')
  await once(server, 'listening')
  try {
    return (await fireCase(one, 1)).failed
  } finally {
    server.closeAllConnections()
    server.close()
    await once(server, 'close')
  }
}

for (const one of CASES) {
  test(`${one.id}: dropped connections fail the case, a healthy server passes`, async () => {
    assert.equal(await failedAgainst(one, every(50)), true)
    assert.equal(await failedAgainst(one, () => false), false)
  })
}

test('mixed-p1: a failure in the background load fails the case', async () => {
  const mixed = CASES.find(({ id }) => id === 'mixed-p1')
  assert.equal(await failedAgainst(mixed, every(5, '/slow')), true)
})

test('mixed-p1 is measured for at least 10 s, so that a single blocking worker answers some', () => {
  const at = (id, seconds) => measuredSeconds(CASES.find((one) => one.id === id), seconds)
  assert.equal(at('mixed-p1', '2'), 10)
  assert.equal(at('mixed-p1', '30'), 30)
  assert.equal(at('get-p1', '2'), 2)
})

test('mixed-p1: the background load stops when the measured load cannot run', async () => {
  const mixed = CASES.find(({ id }) => id === 'mixed-p1')
  let seen = 0
  const server = createServer((_request, reply) => {
    seen++
    reply.end(EXPECTED_BODY)
  }).listen(3000, '127.0.0.1')
  await once(server, 'listening')
  try {
    // autocannon rejects a run without connections.
    await assert.rejects(fireCase({ ...mixed, connections: -1 }, 1))
    // A stopped load ends at its next 1 s tick.
    await sleep(1500)
    const after = seen
    await sleep(300)
    assert.equal(seen, after)
  } finally {
    server.closeAllConnections()
    server.close()
    await once(server, 'close')
  }
})
