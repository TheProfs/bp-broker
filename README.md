# Broker

Relays and stores a series of JSON messages grouped by an `id`,  
each group backed by an isolated [Cloudflare Durable Object][cf-do]

```mermaid
---
config:
  look: handDrawn
---
flowchart LR
  C["Client"] <-->|"WebSocket /foo"| W
  S["Server"] -->|"POST /bar, GET /bar"| W

  subgraph B["Cloudflare"]
    W["Worker<br/>checks the request"]
    W -->|"foo"| F["Session foo<br/>Durable Object"] --- FQ[("SQLite")]
    W -->|"bar"| G["Session bar<br/>Durable Object"] --- GQ[("SQLite")]
  end

  classDef default fill:none,stroke:#8c8c8c
  classDef compute fill:none,stroke:#b88655
  classDef storage fill:none,stroke:#6c8fa3
  class W,F,G compute
  class FQ,GQ storage
  style B fill:none,stroke:#8c8c8c
```

## Usage

Real-time synchronisation uses the [WebSocket API][cf-ws]  
through the [Socket SDK](#socket-sdk).

The [HTTP API](#http-api) also supports stateless reads and writes  
for operations that don't need bidirectional communication.

The URL path identifies the group; its first request creates it.

### Socket SDK

A browser ES module with queued JSON writes and history progress.

```js
import Socket from 'https://broker.bitpaper.io/sdk/socket.js'

const socket = new Socket('wss://broker.bitpaper.io/foo')

socket.addEventListener('message', ({ data }) =>
  console.log(data))

socket.send({ bar: 'baz' })
```

| Member                   | Behaviour                                  |
| ------------------------ | ------------------------------------------ |
| `new Socket(url?)`       | Connect now, or wait for `connect()`       |
| `connect(url)`           | Connect once                               |
| `send(value)`            | Send JSON; queue it until the socket opens |
| `close(code?, reason?)`  | Close and discard queued writes            |
| `readyState`             | Native state; `CLOSED` before connecting   |

```js
socket.addEventListener('progress', ({ loaded, total }) =>
  console.log(`${loaded} / ${total} messages received`))

socket.addEventListener('load', () => console.log('History loaded'))
```

| Event       | Meaning                                             |
| ----------- | --------------------------------------------------- |
| `open`      | The native connection is open                       |
| `message`   | A history or live JSON value in `event.data`        |
| `loadstart` | History loading has begun; the total is unknown     |
| `progress`  | History messages received: `loaded` out of `total`  |
| `load`      | Initial history is complete, including an empty one |
| `error`     | History loading failed                              |
| `abort`     | The caller closed the socket while loading history  |
| `loadend`   | History loading has ended                           |
| `close`     | Native `code`, `reason` and `wasClean`              |

Raw WebSocket clients receive these frames:

| Frame     | JSON value                      |
| --------- | ------------------------------- |
| First     | Number of history messages      |
| Following | Stored messages, then live ones |

### HTTP API

| Request     | Response      | Effect                              |
| ----------- | ------------- | ----------------------------------- |
| `POST /:id` | `201 Created` | Store and relay one JSON value      |
| `GET /:id`  | `200 OK`      | Read the history, oldest first      |

```sh
curl -i https://broker.bitpaper.io/foo \
  -H 'Content-Type: application/json' \
  -d '{"bar":"baz"}'
```

```sh
curl https://broker.bitpaper.io/foo
# [{"bar":"baz"}]
```

A message is any JSON value up to 8 MB. It reaches everyone else in the
session, never its sender.

## Refusals

| Message or request  | Over HTTP | Over a socket      |
| ------------------- | --------- | ------------------ |
| Not JSON            | `400`     | closes with `1007` |
| Too big             | `413`     | closes with `1009` |
| Could not be stored |           | closes with `1011` |
| Another method      | `405`     |                    |
| No session named    | `404`     |                    |

## Run

```sh
npm install
npm run dev            # http://localhost:8787
npx wrangler deploy    # https://broker.bitpaper.io
```

## Test

Run the server and browser suites from the repository root.

```sh
# Server tests
npm test

# Browser tests: start the broker
npm run dev

# Second terminal: serve tests
python3 -m http.server 8378 --bind 127.0.0.1

# Third terminal: open tests
open -a 'Google Chrome' http://127.0.0.1:8378/test/browser/
```

Browser tests write session data. Keep the broker local.

## Limits

- **No authentication.** Whoever knows a session's name can read it and
  write to it.
- **Sessions only grow.** Nothing expires, and a joiner receives all of
  it.
- **Big sessions stop being joinable.** A replay holds the whole session
  in memory, which Cloudflare caps at 128 MB.
- **No resuming.** A client that reconnects receives the whole session
  again.
- **No CORS on the HTTP API.** Pages use the socket; HTTP data routes
  are for servers.

[cf-do]: https://developers.cloudflare.com/durable-objects/
[cf-ws]: https://developers.cloudflare.com/workers/runtime-apis/websockets/
