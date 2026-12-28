# JSON request and reply design

Status: awaiting approval. "My call" marks a choice the author made and the owner has not yet confirmed.

## Intent

Handlers can read a JSON body and answer with JSON, using Fastify's names and
behavior. The presumed purpose is ordinary JSON APIs written with Fastify habits.

## Goals

- `request.body` is the parsed body, ready before `preValidation`, as in Fastify.
- A handler gets its own struct in one line, and a wrong shape answers 400.
- `reply.send(value)` answers with JSON.
- Default error and not-found replies are JSON, as in Fastify.

## Non-goals

Schemas, a body type declared on the route, custom content-type parsers, form
bodies, streaming, and objects in `preSerialization` hooks, which keep seeing bytes.

## Approaches

| Approach | Trade-off |
|---|---|
| 1. Dynamic body only | smallest, but every handler checks each field by hand |
| **2. Dynamic body plus a typed read (picked by the owner)** | typed handlers with little machinery; a second conversion per typed read, and a wrong shape is found only when the handler asks |
| 3. Option 2 plus a type declared on the route | found before `preHandler`, but the type is written twice; can be added later without breaking anything |

`request.body` cannot itself be the handler's struct: every route and hook shares
one `Request` type.

## Request

```blood
priv fn create(mut request: blood_fastify.Request, mut reply: blood_fastify.Reply) -> Result<(), blood_fastify.FastifyError> {
    let user = request.body_as<NewUser>()?
    reply.code(201)
    reply.send(Created { id: 1, name: user.name })
}
```

- `body: std.json.Value` is the parsed body.
- `raw_body: Vec<u8>` is the bytes that `body` used to hold. **This breaks code that
  reads `request.body` as bytes**, including two routes in the examples and tests.
- `body_as<T: std.Json>() -> Result<T, FastifyError>` converts `body`, so it sees
  changes that hooks made. Its errors name the field where possible, not a byte offset.

Parsing happens after the `preParsing` hooks, from `raw_body`, so those hooks may
replace the bytes. It also runs for unmatched routes, as in Fastify. The media type is
compared without its parameters and ignoring case.

| Request | Result |
|---|---|
| `GET`, `HEAD`, `TRACE` | not parsed; `body` is `Null` |
| `application/json` | the parsed value |
| `application/json`, empty | 400 `FST_ERR_CTP_EMPTY_JSON_BODY` |
| `application/json`, malformed or nested deeper than `std.json.MAX_DEPTH` | 400 `FST_ERR_CTP_INVALID_JSON_BODY` |
| `text/plain` | `Str`, with invalid UTF-8 replaced |
| no or another content type | `body` is `Null`; read `raw_body` |

My call: Fastify answers 415 for a content type it has no parser for. Here the request
goes through, because there is no way to register a parser and a 415 would block every
binary upload.

| `body_as` failure | Error |
|---|---|
| the body was not parsed (last row above) and is not empty | 415 `FST_ERR_CTP_INVALID_MEDIA_TYPE` |
| missing body or wrong shape | 400 `FST_ERR_VALIDATION` |

These are ordinary errors: `onError` hooks and error handlers see them.

## Reply

- `send<T: std.Json>(value: T) -> Result<(), FastifyError>` encodes `value` and sends it
  as `application/json; charset=utf-8`, unless a content type is already set. A second
  send fails as it does today.
- `send_text` and `send_bytes` do not change. `send("hi")` sends the JSON string `"hi"`
  with quotes, where Fastify sends plain text. Use `send_text` for text.

## Default errors

```json
{"statusCode":409,"code":"SHOP_SOLD_OUT","error":"Conflict","message":"sold out"}
{"message":"Route GET:/nope not found","error":"Not Found","statusCode":404}
```

`error` is the standard text for the status (`http.reason`). The route message
includes the query string, as in Fastify. Custom handlers are unaffected. The
adapter's own replies, for requests that never reach the app, stay plain text.

## Tests without a socket

My call, matching what Fastify's `inject` offers:

- `InjectOptions.payload(value)` sets the body to JSON, and the content type if unset.
- `Reply.json<T: std.Json>() -> Result<T, FastifyError>` decodes the reply body.

## Verification

- Tests cover each table row, mutation by hooks, late sends, custom content types,
  and both default replies, through `inject`. A JSON round trip also goes through
  `dispatch_loopback`.
- A tested `examples/json.blood`, with snippets in `docs.md`. Update the README's
  "no JSON" line, the request, reply, and error tables, and the Fastify differences.
- `blood test`, `blood check`, `blood lint`, and `python3 tools/check_docs.py` pass.

## Left to the builder

File layout, private helper names, exact message wording, and how `Request` remembers
that a body was not parsed.
