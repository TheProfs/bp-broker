const params = new URLSearchParams(location.search)
const broker = new URL(params.get('broker') || 'http://localhost:8787')
const { default: Socket } = await import(new URL('/sdk/socket.js', broker))
const lifecycle = ['loadstart', 'progress', 'load', 'error', 'abort',
  'loadend', 'open', 'message', 'close']

describe('Socket', () => {
  let url, sockets, alice, bob

  beforeEach(() => {
    url = new URL(crypto.randomUUID(), broker)
    sockets = []
  })

  afterEach(async () => {
    await Promise.all(sockets
      .filter(socket => socket.readyState !== WebSocket.CLOSED)
      .map(socket => new Promise(resolve => {
        socket.addEventListener('close', resolve, { once: true })
        socket.close()
      })))
  })

  describe('disconnected', () => {
    beforeEach(() => {
      alice = new Socket()
      sockets.push(alice)
    })

    it('reports no open connection', () => {
      expect(alice.readyState).to.equal(WebSocket.CLOSED)
    })

    describe('an unrepresentable value sent', () => {
      let error

      beforeEach(() => {
        try {
          alice.send(undefined)
        } catch (failure) {
          error = failure
        }
      })

      it('rejects the value', () => {
        expect(error).to.be.instanceOf(TypeError)
      })
    })

    describe('a write queued', () => {
      let value

      beforeEach(() => {
        value = { order: 1 }
        alice.send(value)
        value.order = 2
      })

      describe('connected', () => {
        let messages

        beforeEach(async () => {
          bob = new Socket(url)
          sockets.push(bob)
          await new Promise(resolve =>
            bob.addEventListener('load', resolve, { once: true }))

          messages = []
          const received = new Promise(resolve =>
            bob.addEventListener('message', ({ data }) => {
              messages.push(data)

              if (messages.length === 2)
                resolve()
            }))

          alice.connect(url)
          alice.send(value)
          await received
        })

        it('delivers the original values in send order', () => {
          expect(messages).to.deep.equal([{ order: 1 }, { order: 2 }])
        })
      })

      describe('closed', () => {
        beforeEach(() => alice.close())

        describe('connected', () => {
          let messages

          beforeEach(async () => {
            bob = new Socket(url)
            sockets.push(bob)
            await new Promise(resolve =>
              bob.addEventListener('load', resolve, { once: true }))

            messages = []
            const received = new Promise(resolve =>
              bob.addEventListener('message', ({ data }) => {
                messages.push(data)

                if (data === 'marker')
                  resolve()
              }))

            alice.connect(url)
            alice.send('marker')
            await received
          })

          it('omits the discarded write', () => {
            expect(messages).to.deep.equal(['marker'])
          })
        })
      })
    })
  })

  describe('connecting', () => {
    describe('closed immediately', () => {
      let events

      beforeEach(async () => {
        events = []
        alice = new Socket(url)
        sockets.push(alice)

        for (const type of lifecycle)
          alice.addEventListener(type, event => events.push(event.type))

        const closed = new Promise(resolve =>
          alice.addEventListener('close', resolve, { once: true }))

        alice.close()
        await closed
      })

      it('ends the load with an abort', () => {
        expect(events).to.deep.equal([
          'loadstart', 'abort', 'loadend', 'close'
        ])
      })
    })

    describe('handshake refused', () => {
      let events

      beforeEach(async () => {
        events = []
        alice = new Socket(new URL('/not/a/session', broker))
        sockets.push(alice)

        for (const type of lifecycle)
          alice.addEventListener(type, event => events.push(event))

        await new Promise(resolve =>
          alice.addEventListener('close', resolve, { once: true }))
      })

      it('ends the load with an error', () => {
        expect(events.map(event => event.type)).to.deep.equal([
          'loadstart', 'error', 'loadend', 'close'
        ])
        expect(events[1]).to.be.instanceOf(ProgressEvent)
      })
    })
  })

  describe('connected', () => {
    let events

    beforeEach(async () => {
      events = []
      alice = new Socket(url)
      sockets.push(alice)

      for (const type of lifecycle)
        alice.addEventListener(type, event => events.push(event))

      await new Promise(resolve =>
        alice.addEventListener('loadend', resolve, { once: true }))
    })

    it('reports the native open state', () => {
      expect(alice.readyState).to.equal(WebSocket.OPEN)
    })

    it('completes empty history without a data message', () => {
      expect(events.map(event => event.type)).to.deep.equal([
        'loadstart', 'open', 'load', 'loadend'
      ])
    })

    describe('another connection requested', () => {
      let error

      beforeEach(() => {
        try {
          alice.connect(new URL(crypto.randomUUID(), broker))
        } catch (failure) {
          error = failure
        }
      })

      it('rejects a second connection', () => {
        expect(error).to.be.instanceOf(DOMException)
        expect(error.name).to.equal('InvalidStateError')
      })
    })

    describe('closed by the caller', () => {
      let closed

      beforeEach(async () => {
        const ended = new Promise(resolve =>
          alice.addEventListener('close', resolve, { once: true }))

        alice.close(4001, 'finished')
        closed = await ended
      })

      it('reports the native closing handshake', () => {
        expect(closed).to.be.instanceOf(CloseEvent)
        expect(closed.code).to.equal(4001)
        expect(closed.reason).to.equal('finished')
        expect(closed.wasClean).to.be.true
      })

      it('keeps the completed load final', () => {
        expect(events.map(event => event.type)).to.deep.equal([
          'loadstart', 'open', 'load', 'loadend', 'close'
        ])
      })
    })

    describe('history stored', () => {
      beforeEach(async () => {
        bob = new Socket(url)
        sockets.push(bob)
        await new Promise(resolve =>
          bob.addEventListener('load', resolve, { once: true }))

        const received = new Promise(resolve =>
          bob.addEventListener('message', ({ data }) => {
            if (data === 7)
              resolve()
          }))

        alice.send(null)
        alice.send(7)
        await received

        const closed = new Promise(resolve =>
          bob.addEventListener('close', resolve, { once: true }))

        bob.close()
        await closed
      })

      describe('a new client joins', () => {
        let received, messages

        beforeEach(async () => {
          received = []
          messages = []
          bob = new Socket(url)
          sockets.push(bob)

          for (const type of lifecycle)
            bob.addEventListener(type, event => received.push(event))

          bob.addEventListener('message', ({ data }) => messages.push(data))
          await new Promise(resolve =>
            bob.addEventListener('loadend', resolve, { once: true }))
        })

        it('replays the stored JSON values in order', () => {
          expect(messages).to.deep.equal([null, 7])
        })

        it('reports a complete history load', () => {
          expect(received.map(event => event.type)).to.deep.equal([
            'loadstart', 'open', 'progress', 'message', 'progress',
            'message', 'progress', 'load', 'loadend'
          ])
          expect(received
            .filter(event => event instanceof ProgressEvent)
            .map(({ type, loaded, total, lengthComputable }) =>
              ({ type, loaded, total, lengthComputable })))
            .to.deep.equal([
              { type: 'loadstart', loaded: 0, total: 0,
                lengthComputable: false },
              { type: 'progress', loaded: 0, total: 2,
                lengthComputable: true },
              { type: 'progress', loaded: 1, total: 2,
                lengthComputable: true },
              { type: 'progress', loaded: 2, total: 2,
                lengthComputable: true },
              { type: 'load', loaded: 2, total: 2,
                lengthComputable: true },
              { type: 'loadend', loaded: 2, total: 2,
                lengthComputable: true }
            ])
        })

        describe('a live number sent', () => {
          let message

          beforeEach(async () => {
            const delivered = new Promise(resolve =>
              bob.addEventListener('message', event => {
                if (event.data === 'marker')
                  resolve(event)
              }))

            alice.send(0)
            alice.send('marker')
            message = await delivered
          })

          it('delivers the number as data', () => {
            expect(message).to.be.instanceOf(MessageEvent)
            expect(messages).to.deep.equal([null, 7, 0, 'marker'])
          })

          it('keeps the history load complete', () => {
            expect(received.map(event => event.type)).to.deep.equal([
              'loadstart', 'open', 'progress', 'message', 'progress',
              'message', 'progress', 'load', 'loadend', 'message', 'message'
            ])
          })
        })
      })
    })
  })
})
