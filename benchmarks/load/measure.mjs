// usage: SERVER_CPUS=0,8 measure.mjs <server> <workers> <round> <warmupSeconds> <seconds>
import { setTimeout as sleep } from 'node:timers/promises'
import { CASES } from './cases.mjs'
import { serverCpuSeconds } from './cpu.mjs'
import { fire, fireCase, measuredSeconds } from './fire.mjs'

const [server, workers, round, warmupSeconds, seconds] = process.argv.slice(2)
const serverCpus = process.env.SERVER_CPUS
if (!serverCpus) throw new Error('set SERVER_CPUS')

for (const one of CASES) {
  if (one.pauseSeconds) await sleep(one.pauseSeconds * 1000)
  if (one.warmup) await fire(one, warmupSeconds)
  const cpuBefore = serverCpuSeconds(serverCpus)
  const { result, failed } = await fireCase(one, measuredSeconds(one, seconds))
  const cpus = (serverCpuSeconds(serverCpus) - cpuBefore) / result.duration
  console.log(JSON.stringify({
    server,
    workers: Number(workers),
    round: Number(round),
    case: one.id,
    rps: result['2xx'] / result.duration,
    p99: result.latency.p99,
    cpus,
    failed
  }))
}
