// Thử chất lượng chatbot trên Gemini và Groq bằng 30 tin nhắn cố định.
// Chạy:  node scripts/chatbot-eval/run.mjs <file-kết-quả.json> [gemini|groq] [id,id,...]
// Key đọc từ .env (GEMINI_API_KEY, GROQ_API_KEY). Mỗi lượt đủ bộ tốn 30 request mỗi bên.
import fs from 'node:fs'
import path from 'node:path'
import { fileURLToPath } from 'node:url'
import { SYSTEM_PROMPT as prompt } from '../../supabase/functions/chat/prompt.ts'
import { buildProviders } from '../../supabase/functions/chat/provider.ts'
import { parseVocab } from '../../supabase/functions/chat/vocab.ts'

const here = path.dirname(fileURLToPath(import.meta.url))
const env = Object.fromEntries(
  fs.readFileSync(path.join(here, '../../.env'), 'utf8')
    .split(/\r?\n/).map((l) => l.match(/^([A-Z_]+)=(.*)$/)).filter(Boolean).map((m) => [m[1], m[2].trim()]),
)
const [outFile, only, ids] = process.argv.slice(2)
if (!outFile) throw new Error('Thiếu đường dẫn file kết quả')
const cases = JSON.parse(fs.readFileSync(path.join(here, 'cases.json'), 'utf8'))
  .filter((c) => !ids || ids.split(',').includes(c.id))

// Prompt, model và cách tách từ vựng lấy từ chính Edge Function để thử đúng thứ chạy thật.
// gap: khoảng cách tối thiểu giữa hai request, theo lượt/phút của từng bên
const GAP = { gemini: 4200, groq: 6500 }
const PROVIDERS = Object.fromEntries(
  buildProviders((name) => env[name]).map((p) => [p.name, { ...p, gap: GAP[p.name] }]),
)
const sleep = (ms) => new Promise((r) => setTimeout(r, ms))
const norm = (s) => s.replace(/[’‘]/g, "'").replace(/[*_"“”`]/g, '')
  .replace(/doesn't/g, 'does not').replace(/we'll/g, 'we will').replace(/\s+/g, ' ')

// Câu đúng phải là câu bot CHỐT ở đầu (2 dòng có nội dung đầu tiên), không phải
// chỉ được nhắc tới đâu đó trong phần giải thích.
function passFix(text, accept) {
  const head = norm(text.split(/\r?\n/).filter((l) => l.trim()).slice(0, 2).join(' '))
  return accept.some((a) => head.includes(norm(a).replace(/\.$/, '')))
}

async function ask(p, c) {
  const t = Date.now()
  const r = await fetch(p.url, {
    method: 'POST',
    headers: { 'content-type': 'application/json', authorization: `Bearer ${p.key}` },
    body: JSON.stringify({
      model: p.model, stream: true, ...p.extra,
      messages: [{ role: 'system', content: prompt }, { role: 'user', content: c.msg }],
    }),
    signal: AbortSignal.timeout(40000),
  })
  if (!r.ok) return { status: r.status, retry: Number(r.headers.get('retry-after')) || 0, error: (await r.text()).slice(0, 400) }
  let buf = '', text = '', first = 0, finish = null
  const dec = new TextDecoder()
  const take = (line) => {
    if (!line.startsWith('data: {')) return
    const ch = JSON.parse(line.slice(6)).choices?.[0]
    if (ch?.delta?.content) { first ||= Date.now() - t; text += ch.delta.content }
    if (ch?.finish_reason) finish = ch.finish_reason
  }
  for await (const chunk of r.body) {
    buf += dec.decode(chunk, { stream: true })
    const lines = buf.split(/\r?\n/)
    buf = lines.pop()
    lines.forEach(take)
  }
  take(buf)
  return { status: 200, first, total: Date.now() - t, finish, text }
}

async function runProvider(name) {
  const p = PROVIDERS[name]
  if (!p) throw new Error(`Thiếu key cho ${name} trong .env`)
  const rows = []
  for (const c of cases) {
    const started = Date.now()
    let res
    // Chỉ thử lại một lần khi bị giới hạn theo phút; hết lượt ngày thì dừng hẳn
    for (let i = 0; i < 2; i++) {
      res = await ask(p, c).catch((e) => ({ status: 0, error: e.message }))
      if (res.status !== 429 || res.retry > 90 || i === 1) break
      await sleep((res.retry || 30) * 1000)
    }
    const row = { id: c.id, type: c.type, msg: c.msg, check: c.check, ...res }
    if (res.text !== undefined) {
      row.vocab = parseVocab(res.text).status
      if (c.accept) row.pass = passFix(res.text, c.accept)
      row.badFormat = /\$[^$\n]*\\|\\rightarrow|^\s*\|.*\|\s*$/m.test(res.text)
    }
    rows.push(row)
    console.log(name, c.id, res.status, `${res.first ?? '-'}ms`, row.vocab ?? '', row.pass ?? '', res.error ?? '')
    if (res.status === 429) { console.log(name, 'hết lượt, dừng'); break }
    await sleep(Math.max(0, p.gap - (Date.now() - started)))
  }
  const done = rows.filter((r) => r.status === 200)
  const times = done.map((r) => r.first).sort((a, b) => a - b)
  const summary = {
    model: p.model, answered: `${done.length}/${cases.length}`,
    fix: `${done.filter((r) => r.pass).length}/${cases.filter((c) => c.accept).length}`,
    vocabValid: done.filter((r) => r.vocab === 'valid').length,
    vocabInvalid: done.filter((r) => r.vocab === 'invalid').length,
    badFormat: done.filter((r) => r.badFormat).length,
    cut: done.filter((r) => r.finish !== 'stop').length, // hết token hoặc đứt kết nối
    firstMedianMs: times[Math.floor(times.length / 2)], firstMaxMs: times.at(-1),
  }
  return { summary, rows }
}

const names = only ? only.split(',') : Object.keys(PROVIDERS)
const results = await Promise.all(names.map(runProvider))
const out = Object.fromEntries(names.map((n, i) => [n, results[i]]))
fs.writeFileSync(outFile, JSON.stringify(out, null, 2))
for (const n of names) console.log(n, out[n].summary)
