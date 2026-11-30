Stores and relays JSON messages by `id`.  
Each group has its own [Cloudflare Durable Object][cf-do].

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

Use the [Socket SDK](#socket-sdk) for live updates, or the [HTTP API](#http-api)
for reads and writes.  
The URL path is the group `id`.

### Socket SDK

A [WebSocket][cf-ws] client for the browser.

```js
import Socket from 'https://broker.bitpaper.io/sdk/socket.js'

const socket = new Socket('wss://broker.bitpaper.io/foo')

socket.addEventListener('message', ({ data }) =>
  console.log(data))

socket.send({ bar: 'baz' })
```

Sent messages fan out to all connected clients in the group,  
without echoing back to the sender.

#### Message shape

```jsonc
// message event.data
{ "bar": "baz" }
```

#### Queued writes

```js
const socket = new Socket()

socket.send({ bar: 'baz' })
socket.connect('wss://broker.bitpaper.io/foo')
```

Each instance connects once. `close()` discards queued writes.

#### Progress events

The SDK emits standard [Progress Events][wg-prog] in order:

```mermaid
---
config:
  look: handDrawn
  themeVariables:
    actorBkg: '#ffffff00'
    actorBorder: '#8c8c8c'
    actorLineColor: '#8c8c8c'
    labelBoxBkgColor: '#ffffff00'
    labelBoxBorderColor: '#8c8c8c'
---
sequenceDiagram
  participant Page
  participant Socket
  participant Broker
  Page->>Socket: new Socket(url)
  Socket->>Broker: Connect
  Socket-->>Page: loadstart
  Broker-->>Socket: Connection accepted
  Socket-->>Page: open
  Broker-->>Socket: History count: 2
  Socket-->>Page: progress: 0/2
  loop Each stored message
    Broker-->>Socket: JSON value
    Socket-->>Page: message
    Socket-->>Page: progress: loaded/2
  end
  Socket-->>Page: load, then loadend
  Broker-->>Socket: Live JSON value
  Socket-->>Page: message
```

Example: two stored messages.  
`open` means connected; `load` means history has arrived.

```js
socket.addEventListener('loadstart', () => console.log('Loading history'))

socket.addEventListener('progress', ({ loaded, total }) =>
  console.log(`${loaded} / ${total} messages received`))

socket.addEventListener('load', () => console.log('History loaded'))
```

- `loadstart`: unknown total; `lengthComputable: false`.
- `progress`: `loaded` / `total`, in messages.
- `load`: history received, including empty history.
- `error`: history failed to load.
- `abort`: you closed the socket during loading.
- `loadend`: follows success, failure or abort.

Live messages don't restart progress.

Raw clients get the history count as JSON, then stored and live messages.

### HTTP API

| Request     | Response      | Effect                         |
| ----------- | ------------- | ------------------------------ |
| `POST /:id` | `201 Created` | Store and relay one JSON value |
| `GET /:id`  | `200 OK`      | Read the history, oldest first |

```sh
curl -i https://broker.bitpaper.io/foo \
  -H 'Content-Type: application/json' \
  -d '{"bar":"baz"}'
```

```sh
curl https://broker.bitpaper.io/foo
# [{"bar":"baz"}]
```

Send any JSON value up to 8 MB.

## Refusals

| Problem            | HTTP  | WebSocket close |
| ------------------ | ----- | --------------- |
| Invalid JSON       | `400` | `1007`          |
| Too big            | `413` | `1009`          |
| Storage failure    |       | `1011`          |
| Unsupported method | `405` |                 |
| Missing group id   | `404` |                 |

## Run

```sh
npm install

# Run at http://localhost:8787
npm run dev

# Deploy to https://broker.bitpaper.io
npx wrangler deploy
```

## Test

From the repository root:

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

Browser tests write data; use the local broker.

## Limits

- **No auth.** Anyone with the `id` can read and write.
- **No expiry.** History only grows.
- **Replay uses memory.** Large histories can hit the
  [128 MB isolate limit][cf-limits].
- **No resume.** Every reconnect replays all history.
- **No HTTP CORS.** Use the socket in browsers.

[cf-do]: https://developers.cloudflare.com/durable-objects/
[cf-ws]: https://developers.cloudflare.com/workers/runtime-apis/websockets/
[cf-limits]: https://developers.cloudflare.com/workers/platform/limits/#memory
[wg-prog]: https://xhr.spec.whatwg.org/#interface-progressevent
