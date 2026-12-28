# blood-fastify examples

Small tested programs. They are a separate package, so they use the framework the
way your code would. The guide is in [docs.md](../docs.md).

Run them from the repository root:

```sh
blood test examples        # every example
blood run examples.main    # the quickstart server, on port 3000
```

| File | Shows | Guide |
|---|---|---|
| `quickstart.blood` | an application, testing with `inject`, and a server that stops on Ctrl-C with `serve` | [Quickstart](../docs.md#quickstart) |
| `routing.blood` | parameters, precedence, raw bodies, a not-found handler | [Routes](../docs.md#routes) |
| `json.blood` | a typed JSON body and reply | [JSON](../docs.md#json) |
| `lifecycle.blood` | answering early, changing the body, handling errors | [Lifecycle](../docs.md#lifecycle) |
| `plugins.blood` | options, prefixes, `register` and `registerInline` | [Scoping](../docs.md#scoping) |
| `services.blood` | a handler that does I/O through a service, tested with a fake | [Building a plugin package](../docs.md#building-a-plugin-package) |
| `threads.blood` | per-worker, shared, and locked decorations | [Decorations](../docs.md#decorations) |
| `shutdown.blood` | close hooks per worker and per process | [Threading model](../docs.md#threading-model) |
| `transport.blood` | the real HTTP adapter, in memory | [App](../docs.md#app) |

For complete plugin packages, see [`fixtures/`](../fixtures).
