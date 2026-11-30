# bp-broker

The [README](README.md) says what the broker does and how to use it.
Read this document thoroughly before any analysis, edits or review work.
Apply its guidelines sensibly, neither mechanically nor haphazardly.

## Layout

```text
src/
├── index.js        # Worker: checks the request, picks the session
└── session.js      # Session: one Durable Object per session name
public/
├── sdk/socket.js   # browser SDK, served by the Worker
└── _headers
test/
├── server/
│   └── broker.test.js
└── browser/
    ├── index.html
    ├── socket.test.js
    ├── history.test.js
    └── utils/websocket/index.js
wrangler.jsonc
```

## Design

| Decision                                        | Why                                                      |
| ----------------------------------------------- | -------------------------------------------------------- |
| One Durable Object per session                  | the session is the unit that coordinates its clients     |
| SQLite storage, one `messages` table            | Cloudflare's recommended backend; row ids give the order |
| Hibernatable sockets, no state in memory        | an idle session sleeps and keeps its clients connected   |
| Stored messages sent while accepting the socket | nothing is awaited, so no message can slip in between    |
| The sender is skipped when relaying             | a client already has what it sent                        |
| `webSocketClose` replies to the close           | without it the client waits, then sees `1006`            |
| A failed message closes its sender's socket     | a socket has no other way to report a lost message       |
| Requests are checked in the Worker              | an invalid one never wakes a Durable Object              |
| HTTP routes call the session over RPC           | Cloudflare's recommended way to call a Durable Object    |

Based on Cloudflare's documentation:

- [Use WebSockets][ws]
- [Rules of Durable Objects][rules]
- [WebSockets: close behavior][close]
- [SQLite-backed Durable Object Storage][sql]
- [Integration test harness][harness]

## Testing

