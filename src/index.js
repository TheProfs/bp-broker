import { tooBig } from './session.js'

export { Session } from './session.js'

const route = new URLPattern({ pathname: '/:session' })

const methods = {
  async GET (request, session) {
    return request.headers.get('Upgrade') === 'websocket'
      ? session.fetch(request)
      : Response.json(await session.messages())
  },

  async POST (request, session) {
    const message = await request.json().catch(() => undefined)

    if (message === undefined)
      return new Response(null, { status: 400 })

    try {
      await session.add(message)
    } catch (error) {
      if (!tooBig(error))
        throw error

      return new Response(null, { status: 413 })
    }

    return new Response(null, { status: 201 })
  }
}

// Checks each request before it reaches a session, so that an invalid
// one never wakes a Durable Object.
export default {
  async fetch (request, env) {
    const name = route.exec(request.url)?.pathname.groups.session

    if (!name)
      return new Response(null, { status: 404 })

    if (!Object.hasOwn(methods, request.method))
      return new Response(null, {
        status: 405,
        headers: { Allow: Object.keys(methods).join(', ') }
      })

    return methods[request.method](request, env.SESSION.getByName(name))
  }
}
