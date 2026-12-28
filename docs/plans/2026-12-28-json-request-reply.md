# JSON request and reply: implementation plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development or superpowers:executing-plans to implement this plan task-by-task.

**Goal:** `request.body` is parsed JSON, `body_as<T>()` gives a typed struct, and `reply.send(value)` answers with JSON.

**Architecture:** `std.json` does all encoding and decoding. The lifecycle parses `raw_body` once, between the `preParsing` and `preValidation` hooks. Default errors use the same `Reply.send` as handlers.

**Spec:** `docs/specs/2026-12-28-json-request-reply-design.md` (its tables are the exact status codes and error codes).

## Constraints

- Blood 0.0.25, no new dependencies, branch `json-support`.
- JSON content type is exactly `application/json; charset=utf-8`. A content type already set wins.
- Every task: write the tests, see them fail, implement, run `blood test`, then commit with the attribution line.

## Review focus (each has a test below)

- `Application/JSON; charset=utf-8` is still JSON (task 3).
- An error message with quotes or newlines still gives valid JSON (task 2).
- A `preParsing` hook that replaces `raw_body` changes what is parsed (task 3).
- An object with the same key twice: `body_as` answers 400, not a crash (task 4).
- A body sent with `GET` is ignored, even if it is malformed (task 3).

## Task 1: JSON replies and test helpers

Files: `types.blood`, `types_tests.blood`. First copy this plan to `docs/plans/2026-12-28-json-request-reply.md`.

- [ ] `pub fn Reply.send<T: std.Json>(mut reply: Reply, value: T) -> Result<(), FastifyError>`, built on `send_bytes`
- [ ] `pub fn Reply.json<T: std.Json>(reply: Reply) -> Result<T, FastifyError>`; failure is 500 `FST_ERR_REP_NOT_JSON` (my name for it)
- [ ] `pub fn InjectOptions.payload<T: std.Json>(mut options: InjectOptions, value: T)`; sets `content-type: application/json` if unset
- [ ] Tests: `send` writes `{"id":1,"name":"ada"}` with the JSON content type; it keeps a preset `application/problem+json`; a second `send` fails with `FST_ERR_REP_ALREADY_SENT` and keeps the first body and headers; `send("hi")` writes `"hi"` with quotes; `json` round-trips, and fails on `not json`; `payload` keeps a preset content type
- [ ] Commit: `add JSON replies and inject helpers`

## Task 2: JSON default errors

Files: `app.blood` (`default_not_found`), `lifecycle.blood` (end of `answer_error`), and their tests.

- [ ] Default error: `{"statusCode":409,"code":"SHOP_SOLD_OUT","error":"Conflict","message":"sold out"}`, keys in that order, `error` from `http.reason`
- [ ] Default 404: `{"message":"Route GET:/nope?a=1 not found","error":"Not Found","statusCode":404}`; add the `?query` only when there is one
- [ ] Tests: both bodies exactly; a message containing `"` and a newline decodes back unchanged; a custom error handler's text reply is untouched
- [ ] Update old plain-text expectations in the `app`, `fastify`, `plugin`, `lifecycle`, `review`, and `transport` tests, and any others `blood test` reports. Only default replies may change
- [ ] Commit: `answer default errors as JSON`

## Task 3: Parsed request body

Files: `request.blood`, new `body.blood` and `body_tests.blood`, `lifecycle.blood` (`produce`), `examples/routing.blood`, `transport_tests.blood`.

- [ ] `Request.raw_body: Vec<u8>` holds the bytes; `Request.body: std.json.Value` starts as `Null`; a private `unsupported: bool` records a non-empty body that no parser took
- [ ] `priv fn parse_body(mut request: Request) -> Result<(), FastifyError>`, called in `produce` after the `PreParsing` hooks and before `PreValidation`, unless a hook has already replied. Use `std.text.from_utf8_lossy` for `text/plain`
- [ ] Move the two echo handlers from `request.body` to `request.raw_body`
- [ ] Tests: one per row of the spec's request table, plus: mixed-case type with a charset; `preParsing` replaces the bytes; malformed JSON with `GET` still reaches the handler; malformed JSON gives 400, runs `onError`, and never runs `preValidation` or the handler; malformed JSON to an unknown route gives 400; nesting past 128 gives 400; a binary upload reaches `raw_body` unchanged
- [ ] Commit: `parse JSON and text request bodies`

## Task 4: Typed read

Files: `body.blood`, `body_tests.blood`.

- [ ] `pub fn Request.body_as<T: std.Json>(request: Request) -> Result<T, FastifyError>`; encodes `body` and decodes it as `T`. If `unsupported` is set and `body` is still `Null`, answer 415 `FST_ERR_CTP_INVALID_MEDIA_TYPE`
- [ ] A wrong shape is 400 `FST_ERR_VALIDATION`; the message names the field when `std.json.Bad` has one, and never a byte offset
- [ ] Tests: a good body; wrong type names the field; missing field; no body; same key twice; binary body gives 415; a `preValidation` hook's change to `body` is seen; a full JSON round trip through `dispatch_loopback`
- [ ] Commit: `add typed request bodies`

## Task 5: Example and docs

Files: new `examples/json.blood`, `examples/README.md`, `docs.md`, `README.md`.

- [ ] A tested `POST /users` example using `body_as`, `send`, `payload`, and `Reply.json`, with its snippet in `docs.md`
- [ ] In `docs.md`: request and reply tables, new error codes (and that framework errors are no longer all 500), the `raw_body` change, and the Fastify differences, including no 415 by default and `send("hi")`
- [ ] Remove "JSON" from the README's list of missing features
- [ ] Final gate: `blood test`, `blood check`, `blood lint`, `python3 tools/check_docs.py` all pass
- [ ] Commit: `document JSON support`

## How to run it

I recommend **native**: I do all five tasks in this session, then one fresh reviewer checks the whole branch. The tasks are small and share the same few files. The alternative is **subagent-driven**: a fresh agent and a review for every task, which is more thorough but costs more.
