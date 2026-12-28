import test from 'node:test'
import assert from 'node:assert/strict'
import { CASES } from './cases.mjs'
import { render } from './report.mjs'

const base = { blood: 200, fastify: 100 }

/** Rows for every case, server, and round; `change` edits or drops one. */
function rows (rounds, change = (row) => row) {
  const all = []
  for (let round = 1; round <= rounds; round++) {
    for (const server of ['blood', 'fastify']) {
      for (const { id } of CASES) {
        all.push(change({ server, workers: 1, round, case: id, rps: base[server], p99: 3, cpus: 1, failed: false }))
      }
    }
  }
  return all.filter(Boolean)
}
const line = (markdown, title) => markdown.split('\n').find((text) => text.startsWith(`| ${title}`))
const only = (server, id, edit) => (row) => row.server === server && row.case === id ? edit(row) : row

test('shows the median round and the ratio', () => {
  const rps = [100, 300, 200]
  const result = render(rows(3, only('blood', 'get-p10', (row) => ({ ...row, rps: rps[row.round - 1] }))), { rounds: 3, workers: [1] })
  assert.equal(result.failed, false)
  assert.equal(line(result.markdown, 'GET'), '| GET | 1 | 10 | 200 | 100 | 2.00x | 3 ms | 3 ms |  |')
})

test('marks a server that did not use its CPUs', () => {
  const at = (cpus, id) => line(render(rows(1, only('blood', id, (row) => ({ ...row, cpus }))), { rounds: 1, workers: [1] }).markdown, id === 'slow-p1' ? 'Slow' : 'GET')
  assert.match(at(0.5, 'get-p10'), /blood-fastify not saturated/)
  assert.doesNotMatch(at(0.95, 'get-p10'), /not saturated/)
  assert.doesNotMatch(at(0.01, 'slow-p1'), /not saturated/)
})

for (const [name, edit] of [
  ['a failed round', (row) => row.round === 2 ? { ...row, failed: true } : row],
  ['a missing round', (row) => row.round === 2 ? null : row]
]) {
  test(`${name} fails the cell, never shows a number`, () => {
    const result = render(rows(3, only('blood', 'get-p10', edit)), { rounds: 3, workers: [1] })
    assert.equal(result.failed, true)
    assert.equal(line(result.markdown, 'GET'), '| GET | 1 | 10 | failed | 100 | - | - | 3 ms |  |')
  })
}

test('no rows at all is a failure, with every case listed', () => {
  const result = render([], { rounds: 1, workers: [1, 4] })
  assert.equal(result.failed, true)
  assert.equal(result.markdown.match(/failed \| failed/g).length, 2 * CASES.length)
})
