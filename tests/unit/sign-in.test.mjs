import { test } from 'node:test'
import assert from 'node:assert/strict'
import { slugFromHost } from '../../src/lib/host.ts'
import { checkPassword, hashPassword, hashToken, newToken, passwordProblem } from '../../src/lib/password.ts'

test('a school comes from the web address and from nowhere else', () => {
  const env = { ROOT_DOMAIN: 'app.example', PREVIEW_HOST: 'look.example', PREVIEW_SCHOOL: 'cedar' }
  assert.equal(slugFromHost('cedar.app.example', env), 'cedar'); assert.equal(slugFromHost('CEDAR.App.Example', env), 'cedar'); assert.equal(slugFromHost('look.example', env), 'cedar')
  for (const h of [null, '', 'app.example', 'cedar.app.example.evil.example', 'cedarapp.example', 'a.b.app.example', '-x.app.example', 'cedar.other.example']) assert.equal(slugFromHost(h, env), null, String(h))
  assert.equal(slugFromHost('cedar.app.example', {}), null, 'without the setting no school opens')
})
test('passwords: only the right one opens, and the stored text differs each time', async () => {
  const a = await hashPassword('three-quiet-lamps'), b = await hashPassword('three-quiet-lamps')
  assert.notEqual(a, b); assert.ok(!a.includes('lamps'))
  assert.equal(await checkPassword('three-quiet-lamps', a), true); assert.equal(await checkPassword('three-quiet-lamp', a), false); assert.equal(await checkPassword('anything', null), false)
})
test('easy passwords are refused', () => {
  for (const p of ['short', 'aaaaaaaaaa', '12345678', 'Password123', 'pakistan1', 'iloveyou']) assert.ok(passwordProblem(p, []), p)
  assert.ok(passwordProblem('nadia-is-here', ['Nadia'])); assert.equal(passwordProblem('three-quiet-lamps', ['Nadia']), null)
})
test('sign-in keys are long and only their fingerprint is stored', () => {
  const t = newToken(); assert.ok(t.length >= 43); assert.notEqual(t, newToken()); assert.equal(hashToken(t).length, 32)
})
