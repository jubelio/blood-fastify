import { readFileSync } from 'node:fs'

const WANTED = [1, 4]

/** Split the physical cores from `lscpu -p=CPU,CORE,SOCKET` between server and load generator. */
export function plan (lscpu) {
  const cores = new Map()
  for (const line of lscpu.split('\n')) {
    if (!line || line.startsWith('#')) continue
    const [cpu, core, socket] = line.split(',')
    const key = `${socket}/${core}`
    cores.set(key, [...(cores.get(key) ?? []), Number(cpu)])
  }
  if (cores.size < 2) throw new Error('the benchmark needs at least 2 physical cores')

  // Always leave a core for the load generator, which gets the same CPUs in every case.
  const workers = WANTED.filter((count) => count < cores.size)
  const cpuset = (from, to) => [...cores.values()].slice(from, to).flat().sort((a, b) => a - b).join(',')
  return {
    workers,
    server: Object.fromEntries(workers.map((count) => [count, cpuset(0, count)])),
    load: cpuset(Math.max(...workers))
  }
}

if (import.meta.main) {
  try {
    const { workers, server, load } = plan(readFileSync(0, 'utf8'))
    console.log(`WORKER_COUNTS='${workers.join(' ')}'`)
    for (const count of workers) console.log(`SERVER_CPUS_${count}='${server[count]}'`)
    console.log(`LOAD_CPUS='${load}'`)
  } catch (error) {
    console.error(error.message)
    process.exitCode = 1
  }
}
