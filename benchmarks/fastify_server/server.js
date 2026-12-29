import cluster from 'node:cluster'
import { build, workerCount } from './app.js'

const workers = workerCount(process.env.WORKERS)

if (workers > 1 && cluster.isPrimary) {
  cluster.on('exit', (_worker, code, signal) => {
    console.error(`a worker exited: ${signal ?? code}`)
    process.exit(1)
  })
  for (let i = 0; i < workers; i++) cluster.fork()
} else {
  await build().listen({ port: 3000, host: '127.0.0.1' })
}
