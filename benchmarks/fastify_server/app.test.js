import test from 'node:test'
import assert from 'node:assert/strict'
import { build, workerCount } from './app.js'

test('GET answers hello world', async () => {
  const reply = await build().inject('/')
  assert.equal(reply.statusCode, 200)
  assert.equal(reply.body, '{"hello":"world"}')
})

test('POST echoes the body', async () => {
  const reply = await build().inject({ method: 'POST', url: '/', payload: { hello: 'ada' } })
  assert.equal(reply.statusCode, 200)
  assert.equal(reply.body, '{"hello":"ada"}')
})

test('slow waits 50 ms', async () => {
  const started = performance.now()
  const reply = await build().inject('/slow')
  assert.ok(performance.now() - started >= 45)
  assert.equal(reply.statusCode, 200)
  assert.equal(reply.body, '{"hello":"world"}')
})

test('WORKERS must be a positive number', () => {
  assert.equal(workerCount('4'), 4)
  for (const bad of [undefined, '', '0', 'many', '-1', '1.5']) assert.throws(() => workerCount(bad), /WORKERS/)
})
