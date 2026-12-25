// Kiểm thử Edge Function "chat" với database và AI giả lập (không tốn lượt, không cần mạng).
// Chạy:  node --test scripts/chatbot-eval/handler.test.mjs
import assert from 'node:assert/strict'
import { randomUUID } from 'node:crypto'
import { test } from 'node:test'
import { handleChat } from '../../supabase/functions/chat/handler.ts'
import { buildProviders } from '../../supabase/functions/chat/provider.ts'
import { parseVocab, visibleText } from '../../supabase/functions/chat/vocab.ts'

const VOCAB = '\n\n```vocab\n[{"word":"attend","pos":"v","meaning":"tham dự","example":"I attend."}]\n```'

// Kịch bản AI: số = mã lỗi HTTP; mảng = các đoạn chữ; 'CUT' = đứt; 'HANG' = treo.
// { plan, headers, body, usage } = kịch bản kèm hạn mức AI báo về
function ai(script) {
  const calls = []
  const fetch = async (url, init) => {
    const name = url.includes('groq') ? 'groq' : 'gemini'
    calls.push({ name, body: JSON.parse(init.body) })
    const step = typeof script[name] === 'function' ? script[name](calls) : script[name]
    const { plan = step, headers, body = {}, usage } = step
    if (typeof plan === 'number') return new Response(JSON.stringify(body), { status: plan, headers })
    const enc = new TextEncoder()
    return new Response(new ReadableStream({
      async start(c) {
        init.signal.addEventListener('abort', () => c.error(new DOMException('x', 'AbortError')))
        for (const part of plan) {
          if (part === 'CUT') return c.close()
          if (part === 'HANG') return
          c.enqueue(enc.encode(`data: ${JSON.stringify({ choices: [{ delta: { content: part } }] })}\n\n`))
          await new Promise((r) => setTimeout(r, 1))
        }
        c.enqueue(enc.encode(`data: ${JSON.stringify({ choices: [{ delta: {}, finish_reason: 'stop' }], ...(usage ? { x_groq: { usage } } : {}) })}\n\ndata: [DONE]\n\n`))
        c.close()
      },
    }), { headers })
  }
  return { fetch, calls }
}

function setup(script) {
  const threads = new Map(), messages = [], logs = [], work = [], aiCalls = []
  let clock = 0
  const db = {
    userId: async (t) => ({ tokA: 'A', tokB: 'B' })[t] ?? null,
    hasAccess: async (u) => u === 'A',
    ensureThread: async (id, u, title) => {
      if (!threads.has(id)) threads.set(id, { user: u, title })
      return threads.get(id).user === u
    },
    saveUserMessage: async (id, thread, user, content, data) => {
      if (!messages.some((m) => m.id === id)) messages.push({ id, thread, user, role: 'user', content, data, created_at: ++clock })
    },
    recentMessages: async (t, u) => messages.filter((m) => m.thread === t && m.user === u).slice(-20),
    saveAnswer: async (thread, user, content, data) => {
      const m = { id: randomUUID(), thread, user, role: 'assistant', content, data, created_at: ++clock }
      messages.push(m)
      return m
    },
    deleteMessage: async (id) => { messages.splice(messages.findIndex((m) => m.id === id), 1) },
    saveAiCall: async (row) => { aiCalls.push(row) },
  }
  const mock = ai(script)
  const deps = {
    db, fetch: mock.fetch, timeouts: { first: 60, idle: 60 }, retryDelay: 5,
    providers: buildProviders((n) => ({ GROQ_API_KEY: 'g', GEMINI_API_KEY: 'm' })[n]),
    waitUntil: (p) => work.push(p), log: (e) => logs.push(e),
  }
  const raw = (body, token = 'tokA') => handleChat(new Request('http://x/chat', {
    method: 'POST', headers: token ? { authorization: `Bearer ${token}` } : {}, body: JSON.stringify(body),
  }), deps)
  const events = async (res) => (await res.text()).split('\n\n').filter(Boolean).map((l) => JSON.parse(l.slice(6)))
  const msg = (message = 'Câu hỏi bí mật') => ({ threadId: randomUUID(), messageId: randomUUID(), message })
  return { threads, messages, logs, work, aiCalls, calls: mock.calls, deps, raw, events, msg }
}
const shown = (ev) => ev.filter((e) => e.type === 'delta').map((e) => e.text).join('')

