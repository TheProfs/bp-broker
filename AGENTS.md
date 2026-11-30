# bp-broker

The [README](README.md) says what the broker does and how to use it.
This file is for changing it.

## Layout

```text
src/
├── index.js        # Worker: checks the request, picks the session
└── session.js      # Session: one Durable Object per session name
test/
└── broker.test.js
wrangler.jsonc
```

## Design

| Decision                                        | Why                                                      |
| ----------------------------------------------- | -------------------------------------------------------- |
| One Durable Object per session                  | the session is the unit that coordinates its clients     |
| SQLite storage, one `messages` table            | Cloudflare's recommended backend; row ids give the order |
| Hibernatable sockets, no state in memory        | an idle session sleeps and keeps its clients connected   |
| Stored messages sent while accepting the socket | nothing is awaited, so no message can slip in between    |
| The sender is skipped when relaying             | a client already has what it sent                        |
| `webSocketClose` replies to the close           | without it the client waits, then sees `1006`            |
| A failed message closes its sender's socket     | a socket has no other way to report a lost message       |
| Requests are checked in the Worker              | an invalid one never wakes a Durable Object              |
| HTTP routes call the session over RPC           | Cloudflare's recommended way to call a Durable Object    |

Based on Cloudflare's documentation:

- [Use WebSockets][ws]
- [Rules of Durable Objects][rules]
- [WebSockets: close behavior][close]
- [SQLite-backed Durable Object Storage][sql]
- [Integration test harness][harness]

## Testing

The tests run the real Worker locally through Wrangler's
`createTestHarness()` and reach it as a client would, with `WebSocket`
and `fetch`.

- **Every test has a session of its own,** named after the test, so
  nothing is reset between tests.
- **Hibernation is forced,** not waited for, with
  `evictDurableObject()`.
- **A test that hangs fails after 5 seconds.** The runner then cancels
  the tests after it, so fix the first failure first.

### Untested

Two branches, because a test cannot cause them:

- Skipping sockets that are closing while relaying. A socket is in that
  state only until its client confirms the close.
- Closing with `1011`, which needs the storage itself to fail.

[ws]: https://developers.cloudflare.com/durable-objects/best-practices/websockets/
[rules]: https://developers.cloudflare.com/durable-objects/best-practices/rules-of-durable-objects/
[close]: https://developers.cloudflare.com/workers/runtime-apis/websockets/#close-behavior
[sql]: https://developers.cloudflare.com/durable-objects/api/sqlite-storage-api/
[harness]: https://developers.cloudflare.com/workers/testing/test-harness/
