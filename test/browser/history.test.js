import Socket from '../../public/sdk/socket.js'
import WebSocket from './utils/websocket/index.js'

describe('Socket history', () => {
  const NativeWebSocket = globalThis.WebSocket
  let socket, peer, events

  beforeEach(async () => {
    globalThis.WebSocket = WebSocket
    events = []
    socket = new Socket('ws://localhost/session')
    peer = WebSocket.instances.at(-1)

    for (const type of ['loadstart', 'progress', 'load', 'error', 'abort',
      'loadend', 'open', 'message', 'close'])
      socket.addEventListener(type, event => events.push(event))

    await Promise.resolve()
    peer.open()
  })

  afterEach(async () => {
    try {
      if (socket.readyState !== WebSocket.CLOSED) {
        const closed = new Promise(resolve =>
          socket.addEventListener('close', resolve, { once: true }))

        socket.close()
        await closed
      }
    } finally {
      globalThis.WebSocket = NativeWebSocket
      WebSocket.instances.length = 0
    }
  })

  describe('awaiting the count', () => {
    it('reports indeterminate progress', () => {
      const event = events[0]

      expect(event).to.be.instanceOf(ProgressEvent)
      expect(event.type).to.equal('loadstart')
      expect(event.lengthComputable).to.be.false
      expect(event.loaded).to.equal(0)
      expect(event.total).to.equal(0)
    })

    describe('an invalid count received', () => {
      beforeEach(async () => {
        const closed = new Promise(resolve =>
          socket.addEventListener('close', resolve, { once: true }))

        peer.receive('-1')
        await closed
      })

      it('fails without delivering data', () => {
        expect(events.map(event => event.type)).to.deep.equal([
          'loadstart', 'open', 'error', 'loadend', 'close'
        ])
      })
    })

    describe('the peer closes', () => {
      beforeEach(async () => {
        const closed = new Promise(resolve =>
          socket.addEventListener('close', resolve, { once: true }))

        peer.close()
        await closed
      })

      it('fails the unfinished load', () => {
        expect(events.map(event => event.type)).to.deep.equal([
          'loadstart', 'open', 'error', 'loadend', 'close'
        ])
      })
    })
  })

  describe('two messages announced', () => {
    beforeEach(() => peer.receive('2'))

    it('reports the total before receiving data', () => {
      const event = events.at(-1)

      expect(event).to.be.instanceOf(ProgressEvent)
      expect(event.type).to.equal('progress')
      expect(event.lengthComputable).to.be.true
      expect(event.loaded).to.equal(0)
      expect(event.total).to.equal(2)
    })

    describe('malformed JSON received', () => {
      beforeEach(async () => {
        const closed = new Promise(resolve =>
          socket.addEventListener('close', resolve, { once: true }))

        peer.receive('not JSON')
        await closed
      })

      it('fails without delivering the malformed value', () => {
        expect(events.map(event => event.type)).to.deep.equal([
          'loadstart', 'open', 'progress', 'error', 'loadend', 'close'
        ])
      })
    })

    describe('the first message received', () => {
      beforeEach(() => peer.receive('null'))

      it('reports partial progress', () => {
        const event = events.at(-1)

        expect(event).to.be.instanceOf(ProgressEvent)
        expect(event.type).to.equal('progress')
        expect(event.lengthComputable).to.be.true
        expect(event.loaded).to.equal(1)
        expect(event.total).to.equal(2)
      })

      describe('the peer closes', () => {
        beforeEach(async () => {
          const closed = new Promise(resolve =>
            socket.addEventListener('close', resolve, { once: true }))

          peer.close()
          await closed
        })

        it('fails the incomplete history', () => {
          expect(events.map(event => event.type)).to.deep.equal([
            'loadstart', 'open', 'progress', 'message', 'progress',
            'error', 'loadend', 'close'
          ])
          const event = events.find(event => event.type === 'error')

          expect(event.loaded).to.equal(1)
          expect(event.total).to.equal(2)
        })
      })

      describe('closed by the caller', () => {
        beforeEach(async () => {
          const closed = new Promise(resolve =>
            socket.addEventListener('close', resolve, { once: true }))

          socket.close()
          await closed
        })

        it('aborts the incomplete history', () => {
          expect(events.map(event => event.type)).to.deep.equal([
            'loadstart', 'open', 'progress', 'message', 'progress',
            'abort', 'loadend', 'close'
          ])
        })
      })

      describe('the last message received', () => {
        describe('its handler closes the socket', () => {
          beforeEach(async () => {
            socket.addEventListener('message', () => socket.close(),
              { once: true })
            const closed = new Promise(resolve =>
              socket.addEventListener('close', resolve, { once: true }))

            peer.receive('7')
            await closed
          })

          it('ends with an abort after delivering the final value', () => {
            expect(events.map(event => event.type)).to.deep.equal([
              'loadstart', 'open', 'progress', 'message', 'progress',
              'message', 'abort', 'loadend', 'close'
            ])
            const event = events.find(event => event.type === 'abort')

            expect(event.loaded).to.equal(2)
            expect(event.total).to.equal(2)
          })
        })
      })
    })
  })

  describe('the count handler closes the socket', () => {
    beforeEach(async () => {
      socket.addEventListener('progress', () => socket.close(),
        { once: true })
      const closed = new Promise(resolve =>
        socket.addEventListener('close', resolve, { once: true }))

      peer.receive('2')
      await closed
    })

    it('aborts before delivering history', () => {
      expect(events.map(event => event.type)).to.deep.equal([
        'loadstart', 'open', 'progress', 'abort', 'loadend', 'close'
      ])
    })
  })
})
