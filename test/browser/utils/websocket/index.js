const NativeWebSocket = globalThis.WebSocket

// A controllable transport. Frames remain raw strings; the tests own
// their meaning and choose when the peer opens, sends or closes.
export default class WebSocket extends EventTarget {
  static CONNECTING = NativeWebSocket.CONNECTING
  static OPEN = NativeWebSocket.OPEN
  static CLOSING = NativeWebSocket.CLOSING
  static CLOSED = NativeWebSocket.CLOSED
  static instances = []

  readyState = WebSocket.CONNECTING

  constructor () {
    super()
    WebSocket.instances.push(this)
  }

  open () {
    this.readyState = WebSocket.OPEN
    this.dispatchEvent(new Event('open'))
  }

  receive (data) {
    this.dispatchEvent(new MessageEvent('message', { data }))
  }

  close () {
    if (this.readyState >= WebSocket.CLOSING)
      return

    this.readyState = WebSocket.CLOSING
    // Network events arrive in a task, after the caller's microtasks.
    setTimeout(() => {
      this.readyState = WebSocket.CLOSED
      this.dispatchEvent(new CloseEvent('close'))
    })
  }
}
