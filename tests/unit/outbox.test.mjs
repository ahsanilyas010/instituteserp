// Attendance that is waiting on a phone: it is never lost, and never counted twice by the phone.
import { test, beforeEach } from 'node:test'
import assert from 'node:assert/strict'
import { all, flush, fresh, read, tidy, waiting, write } from '../../src/lib/outbox.ts'

let s
const U = 'teacher-1', D = '2026-12-31'
const store = () => { const m = new Map(); return { getItem: (k) => m.get(k) ?? null, setItem: (k, v) => void m.set(k, v), removeItem: (k) => void m.delete(k), key: (i) => [...m.keys()][i] ?? null, get length() { return m.size } } }
const put = (section, state = 'waiting', date = D) => write(s, U, { ...fresh(section, date, `key-${section}`), marks: { kid: 'late' }, state, pressed: '2026-12-31T03:00:00Z' })
beforeEach(() => { s = store() })

test('no signal: everything stays, with the same key for the next try', async () => {
  put('a'); put('b')
  let tries = 0
  await flush(s, U, async () => { tries++; throw new TypeError('failed to fetch') })
  assert.equal(tries, 1, 'it does not go on trying the next class without a signal')
  assert.deepEqual(waiting(s, U).map((e) => [e.section, e.key, e.marks]), [['a', 'key-a', { kid: 'late' }], ['b', 'key-b', { kid: 'late' }]])
})
test('signal back: each class goes once, with the time the teacher pressed, and the marks leave the phone', async () => {
  put('a'); put('b'); put('c', 'draft')
  const got = []
  await flush(s, U, async (b) => { got.push(b); return { status: 200 } })
  assert.deepEqual(got[0], { section: 'a', date: D, key: 'key-a', phone_time: '2026-12-31T03:00:00Z', marks: [{ student: 'kid', status: 'late' }] })
  assert.deepEqual(got.map((b) => b.section), ['a', 'b'], 'a draft is not sent')
  assert.deepEqual(read(s, U, 'a', D).marks, {}); assert.equal(read(s, U, 'a', D).state, 'sent'); assert.equal(read(s, U, 'c', D).state, 'draft')
})
test('two sends at the same moment become one', async () => {
  put('a')
  let n = 0
  const send = async () => { n++; await new Promise((r) => setTimeout(r, 10)); return { status: 200 } }
  await Promise.all([flush(s, U, send), flush(s, U, send)])
  assert.equal(n, 1)
})
test('signed out or server trouble keeps it; a refusal goes back to the teacher with the reason and the marks', async () => {
  for (const status of [401, 500, 503]) { put('a'); await flush(s, U, async () => ({ status })); assert.equal(read(s, U, 'a', D).state, 'waiting', String(status)) }
  await flush(s, U, async () => ({ status: 409, error: 'The class list has changed' }))
  const e = read(s, U, 'a', D)
  assert.deepEqual([e.state, e.error, e.marks], ['draft', 'The class list has changed', { kid: 'late' }])
})
test('another person on the same phone sees and sends nothing of it', async () => {
  put('a')
  assert.deepEqual(all(s, 'teacher-2'), [])
  await flush(s, 'teacher-2', async () => assert.fail('nothing to send'))
  assert.equal(waiting(s, U).length, 1)
})
test('old entries are cleared after two weeks, but never one that is still waiting', () => {
  put('old', 'sent', '2026-12-01'); put('stuck', 'waiting', '2026-12-01'); put('new', 'sent', '2026-12-20')
  tidy(s, U, D)
  assert.deepEqual(all(s, U).map((e) => e.section).sort(), ['new', 'stuck'])
})