Run commands are in [Test](README.md#test).  
Use a local broker.

> [!WARNING]
>
> - Tests are **DAMP, not DRY**.
> - **Spec-local helpers are strictly banned.**
> - **Moving core test logic, assertions or `TestContext`/`t` outside the
>   test body is strictly banned.**

### Layout and tooling

Generic layout for the two runtimes:

```text
test/
|-- server/                 # node:test
|   `-- *.test.js           # server-only glob
`-- browser/                # Mocha + Chai
    |-- index.html          # imports and runs suites
    |-- *.test.js
    `-- utils/
        `-- <layer>/
            `-- index.js    # one generic namespace
```

- Keep runtime-specific suites and utilities in their matching tree.
  - Scope server discovery to `test/server/**/*.test.js`.
  - Register browser suites in `index.html`; serve the project root.
- Follow the runtime's idioms.
  - **Server:** awaited `t.test`, context hooks and `t.assert`.
  - **Browser:** `describe`/`it`, hooks and Chai's global `expect`.
- Give each utility one external layer and a generic API.
  - E.g. a generic transport utility:

    ```js
    import Transport from './utils/transport/index.js'

    const peer = new Transport()

    peer.open()
    peer.receive('{"id":7}')
    peer.close()
    ```

### Scenarios

- Read the existing tree before changing it.
  - Extend the relevant context rather than appending a detached case.
  - Rewrite affected branches, preserving useful coverage and removing
    superseded cases.
- Nest subject, state, action and outcome.
  - Give each title one job, e.g. naming a condition or an action.
  - Each leaf proves one outcome.
    - Several fields or a complete event sequence may establish it.
  - Nest follow-up actions under their prerequisites, as deeply as needed.

    E.g. a generic document workflow:

    ```text
    Document
    └── unsaved changes
        └── saved
            ├── reports success
            └── reopened
                └── contains the changes
    ```

- Put shared setup in the nearest relevant hook.
  - E.g. a generic queue scenario using its public API:

    ```js
    test('Queue', async t => {
      await t.test('two entries pending', async t => {
        t.beforeEach(t => {
          t.queue = new Queue(['first', 'second'])
        })

        await t.test('cleared', async t => {
          t.beforeEach(t => t.queue.clear())

          await t.test('is empty', t => {
            t.assert.strictEqual(t.queue.size, 0)
          })
        })
      })
    })
    ```

- Keep fixtures isolated and explicit.
  - Recreate prerequisites; never depend on a sibling's result.
  - Keep behavior-significant values explicit in fixtures, rather than
    deriving them from titles or hiding them in utilities.

### Evidence

- Keep integrations real.
  - Use a small boundary double where needed to control failures.
  - Do not replace the behavior being tested.
- Assert public results and effects.
  - For refusals, verify denied effects stay absent.
    - E.g. a generic refused update, with response and public readback
      collected in setup:

      ```js
      await t.test('refuses the update', t => {
        t.assert.strictEqual(t.response.status, 403)
      })

      await t.test('preserves the document', t => {
        t.assert.deepStrictEqual(t.currentDocument, t.originalDocument)
      })
      ```

  - For lifecycles, verify event order and payloads.
    - Check that completion outcomes are mutually exclusive.
      - Observe relevant events even when they must not occur, e.g. an
        error following success.

      E.g. generic progress traces:

      ```text
      loadstart -> progress(1/2) -> progress(2/2) -> load -> loadend
      loadstart -> progress(1/2) -> error -> loadend
      ```
- Wait for meaningful completion, e.g. events, responses or protocol
  markers; avoid arbitrary delays.
- Await cleanup.
  - Restore state changed by the test, e.g. globals, even on failure.
  - Cleanup failures must fail the test.
- Challenge important assertions with a plausible regression.
- Report only what was actually verified.

## Documentation

- Organise around the reader's task.
  - Use headings for topics; nest qualifications under their governing rule.
  - Prefer concise lists, with brief prose where it connects the ideas.
- Show structure and usage, e.g. file trees, tables, diagrams or code.
  - Label generic examples as illustrations, distinct from runnable usage.
  - Keep illustrative lists open with wording such as “e.g.” or “such as”.
- Keep guidance durable.
  - State intent and boundaries; link to the owner of changing details.
  - Distinguish requirements from preferences without strengthening either.
  - Write for future readers; omit conversation history and self-reference.
- Use consistent GFM formatting.
  - Mark fenced blocks with their language and align tables and side comments.
  - Use reference-style links for external sources.
  - Wrap prose at 70–90 columns.
    - Past half a line, start the next sentence on a new line, ending the
      preceding line with two spaces for a Markdown hard break.
  - In command examples, put necessary comments above their commands and
    separate groups with a blank line.

    Generic command-block example:

    ```sh
    # Run checks
    npm test

    # Preview locally
    npm run dev
    ```

- Reread for ambiguity, duplication and stale claims.
  - Verify examples and links; rewrite affected sections coherently.
  - Remove redundant detail without losing distinct, useful guidance.

## Code review

Review with the principles in this document, using independent judgment.

- Read this document in depth before reviewing.
  - Distil its key pointers and philosophy into general review criteria.
  - Apply them to the work at hand without mechanically copying examples.
- Be thorough and double-check each finding.
  - Verify its evidence, consequence and usefulness before reporting it.
  - Refine or discard weak claims without diluting sound findings or
    removing useful structures.
- Insist on coherent work, including consistency, conciseness, uniformity
  and clear structure, alongside correctness and other relevant qualities.
  - Judge the overall direction as carefully as individual details.
  - Challenge unnecessary complexity regardless of who proposed it.

[ws]: https://developers.cloudflare.com/durable-objects/best-practices/websockets/
[rules]: https://developers.cloudflare.com/durable-objects/best-practices/rules-of-durable-objects/
[close]: https://developers.cloudflare.com/workers/runtime-apis/websockets/#close-behavior
[sql]: https://developers.cloudflare.com/durable-objects/api/sqlite-storage-api/
[harness]: https://developers.cloudflare.com/workers/testing/test-harness/
