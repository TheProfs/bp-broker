import { once } from 'node:events'
import { after, test } from 'node:test'
import { createTestHarness } from 'wrangler'

const server = createTestHarness({
  workers: [{ configPath: './wrangler.jsonc' }]
})

after(() => server.close())

test('broker', async t => {
  // Every test gets a session of its own, named after the test.
  t.beforeEach(async t => {
    const { url } = await server.listen()

    t.session = encodeURIComponent(t.fullName)
    t.url = new URL(t.session, url)
  })

  await t.test('a message', async t => {
    await t.test('sent', async t => {
      await t.test('reaches the other clients', async t => {
        const alice = new WebSocket(t.url)
        const bob = new WebSocket(t.url)

        await Promise.all([once(alice, 'message'), once(bob, 'message')])

        const received = once(bob, 'message')

        alice.send('{"text":"foo"}')

        const [{ data }] = await received

        t.assert.strictEqual(data, '{"text":"foo"}')
      })

      await t.test('is not sent back', async t => {
        const alice = new WebSocket(t.url)
        const bob = new WebSocket(t.url)
        const received = []

        await Promise.all([once(alice, 'message'), once(bob, 'message')])
        alice.addEventListener('message', ({ data }) =>
          received.push(data))

        const relayed = once(bob, 'message')

        alice.send('{"text":"foo"}')
        await relayed

        const replied = once(alice, 'message')

        bob.send('{"text":"bar"}')
        await replied

        t.assert.deepStrictEqual(received, ['{"text":"bar"}'])
      })

      await t.test('is stored', async t => {
        const alice = new WebSocket(t.url)
        const bob = new WebSocket(t.url)

        await Promise.all([once(alice, 'message'), once(bob, 'message')])

        const relayed = once(bob, 'message')

        alice.send('{"text":"foo"}')
        await relayed

        const response = await fetch(t.url)

        t.assert.deepStrictEqual(await response.json(), [
          { text: 'foo' }
        ])
      })
    })

    await t.test('posted', async t => {
      await t.test('reaches the clients', async t => {
        const alice = new WebSocket(t.url)

        await once(alice, 'message')

        const received = once(alice, 'message')

        await fetch(t.url, { method: 'POST', body: '{"text":"foo"}' })

        const [{ data }] = await received

        t.assert.strictEqual(data, '{"text":"foo"}')
      })

      await t.test('is stored', async t => {
        await fetch(t.url, { method: 'POST', body: '{"text":"foo"}' })

        const response = await fetch(t.url)

        t.assert.deepStrictEqual(await response.json(), [
          { text: 'foo' }
        ])
      })
    })

    await t.test('not JSON', async t => {
      await t.test('sent', async t => {
        await t.test('closes the connection', async t => {
          const alice = new WebSocket(t.url)

          await once(alice, 'message')

          const closed = once(alice, 'close')

          alice.send('foo')

          const [{ code }] = await closed

          t.assert.strictEqual(code, 1007)
        })
      })

      await t.test('posted', async t => {
        await t.test('is rejected', async t => {
          const response = await fetch(t.url, {
            method: 'POST',
            body: 'foo'
          })

          t.assert.strictEqual(response.status, 400)
        })
      })
    })

    // 16 MiB: over the 8 MB a session can store in one row, and under
    // the 32 MiB at which the runtime closes a socket by itself.
    await t.test('too big', async t => {
      await t.test('sent', async t => {
        await t.test('closes the connection', async t => {
          const alice = new WebSocket(t.url)

          await once(alice, 'message')

          const closed = once(alice, 'close')

          alice.send(JSON.stringify('x'.repeat(16 * 2 ** 20)))

          const [{ code }] = await closed

          t.assert.strictEqual(code, 1009)
        })
      })

      await t.test('posted', async t => {
        await t.test('is rejected', async t => {
          const response = await fetch(t.url, {
            method: 'POST',
            body: JSON.stringify('x'.repeat(16 * 2 ** 20))
          })

          t.assert.strictEqual(response.status, 413)
        })
      })
    })
  })

  await t.test('a client', async t => {
    await t.test('joining late', async t => {
      await t.test('receives the earlier messages', async t => {
        await fetch(t.url, { method: 'POST', body: '{"text":"foo"}' })
        await fetch(t.url, { method: 'POST', body: '{"text":"bar"}' })

        const alice = new WebSocket(t.url)
        const received = []

        await new Promise(resolve =>
          alice.addEventListener('message', ({ data }) =>
            received.push(data) === 3 && resolve()))

        t.assert.deepStrictEqual(received, [
          '2',
          '{"text":"foo"}',
          '{"text":"bar"}'
        ])
      })
    })

    await t.test('leaving', async t => {
      await t.test('closes cleanly', async t => {
        const alice = new WebSocket(t.url)

        await once(alice, 'message')

        const closed = once(alice, 'close')

        alice.close(1000)

        const [{ code, wasClean }] = await closed

        t.assert.deepStrictEqual({ code, wasClean }, {
          code: 1000,
          wasClean: true
        })
      })
    })
  })

  await t.test('a session', async t => {
    await t.test('listed', async t => {
      await t.test('keeps the order sent', async t => {
        await fetch(t.url, { method: 'POST', body: '{"text":"foo"}' })
        await fetch(t.url, { method: 'POST', body: '{"text":"bar"}' })

        const response = await fetch(t.url)

        t.assert.deepStrictEqual(await response.json(), [
          { text: 'foo' },
          { text: 'bar' }
        ])
      })
    })

    await t.test('hibernated', async t => {
      await t.test('still relays', async t => {
        const alice = new WebSocket(t.url)
        const bob = new WebSocket(t.url)

        await Promise.all([once(alice, 'message'), once(bob, 'message')])
        await server.getWorker().evictDurableObject('SESSION', {
          name: t.session,
          webSockets: 'hibernate'
        })

        const received = once(bob, 'message')

        alice.send('{"text":"foo"}')

        const [{ data }] = await received

        t.assert.strictEqual(data, '{"text":"foo"}')
      })

      await t.test('keeps its messages', async t => {
        await fetch(t.url, { method: 'POST', body: '{"text":"foo"}' })
        await server.getWorker().evictDurableObject('SESSION', {
          name: t.session,
          webSockets: 'hibernate'
        })

        const response = await fetch(t.url)

        t.assert.deepStrictEqual(await response.json(), [
          { text: 'foo' }
        ])
      })
    })
  })

  await t.test('another session', async t => {
    await t.test('lists nothing', async t => {
      await fetch(t.url, { method: 'POST', body: '{"text":"foo"}' })

      const response = await fetch(new URL('/other', t.url))

      t.assert.deepStrictEqual(await response.json(), [])
    })
  })

  await t.test('the SDK', async t => {
    await t.test('requested', async t => {
      await t.test('can be imported across origins', async t => {
        const response = await fetch(new URL('/sdk/socket.js', t.url))

        t.assert.strictEqual(response.status, 200)
        t.assert.match(response.headers.get('Content-Type'),
          /^text\/javascript\b/)
        t.assert.strictEqual(
          response.headers.get('Access-Control-Allow-Origin'), '*')
      })
    })
  })

  await t.test('a request', async t => {
    await t.test('naming no session', async t => {
      await t.test('is not found', async t => {
        const response = await fetch(new URL('/', t.url))

        t.assert.strictEqual(response.status, 404)
      })
    })

    await t.test('using an unsupported method', async t => {
      await t.test('is not allowed', async t => {
        const response = await fetch(t.url, { method: 'PUT' })

        t.assert.strictEqual(response.status, 405)
      })
    })
  })
})

// This exact room name catches asset routing that decodes an encoded
// slash and mistakes a session for the SDK file.
test('sdk/socket.js', async t => {
  const { url } = await server.listen()
  const session = new URL(encodeURIComponent(t.fullName), url)

  await fetch(session, { method: 'POST', body: '{"text":"foo"}' })

  const response = await fetch(session)

  t.assert.deepStrictEqual(await response.json(), [{ text: 'foo' }])
})