test('trả lời bình thường: chữ chạy dần, tách từ vựng, lưu hai tin', async () => {
  const s = setup({ groq: ['Xin ', 'chào', ...VOCAB.match(/[\s\S]{1,3}/g)] })
  const ev = await s.events(await s.raw(s.msg()))
  assert.equal(shown(ev).trimEnd(), 'Xin chào')
  assert.equal(ev.at(-1).type, 'done')
  assert.equal(ev.at(-1).message.content, 'Xin chào')
  assert.equal(ev.at(-1).message.data.vocab[0].word, 'attend')
  assert.deepEqual(s.messages.map((m) => m.role), ['user', 'assistant'])
  assert.deepEqual(s.calls.map((c) => c.name), ['groq'])
})

test('từ chối: chưa đăng nhập, ngoài danh sách, sai dữ liệu, quá dài', async () => {
  const s = setup({ groq: ['x'] })
  assert.equal((await s.raw(s.msg(), null)).status, 401)
  assert.equal((await s.raw(s.msg(), 'sai-token')).status, 401)
  assert.equal((await s.raw(s.msg(), 'tokB')).status, 403)
  assert.equal((await s.raw({ ...s.msg(), threadId: 'abc' })).status, 400)
  assert.equal((await s.raw(s.msg('   '))).status, 400)
  assert.equal((await s.raw(s.msg('a'.repeat(2001)))).status, 413)
  assert.equal(s.calls.length, 0)
  assert.equal(s.messages.length, 0)
})

test('không gửi được vào cuộc trò chuyện của người khác', async () => {
  const s = setup({ groq: ['x'] })
  const m = s.msg()
  s.threads.set(m.threadId, { user: 'B' })
  assert.equal((await s.raw(m)).status, 404)
  assert.equal(s.calls.length, 0)
})

test('CORS trả lời được cho Electron và web', async () => {
  const s = setup({ groq: ['x'] })
  const r = await handleChat(new Request('http://x', { method: 'OPTIONS', headers: { 'access-control-request-headers': 'authorization,x-moi' } }), s.deps)
  assert.equal(r.status, 204)
  assert.equal(r.headers.get('access-control-allow-headers'), 'authorization,x-moi')
})

for (const [name, plan] of [['429', 429], ['500', 500], ['404 sai tên model', 404], ['treo quá giờ', ['HANG']], ['đứt khi chưa có chữ', ['CUT']]]) {
  test(`Groq lỗi (${name}) thì Gemini trả lời`, async () => {
    const s = setup({ groq: plan, gemini: ['OK'] })
    const ev = await s.events(await s.raw(s.msg()))
    assert.equal(ev.at(-1).message.content, 'OK')
    assert.deepEqual(s.calls.map((c) => c.name), ['groq', 'gemini'])
  })
}

test('cả hai lỗi: báo bận, không lưu câu trả lời; thử lại không tạo tin trùng', async () => {
  const s = setup({ groq: 429, gemini: 503 })
  const m = s.msg()
  assert.deepEqual(await s.events(await s.raw(m)), [{ type: 'error', error: 'busy' }])
  await s.events(await s.raw(m))
  assert.equal(s.messages.length, 1)
})

for (const [name, plan] of [['đứt', ['Một nửa', 'CUT']], ['treo', ['Một nửa', 'HANG']]]) {
  test(`${name} giữa chừng: báo interrupted, không ghép AI khác`, async () => {
    const s = setup({ groq: plan, gemini: ['OK'] })
    const ev = await s.events(await s.raw(s.msg()))
    assert.equal(shown(ev), 'Một nửa')
    assert.equal(ev.at(-1).error, 'interrupted')
    assert.equal(s.calls.length, 1)
    assert.equal(s.messages.length, 1)
  })
}

