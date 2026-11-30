# Broker

Relays JSON messages between the clients of a session, and keeps them
for whoever joins later. A Cloudflare Worker, live at
`broker.bitpaper.io`.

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

A session is named by the path and exists from its first use.

Join it, and you get everything said so far, then everything said next:

```js
const socket = new WebSocket('wss://broker.bitpaper.io/foo')

socket.addEventListener('message', ({ data }) =>
  console.log(JSON.parse(data)))

socket.send(JSON.stringify({ bar: 'baz' }))
```

Send to it without a socket:

```sh
curl -X POST https://broker.bitpaper.io/foo -d '{ "bar": "baz" }'
```

Read it back:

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
npm test
npx wrangler deploy    # https://broker.bitpaper.io
```

## Limits

- **No authentication.** Whoever knows a session's name can read it and
  write to it.
- **Sessions only grow.** Nothing expires, and a joiner receives all of
  it.
- **Big sessions stop being joinable.** A replay holds the whole session
  in memory, which Cloudflare caps at 128 MB.
- **No resuming.** A client that reconnects receives the whole session
  again.
- **No CORS headers.** A page uses the socket; the HTTP routes are for
  servers.
