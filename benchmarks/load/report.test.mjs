import test from 'node:test'
import assert from 'node:assert/strict'
import { CASES } from './cases.mjs'
import { render } from './report.mjs'

const base = { blood: 200, 'blood-blocking': 300, fastify: 100 }
const p99s = { blood: 3, 'blood-blocking': 4, fastify: 5 }
const TITLE = 'With 64 blocking threads, 4 workers'

/** Rows for every case, server, and round; `change` edits or drops one. */
function rows (rounds, change = (row) => row, workers = 1) {
  const all = []
  const servers = workers === 4 ? ['blood', 'blood-blocking', 'fastify'] : ['blood', 'fastify']
  for (let round = 1; round <= rounds; round++) {
    for (const server of servers) {
      for (const { id } of CASES) {
        all.push(change({ server, workers, round, case: id, rps: base[server], p99: p99s[server], cpus: workers, failed: false }))
      }
    }
  }
  return all.filter(Boolean)
}
const line = (markdown, title) => markdown.split('\n').find((text) => text.startsWith(`| ${title}`))
const second = (markdown) => markdown.slice(markdown.indexOf(TITLE))
const only = (server, id, edit) => (row) => row.server === server && row.case === id ? edit(row) : row

test('shows the median round and the ratio', () => {
  const rps = [100, 300, 200]
  const result = render(rows(3, only('blood', 'get-p10', (row) => ({ ...row, rps: rps[row.round - 1] }))), { rounds: 3, workers: [1] })
  assert.equal(result.failed, false)
  assert.equal(line(result.markdown, 'GET'), '| GET | 1 | 10 | 200 | 100 | 2.00x | 3 ms | 5 ms |  |')
})

test('marks a server that did not use its CPUs', () => {
  const at = (cpus, id) => line(render(rows(1, only('blood', id, (row) => ({ ...row, cpus }))), { rounds: 1, workers: [1] }).markdown, id === 'slow-p1' ? 'Slow' : 'GET')
  assert.match(at(0.5, 'get-p10'), /blood-fastify not saturated/)
  assert.doesNotMatch(at(0.95, 'get-p10'), /not saturated/)
  assert.doesNotMatch(at(0.01, 'slow-p1'), /not saturated/)
})

test('the mixed case is never marked as not saturated', () => {
  const result = render(rows(1, (row) => ({ ...row, cpus: row.case === 'mixed-p1' ? 0.01 : row.cpus }), 4), { rounds: 1, workers: [4] })
  assert.doesNotMatch(result.markdown, /not saturated/)
})

for (const [name, edit] of [
  ['a failed round', (row) => row.round === 2 ? { ...row, failed: true } : row],
  ['a missing round', (row) => row.round === 2 ? null : row]
]) {
  test(`${name} fails the cell, never shows a number`, () => {
    const result = render(rows(3, only('blood', 'get-p10', edit)), { rounds: 3, workers: [1] })
    assert.equal(result.failed, true)
    assert.equal(line(result.markdown, 'GET'), '| GET | 1 | 10 | failed | 100 | - | - | 5 ms |  |')
  })
}

test('a second table compares blocking threads for every case', () => {
  const result = render(rows(1, undefined, 4), { rounds: 1, workers: [4] })
  assert.equal(result.failed, false)
  const table = second(result.markdown)
  assert.equal(line(table, 'GET'), '| GET | 10 | 200 | 300 | 100 | 3 ms | 4 ms | 5 ms |  |')
  assert.equal(line(table, 'GET while'), '| GET while 10 slow clients run | 1 | 200 | 300 | 100 | 3 ms | 4 ms | 5 ms |  |')
  assert.equal(table.split('\n').filter((text) => /^\| (GET|POST|Slow)/.test(text)).length, CASES.length)
})

test('the second table marks blocking threads that did not use their CPUs', () => {
  const result = render(rows(1, only('blood-blocking', 'get-p10', (row) => ({ ...row, cpus: 2 })), 4), { rounds: 1, workers: [4] })
  assert.match(line(second(result.markdown), 'GET'), /\| blocking: 64 not saturated \|$/)
})

for (const [name, edit] of [
  ['a failed round', (row) => row.round === 2 ? { ...row, failed: true } : row],
  ['a missing round', (row) => row.round === 2 ? null : row]
]) {
  test(`${name} with blocking threads fails the report`, () => {
    const result = render(rows(3, only('blood-blocking', 'get-p10', edit), 4), { rounds: 3, workers: [4] })
    assert.equal(result.failed, true)
    assert.equal(line(second(result.markdown), 'GET'), '| GET | 10 | 200 | failed | 100 | 3 ms | - | 5 ms |  |')
  })
}

test('without 4-worker runs there is no second table', () => {
  const result = render(rows(1), { rounds: 1, workers: [1] })
  assert.equal(result.failed, false)
  assert.ok(!result.markdown.includes(TITLE))
})

test('no rows at all is a failure, with every case listed', () => {
  const result = render([], { rounds: 1, workers: [1, 4] })
  assert.equal(result.failed, true)
  const [first, table] = result.markdown.split(TITLE)
  assert.equal(first.match(/failed \| failed/g).length, 2 * CASES.length)
  assert.equal(table.match(/failed \| failed \| failed/g).length, CASES.length)
})
