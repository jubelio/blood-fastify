# blood-fastify

![blood-fastify: requests flow like blood cells through one artery into four worker capillaries; one is blocked by a slow cell while the others keep flowing](assets/banner.svg)

A [Fastify](https://fastify.dev)-shaped HTTP framework for
[Blood](https://github.com/anomalyco/blood): routes, lifecycle hooks, plugins,
and typed decorations, served on several threads.

This is a community project, not an official part of Blood or Fastify.

> **Pre-alpha.** Blood itself is pre-alpha, and this API can change at any time.
> Handlers are **synchronous**: a slow handler blocks the other connections on its
> worker, while other workers keep serving. For handlers that wait on I/O, set
> timeouts and raise `workers`, which makes blocking rarer but does not remove it.
> There is no TLS, streaming, JSON, or schema validation.

**Writing a plugin?** Read the
[contract for external developers](docs.md#contract-for-external-developers)
first. It lists the conventions plugins must follow and the current limitations.

## Quickstart

<!-- source: examples/quickstart.blood#quickstart -->
```blood
priv fn hello(mut request: blood_fastify.Request, mut reply: blood_fastify.Reply) -> Result<(), blood_fastify.FastifyError> {
    let name = request.param("name") ?? "world"
    reply.send_text("hello $name")
}

/// `serve` builds the app once per worker, so building lives in a layer.
pub layer Hello: blood_fastify.Application {
    fn build(mut app: blood_fastify.Fastify) -> Result<(), blood_fastify.FastifyError> {
        app.get("/", .Fn(hello))?
        app.get("/hello/{name}", .Fn(hello))
    }
}
```

Test it without opening a socket:

<!-- source: examples/quickstart.blood#inject -->
```blood
test "hello answers by name" {
    provide { blood_fastify.Handlers.Empty, Hello } {
        let app = blood_fastify.fastify()
        assert blood_fastify.Application.build(mut app).is_ok()
        let reply = app.inject(blood_fastify.InjectOptions.new("GET", "/hello/ada"))
        assert reply.status == 200
        assert reply.body == std.bytes.of_str("hello ada")
        assert blood_fastify.Fastify.close(move app).is_ok()
    }
}
```

Serve it on port 3000, with one worker per CPU, until Ctrl-C or SIGTERM:

<!-- source: examples/quickstart.blood#main -->
```blood
pub fn main() -> u8 {
    provide { std.sys.Host, std.tasks.PoolTasks, blood_fastify.Handlers.Empty, Hello } {
        match blood_fastify.serve(blood_fastify.ListenOptions { port: 3000u16 }) {
            .Ok(_) => 0
            .Err(error) => {
                std.sys.Stdio.eprintln("${error.code}: ${error.message}")
                1
            }
        }
    }
}
```

Try that server from this repository:

```sh
blood run examples.main
curl http://127.0.0.1:3000/hello/ada
```

## Learn more

- [docs.md](docs.md): the full guide, including
  [building a plugin package](docs.md#building-a-plugin-package) and
  [threading](docs.md#threading-model).
- [examples/](examples/README.md): small tested programs.
- [fixtures/](fixtures): three independent packages used as an integration test.

## Development

```sh
blood test
blood check
blood lint
python3 tools/check_docs.py   # doc snippets still match tested code
```
