import { expect } from 'chai'

const params = new URLSearchParams(location.search)
const broker = new URL(params.get('broker') || 'http://localhost:8787')
const { default: Socket } = await import(new URL('/sdk/socket.js', broker))

describe('Socket', () => {
  let url, alice, bob

  beforeEach(() => {
    url = new URL(crypto.randomUUID(), broker)
    alice = bob = null
  })

  afterEach(async () => {
    await Promise.all([alice, bob]
      .filter(socket => socket && socket.readyState !== WebSocket.CLOSED)
      .map(socket => new Promise(resolve => {
        socket.addEventListener('close', resolve, { once: true })
        socket.close()
      })))
  })

  describe('before connecting', () => {
    it('reports no open connection', () => {
      alice = new Socket()

      expect(alice.readyState).to.equal(WebSocket.CLOSED)
    })

    it('refuses a value JSON cannot represent', () => {
      alice = new Socket()

      expect(() => alice.send(undefined)).to.throw(TypeError)
    })

    it('can connect after an offline close', async () => {
      const events = []

      alice = new Socket()
      alice.close()

      for (const type of ['loadstart', 'progress', 'load', 'abort', 'loadend'])
        alice.addEventListener(type, event => events.push(event.type))

      const opened = new Promise(resolve =>
        alice.addEventListener('open', resolve, { once: true }))
      const ended = new Promise(resolve =>
        alice.addEventListener('loadend', resolve, { once: true }))

      alice.connect(url)
      await Promise.all([opened, ended])

      expect(events).to.deep.equal(['loadstart', 'load', 'loadend'])
    })

    it('preserves writes until the connection opens', async () => {
      bob = new Socket(url)
      await new Promise(resolve =>
        bob.addEventListener('load', resolve, { once: true }))

      const messages = []
      const received = new Promise(resolve =>
        bob.addEventListener('message', ({ data }) => {
          messages.push(data)

          if (messages.length === 2)
            resolve()
        }))

      alice = new Socket()
      const value = { order: 1 }

      alice.send(value)
      value.order = 2
      alice.connect(url)
      alice.send(value)
      await received

      expect(messages).to.deep.equal([{ order: 1 }, { order: 2 }])
    })
  })

  describe('an empty history', () => {
    it('starts before an immediate abort', async () => {
      const events = []

      alice = new Socket(url)

      for (const type of ['loadstart', 'load', 'error', 'abort', 'loadend'])
        alice.addEventListener(type, event => events.push(event.type))

      const ended = new Promise(resolve =>
        alice.addEventListener('loadend', resolve, { once: true }))

      alice.close()
      await ended

      expect(events).to.deep.equal(['loadstart', 'abort', 'loadend'])
    })

    it('loads without exposing the count as data', async () => {
      const events = []

      alice = new Socket(url)

      for (const type of ['loadstart', 'progress', 'message', 'load', 'loadend'])
        alice.addEventListener(type, event => events.push(event.type))

      await new Promise(resolve =>
        alice.addEventListener('load', resolve, { once: true }))

      expect(events).to.deep.equal(['loadstart', 'load', 'loadend'])
    })

    it('opens the transport before completing history', async () => {
      const events = []
      let state

      alice = new Socket(url)
      alice.addEventListener('open', () => {
        events.push('open')
        state = alice.readyState
      })
      alice.addEventListener('load', () => events.push('load'))

      await new Promise(resolve =>
        alice.addEventListener('load', resolve, { once: true }))

      expect(events).to.deep.equal(['open', 'load'])
      expect(state).to.equal(WebSocket.OPEN)
    })
  })

  describe('a stored history', () => {
    beforeEach(async () => {
      alice = new Socket(url)
      await new Promise(resolve =>
        alice.addEventListener('load', resolve, { once: true }))

      bob = new Socket(url)
      await new Promise(resolve =>
        bob.addEventListener('load', resolve, { once: true }))

      const messages = []
      const received = new Promise(resolve =>
        bob.addEventListener('message', ({ data }) => {
          messages.push(data)

          if (messages.length === 2)
            resolve()
        }))

      alice.send(null)
      alice.send(7)
      await received

      const closed = new Promise(resolve =>
        bob.addEventListener('close', resolve, { once: true }))

      bob.close()
      await closed
      bob = null
    })

    it('delivers JSON values in order', async () => {
      const messages = []

      bob = new Socket(url)
      bob.addEventListener('message', ({ data }) => messages.push(data))
      await new Promise(resolve =>
        bob.addEventListener('load', resolve, { once: true }))

      expect(messages).to.deep.equal([null, 7])
    })

    it('reports history progress in messages', async () => {
      const events = []

      bob = new Socket(url)

      for (const type of ['loadstart', 'progress', 'load', 'loadend'])
        bob.addEventListener(type, event => events.push({
          type: event.type, loaded: event.loaded, total: event.total,
          lengthComputable: event.lengthComputable
        }))

      await new Promise(resolve =>
        bob.addEventListener('load', resolve, { once: true }))

      expect(events).to.deep.equal([
        { type: 'loadstart', loaded: 0, total: 0, lengthComputable: false },
        { type: 'progress', loaded: 0, total: 2, lengthComputable: true },
        { type: 'progress', loaded: 1, total: 2, lengthComputable: true },
        { type: 'progress', loaded: 2, total: 2, lengthComputable: true },
        { type: 'load', loaded: 2, total: 2, lengthComputable: true },
        { type: 'loadend', loaded: 2, total: 2, lengthComputable: true }
      ])
    })

    describe('loaded', () => {
      it('delivers later messages', async () => {
        bob = new Socket(url)
        await new Promise(resolve =>
          bob.addEventListener('load', resolve, { once: true }))

        const received = new Promise(resolve =>
          bob.addEventListener('message', resolve, { once: true }))

        alice.send({ later: true })

        const event = await received

        expect(event).to.be.instanceOf(MessageEvent)
        expect(event.data).to.deep.equal({ later: true })
      })

      it('keeps the history load complete', async () => {
        const events = []

        bob = new Socket(url)
        await new Promise(resolve =>
          bob.addEventListener('load', resolve, { once: true }))

        for (const type of ['loadstart', 'progress', 'load', 'loadend'])
          bob.addEventListener(type, event => events.push(event.type))

        const received = new Promise(resolve =>
          bob.addEventListener('message', resolve, { once: true }))

        alice.send({ later: true })
        await received

        expect(events).to.deep.equal([])
      })

      it('reports the native close details', async () => {
        bob = new Socket(url)
        await new Promise(resolve =>
          bob.addEventListener('load', resolve, { once: true }))

        const closed = new Promise(resolve =>
          bob.addEventListener('close', resolve, { once: true }))

        bob.close(4001, 'finished')

        const event = await closed

        expect(event).to.be.instanceOf(CloseEvent)
        expect(event.code).to.equal(4001)
        expect(event.reason).to.equal('finished')
        expect(event.wasClean).to.be.true
      })
    })

    describe('closed during loading', () => {
      it('aborts the history load', async () => {
        const events = []

        bob = new Socket(url)

        for (const type of ['loadstart', 'progress', 'load', 'error',
          'abort', 'loadend'])
          bob.addEventListener(type, event => events.push(event.type))

        bob.addEventListener('progress', () => bob.close(), { once: true })
        await new Promise(resolve =>
          bob.addEventListener('abort', resolve, { once: true }))

        expect(events).to.deep.equal([
          'loadstart', 'progress', 'abort', 'loadend'
        ])
      })

      it('can abort from the final message handler', async () => {
        const events = []

        bob = new Socket(url)

        for (const type of ['loadstart', 'progress', 'load', 'error',
          'abort', 'loadend'])
          bob.addEventListener(type, event => events.push(event.type))

        bob.addEventListener('message', ({ data }) => {
          if (data === 7)
            bob.close()
        })
        const event = await new Promise(resolve =>
          bob.addEventListener('loadend', resolve, { once: true }))

        expect(events).to.deep.equal([
          'loadstart', 'progress', 'progress', 'abort', 'loadend'
        ])
        expect(event.loaded).to.equal(2)
        expect(event.total).to.equal(2)
      })
    })
  })

  describe('a refused connection', () => {
    it('fails the history load', async () => {
      const events = []

      alice = new Socket(new URL('/not/a/session', broker))

      for (const type of ['loadstart', 'load', 'error', 'loadend'])
        alice.addEventListener(type, event => events.push(event.type))

      const event = await new Promise(resolve =>
        alice.addEventListener('error', resolve, { once: true }))

      expect(event).to.be.instanceOf(ProgressEvent)
      expect(events).to.deep.equal(['loadstart', 'error', 'loadend'])
    })
  })
})
