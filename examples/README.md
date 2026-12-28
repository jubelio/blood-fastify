# blood-fastify examples

Each folder is a complete small app with its own tests. The guide is in
[docs.md](../docs.md).

Run them from the repository root. Every server uses port 3000, so run one at a
time and stop it with Ctrl-C:

```sh
blood test examples           # every example's tests
blood run quickstart.main     # one server; use any name below
```

| App | Shows | Try | Guide |
|---|---|---|---|
| [`quickstart`](quickstart/main.blood) | an application, testing with `inject`, and serving | `curl localhost:3000/hello/ada` | [Quickstart](../docs.md#quickstart) |
| [`routing`](routing/main.blood) | parameters, precedence, raw bodies, a not-found handler, the HTTP adapter in memory | `curl localhost:3000/users/7?full=1` | [Routes](../docs.md#routes) |
| [`json`](json/main.blood) | a typed JSON body and reply | `curl localhost:3000/users -H 'content-type: application/json' -d '{"name":"ada"}'` | [JSON](../docs.md#json) |
| [`lifecycle`](lifecycle/main.blood) | answering early, changing the body, handling errors | `curl -X POST localhost:3000/buy` | [Lifecycle](../docs.md#lifecycle) |
| [`plugins`](plugins/main.blood) | options, prefixes, `register` and `registerInline` | `curl localhost:3000/shop/limit` | [Scoping](../docs.md#scoping) |
| [`services`](services/main.blood) | a handler that does I/O through a service, here a fake | `curl -X POST localhost:3000/invite/ada@example.com` | [Building a plugin package](../docs.md#building-a-plugin-package) |
| [`threads`](threads/main.blood) | per-worker, shared, and locked decorations | `curl localhost:3000/visit/ada` | [Decorations](../docs.md#decorations) |
| [`shutdown`](shutdown/main.blood) | close hooks per worker and per process | `curl localhost:3000/visit/ada`, then Ctrl-C | [Threading model](../docs.md#threading-model) |

For complete plugin packages, see [`fixtures/`](../fixtures).

## Copy one into your own project

1. Copy the folder out of this repository.
2. In its `package.blood`, follow the two `Copying this app out?` comments. Each
   sits directly above the lines to change: the dependency `source`, and the
   `grants`. `main.blood` needs no changes.
3. In the copied folder, run `blood pkg lock`, then `blood run`.
