import { readdirSync, readFileSync } from 'node:fs'

/** Linux reports CPU times in 1/100 s. */
const TICKS_PER_SECOND = 100

/** Interrupt time in `/proc/stat` on the CPUs of a list such as `0,8`. */
export function interruptTicks (stat, cpus) {
  const names = new Set(cpus.split(',').map((cpu) => `cpu${cpu}`))
  let ticks = 0
  for (const line of stat.split('\n')) {
    const [name, ...times] = line.split(/\s+/)
    if (names.has(name)) ticks += Number(times[5]) + Number(times[6])
  }
  return ticks
}

/** Time used by every process but this one. The container shares the server's PID namespace. */
function serverTicks () {
  let ticks = 0
  for (const pid of readdirSync('/proc').filter((name) => /^\d+$/.test(name))) {
    if (Number(pid) === process.pid) continue
    try {
      // The command name may hold spaces, so count fields from after its closing parenthesis.
      const stat = readFileSync(`/proc/${pid}/stat`, 'utf8')
      const fields = stat.slice(stat.lastIndexOf(')') + 2).split(' ')
      ticks += Number(fields[11]) + Number(fields[12])
    } catch {
      // The process has exited.
    }
  }
  return ticks
}

/**
 * CPU seconds used so far by the server. Its network work is counted separately, because
 * many kernels charge that to interrupts and not to the process.
 */
export function serverCpuSeconds (cpus) {
  return (serverTicks() + interruptTicks(readFileSync('/proc/stat', 'utf8'), cpus)) / TICKS_PER_SECOND
}
