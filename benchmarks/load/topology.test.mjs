import test from 'node:test'
import assert from 'node:assert/strict'
import { plan } from './topology.mjs'

const lines = (rows) => ['# CPU,Core,Socket', ...rows.map((row) => row.join(','))].join('\n') + '\n'

test('8 cores with SMT: siblings stay together', () => {
  const cpus = Array.from({ length: 16 }, (_, i) => [i, i % 8, 0])
  assert.deepEqual(plan(lines(cpus)), {
    workers: [1, 4],
    server: { 1: '0,8', 4: '0,1,2,3,8,9,10,11' },
    load: '4,5,6,7,12,13,14,15'
  })
})

test('4 cores without SMT: only 1 worker fits', () => {
  assert.deepEqual(plan(lines([[0, 0, 0], [1, 1, 0], [2, 2, 0], [3, 3, 0]])), {
    workers: [1], server: { 1: '0' }, load: '1,2,3'
  })
})

test('1 core is refused', () => {
  assert.throws(() => plan(lines([[0, 0, 0], [1, 0, 0]])), /at least 2 physical cores/)
})

test('the same core id on two sockets is two cores', () => {
  assert.deepEqual(plan(lines([[0, 0, 0], [1, 0, 1]])), { workers: [1], server: { 1: '0' }, load: '1' })
})