test('gửi lại tin đã có câu trả lời: trả lại câu cũ, không gọi AI', async () => {
  const s = setup({ groq: ['Đáp'] })
  const m = s.msg()
  const first = await s.events(await s.raw(m))
  const again = await s.events(await s.raw(m))
  assert.equal(again[0].message.id, first.at(-1).message.id)
  assert.equal(s.calls.length, 1)
})

test('bấm Dừng: giữ phần đã hiện, gửi lại thì thay bằng câu mới', async () => {
  const s = setup({ groq: ['Phần đầu', 'HANG'] })
  s.deps.timeouts = { first: 5000, idle: 5000 }
  const m = s.msg()
  const reader = (await s.raw(m)).body.getReader()
  await reader.read()
  await reader.cancel()
  await Promise.all(s.work)
  assert.equal(s.messages[1].content, 'Phần đầu')
  assert.equal(s.messages[1].data.stopped, true)
  s.deps.fetch = ai({ groq: ['Trọn vẹn'] }).fetch
  await s.events(await s.raw(m))
  assert.deepEqual(s.messages.map((x) => x.content), ['Câu hỏi bí mật', 'Trọn vẹn'])
})

test('tin cũ đã có tin mới hơn: từ chối', async () => {
  const s = setup({ groq: 429, gemini: 429 })
  const m = s.msg()
  await s.events(await s.raw(m))
  await s.events(await s.raw({ ...m, messageId: randomUUID() }))
  assert.equal((await s.raw(m)).status, 409)
})

