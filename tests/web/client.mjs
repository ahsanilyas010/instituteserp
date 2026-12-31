// A very small browser without scripts: cookies, pages and forms over HTTP.
// It proves that the forms work before a page's script has loaded, and it can try things a real browser would not.
import http from 'node:http'
import { randomUUID } from 'node:crypto'

const decode = (s) => s.replace(/&(#x?[0-9a-f]+|\w+);/gi, (m, e) => e[0] === '#' ? String.fromCodePoint(e[1] === 'x' ? parseInt(e.slice(2), 16) : +e.slice(1)) : ({ amp: '&', lt: '<', gt: '>', quot: '"', apos: "'", nbsp: ' ' })[e] ?? m)
const attrs = (tag) => Object.fromEntries([...tag.matchAll(/([\w$:.-]+)(?:="([^"]*)")?/g)].slice(1).map((m) => [m[1].toLowerCase() === 'name' ? 'name' : m[1].toLowerCase(), decode(m[2] ?? '')]))

export class Visitor {
  constructor(port, host) { Object.assign(this, { port, host, jar: {}, path: '/', status: 0, html: '' }) }
  request(method, path, { body, headers = {}, host = this.host } = {}) {
    return new Promise((ok, no) => {
      const req = http.request({ host: '127.0.0.1', port: this.port, method, path, headers: { Host: host, Cookie: Object.entries(this.jar).map(([k, v]) => `${k}=${v}`).join('; '), ...(method === 'POST' && { Origin: `http://${host}` }), ...headers } }, (res) => {
        const parts = []
        res.on('data', (d) => parts.push(d)).on('end', () => {
          for (const c of res.headers['set-cookie'] ?? []) { const [, k, v] = c.match(/^([^=]+)=([^;]*)/); if (v === '' || /max-age=0/i.test(c)) delete this.jar[k]; else this.jar[k] = v; this.lastCookie = c }
          ok({ status: res.statusCode, headers: res.headers, buffer: Buffer.concat(parts) })
        })
      })
      req.on('error', no); if (body) req.write(body); req.end()
    })
  }
  async show(r, path) {
    for (let i = 0; [302, 303, 307, 308].includes(r.status) && i < 6; i++) {
      const to = new URL(r.headers.location, `http://${this.host}`)
      if (to.host !== this.host) { this.left = to.href; break }
      path = to.pathname + to.search; r = await this.request('GET', path)
    }
    Object.assign(this, { status: r.status, path, html: r.buffer.toString('utf8') })
    return this
  }
  async open(path) { path = path.replaceAll(' ', '%20'); return this.show(await this.request('GET', path), path) }
  /** What a person can read on the page. */
  get text() { return decode(this.html.replace(/<script[\s\S]*?<\/script>|<style[\s\S]*?<\/style>|<head[\s\S]*?<\/head>/g, '').replace(/<!--.*?-->/g, '').replace(/<\/(p|li|td|th|h\d|div|dt|dd|label|option|button|summary)>/g, '\n').replace(/<[^>]+>/g, '')).replace(/[ \t]+/g, ' ').replace(/\n\s*\n+/g, '\n') }
  get forms() {
    return [...this.html.replace(/<!--.*?-->/g, '').matchAll(/<form([^>]*)>([\s\S]*?)<\/form>/g)].map(([, a, inner]) => {
      const fields = []
      for (const m of inner.matchAll(/<(input|select|textarea|button)\b([^>]*)>(?:([\s\S]*?)<\/\1>)?/g)) {
        const x = attrs('x ' + m[2]); if (!x.name) continue
        if (m[1] === 'select') { const o = [...m[3].matchAll(/<option([^>]*)>([\s\S]*?)<\/option>/g)].map((o) => ({ ...attrs('x ' + o[1]), label: decode(o[2]) })); fields.push({ name: x.name, options: o, value: (o.find((q) => 'selected' in q) ?? o[0])?.value ?? '' }) }
        else if (m[1] === 'button') fields.push({ name: x.name, value: x.value, button: true })
        else if (x.type === 'checkbox' || x.type === 'radio') fields.push({ name: x.name, value: x.value, box: true, on: 'checked' in x })
        else fields.push({ name: x.name, value: x.value ?? '' })
      }
      return { attrs: attrs('x ' + a), inner, fields, words: decode(inner.replace(/<[^>]+>/g, ' ')) }
    })
  }
  /** Fills in the first form that has all the named fields (and the words, if given) and sends it. */
  async send(values, { words, press, files = {} } = {}) {
    const f = this.forms.find((f) => [...Object.keys(values), ...Object.keys(files)].every((k) => f.fields.some((x) => x.name === k)) && (!words || f.words.includes(words)))
    if (!f) throw new Error(`No form with ${Object.keys(values)} ${words ?? ''} on ${this.path}\n${this.text.slice(0, 1500)}`)
    const out = []
    for (const x of f.fields) {
      if (x.name in files) continue
      if (x.button) { if (x.name === press) out.push([x.name, x.value]); continue }
      if (x.box) { const v = values[x.name]; if (v === undefined ? x.on : [v].flat().includes(x.value)) out.push([x.name, x.value]); continue }
      let v = values[x.name] ?? x.value
      if (x.options && values[x.name] !== undefined) { const o = x.options.find((o) => o.value === v || o.label === v) ?? x.options.find((o) => o.label.startsWith(v)); if (!o) throw new Error(`No choice "${v}" in ${x.name}: ${x.options.map((o) => o.label)}`); v = o.value }
      out.push([x.name, v])
    }
    if (f.attrs.method !== 'post' && !f.inner.includes('$ACTION')) return this.open(`${f.attrs.action || this.path.split('?')[0]}?${new URLSearchParams(out)}`)
    const b = 'x' + randomUUID(), chunks = []
    for (const [k, v] of out) chunks.push(Buffer.from(`--${b}\r\nContent-Disposition: form-data; name="${k}"\r\n\r\n${v}\r\n`))
    for (const [k, file] of Object.entries(files)) chunks.push(Buffer.from(`--${b}\r\nContent-Disposition: form-data; name="${k}"; filename="${file.name}"\r\nContent-Type: application/octet-stream\r\n\r\n`), file.data, Buffer.from('\r\n'))
    chunks.push(Buffer.from(`--${b}--\r\n`))
    return this.show(await this.request('POST', this.path, { body: Buffer.concat(chunks), headers: { 'Content-Type': `multipart/form-data; boundary=${b}` } }), this.path)
  }
}
