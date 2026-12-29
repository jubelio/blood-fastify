import test from 'node:test'
import assert from 'node:assert/strict'
import { interruptTicks } from './cpu.mjs'

test('counts irq and softirq on the named CPUs only', () => {
  const stat = [
    'cpu  9 9 9 9 9 9 9 9 9 9',
    'cpu0 1 2 3 4 5 60 700 8 9 10',
    'cpu1 0 0 0 0 0 1000 1000 0 0 0',
    'cpu10 0 0 0 0 0 1 2 0 0 0',
    'intr 12345'
  ].join('\n')
  assert.equal(interruptTicks(stat, '0,10'), 763)
})
