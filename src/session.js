import { DurableObject } from 'cloudflare:workers'

// True for the error SQLite raises when a message exceeds what one
// row can hold.
export const tooBig = error => /SQLITE_TOOBIG/.test(error.message)

// One session: stores every message it is given, in order, and relays
// it to the session's connected clients. It keeps nothing in memory,
// so it can hibernate between messages.
export class Session extends DurableObject {
  constructor (ctx, env) {
    super(ctx, env)

    ctx.storage.sql.exec(`
      CREATE TABLE IF NOT EXISTS messages (
        id INTEGER PRIMARY KEY,
        message TEXT NOT NULL
      )
    `)
  }

  // Accepts a client and sends it the messages stored so far. Nothing
  // is awaited in between, so no message can slip past the client.
  fetch () {
    const [client, server] = Object.values(new WebSocketPair())

    this.ctx.acceptWebSocket(server)

    const messages = this.#stored()

    server.send(JSON.stringify(messages.length))
    messages.forEach(message => server.send(message))

    return new Response(null, { status: 101, webSocket: client })
  }

  messages () {
    return this.#stored().map(message => JSON.parse(message))
  }

  add (message) {
    this.#publish(JSON.stringify(message))
  }

  webSocketMessage (socket, message) {
    try {
      JSON.parse(message)
    } catch {
      return socket.close(1007, 'Message is not JSON')
    }

    // A sender cannot see a message fail, so a failure closes its
    // connection instead of passing unnoticed.
    try {
      this.#publish(message, socket)
    } catch (error) {
      if (tooBig(error))
        return socket.close(1009, 'Message is too big')

      console.error(error)
      socket.close(1011, 'Message failed')
    }
  }

  // Completes the closing handshake, which hibernatable sockets leave
  // to the object. Codes 1004, 1005, 1006 and 1015 cannot be sent.
  webSocketClose (socket, code, reason) {
    const sendable = code >= 1000 && code < 5000 &&
      ![1004, 1005, 1006, 1015].includes(code)

    if (sendable)
      socket.close(code, reason)
    else
      socket.close()
  }

  #stored () {
    return this.ctx.storage.sql
      .exec('SELECT message FROM messages ORDER BY id')
      .toArray()
      .map(({ message }) => message)
  }

  #publish (message, sender) {
    this.ctx.storage.sql
      .exec('INSERT INTO messages (message) VALUES (?)', message)

    this.ctx.getWebSockets()
      .filter(socket => socket !== sender)
      .filter(socket => socket.readyState === WebSocket.OPEN)
      .forEach(socket => socket.send(message))
  }
}
