import { once } from 'node:events'
import { test } from 'node:test'
import { createTestHarness } from 'wrangler'

test('broker', async t => {
  const server = createTestHarness({
    workers: [{ configPath: './wrangler.jsonc' }]
  })
  let origin

  t.before(async () => ({ url: origin } = await server.listen()))
  t.after(() => server.close())
  t.beforeEach(t => {
    t.session = encodeURIComponent(t.fullName)
    t.url = new URL(t.session, origin)
    t.sockets = []
  })
  t.afterEach(async t => {
    await Promise.all(t.sockets
      .filter(socket => socket.readyState !== WebSocket.CLOSED)
      .map(async socket => {
        const closed = once(socket, 'close')

        socket.close()
        await closed
      }))
  })

  await t.test('WebSocket', async t => {
    await t.test('three clients connected', async t => {
      t.beforeEach(async t => {
        t.sockets = [new WebSocket(t.url), new WebSocket(t.url),
          new WebSocket(t.url)]
        const [alice, bob, carol] = t.sockets

        Object.assign(t, { alice, bob, carol })
        await Promise.all(t.sockets.map(socket => once(socket, 'message')))
        t.echoes = []
        t.alice.addEventListener('message', ({ data }) => t.echoes.push(data))
      })

      await t.test('a message sent', async t => {
        t.beforeEach(async t => {
          const received = [once(t.bob, 'message'), once(t.carol, 'message')]

          t.alice.send('{"text":"hello"}')
          t.delivered = (await Promise.all(received))
            .map(([event]) => event.data)
        })

        await t.test('reaches every other client', t => {
          t.assert.deepStrictEqual(t.delivered, [
            '{"text":"hello"}', '{"text":"hello"}'
          ])
        })

        await t.test('history requested', async t => {
          t.beforeEach(async t => {
            t.history = await fetch(t.url).then(response => response.json())
          })

          await t.test('contains the message', t => {
            t.assert.deepStrictEqual(t.history, [{ text: 'hello' }])
          })
        })

        await t.test('a reply sent', async t => {
          t.beforeEach(async t => {
            const replied = once(t.alice, 'message')

            t.bob.send('{"text":"reply"}')
            await replied
          })

          await t.test('the sender receives only the reply', t => {
            t.assert.deepStrictEqual(t.echoes, ['{"text":"reply"}'])
          })
        })
      })
    })

    await t.test('an empty session', async t => {
      await t.test('joined', async t => {
        t.beforeEach(async t => {
          t.socket = new WebSocket(t.url)
          t.sockets.push(t.socket)
          t.first = (await once(t.socket, 'message'))[0]
        })

        await t.test('announces zero history messages', t => {
          t.assert.strictEqual(t.first.data, '0')
        })

        await t.test('closed by the client', async t => {
          t.beforeEach(async t => {
            const closed = once(t.socket, 'close')

            t.socket.close(4001, 'finished')
            t.closed = (await closed)[0]
          })

          await t.test('completes the closing handshake', t => {
            const { code, reason, wasClean } = t.closed

            t.assert.deepStrictEqual({ code, reason, wasClean }, {
              code: 4001, reason: 'finished', wasClean: true
            })
          })
        })
      })
    })

    await t.test('a populated session', async t => {
      t.beforeEach(async t => {
        await fetch(t.url, { method: 'POST', body: '{"order":1}' })
        await fetch(t.url, { method: 'POST', body: '7' })
      })

      await t.test('joined', async t => {
        t.beforeEach(async t => {
          t.socket = new WebSocket(t.url)
          t.sockets.push(t.socket)
          t.frames = []
          await new Promise(resolve =>
            t.socket.addEventListener('message', ({ data }) => {
              t.frames.push(data)

              if (t.frames.length === 3)
                resolve()
            }))
        })

        await t.test('receives the count followed by ordered JSON', t => {
          t.assert.deepStrictEqual(t.frames, ['2', '{"order":1}', '7'])
        })

        await t.test('another message posted', async t => {
          t.beforeEach(async t => {
            const received = once(t.socket, 'message')

            await fetch(t.url, { method: 'POST', body: '0' })
            await received
          })

          await t.test('receives live data after history', t => {
            t.assert.deepStrictEqual(t.frames, [
              '2', '{"order":1}', '7', '0'
            ])
          })
        })
      })
    })

    await t.test('invalid JSON', async t => {
      await t.test('sent', async t => {
        t.beforeEach(async t => {
          const socket = new WebSocket(t.url)

          t.sockets.push(socket)
          await once(socket, 'message')

          const closed = once(socket, 'close')

          socket.send('not JSON')
          t.closed = (await closed)[0]
          t.history = await fetch(t.url).then(response => response.json())
        })

        await t.test('closes with invalid-data status', t => {
          t.assert.strictEqual(t.closed.code, 1007)
        })

        await t.test('leaves history empty', t => {
          t.assert.deepStrictEqual(t.history, [])
        })
      })
    })

    await t.test('an oversized message', async t => {
      await t.test('sent', async t => {
        t.beforeEach(async t => {
          const socket = new WebSocket(t.url)

          t.sockets.push(socket)
          await once(socket, 'message')

          const closed = once(socket, 'close')

          // Exceeds SQLite's row limit, below the transport's frame limit.
          socket.send(JSON.stringify('x'.repeat(16 * 2 ** 20)))
          t.closed = (await closed)[0]
        })

        await t.test('closes with message-too-big status', t => {
          t.assert.strictEqual(t.closed.code, 1009)
        })
      })
    })
  })

  await t.test('HTTP', async t => {
    await t.test('a valid JSON value', async t => {
      await t.test('posted', async t => {
        t.beforeEach(async t => {
          t.response = await fetch(t.url, { method: 'POST', body: 'null' })
          t.body = await t.response.text()
        })

        await t.test('acknowledges creation', t => {
          t.assert.strictEqual(t.response.status, 201)
          t.assert.strictEqual(t.body, '')
        })

        await t.test('history requested', async t => {
          t.beforeEach(async t => {
            t.response = await fetch(t.url)
            t.history = await t.response.json()
          })

          await t.test('returns the stored value as JSON', t => {
            t.assert.strictEqual(t.response.status, 200)
            t.assert.match(t.response.headers.get('Content-Type'),
              /^application\/json\b/)
            t.assert.deepStrictEqual(t.history, [null])
          })
        })
      })

      await t.test('two clients connected', async t => {
        t.beforeEach(async t => {
          t.sockets = [new WebSocket(t.url), new WebSocket(t.url)]
          await Promise.all(t.sockets.map(socket => once(socket, 'message')))
        })

        await t.test('posted', async t => {
          t.beforeEach(async t => {
            const received = t.sockets.map(socket => once(socket, 'message'))

            await fetch(t.url, { method: 'POST', body: 'null' })
            t.delivered = (await Promise.all(received))
              .map(([event]) => event.data)
          })

          await t.test('reaches every connected client', t => {
            t.assert.deepStrictEqual(t.delivered, ['null', 'null'])
          })
        })
      })
    })

    await t.test('invalid JSON', async t => {
      await t.test('posted', async t => {
        t.beforeEach(async t => {
          t.socket = new WebSocket(t.url)
          t.sockets.push(t.socket)
          await once(t.socket, 'message')
          t.frames = []
          t.socket.addEventListener('message', ({ data }) =>
            t.frames.push(data))
          t.response = await fetch(t.url, { method: 'POST', body: 'invalid' })
        })

        await t.test('rejects the request', t => {
          t.assert.strictEqual(t.response.status, 400)
        })

        await t.test('a valid marker posted', async t => {
          t.beforeEach(async t => {
            const received = new Promise(resolve =>
              t.socket.addEventListener('message', ({ data }) => {
                if (data === '"marker"')
                  resolve()
              }))

            await fetch(t.url, { method: 'POST', body: '"marker"' })
            await received
            t.history = await fetch(t.url).then(response => response.json())
          })

          await t.test('only the marker is relayed', t => {
            t.assert.deepStrictEqual(t.frames, ['"marker"'])
          })

          await t.test('only the marker is stored', t => {
            t.assert.deepStrictEqual(t.history, ['marker'])
          })
        })
      })
    })

    await t.test('an oversized message', async t => {
      await t.test('posted', async t => {
        t.beforeEach(async t => {
          t.response = await fetch(t.url, {
            method: 'POST', body: JSON.stringify('x'.repeat(16 * 2 ** 20))
          })
        })

        await t.test('rejects the request', t => {
          t.assert.strictEqual(t.response.status, 413)
        })
      })
    })
  })

  await t.test('a session', async t => {
    t.beforeEach(async t => {
      await fetch(t.url, { method: 'POST', body: '{"order":1}' })
      await fetch(t.url, { method: 'POST', body: '{"order":2}' })
    })

    await t.test('history requested', async t => {
      t.beforeEach(async t => {
        t.history = await fetch(t.url).then(response => response.json())
      })

      await t.test('preserves the stored order', t => {
        t.assert.deepStrictEqual(t.history, [{ order: 1 }, { order: 2 }])
      })
    })

    await t.test('another session requested', async t => {
      t.beforeEach(async t => {
        t.history = await fetch(new URL(`${t.session}-other`, origin))
          .then(response => response.json())
      })

      await t.test('has independent history', t => {
        t.assert.deepStrictEqual(t.history, [])
      })
    })

    await t.test('hibernated', async t => {
      t.beforeEach(async t => {
        await server.getWorker().evictDurableObject('SESSION', {
          name: t.session, webSockets: 'hibernate'
        })
      })

      await t.test('history requested', async t => {
        t.beforeEach(async t => {
          t.history = await fetch(t.url).then(response => response.json())
        })

        await t.test('retains its messages', t => {
          t.assert.deepStrictEqual(t.history, [{ order: 1 }, { order: 2 }])
        })
      })
    })
  })

  await t.test('connected clients', async t => {
    t.beforeEach(async t => {
      t.sockets = [new WebSocket(t.url), new WebSocket(t.url)]
      await Promise.all(t.sockets.map(socket => once(socket, 'message')))
    })

    await t.test('session hibernated', async t => {
      t.beforeEach(async t => {
        await server.getWorker().evictDurableObject('SESSION', {
          name: t.session, webSockets: 'hibernate'
        })
      })

      await t.test('a message sent', async t => {
        t.beforeEach(async t => {
          const [alice, bob] = t.sockets
          const received = once(bob, 'message')

          alice.send('{"text":"awake"}')
          t.message = (await received)[0]
        })

        await t.test('reaches the existing peer', t => {
          t.assert.strictEqual(t.message.data, '{"text":"awake"}')
        })
      })
    })
  })

  await t.test('routing', async t => {
    await t.test('the SDK requested', async t => {
      t.beforeEach(async t => {
        t.response = await fetch(new URL('/sdk/socket.js', origin))
      })

      await t.test('serves a cross-origin JavaScript module', t => {
        t.assert.strictEqual(t.response.status, 200)
        t.assert.match(t.response.headers.get('Content-Type'),
          /^text\/javascript\b/)
        t.assert.strictEqual(
          t.response.headers.get('Access-Control-Allow-Origin'), '*')
      })
    })

    await t.test('a session named like the SDK path', async t => {
      t.beforeEach(t => {
        t.url = new URL('/sdk%2Fsocket.js', origin)
      })

      await t.test('written', async t => {
        t.beforeEach(async t => {
          await fetch(t.url, { method: 'POST', body: '{"text":"hello"}' })
          t.history = await fetch(t.url).then(response => response.json())
        })

        await t.test('retains the session data', t => {
          t.assert.deepStrictEqual(t.history, [{ text: 'hello' }])
        })
      })
    })

    await t.test('no session named', async t => {
      t.beforeEach(async t => {
        t.response = await fetch(new URL('/', origin))
      })

      await t.test('answers not found', t => {
        t.assert.strictEqual(t.response.status, 404)
      })
    })

    await t.test('an unsupported method', async t => {
      t.beforeEach(async t => {
        t.response = await fetch(t.url, { method: 'PUT' })
      })

      await t.test('advertises the allowed methods', t => {
        t.assert.strictEqual(t.response.status, 405)
        t.assert.strictEqual(t.response.headers.get('Allow'), 'GET, POST')
      })
    })
  })
})
