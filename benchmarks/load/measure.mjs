// usage: SERVER_CPUS=0,8 measure.mjs <server> <workers> <round> <warmupSeconds> <seconds>
import autocannon from 'autocannon'
import { CASES } from './cases.mjs'
import { serverCpuSeconds } from './cpu.mjs'

const [server, workers, round, warmupSeconds, seconds] = process.argv.slice(2)
const serverCpus = process.env.SERVER_CPUS
if (!serverCpus) throw new Error('set SERVER_CPUS')

const fire = ({ method, path, body, pipelining, connections }, duration) => autocannon({
  url: `http://127.0.0.1:3000${path}`,
  method,
  body,
  headers: body ? { 'content-type': 'application/json' } : {},
  pipelining,
  connections,
  workers: 5,
  duration: Number(duration),
  timeout: 20
})

for (const one of CASES) {
  await fire(one, warmupSeconds)
  const cpuBefore = serverCpuSeconds(serverCpus)
  const result = await fire(one, seconds)
  const cpus = (serverCpuSeconds(serverCpus) - cpuBefore) / result.duration
  console.log(JSON.stringify({
    server,
    workers: Number(workers),
    round: Number(round),
    case: one.id,
    rps: result['2xx'] / result.duration,
    p99: result.latency.p99,
    cpus,
    failed: result.errors > 0 || result.timeouts > 0 || result.non2xx > 0 || result['2xx'] === 0
  }))
}
