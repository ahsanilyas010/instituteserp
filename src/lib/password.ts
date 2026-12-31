import { randomBytes, scrypt, timingSafeEqual, createHash } from 'node:crypto'

const N = 2 ** 15, r = 8, p = 1, maxmem = 64 * 1024 * 1024
const derive = (pw: string, salt: Buffer, n: number, rr: number, pp: number) =>
  new Promise<Buffer>((ok, no) => scrypt(pw.normalize('NFKC'), salt, 32, { N: n, r: rr, p: pp, maxmem }, (e, k) => (e ? no(e) : ok(k))))

export async function hashPassword(pw: string) {
  const salt = randomBytes(16)
  return `scrypt$${N}$${r}$${p}$${salt.toString('base64')}$${(await derive(pw, salt, N, r, p)).toString('base64')}`
}
// Checked when the person does not exist, so the answer takes the same time either way.
const nobody = hashPassword(randomBytes(16).toString('hex'))
export async function checkPassword(pw: string, stored: string | null) {
  const [, n, rr, pp, salt, key] = (stored ?? (await nobody)).split('$')
  const got = await derive(pw, Buffer.from(salt, 'base64'), +n, +rr, +pp)
  return timingSafeEqual(got, Buffer.from(key, 'base64')) && stored !== null
}
export function passwordProblem(pw: string, about: string[]): string | null {
  const low = pw.toLowerCase()
  if (pw.length < 8) return 'Use at least 8 characters'
  if (pw.length > 200) return 'That is too long'
  if (/^(.)\1*$/.test(pw) || '01234567890123456789'.includes(pw) || ['password', 'qwerty', 'pakistan', 'school', 'admin123', 'iloveyou'].some((w) => low.replace(/[^a-z0-9]/g, '').replace(/\d{0,4}$/, '') === w || low === w))
    return 'That password is too easy to guess'
  if (about.some((a) => a && a.length > 3 && low.includes(a.toLowerCase()))) return 'Do not use your name, email or phone in the password'
  return null
}

export const newToken = () => randomBytes(32).toString('base64url')
export const hashToken = (t: string) => createHash('sha256').update(t).digest()
