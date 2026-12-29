// usage: report.mjs <rounds> <workers>... < rows
import { readFileSync } from 'node:fs'
import { CASES } from './cases.mjs'

const NAMES = { blood: 'blood-fastify', fastify: 'Fastify' }
/** The second table: blood-fastify without and with blocking threads, measured with 4 workers. */
const BLOCKING_NAMES = { blood: 'blocking: 0', 'blood-blocking': 'blocking: 64', fastify: 'Fastify' }
const BLOCKING_WORKERS = 4

function median (values) {
  const sorted = values.toSorted((a, b) => a - b)
  const middle = Math.floor(sorted.length / 2)
  return sorted.length % 2 ? sorted[middle] : (sorted[middle - 1] + sorted[middle]) / 2
}

/** The median of each measure, or `null` if any round failed or is missing. */
function summarize (rows, rounds) {
  if (rows.length !== rounds || rows.some((row) => row.failed)) return null
  const of = (key) => median(rows.map((row) => row[key]))
  return { rps: of('rps'), p99: of('p99'), cpus: of('cpus') }
}

/** One case's results for each server in `names`, and the cells that both tables show. */
function compare (rows, rounds, count, { id, waits }, names) {
  const results = Object.keys(names).map((server) => summarize(
    rows.filter((row) => row.server === server && row.workers === count && row.case === id), rounds))
  const notes = Object.values(names)
    .filter((_name, i) => !waits && results[i] && results[i].cpus < 0.9 * count)
    .map((name) => `${name} not saturated`)
  return {
    results,
    failed: results.includes(null),
    rps: results.map((result) => result ? Math.round(result.rps).toLocaleString('en-US') : 'failed'),
    p99: results.map((result) => result ? `${Math.round(result.p99)} ms` : '-'),
    notes: notes.join(', ')
  }
}

const row = (cells) => `| ${cells.join(' | ')} |`

export function render (rows, { rounds, workers }) {
  const lines = [
    '| Case | Workers | Pipelining | blood-fastify req/s | Fastify req/s | Ratio | blood-fastify p99 | Fastify p99 | Notes |',
    '|---|---:|---:|---:|---:|---:|---:|---:|---|'
  ]
  let failed = false
  for (const count of workers) {
    for (const one of CASES) {
      const cells = compare(rows, rounds, count, one, NAMES)
      failed ||= cells.failed
      const [blood, fastify] = cells.results
      const ratio = blood && fastify ? `${(blood.rps / fastify.rps).toFixed(2)}x` : '-'
      lines.push(row([one.title, count, one.pipelining, ...cells.rps, ratio, ...cells.p99, cells.notes]))
    }
  }
  if (workers.includes(BLOCKING_WORKERS)) {
    const names = Object.values(BLOCKING_NAMES)
    lines.push(
      '',
      `### With 64 blocking threads, ${BLOCKING_WORKERS} workers`,
      '',
      row(['Case', 'Pipelining', ...names.map((name) => `${name} req/s`), ...names.map((name) => `${name} p99`), 'Notes']),
      '|---|---:|---:|---:|---:|---:|---:|---:|---|'
    )
    for (const one of CASES) {
      const cells = compare(rows, rounds, BLOCKING_WORKERS, one, BLOCKING_NAMES)
      failed ||= cells.failed
      lines.push(row([one.title, one.pipelining, ...cells.rps, ...cells.p99, cells.notes]))
    }
  }
  return { markdown: lines.join('\n'), failed }
}

if (import.meta.main) {
  const [rounds, ...workers] = process.argv.slice(2).map(Number)
  const rows = readFileSync(0, 'utf8').split('\n').filter(Boolean).map((line) => JSON.parse(line))
  const { markdown, failed } = render(rows, { rounds, workers })
  console.log(markdown)
  if (failed) process.exitCode = 1
}