test('chỉ gửi 10 tin gần nhất, kèm prompt và khối từ vựng cũ', async () => {
  const s = setup({ groq: ['Đáp' + VOCAB] })
  const m = s.msg()
  for (let i = 0; i < 8; i++) await s.events(await s.raw({ ...m, messageId: randomUUID(), message: `Hỏi ${i}` }))
  const sent = s.calls.at(-1).body.messages
  assert.equal(sent.length, 11)
  assert.equal(sent[0].role, 'system')
  assert.equal(sent.at(-1).content, 'Hỏi 7')
  assert.match(sent[1].content, /```vocab/)
})

const P = { no: 1, pattern: 'allow sb to do sth', meaning: 'cho phép ai làm gì', example: 'It allows us to learn.', topic: 'Giáo dục', level: 'Cơ bản' }
const NEXT = { ...P, no: 3, pattern: 'lead to sth' }
const ANS = (no, answer, more = {}) => ({ ...P, no, vi: `Đề ${no}.`, answer, ...more })
const row = (score, more = {}) => ({ score, comment: 'Ổn.', fixes: [{ from: 'a', to: 'b', why: 'c' }, { from: 'x', to: 'x' }], good: [], corrected: 'Fixed.', better: 'Better.', betterNotes: [], ...more })
const review = (...scores) => JSON.stringify({ ...Object.fromEntries(scores.map((x, i) => [`cau${i + 1}`, row(x)])), structures: [{ name: 'as … as', meaning: 'bằng', examples: ['A.', 'B.'] }], next: '"Câu mới đây."' })
const submit = (s, answers, more = {}) => ({ ...s.msg('Câu 1: bài làm'), practice: { kind: 'submit', answers, next: NEXT }, ...more })

test('luyện viết: ra câu mới, bỏ ngoặc kép, không lặp câu cũ', async () => {
  const s = setup({ groq: ['"Câu một ', 'đây."'] })
  const m = { ...s.msg('Câu mới'), practice: { ...P, kind: 'new' } }
  const done = (await s.events(await s.raw(m))).at(-1).message
  assert.equal(done.content, 'Câu một đây.')
  assert.deepEqual(done.data.practice, { kind: 'task', tasks: [{ ...P, vi: 'Câu một đây.' }] })
  await s.events(await s.raw({ ...s.msg('Câu mới'), threadId: m.threadId, practice: { ...P, kind: 'new' } }))
  assert.match(s.calls[1].body.messages[0].content, /đã ra:\n {2}\+ Câu một đây\./)
})

test('nộp bài: câu chưa đạt làm lại cùng câu mới, không hiện JSON', async () => {
  const s = setup({ groq: review(9.5, 6).match(/[\s\S]{1,20}/g) })
  const m = submit(s, [ANS(1, 'One.', { redo: true }), ANS(2, 'Two.')])
  const ev = await s.events(await s.raw(m))
  assert.equal(shown(ev), '')
  const { data, content } = ev.at(-1).message
  assert.deepEqual(data.practice.results.map((r) => [r.no, r.score, r.passed, r.fixes.length]), [[1, 9.5, true, 1], [2, 6, false, 1]])
  assert.deepEqual(data.practice.tasks.map((t) => [t.no, t.vi, !!t.redo]), [[2, 'Đề 2.', true], [3, 'Câu mới đây.', false]])
  assert.equal('answer' in data.practice.tasks[0], false)
  assert.match(content, /Câu 2: 6\/10/)
  assert.equal(JSON.parse(s.calls[0].body.messages[1].content).cau2.bai_lam, 'Two.')
  // nhắn thường sau đó dùng prompt thường, AI thấy được bài vừa chấm
  s.calls.length = 0
  await s.events(await s.raw({ ...s.msg('Vì sao?'), threadId: m.threadId }))
  assert.match(s.calls[0].body.messages[0].content, /trợ lý học tiếng Anh/)
  assert.match(s.calls[0].body.messages.at(-2).content, /Câu 2: 6\/10/)
})

test('nộp bài: đạt hết thì chỉ có câu mới; cả hai chưa đạt thì làm lại cả hai', async () => {
  for (const [scores, want] of [[[8, 10], [3]], [[4, 7.5], [1, 2]]]) {
    const s = setup({ groq: [review(...scores)] })
    const p = (await s.events(await s.raw(submit(s, [ANS(1, 'One.'), ANS(2, 'Two.')])))).at(-1).message.data.practice
    assert.deepEqual(p.tasks.map((t) => t.no), want)
  }
})

test('nộp bài: AI trả sai khuôn thì chuyển sang AI khác', async () => {
  for (const wrong of ['Xin lỗi', '{"cau1":{', review(), review('5')]) {
    const s = setup({ groq: [wrong], gemini: [review(9)] })
    const ev = await s.events(await s.raw(submit(s, [ANS(1, 'One.')])))
    assert.equal(ev.at(-1).message.data.practice.results[0].score, 9)
    assert.deepEqual(s.calls.map((c) => c.name), ['groq', 'gemini'])
  }
})

test('nộp bài: Gemini đứt giữa chừng thì gọi lại một lần', async () => {
  const s = setup({ groq: 429, gemini: (calls) => (calls.length === 2 ? ['{"cau1":', 'CUT'] : [review(9)]) })
  const ev = await s.events(await s.raw(submit(s, [ANS(1, 'One.')])))
  assert.deepEqual(ev.map((e) => e.type), ['done'])
  assert.deepEqual(s.calls.map((c) => c.name), ['groq', 'gemini', 'gemini'])
  assert.equal(s.messages.length, 2)
})

test('nộp bài: Gemini quá tải mãi thì báo bận sau 3 lần; quên viết hoa không bị tính lỗi, thiếu ý thì có', async () => {
  const s = setup({ groq: 429, gemini: 503 })
  assert.deepEqual(await s.events(await s.raw(submit(s, [ANS(1, 'One.')]))), [{ type: 'error', error: 'busy' }])
  assert.equal(s.calls.length, 4)
  const t = setup({ groq: [review(9).replace('"from":"a","to":"b"', '"from":"schools","to":"Schools"')] })
  const r = (await t.events(await t.raw(submit(t, [ANS(1, 'schools help.')])))).at(-1).message.data.practice.results[0]
  assert.deepEqual([r.fixes, r.corrected], [[], ''])
  const u = setup({ groq: [review(5).replace('"from":"a"', '"from":""')] })
  const x = (await u.events(await u.raw(submit(u, [ANS(1, 'One.')])))).at(-1).message.data.practice.results[0]
  assert.deepEqual([x.fixes, x.corrected], [[{ from: '', to: 'b', why: 'c' }], 'Fixed.']) // viết thiếu ý
})

test('luyện viết: dữ liệu bài sai thì từ chối', async () => {
  const s = setup({ groq: ['x'] })
  const bad = ['x', { ...P, kind: 'khác' }, { ...P, kind: 'new', pattern: ' ' }, { kind: 'submit', answers: [], next: NEXT },
    { kind: 'submit', answers: [ANS(1, ' ')], next: NEXT }, { kind: 'submit', answers: [ANS(1, 'a'), ANS(2, 'b'), ANS(3, 'c')], next: NEXT },
    { kind: 'submit', answers: [ANS(1, 'a')] }]
  for (const practice of bad) assert.equal((await s.raw({ ...s.msg(), practice })).status, 400)
  assert.equal(s.messages.length, 0)
})

test('nhật ký không chứa nội dung chat', async () => {
  const s = setup({ groq: 500, gemini: ['Trả lời bí mật'] })
  await s.events(await s.raw(s.msg()))
  assert.equal(s.logs.length, 2)
  assert.doesNotMatch(JSON.stringify(s.logs), /bí mật/)
})

// ---------- Nhật ký gọi AI cho trang Thống kê ----------
const seconds = (iso) => Math.round((Date.parse(iso) - Date.now()) / 1000)
const groqHeaders = (left, more = {}) => ({ 'x-ratelimit-limit-requests': '100', 'x-ratelimit-remaining-requests': String(left), ...more })

test('ghi lượt còn lại do Groq báo, token trừ phần lấy từ bộ nhớ đệm, không kèm nội dung', async () => {
  const s = setup({ groq: { plan: ['Trả lời bí mật'], headers: groqHeaders(63), usage: { total_tokens: 1500, prompt_tokens_details: { cached_tokens: 400 } } } })
  await s.events(await s.raw(s.msg()))
  assert.deepEqual(s.aiCalls, [{ provider: 'groq', model: 'openai/gpt-oss-120b', error: null, tokens: 1100, day_limit: 100, day_left: 63, retry_at: null }])
})

test('Groq hết lượt: ghi giờ gọi lại được, Gemini trả lời thay cũng được ghi', async () => {
  const s = setup({ groq: { plan: 429, headers: groqHeaders(0, { 'retry-after': '864' }) }, gemini: ['OK'] })
  const ev = await s.events(await s.raw(s.msg()))
  assert.equal(ev.at(-1).message.content, 'OK')
  const [groq, gemini] = s.aiCalls
  assert.deepEqual([groq.error, groq.day_limit, groq.day_left, seconds(groq.retry_at)], ['http_429', 100, 0, 864])
  assert.deepEqual(gemini, { provider: 'gemini', model: 'gemini-3.5-flash-lite', error: null, tokens: null, day_limit: null, day_left: null, retry_at: null })
})

test('Gemini hết lượt ngày: đọc hạn mức trong thân lỗi; giới hạn theo phút thì không tính là hết ngày', async () => {
  const fail = (quotaId, quotaValue, retryDelay) => ({ error: { code: 429, details: [
    { '@type': 'type.googleapis.com/google.rpc.Help' },
    { violations: [{ quotaId, quotaDimensions: { model: 'gemini-3.5-flash-lite' }, quotaValue }] }, { retryDelay }] } })
  const day = fail('GenerateRequestsPerDayPerProjectPerModel-FreeTier', '500', '86260s')
  for (const [body, want] of [[[day], [500, 0, 86260]], [day, [500, 0, 86260]],
    [[fail('GenerateRequestsPerMinutePerProjectPerModel-FreeTier', '15', '37.5s')], [null, null, 37]]]) {
    const s = setup({ groq: 500, gemini: { plan: 429, body } })
    assert.deepEqual((await s.events(await s.raw(s.msg()))).at(-1), { type: 'error', error: 'busy' })
    const c = s.aiCalls[1]
    assert.deepEqual([c.error, c.day_limit, c.day_left, seconds(c.retry_at)], ['http_429', ...want])
  }
  // Thân lỗi lạ: vẫn là 429, không hỏng gì
  for (const body of [null, 'x', [], { error: {} }, { error: { details: [{ violations: [{}] }] } }]) {
    const s = setup({ groq: 500, gemini: { plan: 429, body } })
    await s.events(await s.raw(s.msg()))
    assert.deepEqual([s.aiCalls[1].error, s.aiCalls[1].day_left, s.aiCalls[1].retry_at], ['http_429', null, null])
  }
})

test('đứt giữa chừng hoặc bấm Dừng vẫn ghi lượt còn lại', async () => {
  const s = setup({ groq: { plan: ['Một nửa', 'CUT'], headers: groqHeaders(40) } })
  await s.events(await s.raw(s.msg()))
  const t = setup({ groq: { plan: ['Một nửa', 'HANG'], headers: groqHeaders(39) } })
  t.deps.timeouts = { first: 5000, idle: 5000 }
  const reader = (await t.raw(t.msg())).body.getReader()
  await reader.read()
  await reader.cancel()
  await Promise.all(t.work)
  assert.deepEqual([...s.aiCalls, ...t.aiCalls].map((c) => [c.error, c.day_left]), [['interrupted', 40], ['cancelled', 39]])
})

test('không ghi được nhật ký (chưa chạy SQL) thì vẫn trả lời, và chờ ghi xong mới tắt hàm', async () => {
  const s = setup({ groq: ['Chào'] })
  let finish
  s.deps.db.saveAiCall = () => new Promise((_, no) => { finish = () => no(new Error('db PGRST205 ai_usage')) })
  const ev = await s.events(await s.raw(s.msg()))
  assert.equal(ev.at(-1).message.content, 'Chào') // không phải chờ ghi nhật ký
  finish()
  await Promise.all(s.work)
  assert.deepEqual(s.logs.at(-1), { event: 'usage_failed', reason: 'db PGRST205 ai_usage' })
})

test('tách từ vựng: các kiểu AI hay viết', () => {
  assert.equal(parseVocab('A\nvocab\n[{"word":"a","pos":"n","meaning":"b","example":"c"}]').status, 'valid')
  assert.equal(parseVocab('A\nvocab\n```vocab\n[{"word":"a","pos":"n","meaning":"b","example":"c"}]\n```').status, 'valid')
  assert.equal(parseVocab('A\n```vocab\n[]\n```').status, 'none')
  assert.equal(parseVocab('A\n```vocab\n[{"word":\n```').status, 'invalid')
  assert.equal(parseVocab('Học vocab mỗi ngày').status, 'none')
  assert.equal(visibleText('A\n```vocab\n[hỏng', true), 'A')
  assert.equal(visibleText('Học vocab mỗi ngày', false), 'Học vocab mỗi ngày')
  // Chữ hiện ra chỉ được dài thêm, không bao giờ rút lại, và không lộ khối
  const full = 'Chào\nvocabulary là từ vựng\n- ý một' + VOCAB
  let prev = ''
  for (let i = 1; i <= full.length; i++) {
    const v = visibleText(full.slice(0, i), false)
    assert.ok(v.startsWith(prev), `rút lại ở ${i}`)
    assert.doesNotMatch(v, /```|\[\{/)
    prev = v
  }
  assert.equal(prev.trim(), 'Chào\nvocabulary là từ vựng\n- ý một')
})
