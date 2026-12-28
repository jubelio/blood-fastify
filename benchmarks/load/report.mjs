// usage: report.mjs <rounds> <workers>... < rows
import { readFileSync } from 'node:fs'
import { CASES } from './cases.mjs'

const NAMES = { blood: 'blood-fastify', fastify: 'Fastify' }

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

export function render (rows, { rounds, workers }) {
  const lines = [
    '| Case | Workers | Pipelining | blood-fastify req/s | Fastify req/s | Ratio | blood-fastify p99 | Fastify p99 | Notes |',
    '|---|---:|---:|---:|---:|---:|---:|---:|---|'
  ]
  let failed = false
  for (const count of workers) {
    for (const { id, title, pipelining } of CASES) {
      const [blood, fastify] = Object.keys(NAMES).map((server) => summarize(
        rows.filter((row) => row.server === server && row.workers === count && row.case === id), rounds))
      if (!blood || !fastify) failed = true
      const notes = Object.entries({ blood, fastify })
        // The slow case waits on purpose.
        .filter(([, result]) => result && id !== 'slow-p1' && result.cpus < 0.9 * count)
        .map(([server]) => `${NAMES[server]} not saturated`)
      const rps = (result) => result ? Math.round(result.rps).toLocaleString('en-US') : 'failed'
      const p99 = (result) => result ? `${Math.round(result.p99)} ms` : '-'
      const ratio = blood && fastify ? `${(blood.rps / fastify.rps).toFixed(2)}x` : '-'
      const cells = [title, count, pipelining, rps(blood), rps(fastify), ratio, p99(blood), p99(fastify), notes.join(', ')]
      lines.push(`| ${cells.join(' | ')} |`)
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
