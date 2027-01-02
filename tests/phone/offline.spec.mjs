// A teacher's phone with no signal, in a real browser. Needs a build first: npm run build
// Also takes a picture of each main screen into test-results/screens.
import { test, expect } from '@playwright/test'
import { spawn, spawnSync } from 'node:child_process'
import { freshDb } from '../db/helpers.mjs'

const PORT = 3118, ROOT = `localhost:${PORT}`, PW = 'three-quiet-lamps', home = `http://cedar.${ROOT}`
let db, server, teacher, section
test.beforeAll(async () => {
  db = await freshDb('phone')
  const made = spawnSync('node', ['db/demo.mjs'], { env: { ...process.env, DATABASE_ADMIN_URL: db.adminUrl, DEMO_PASSWORD: PW }, encoding: 'utf8' })
  if (made.status) throw new Error(made.stderr)
  // this test must also pass on a weekend
  const [o] = await db.admin`select s.id, m.user_id from institutify.schools s join institutify.memberships m on m.school_id = s.id join institutify_core.logins l on l.user_id = m.user_id where s.slug = 'cedar' and l.email = 'owner@cedar.example'`
  await db.one(o.user_id, `select institutify.change_setting($1, null, 'school.days_off', '"none"', institutify_core.today($1), 'test every day')`, [o.id])
  const [t] = await db.admin`select l.email, a.section_id, k.name || ' ' || x.name as name from institutify.teaching_assignments a join institutify.sections x on x.id = a.section_id join institutify.classes k on k.id = x.class_id
    join institutify.memberships m on m.id = a.membership_id join institutify_core.logins l on l.user_id = m.user_id
    where a.school_id = ${o.id} and not exists (select 1 from institutify.attendance_sessions z where z.section_id = x.id and z.on_date = institutify_core.today(${o.id})) limit 1`
  teacher = t; section = t.section_id
  server = spawn('node_modules/.bin/next', ['start', '-p', String(PORT)], { env: { ...process.env, ROOT_DOMAIN: ROOT, DATABASE_URL: db.appUrl }, detached: true, stdio: 'ignore' })
  for (let i = 0; i < 80; i++) { try { await fetch(`http://localhost:${PORT}/`); break } catch { await new Promise((r) => setTimeout(r, 250)) } }
})
test.afterAll(async () => { try { process.kill(-server.pid) } catch {} await db.close() })

async function signIn(page, email) {
  await page.goto(`${home}/sign-in`)
  await page.getByLabel('Email or phone number').fill(email); await page.getByLabel('Password').fill(PW)
  await page.getByRole('button', { name: 'Sign in' }).click(); await page.waitForURL((u) => u.pathname !== '/sign-in')
}
const sent = () => db.val('select count(*)::int from institutify.attendance_sessions where section_id = $1 and on_date = institutify_core.today(school_id)', [section])

test('a class is marked with no signal, survives closing the app, and is sent once when the signal is back', async ({ browser }) => {
  const phone = await browser.newContext({ viewport: { width: 390, height: 800 }, hasTouch: true })
  let page = await phone.newPage()
  await signIn(page, teacher.email)
  await expect(page).toHaveURL(/\/teach$/)
  await expect.poll(() => page.evaluate(async (p) => !!(await (await caches.open('teach-pages-v1')).match(p)), `/teach/${section}`), { timeout: 20_000 }).toBe(true)
  await page.waitForFunction(() => navigator.serviceWorker.controller !== null)

  await phone.setOffline(true)
  await page.goto(`${home}/teach/${section}`)
  await expect(page.getByText('No connection. You can still mark your classes.')).toBeVisible()
  const kids = page.getByRole('group'), n = await kids.count()
  expect(n).toBeGreaterThan(5)
  await kids.first().getByText('Absent').click()
  for (let i = 1; i < n - 1; i++) await kids.nth(i).getByText('Present').click()
  await page.getByRole('button', { name: 'Submit' }).click()
  await expect(page.getByText('1 student still has no mark.')).toBeVisible()
  await kids.last().getByText('Present').click()
  await page.getByRole('button', { name: 'Submit' }).click()
  await expect(page.getByText('Saved on this phone. Not sent yet.')).toBeVisible()
  expect(await sent()).toBe(0)

  await page.close(); page = await phone.newPage()
  await page.goto(`${home}/teach/${section}`)
  await expect(page.getByText('Saved on this phone. Not sent yet.')).toBeVisible()
  await phone.setOffline(false)
  await expect(page.getByText('Sent to the school.')).toBeVisible({ timeout: 45_000 })
  expect(await sent()).toBe(1)
  expect(await db.val(`select count(*)::int from institutify.attendance_marks where section_id = $1 and on_date = institutify_core.today(school_id) and status = 'absent'`, [section])).toBe(1)
  await page.reload(); await expect(page.getByText(/^Sent by /)).toBeVisible()
  await phone.close()
})
test('signing out leaves no class page on the phone', async ({ browser }) => {
  const phone = await browser.newContext({ viewport: { width: 390, height: 800 } }), page = await phone.newPage()
  await signIn(page, teacher.email)
  await expect.poll(() => page.evaluate(() => caches.keys().then((k) => k.length)), { timeout: 20_000 }).toBeGreaterThan(0)
  await page.getByRole('button', { name: 'Sign out' }).click(); await page.waitForURL(/sign-in/)
  await expect.poll(() => page.evaluate(() => caches.keys().then((k) => k.length))).toBe(0)
  await phone.close()
})
test('a picture of each main screen, with no sideways scrolling on a small phone', async ({ browser }) => {
  for (const [size, width] of [['computer', 1280], ['phone', 360]]) {
    const c = await browser.newContext({ viewport: { width, height: 800 } }), page = await c.newPage()
    await signIn(page, 'owner@cedar.example')
    for (const path of ['today', 'students', 'attendance', 'lists', 'classes', 'staff', 'rules', 'school', 'history', 'fees', 'fees/challans', 'fees/payments', 'fees/setup', 'cash', 'expenses', 'approvals', 'month']) {
      await page.goto(`${home}/${path}`)
      await page.screenshot({ path: `test-results/screens/${size}-${path.replace('/', '-')}.png`, fullPage: true })
      expect.soft(await page.evaluate(() => document.documentElement.scrollWidth - innerWidth), `${path} on a ${size}`).toBeLessThanOrEqual(0)
    }
    await c.close()
  }
})
