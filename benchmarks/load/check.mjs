// Both servers must give the same answers, or comparing their speed means nothing.
import assert from 'node:assert/strict'
import { connect } from 'node:net'
import { setTimeout as sleep } from 'node:timers/promises'
import { CASES, EXPECTED_BODY } from './cases.mjs'

const ORIGIN = 'http://127.0.0.1:3000'

async function waitForServer () {
  const deadline = Date.now() + 10_000
  for (;;) {
    try {
      await (await fetch(ORIGIN)).arrayBuffer()
      return
    } catch (error) {
      if (Date.now() > deadline) throw new Error(`no server on ${ORIGIN} after 10 s`, { cause: error })
      await sleep(50)
    }
  }
}

async function checkOne ({ id, method, path, body }) {
  const headers = body ? { 'content-type': 'application/json' } : {}
  const reply = await fetch(ORIGIN + path, { method, body, headers })
  const mediaType = reply.headers.get('content-type')?.split(';')[0]
  assert.deepEqual(
    { status: reply.status, mediaType, body: await reply.text() },
    { status: 200, mediaType: 'application/json', body: EXPECTED_BODY },
    id
  )
}

/** Send `pipelining` requests in one write and count the replies. */
async function checkPipelined ({ id, method, path, body, pipelining }) {
  const head = [`${method} ${path} HTTP/1.1`, 'host: 127.0.0.1:3000']
  if (body) head.push('content-type: application/json', `content-length: ${Buffer.byteLength(body)}`)
  const socket = connect(3000, '127.0.0.1')
  socket.setTimeout(5000, () => socket.destroy(new Error(`${id}: pipelined replies did not arrive`)))
  socket.write(`${head.join('\r\n')}\r\n\r\n${body ?? ''}`.repeat(pipelining))
  let text = ''
  for await (const chunk of socket) {
    text += chunk
    if (text.split(EXPECTED_BODY).length > pipelining) break
  }
  assert.equal(text.split('HTTP/1.1 200 ').length - 1, pipelining, `${id}: pipelined replies`)
}

try {
  await waitForServer()
  for (const one of CASES) {
    await checkOne(one)
    if (one.pipelining > 1) await checkPipelined(one)
  }
} catch (error) {
  console.error(`check failed: ${error.message}`)
  process.exitCode = 1
}
