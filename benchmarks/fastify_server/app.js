import { setTimeout as sleep } from 'node:timers/promises'
import Fastify from 'fastify'

// From https://github.com/fastify/benchmarks: the schema gives Fastify its fast serializer.
const schema = {
  response: {
    200: { type: 'object', properties: { hello: { type: 'string' } } }
  }
}

/** The same routes as `blood_server`, so the two can be compared. */
export function build () {
  const app = Fastify()
  app.get('/', { schema }, (_request, reply) => { reply.send({ hello: 'world' }) })
  app.post('/', { schema }, (request, reply) => { reply.send(request.body) })
  app.get('/slow', { schema }, async () => {
    await sleep(50)
    return { hello: 'world' }
  })
  return app
}

export function workerCount (text) {
  if (!/^[1-9]\d*$/.test(text ?? '')) throw new Error('set WORKERS to a positive number')
  return Number(text)
}
