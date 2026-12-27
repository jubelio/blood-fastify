# Blood-fastify examples

These are small, executable examples for the current Blood-fastify MVP. Each
`.blood` file uses the existing `blood_fastify` namespace and includes inline
tests, so the examples can be checked without starting a server.

Run them from the repository root:

```sh
blood test examples/routing.blood
blood test examples/lifecycle.blood
blood test examples/plugins.blood
blood test examples/transport.blood
```

Run all examples together:

```sh
blood test examples/
```

## What each example shows

- `routing.blood`: text routes, static-versus-parameter precedence, duplicate
  route conflicts, raw request-body echo, and the guard against sending a reply
  twice.
- `lifecycle.blood`: lifecycle hook ordering, early-send short-circuiting, and
  replacing a failure through `onError`.
- `plugins.blood`: nested route prefixes, parent/child/route hook ordering,
  plugin scope isolation, and duplicate detection across scopes.
- `transport.blood`: loopback dispatch with arbitrary raw bytes, unknown-method
  404 handling, and captured stdout logging.

## Current limits

The examples are synchronous and use non-capturing Blood function values for
handlers and hooks. Request and response bodies are raw bytes, and transport
examples use loopback dispatch rather than a real socket server.

JSON parsing, schema validation, decorators, and other deferred MVP features
are intentionally not demonstrated here.
