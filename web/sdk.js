// A JSON connection to a broker session. Writes made before connecting
// are sent in order when the native socket opens. History reports the
// standard progress events; later messages do not restart the load.
export default class Socket extends EventTarget {
  #socket = null
  #outbox = []
  #history = null

  constructor (url) {
    super()
    this.connect(url)
  }

  get readyState () {
    return this.#socket?.readyState ?? WebSocket.CLOSED
  }

  connect (url) {
    if (!url)
      return

    if (this.#socket)
      throw new DOMException('Socket already connected', 'InvalidStateError')

    this.#socket = new WebSocket(url)
    this.#history = { loaded: 0, total: 0, lengthComputable: false }

    // Let a constructor's caller attach listeners before loading starts.
    queueMicrotask(this.#progress.bind(this, 'loadstart', this.#history))

    this.#socket.addEventListener('open', () => {
      while (this.#outbox.length)
        this.#socket.send(this.#outbox.shift())

      this.dispatchEvent(new Event('open'))
    })
    this.#socket.addEventListener('message', ({ data }) => {
      try {
        this.#receive(JSON.parse(data))
      } catch {
        this.#progress('error')
        this.#socket.close()
      }
    })
    this.#socket.addEventListener('error', () => this.#progress('error'))
    this.#socket.addEventListener('close', event => {
      this.#progress('error')
      this.dispatchEvent(new CloseEvent('close', event))
    })
  }

  send (value) {
    const message = JSON.stringify(value)

    if (message === undefined)
      throw new TypeError('Message must be a JSON value')

    if (!this.#socket || this.readyState === WebSocket.CONNECTING)
      this.#outbox.push(message)
    else
      this.#socket.send(message)
  }

  close (...args) {
    this.#socket?.close(...args)
    this.#outbox.length = 0

    if (this.#history)
      queueMicrotask(this.#progress.bind(this, 'abort', this.#history))

    this.#history = null
  }

  #receive (value) {
    // Only the first frame is a count. Every later JSON value is data,
    // including numbers and objects that happen to resemble metadata.
    if (this.#history && !this.#history.lengthComputable) {
      if (!Number.isSafeInteger(value) || value < 0)
        throw new TypeError('Invalid history count')

      Object.assign(this.#history, { total: value, lengthComputable: true })
      this.#progress(value ? 'progress' : 'load')
      return
    }

    if (this.#history)
      this.#history.loaded++

    this.dispatchEvent(new MessageEvent('message', { data: value }))

    const history = this.#history

    if (!history)
      return

    this.#progress('progress')

    if (history.loaded === history.total)
      this.#progress('load')
  }

  #progress (type, history = this.#history) {
    if (!history)
      return

    const event = new ProgressEvent(type, history)
    const finished = ['load', 'error', 'abort'].includes(type)

    if (finished)
      this.#history = null

    this.dispatchEvent(event)

    if (finished)
      this.dispatchEvent(new ProgressEvent('loadend', event))
  }
}
