# blood-fastify

![blood-fastify: requests flow like blood cells through one artery into four worker capillaries; one is blocked by a slow cell while the others keep flowing](assets/banner.svg)

A [Fastify](https://fastify.dev)-shaped HTTP framework for
[Blood](https://github.com/anomalyco/blood): routes, lifecycle hooks, plugins,
and typed decorations, served on several threads.

This is a community project, not an official part of Blood or Fastify.

> **Pre-alpha.** Blood itself is pre-alpha, and this API can change at any time.
> Handlers are **synchronous**: by default a slow handler blocks the other
> connections on its worker, while other workers keep serving. For handlers that
> wait on I/O, set timeouts and set `blocking`, which runs handlers on
> [threads of their own](docs.md#blocking-threads). Fast routes then get slower.
> There is no TLS, streaming, or schema validation.

**Writing a plugin?** Read the
[contract for external developers](docs.md#contract-for-external-developers)
first. It lists the conventions plugins must follow and the current limitations.

## Install

Add this to your app's `package.blood`, replacing `COMMIT_SHA` with the full
40-character SHA of a [commit](https://github.com/jubelio/blood-fastify/commits/main).
There is no tagged release yet.

```text
    deps: [
        Dep {
            name: "blood_fastify"
            source: .Git { url: "https://github.com/jubelio/blood-fastify.git", rev: "COMMIT_SHA" }
            caps: [.Clock, .Fs, .Net, .Process, .Random, .Scheduler, .Stdio]
        }
    ]
    grants: [
        Grant { via: ["blood_fastify", "http"], source: .Blood, caps: [.Clock, .Fs, .Net, .Process, .Random, .Scheduler] }
        Grant { via: ["blood_fastify", "http", "schedule"], source: .Blood, caps: [.Clock] }
        Grant { via: ["blood_fastify", "http", "tls"], source: .Blood, caps: [.Fs] }
        Grant { via: ["blood_fastify", "http", "tls.io"], source: .Blood, caps: [.Fs, .Net] }
    ]
```

Then fetch and lock it:

```sh
blood pkg lock
```

The package and namespace are `blood_fastify`; only the repository name has a
hyphen. In a workspace, put `grants` in `workspace.blood` instead. If your
manifest sets its own `caps`, they must cover the ones above.

## Quickstart

<!-- source: examples/quickstart/main.blood#quickstart -->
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

<!-- source: examples/quickstart/main.blood#inject -->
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

<!-- source: examples/quickstart/main.blood#main -->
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
blood run quickstart.main
curl http://127.0.0.1:3000/hello/ada
```

## Learn more

- [docs.md](docs.md): the full guide, including
  [building a plugin package](docs.md#building-a-plugin-package) and
  [threading](docs.md#threading-model).
- [examples/](examples/README.md): small apps to run or copy as a starting point.
- [fixtures/](fixtures): three independent packages used as an integration test.
- [benchmarks/](benchmarks/README.md): compare it with Node Fastify, in Docker.

## Development

```sh
blood test
blood check
blood lint
python3 tools/check_docs.py   # doc snippets still match tested code
```
