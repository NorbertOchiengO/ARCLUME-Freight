import test from 'node:test'
import assert from 'node:assert/strict'
import { createQueue, memoryStore } from '../src/services/offline/queueCore.js'

function setup({ online = true } = {}) {
  const calls = []
  const state = { online, failNext: null, uploads: [] }
  const q = createQueue({
    store: memoryStore(),
    isOnline: () => state.online,
    rpc: async (name, args) => {
      if (state.failNext) { const e = state.failNext; state.failNext = null; throw e }
      calls.push({ name, args })
    },
    upload: async (bucket, path) => { state.uploads.push(`${bucket}/${path}`) },
    uuid: (() => { let n = 0; return () => `id-${++n}` })(),
  })
  return { q, calls, state }
}

test('replays queued items in creation order once online', async () => {
  const { q, calls, state } = setup({ online: false })
  await q.enqueue({ name: 'record_trip_event', args: { n: 1 } })
  await q.enqueue({ name: 'record_arrival', args: { n: 2 } })
  assert.deepEqual(await q.flush(), { synced: 0, failed: 0, remaining: 2, stoppedOffline: true })
  state.online = true
  const r = await q.flush()
  assert.equal(r.synced, 2)
  assert.deepEqual(calls.map((c) => c.args.n), [1, 2])
  assert.equal((await q.list()).length, 0)
})

test('a network drop mid-sync keeps the item queued and retries it (no loss)', async () => {
  const { q, calls, state } = setup()
  await q.enqueue({ name: 'a', args: { client_event_id: 'x' } })
  await q.enqueue({ name: 'b', args: {} })
  state.failNext = Object.assign(new Error('You appear to be offline or the server is unreachable.'), { isNetwork: true })
  const r1 = await q.flush()
  assert.equal(r1.stoppedOffline, true)
  assert.equal((await q.list()).length, 2)
  await q.flush()
  assert.deepEqual(calls.map((c) => c.name), ['a', 'b'])
})

test('a business-rule rejection is marked failed and does not block later items', async () => {
  const { q, calls, state } = setup()
  await q.enqueue({ name: 'bad', args: {} })
  await q.enqueue({ name: 'good', args: {} })
  state.failNext = new Error('The journey is not active')
  const r = await q.flush()
  assert.equal(r.failed, 1)
  assert.equal(r.synced, 1)
  assert.deepEqual(calls.map((c) => c.name), ['good'])
  const items = await q.list()
  assert.equal(items.length, 1)
  assert.equal(items[0].status, 'failed')
  assert.match(items[0].error, /not active/)
  await q.retry(items[0].id)
  assert.equal((await q.list())[0].status, 'pending')
})

test('concurrent flushes never send an item twice', async () => {
  const { q, calls } = setup()
  await q.enqueue({ name: 'once', args: {} })
  await Promise.all([q.flush(), q.flush(), q.flush()])
  assert.equal(calls.length, 1)
})

test('uploads happen before the RPC and are not repeated after a retry', async () => {
  const { q, calls, state } = setup()
  await q.enqueue({ name: 'submit_delivery', args: {}, uploads: [{ bucket: 'signatures', path: 'u/sig.png', blob: new Blob(['x']) }] })
  state.failNext = Object.assign(new Error('offline'), { isNetwork: true })
  await q.flush()
  assert.equal(state.uploads.length, 1)
  assert.equal(calls.length, 0)
  await q.flush()
  assert.equal(state.uploads.length, 1, 'upload is not repeated')
  assert.equal(calls.length, 1)
})
