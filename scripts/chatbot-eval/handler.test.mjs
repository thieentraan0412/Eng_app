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
    saveStudy: async (thread, user, content, study) => {
      const old = messages.find((m) => m.id === thread && m.user === user)
      if (old) old.data = { study }
      else messages.push({ id: thread, thread, user, role: 'assistant', content, data: { study }, created_at: ++clock })
    },
    saveAiCall: async (row) => { aiCalls.push(row) },
    chartImage: async (path, u) => (path.startsWith(`${u}/`) ? 'data:image/png;base64,QUJD' : null),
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

test('buổi học từ vựng: lưu đè một dòng, không gọi AI, không lẫn vào tin nhắn', async () => {
  const s = setup({ groq: ['Đáp'] })
  const m = s.msg()
  const save = (study, extra) => s.raw({ threadId: m.threadId, title: 'Học từ vựng · Bộ A', study, ...extra })
  assert.equal((await save({ rev: 1 })).status, 200)
  assert.equal((await save({ rev: 2 })).status, 200)
  assert.equal(s.messages.length, 1)
  assert.deepEqual(s.messages[0].data, { study: { rev: 2 } })
  assert.equal(s.threads.get(m.threadId).title, 'Học từ vựng · Bộ A')
  assert.equal(s.calls.length, 0)
  // Lần lưu đầu đến sau tin vừa nộp: không được coi là câu trả lời của tin đó
  const late = s.msg()
  s.messages.push({ id: late.messageId, thread: late.threadId, user: 'A', role: 'user', content: late.message, data: {} })
  await s.raw({ threadId: late.threadId, title: 'x', study: { rev: 1 } })
  assert.equal((await s.events(await s.raw(late))).at(-1).message.content, 'Đáp')
  assert.ok(!JSON.stringify(s.calls[0].body).includes('Học từ vựng'))
})

test('buổi học từ vựng: từ chối dữ liệu sai, quá lớn, của người khác', async () => {
  const s = setup({ groq: ['x'] })
  const threadId = randomUUID()
  assert.equal((await s.raw({ threadId, title: '', study: {} })).status, 400)
  assert.equal((await s.raw({ threadId, title: 'x', study: 'abc' })).status, 400)
  assert.equal((await s.raw({ threadId: 'abc', title: 'x', study: {} })).status, 400)
  assert.equal((await s.raw({ threadId, title: 'x', study: { a: 'a'.repeat(2_000_001) } })).status, 413)
  assert.equal((await s.raw({ threadId, title: 'x', study: {} }, 'tokB')).status, 403)
  s.threads.set(threadId, { user: 'B' })
  assert.equal((await s.raw({ threadId, title: 'x', study: {} })).status, 404)
  assert.equal(s.messages.length, 0)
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
  const prompt = async (more) => {
    await s.events(await s.raw({ ...s.msg('Câu mới'), threadId: m.threadId, practice: { ...P, kind: 'new', ...more } }))
    return s.calls.at(-1).body.messages[0].content
  }
  assert.doesNotMatch(s.calls[0].body.messages[0].content, /Góc nhìn/)
  // Cùng pattern: đưa góc nhìn khác thay vì câu cũ, kẻo Gemini chép lại
  const again = [await prompt({ no: 3 }), await prompt({ no: 4 })]
  assert.ok(again.every((x) => /Góc nhìn: \S/.test(x) && !x.includes('Câu một đây.')))
  assert.notEqual(...again.map((x) => x.match(/Góc nhìn: (.+)/)[1]))
  // Pattern khác: liệt kê câu cũ để tránh trùng ý
  assert.match(await prompt({ pattern: 'lead to sth' }), /đã ra:\n {2}\+ Câu một đây\./)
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

test('nộp bài: đạt hết thì chỉ có câu mới; cả hai chưa đạt thì làm lại cả hai, vẫn có câu mới', async () => {
  for (const [scores, want] of [[[8, 10], [3]], [[4, 7.5], [1, 2, 3]]]) {
    const s = setup({ groq: [review(...scores)] })
    const p = (await s.events(await s.raw(submit(s, [ANS(1, 'One.'), ANS(2, 'Two.')])))).at(-1).message.data.practice
    assert.deepEqual(p.tasks.map((t) => t.no), want)
  }
})

test('nộp lại câu chưa đạt, không xin câu mới (next rỗng): AI chỉ chấm; còn chưa đạt thì ra lại câu đó, đạt hết thì hết bài', async () => {
  const noNext = (...scores) => { const { next: _, ...rest } = JSON.parse(review(...scores)); return JSON.stringify(rest) }
  for (const [scores, want] of [[[6, 9], [1]], [[9, 9], []]]) {
    const s = setup({ groq: [noNext(...scores)] })
    const answers = [ANS(1, 'One.', { redo: true }), ANS(2, 'Two.', { redo: true })]
    const { data, content } = (await s.events(await s.raw(submit(s, answers, { practice: { kind: 'submit', answers, next: [] } })))).at(-1).message
    assert.deepEqual(data.practice.tasks.map((t) => [t.no, !!t.redo]), want.map((no) => [no, true]))
    assert.equal(data.practice.nextOptional, true) // app xem dấu này để biết gửi next rỗng được
    assert.equal(content.includes('Bài tiếp theo'), want.length > 0)
    assert.doesNotMatch(s.calls[0].body.messages[0].content, /CÂU MỚI/) // không nhờ AI soạn câu mới
    assert.equal(s.calls.length, 1)
  }
  // Lượt có xin câu mới thì prompt vẫn có phần đó
  const s = setup({ groq: [review(9)] })
  await s.events(await s.raw(submit(s, [ANS(1, 'One.')])))
  assert.match(s.calls[0].body.messages[0].content, /CÂU MỚI/)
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

// ---------- Nhiều câu một lượt ----------
const SEEDS = (from, n) => Array.from({ length: n }, (_, i) => ({ ...P, no: from + i, pattern: `pattern ${from + i}` }))
const multi = (scores, n) => {
  const { next: _, ...rest } = JSON.parse(review(...scores))
  return JSON.stringify({ ...rest, ...Object.fromEntries(Array.from({ length: n }, (_, i) => [`next${i + 1}`, `Câu mới ${i + 1}.`])) })
}

test('nhiều câu: ra đủ câu theo thứ tự, không hiện chữ chạy dở, bỏ số thứ tự và lời dẫn', async () => {
  for (const text of ['1. Câu một.\n2. 1.000 cây xanh được trồng.\n3. "Đường phố sạch."',
    'Đây là ba câu:\n\n**1.** Câu một.\n\n2) 1.000 cây xanh được trồng.\nCâu 3: Đường phố sạch.', 'Câu một.\n1.000 cây xanh được trồng.\nĐường phố sạch.']) {
    const s = setup({ groq: text.match(/[\s\S]{1,9}/g) })
    const ev = await s.events(await s.raw({ ...s.msg('3 câu mới'), practice: { kind: 'new', seeds: SEEDS(4, 3) } }))
    assert.deepEqual(ev.map((e) => e.type), ['done'])
    const { data, content } = ev[0].message
    assert.deepEqual(data.practice.tasks.map((t) => [t.no, t.pattern, t.vi]),
      [[4, 'pattern 4', 'Câu một.'], [5, 'pattern 5', '1.000 cây xanh được trồng.'], [6, 'pattern 6', 'Đường phố sạch.']])
    assert.equal(content, 'Câu 4: Câu một.\nCâu 5: 1.000 cây xanh được trồng.\nCâu 6: Đường phố sạch.')
  }
})

test('nhiều câu: AI trả thiếu câu hoặc đứt giữa chừng thì chuyển sang AI khác', async () => {
  for (const groq of [['1. Một.\n2. Hai.'], ['1. Một.\n2. Hai.\n3. B', 'CUT'], 429]) {
    const s = setup({ groq, gemini: ['1. A.\n2. B.\n3. C.'] })
    const ev = await s.events(await s.raw({ ...s.msg('3 câu mới'), practice: { kind: 'new', seeds: SEEDS(1, 3) } }))
    assert.deepEqual(ev.map((e) => e.type), ['done'])
    assert.deepEqual(ev[0].message.data.practice.tasks.map((t) => t.vi), ['A.', 'B.', 'C.'])
  }
})

const H1 = { vi: 'cây xanh', word: 'green tree', pos: 'n' }
const H2 = { vi: 'ô nhiễm', word: 'pollution', pos: 'n' }
const VI = 'Cây xanh cho phép thành phố giảm ô nhiễm.'

test('gợi ý từ: tách khỏi câu, không lọt vào nội dung tin; AI quên thì câu vẫn dùng được', async () => {
  const LONG = 'Một hai ba bốn năm sáu bảy tám chín mười mốt chục trăm nghìn.'
  const each = LONG.toLowerCase().replace('.', '').split(' ').map((vi, i) => ({ vi, word: `${'abcdefghijklmn'[i]}x`, pos: 'n' }))
  const HOA = 'Văn hoá địa phương rất đa dạng.'
  for (const [reply, hints, vi = VI] of [
    [`${VI} || cây xanh = green tree (n); ô nhiễm = pollution (n)`, [H1, H2]],
    [`"${VI}"\n|| cây xanh = green tree (n); ô nhiễm → pollution (n).`, [H1, H2]], // lỡ xuống dòng, thêm dấu
    [`${VI} || ô nhiễm = pollution`, [{ ...H2, pos: '' }]],
    // Bỏ: từ đã có trong pattern, vế tiếng Anh là tiếng Việt, thiếu vế, cụm không có trong câu, ghi lặp
    [`${VI} || cho phép = allow (v); xanh = cây cối (n); = x; nhà máy = factory (n); ô nhiễm = pollution (n); ô nhiễm = pollution (n)`, [H2]],
    // Câu có bao nhiêu cụm thì giữ bấy nhiêu, quá 12 mới cắt
    [`${LONG} || ${each.map((h) => `${h.vi} = ${h.word} (n)`).join('; ')}`, each.slice(0, 12), LONG],
    // Cụm cách quãng trong câu, khác cách bỏ dấu ("hoá", "hóa") vẫn là của câu
    [`${HOA} || văn hóa đa dạng = diverse culture (n)`, [{ vi: 'văn hóa đa dạng', word: 'diverse culture', pos: 'n' }], HOA],
    [`${VI} ||`, undefined], [VI, undefined]]) {
    const s = setup({ groq: reply.match(/[\s\S]{1,9}/g) })
    const { data, content } = (await s.events(await s.raw({ ...s.msg('Câu mới'), practice: { ...P, kind: 'new' } }))).at(-1).message
    assert.equal(content, vi)
    assert.deepEqual(data.practice.tasks, [{ ...P, vi, ...(hints ? { hints } : {}) }])
  }
  const s = setup({ groq: ['Đây ạ:\n1. Trồng cây xanh. || cây xanh = green tree (n)\n2. Giảm ô nhiễm.\n   || ô nhiễm = pollution (n)\n3. Câu ba.'] })
  const { data } = (await s.events(await s.raw({ ...s.msg('3 câu mới'), practice: { kind: 'new', seeds: SEEDS(1, 3) } }))).at(-1).message
  assert.deepEqual(data.practice.tasks.map((t) => [t.vi, t.hints]), [['Trồng cây xanh.', [H1]], ['Giảm ô nhiễm.', [H2]], ['Câu ba.', undefined]])
})

test('gợi ý từ: kèm pattern hoặc collocation của từ; các cụm ngăn bằng dấu phẩy vẫn tách đúng', async () => {
  const U1 = { ...H1, use: 'plant green trees' }
  const U2 = { ...H2, use: 'reduce pollution in sth' }
  for (const [hints, want] of [
    ['cây xanh = green tree (n) [plant green trees]; ô nhiễm = pollution (n) [reduce pollution in sth]', [U1, U2]],
    ['cây xanh = green tree (n) [plant green trees], ô nhiễm = pollution (n) [reduce pollution in sth].', [U1, U2]],
    ['cây xanh = green tree (n), ô nhiễm → pollution (n)', [H1, H2]], // lỗi thật ngày 29/12/2026: dồn thành một gợi ý
    ['cây xanh = green tree (n) (plant green trees); ô nhiễm = pollution [reduce pollution in sth]', [U1, { ...U2, pos: '' }]],
    // Bỏ cụm đi kèm hỏng, vẫn giữ từ: chép lại từ đó, tiếng Việt, không chứa từ đó, để trống
    ['cây xanh = green tree (n) [green tree]; ô nhiễm = pollution (n) [giảm ô nhiễm]', [H1, H2]],
    ['cây xanh = green tree (n) [be good for sb]; ô nhiễm = pollution (n) []', [H1, H2]],
    ['ô nhiễm = pollution (n) [air, water pollution], cây xanh = green tree (n)', [{ ...H2, use: 'air, water pollution' }, H1]]]) {
    const s = setup({ groq: [`${VI} || ${hints}`] })
    const { data, content } = (await s.events(await s.raw({ ...s.msg('Câu mới'), practice: { ...P, kind: 'new' } }))).at(-1).message
    assert.equal(content, VI)
    assert.deepEqual(data.practice.tasks[0].hints, want, hints)
  }
  // Chấm bài: câu mới có cụm đi kèm, câu viết lại giữ nguyên cụm đã có
  const s = setup({ groq: [review(5).replace('Câu mới đây.', 'Giảm ô nhiễm ngay.').replace('"next":', '"next_goi_y":"ô nhiễm = pollution (n) [reduce pollution in sth]","next":')] })
  const ev = await s.events(await s.raw(submit(s, [ANS(1, 'One.', { hints: [U1] })])))
  assert.deepEqual(ev.at(-1).message.data.practice.tasks.map((t) => t.hints), [[U1], [U2]])
  assert.match(s.calls[0].body.messages[0].content, /MỘT pattern hoặc collocation/)
})

test('trên 10 câu mới thì Gemini ra trước, Groq dự phòng', async () => {
  const lines = (n) => [Array.from({ length: n }, (_, i) => `${i + 1}. Câu số ${i + 1}.`).join('\n')]
  for (const [n, gemini, order] of [[10, lines(10), ['groq']], [20, lines(20), ['gemini']], [20, 429, ['gemini', 'groq']]]) {
    const s = setup({ groq: lines(n), gemini })
    const ev = await s.events(await s.raw({ ...s.msg('câu mới'), practice: { kind: 'new', seeds: SEEDS(1, n) } }))
    assert.equal(ev.at(-1).message.data.practice.tasks.length, n)
    assert.deepEqual(s.calls.map((c) => c.name), order)
  }
})

test('gợi ý từ: đề cho AI đòi mọi cụm từ của câu, không giới hạn 2-4 cụm', async () => {
  const a = setup({ groq: [VI] }) // ra câu mới
  await a.events(await a.raw({ ...a.msg('Câu mới'), practice: { ...P, kind: 'new' } }))
  const b = setup({ groq: [review(9)] }) // chấm bài kèm câu mới
  await b.events(await b.raw(submit(b, [ANS(1, 'One.')])))
  for (const s of [a, b]) {
    assert.equal(s.calls.length, 1)
    assert.match(s.calls[0].body.messages[0].content, /MỌI cụm từ mang nghĩa của câu/)
    assert.doesNotMatch(s.calls[0].body.messages[0].content, /2 đến 4|khó dịch nhất|bỏ từ dễ/)
  }
})

test('gợi ý từ: nộp bài không gửi gợi ý cho AI chấm; câu viết lại vẫn còn gợi ý', async () => {
  const s = setup({ groq: [review(5).replace('Câu mới đây.', 'Giảm ô nhiễm ngay.').replace('"next":', '"next_goi_y":"ô nhiễm = pollution (n); rác thải = waste (n)","next":')] })
  const ev = await s.events(await s.raw(submit(s, [ANS(1, 'One.', { hints: [H1, { vi: 'x' }, 'hỏng'] })])))
  assert.deepEqual(ev.at(-1).message.data.practice.tasks.map((t) => [t.vi, t.hints, !!t.redo]),
    [['Đề 1.', [H1], true], ['Giảm ô nhiễm ngay.', [H2], false]])
  assert.doesNotMatch(JSON.stringify(s.calls.map((c) => c.body)), /green tree/)
  assert.doesNotMatch(ev.at(-1).message.content, /green tree|pollution/)
})

test('câu mới lẫn tiếng Anh thì gọi AI khác, vì lộ đáp án', async () => {
  const s = setup({ groq: ['Were it not for học bổng, nhiều em đã bỏ học.'], gemini: ['Nếu không có học bổng thì các em nghỉ học.'.normalize('NFD').replace('thì', 'thế thì')] })
  const ev = await s.events(await s.raw({ ...s.msg('Câu mới'), practice: { ...P, kind: 'new' } }))
  assert.match(ev.at(-1).message.data.practice.tasks[0].vi, /^Nếu không có học bổng/)
  assert.deepEqual(s.aiCalls.map((c) => c.error), ['missing_sentence', null])
})

test('câu mới chép pattern vào đề thì gọi AI khác; từ mượn vẫn nhận', async () => {
  const ask = async (pattern, bad) => {
    const s = setup({ groq: [bad], gemini: ['Mạng 5G giúp truyền dữ liệu nhanh, nhờ đó thiết bị IoT kết nối tốt hơn.'] })
    const ev = await s.events(await s.raw({ ...s.msg('Câu mới'), practice: { ...P, pattern, kind: 'new' } }))
    return [ev.at(-1).message.data.practice.tasks[0].vi, s.calls.length]
  }
  for (const [pattern, bad] of [
    ['…, which in turn + V', 'Công nghệ 5G cải thiện tốc độ truyền dữ liệu, which in turn tăng cường khả năng kết nối thiết bị IoT.'],
    ['in turn + V', 'Công nghệ 5G cải thiện tốc độ truyền dữ liệu, in turn tăng cường khả năng kết nối thiết bị.'],
    ['empower sb to do sth', 'Giáo dục empower phụ nữ để họ tự chủ hơn về tài chính.'],
  ]) assert.match((await ask(pattern, bad))[0], /^Mạng 5G/)
  assert.deepEqual(await ask('marketing', 'Công ty nhỏ cần làm marketing trên Internet để có thêm khách.'), ['Công ty nhỏ cần làm marketing trên Internet để có thêm khách.', 1])
})

test('đề toàn tiếng Anh: không nhận câu mới như vậy, câu cũ lỡ ra thì không bắt làm lại', async () => {
  for (const vi of ['Harsher penalties make criminals think twice.', 'Should governments raise taxes, people may smoke less.']) {
    const s = setup({ groq: [vi], gemini: ['Hình phạt nặng khiến tội phạm phải suy nghĩ kỹ.'] })
    const ev = await s.events(await s.raw({ ...s.msg('Câu mới'), practice: { ...P, kind: 'new' } }))
    assert.match(ev.at(-1).message.data.practice.tasks[0].vi, /^Hình phạt/)
  }
  const s = setup({ groq: [review(1, 1)] })
  const old = ANS(1, 'q', { vi: 'Were the court to impose harsher penalties, criminals would think twice before breaking the law.' })
  const p = (await s.events(await s.raw(submit(s, [old, ANS(2, 'q')])))).at(-1).message.data.practice
  assert.deepEqual(p.tasks.map((t) => t.no), [2, 3])
})

test('nộp nhiều câu: câu chưa đạt làm lại trước, luôn kèm đủ số câu mới', async () => {
  for (const [scores, want] of [
    [[9, 9, 9, 9, 9], [6, 7, 8, 9, 10]], [[9, 5, 9, 6, 9], [2, 4, 6, 7, 8, 9, 10]], [[1, 2, 3, 4, 5], [1, 2, 3, 4, 5, 6, 7, 8, 9, 10]]]) {
    const s = setup({ gemini: [multi(scores, 5)] })
    const answers = SEEDS(1, 5).map((x) => ({ ...x, vi: `Đề ${x.no}.`, answer: `Bài ${x.no}.` }))
    const p = (await s.events(await s.raw(submit(s, answers, { practice: { kind: 'submit', answers, next: SEEDS(6, 5) } })))).at(-1).message.data.practice
    assert.deepEqual(p.results.map((r) => r.score), scores)
    assert.deepEqual(p.tasks.map((t) => t.no), want)
    assert.deepEqual(s.calls.map((c) => c.name), ['gemini']) // từ 3 câu: Gemini trước, Groq hay thiếu token
  }
  // Đổi về 1 câu mỗi lượt khi đang dở bài 5 câu: không bỏ mất câu nào chưa đạt
  const s = setup({ gemini: 503, groq: [review(5, 5, 9, 5, 9)] }) // Gemini lỗi thì Groq chấm thay
  const answers = SEEDS(1, 5).map((x) => ({ ...x, vi: `Đề ${x.no}.`, answer: `Bài ${x.no}.` }))
  const p = (await s.events(await s.raw(submit(s, answers, { practice: { kind: 'submit', answers, next: SEEDS(6, 1)[0] } })))).at(-1).message.data.practice
  assert.deepEqual(p.tasks.map((t) => t.no), [1, 2, 4, 6])
  assert.deepEqual(s.calls.map((c) => c.name), ['gemini', 'groq'])
})

test('nộp nhiều câu: thiếu một câu mới là sai khuôn', async () => {
  const s = setup({ groq: [multi([9], 2)], gemini: [multi([9], 3)] })
  await s.events(await s.raw(submit(s, [ANS(1, 'One.')], { practice: { kind: 'submit', answers: [ANS(1, 'One.')], next: SEEDS(2, 3) } })))
  assert.deepEqual(s.aiCalls.map((c) => c.error), ['bad_json', null])
  // Chỉ Gemini bị ép khuôn JSON (Groq không cho), và khuôn đòi đủ câu chấm, câu mới, gợi ý
  const [groq, gemini] = s.calls.map((c) => c.body.response_format)
  assert.equal(groq, undefined)
  assert.deepEqual(gemini.json_schema.schema.required,
    ['cau1', 'structures', 'next1', 'next1_goi_y', 'next2', 'next2_goi_y', 'next3', 'next3_goi_y'])
})

// AI giả chấm đúng số câu được giao; "sai" trong bài làm thì 5 điểm. Câu mới ghi số thứ tự của pattern
const grader = (calls) => {
  const [system, user] = calls.at(-1).body.messages.map((m) => m.content)
  const fresh = [...system.matchAll(/^Pattern: pattern (\d+)$/gm)].map((m) => `Mới ${m[1]}.`)
  if (!system.includes('CHẤM TỪNG CÂU')) return [fresh.map((x, i) => `${i + 1}. ${x}`).join('\n')]
  const input = Object.values(JSON.parse(user))
  const out = JSON.parse(review(...input.map((x) => (x.bai_lam.includes('sai') ? 5 : 9))))
  delete out.next
  out.structures = input.slice(0, 3).map((x) => ({ name: x.pattern, meaning: 'm', examples: [] }))
  fresh.forEach((x, i) => { out[fresh.length === 1 ? 'next' : `next${i + 1}`] = x })
  return [JSON.stringify(out)]
}
const round = async (script, size, next, wrong = []) => {
  const s = setup(script)
  const answers = SEEDS(1, size).map((x) => ({ ...x, vi: `Đề ${x.no}.`, answer: wrong.includes(x.no) ? 'sai' : 'a'.repeat(380) }))
  const message = answers.map((a) => `Câu ${a.no}: ${a.answer}`).join('\n')
  const ev = await s.events(await s.raw({ ...s.msg(message), practice: { kind: 'submit', answers, next: SEEDS(size + 1, next) } }))
  return { s, ev, p: ev.at(-1).message?.data.practice }
}

test('nộp 10-20 câu: chia mỗi lượt gọi 5 câu, gộp lại đúng thứ tự, luôn đủ số câu mới', async () => {
  for (const [size, next, wrong, calls, tasks] of [
    [20, 20, [], 4, SEEDS(21, 20).map((x) => x.no)],
    [20, 20, [2, 7, 8, 9, 10, 6, 20], 4, [2, 6, 7, 8, 9, 10, 20, ...SEEDS(21, 20).map((x) => x.no)]],
    [10, 10, [10], 2, [10, 11, 12, 13, 14, 15, 16, 17, 18, 19, 20]],
    // Nộp cả câu làm lại lẫn câu mới; sai quá nhiều thì bớt câu làm lại để lượt sau vẫn nộp được
    [40, 20, SEEDS(1, 25).map((x) => x.no), 8, [...SEEDS(1, 20), ...SEEDS(41, 20)].map((x) => x.no)],
    [15, 1, [1], 3, [1, 16]], // vừa đổi về 1 câu: các phần sau không có câu mới
    [5, 20, [5], 2, [5, ...SEEDS(6, 20).map((x) => x.no)]], // vừa đổi lên 20 câu: phần câu mới còn dư ra riêng
  ]) {
    const { s, ev, p } = await round({ gemini: grader, groq: grader }, size, next, wrong)
    assert.deepEqual(ev.map((e) => e.type), ['done'])
    assert.equal(s.calls.length, calls)
    assert.deepEqual(p.results.map((r) => [r.no, r.passed]), SEEDS(1, size).map((x) => [x.no, !wrong.includes(x.no)]))
    assert.deepEqual(p.tasks.map((t) => t.no), tasks)
    assert.ok(p.tasks.every((t) => t.vi === (t.redo ? `Đề ${t.no}.` : `Mới ${t.no}.`) && t.pattern === `pattern ${t.no}`))
    assert.equal(new Set(p.structures.map((x) => x.name)).size, p.structures.length)
  }
})

test('nộp 20 câu: một phần bị lỗi thì chỉ gọi lại phần đó; lỗi mãi thì báo bận, không lưu bài chấm thiếu', async () => {
  let failed = 0
  const once = (calls) => (calls.at(-1).body.messages[1].content.includes('Đề 11.') && !failed++ ? 503 : grader(calls))
  const a = await round({ gemini: once, groq: 429 }, 20, 20)
  assert.equal(a.p.results.length, 20)
  assert.deepEqual([a.s.calls.length, failed], [6, 2]) // 4 phần + Groq từ chối + Gemini gọi lại
  const never = (calls) => (calls.at(-1).body.messages[1].content.includes('Đề 11.') ? 503 : grader(calls))
  const b = await round({ gemini: never, groq: 429 }, 20, 20)
  assert.deepEqual(b.ev, [{ type: 'error', error: 'busy' }])
  assert.equal(b.s.messages.length, 1)
})

test('pattern lặp ngay trong một lượt: mỗi câu một góc nhìn khác nhau, kể cả khi nằm ở hai phần', async () => {
  const s = setup({ gemini: grader, groq: grader })
  const next = SEEDS(21, 20).map((x, i) => ({ ...x, pattern: `pattern ${i % 10}` }))
  const answers = SEEDS(1, 20).map((x) => ({ ...x, vi: `Đề ${x.no}.`, answer: 'a' }))
  await s.events(await s.raw({ ...s.msg('nộp'), practice: { kind: 'submit', answers, next } }))
  const angles = s.calls.flatMap((c) => [...c.body.messages[0].content.matchAll(/^Góc nhìn: (.+)$/gm)].map((m) => m[1]))
  assert.deepEqual([angles.length, new Set(angles).size], [20, 20])
})

test('bấm Dừng lúc đang chấm nhiều phần: không lưu gì, gửi lại thì chấm đủ', async () => {
  const s = setup({ gemini: ['HANG'], groq: ['HANG'] })
  s.deps.timeouts = { first: 5000, idle: 5000 }
  const answers = SEEDS(1, 20).map((x) => ({ ...x, vi: `Đề ${x.no}.`, answer: 'a' }))
  const m = { ...s.msg('nộp'), practice: { kind: 'submit', answers, next: SEEDS(21, 20) } }
  const res = await s.raw(m)
  await new Promise((r) => setTimeout(r, 20))
  await res.body.cancel()
  await Promise.all(s.work)
  assert.equal(s.messages.length, 1)
  assert.deepEqual(s.aiCalls.map((c) => c.error), ['cancelled', 'cancelled', 'cancelled', 'cancelled'])
  s.deps.fetch = ai({ gemini: grader, groq: grader }).fetch
  assert.equal((await s.events(await s.raw(m))).at(-1).message.data.practice.results.length, 20)
})

test('tin do bản cũ lưu (một câu, không phải mảng) vẫn trả lời lại được', async () => {
  const s = setup({ groq: ['Câu một đây.'] })
  const m = { ...s.msg('Câu mới'), practice: { ...P, kind: 'new' } }
  s.threads.set(m.threadId, { user: 'A' })
  s.messages.push({ id: m.messageId, thread: m.threadId, user: 'A', role: 'user', content: 'Câu mới', data: { practice: { ...P, kind: 'new' } }, created_at: 0 })
  const ev = await s.events(await s.raw(m))
  assert.deepEqual(ev.at(-1).message.data.practice.tasks, [{ ...P, vi: 'Câu một đây.' }])
})

test('luyện viết: dữ liệu bài sai thì từ chối', async () => {
  const s = setup({ groq: ['x'] })
  const bad = ['x', { ...P, kind: 'khác' }, { ...P, kind: 'new', pattern: ' ' }, { kind: 'submit', answers: [], next: NEXT },
    { kind: 'submit', answers: [ANS(1, ' ')], next: NEXT }, { kind: 'submit', answers: SEEDS(1, 41).map((x) => ANS(x.no, 'a')), next: NEXT },
    { kind: 'new', seeds: [] }, { kind: 'new', seeds: SEEDS(1, 21) }, { kind: 'new', seeds: [P, {}] },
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

// ---------- Trợ lý ở trang Luyện Task (coach.ts) ----------
const LINES = [
  { no: 1, part: 'Mở bài', role: 'Paraphrase đề', frame: 'It is sometimes believed that S + V.', guide: 'Viết lại đề.' },
  { no: 2, part: 'Mở bài', role: 'Thesis', frame: 'This essay totally agrees…', guide: 'Nêu quan điểm.' },
  { no: 3, part: 'Thân bài 1', role: 'Câu chủ đề', frame: 'The first argument…', guide: 'Lý do 1.', idea: 'Quảng cáo làm trẻ ăn nhiều đồ ngọt' },
]
const DIRS = [{ id: 'dir.government', name: 'Chính phủ', hint: 'Nên làm gì?' }, { id: 'dir.health', name: 'Sức khỏe', hint: 'Ảnh hưởng gì?' }, { id: 'dir.family', name: 'Gia đình', hint: '?' }]
const coachOf = (kind, extra = {}) => ({ kind, task: 2, prompt: 'Junk food ads should be banned.', type: 'Đồng ý / Không đồng ý', lines: LINES, directions: DIRS, ...extra })
const OPT = { en: 'Junk food adverts should be banned.', vi: 'Nên cấm.', use: 'ban sth' }
const POINT = { vi: 'Đánh thuế', en: 'A tax would raise prices.' }
const GOOD = {
  ideas: { ideas: [{ id: 'dir.health', body: 1, why: 'Hợp', points: [POINT, POINT], chain: 'a → b' }, { id: 'dir.government', body: 2, why: 'Hợp', points: [POINT], chain: '' }] },
  plan: { cau1: 'Ý 1', cau2: 'Ý 2', cau3: 'Ý 3' },
  line: { options: [OPT, OPT] },
  next: { no: 3, options: [OPT, OPT, OPT] },
  vocab: { words: ['curb', 'obesity', 'advert', 'ban', 'diet'].map((word) => ({ word, pos: 'n', meaning: 'nghĩa', use: `${word} sth`, example: 'An example.', vi: 'Ví dụ.' })) },
  fix: { fixes: [{ from: 'childs', to: 'children', why: 'số nhiều' }], comment: 'Khá', corrected: 'Children eat more.', better: 'Children consume more.', notes: [{ text: 'consume', why: 'trang trọng hơn' }] },
  essay: { doan1: { en: 'Intro.', vi: 'Mở.' }, doan2: { en: 'Body.', vi: 'Thân.' } },
}
const EXTRA = { line: { no: 3 }, fix: { text: 'Childs eat more.' } }

test('luyện task: mỗi việc đều ra đúng khuôn từ Groq, không lưu gì vào cuộc trò chuyện', async () => {
  await Promise.all(Object.entries(GOOD).map(async ([kind, reply]) => {
    const s = setup({ groq: ['Đây là kết quả:\n', JSON.stringify(reply)] })
    const ev = await s.events(await s.raw({ coach: coachOf(kind, EXTRA[kind]) }))
    assert.deepEqual(ev.map((e) => e.type), ['done'], kind)
    assert.equal(ev[0].coach.kind, kind)
    assert.equal(s.messages.length + s.threads.size, 0)
    assert.deepEqual(s.calls.map((c) => c.name), ['groq'])
    await Promise.all(s.work)
    assert.equal(s.aiCalls.length, 1) // vẫn tính vào lượt còn lại ở trang Thống kê
    assert.equal(s.logs.at(-1).job, `coach_${kind}`)
    assert.ok(!JSON.stringify(s.logs).includes('Junk food'))
  }))
})

test('luyện task: AI trả sai khuôn thì sang Gemini, có ép khuôn JSON', async () => {
  const bad = {
    ideas: { ideas: [{ ...GOOD.ideas.ideas[0], id: 'dir.la' }, GOOD.ideas.ideas[0]] }, // hướng không có trong tài liệu
    plan: { cau1: 'Ý 1', cau2: 'Ý 2' }, // thiếu câu 3
    line: { options: [{ ...OPT, en: 'Ads for [N] should be banned.' }] }, // còn chỗ trống
    next: { no: 3, options: [{ ...OPT, en: 'Nên cấm quảng cáo đồ ăn vặt.' }] }, // tiếng Việt
    vocab: { words: GOOD.vocab.words.slice(0, 2) },
    fix: { ...GOOD.fix, corrected: '' }, // có lỗi mà không có bản đã sửa
    essay: { doan1: GOOD.essay.doan1 }, // thiếu một đoạn
  }
  await Promise.all(Object.entries(bad).map(async ([kind, reply]) => {
    const s = setup({ groq: [JSON.stringify(reply)], gemini: [JSON.stringify(GOOD[kind])] })
    const ev = await s.events(await s.raw({ coach: coachOf(kind, EXTRA[kind]) }))
    assert.equal(ev.at(-1).coach?.kind, kind, kind)
    assert.deepEqual(s.calls.map((c) => c.name), ['groq', 'gemini'], kind)
    assert.equal(s.calls[0].body.response_format, undefined)
    assert.equal(s.calls[1].body.response_format.type, 'json_schema')
  }))
})

test('luyện task: cả hai AI lỗi thì gọi lại Gemini hai lần rồi báo bận', async () => {
  const s = setup({ groq: 429, gemini: 503 })
  const ev = await s.events(await s.raw({ coach: coachOf('plan') }))
  assert.deepEqual(ev, [{ type: 'error', error: 'busy' }])
  assert.deepEqual(s.calls.map((c) => c.name), ['groq', 'gemini', 'gemini', 'gemini'])
})

test('luyện task: đọc ảnh chỉ gọi Gemini, ảnh của người khác thì từ chối', async () => {
  const chart = { question: 'The chart shows…', unit: 'Biểu đồ cột, %', rows: ['Bus: 2005 ~4.5', 'Train: 2005 2'] }
  const s = setup({ groq: ['x'], gemini: [JSON.stringify(chart)] })
  const ev = await s.events(await s.raw({ coach: { kind: 'chart', task: 1, image: 'A/bai1/a.png' } }))
  assert.equal(ev[0].coach.data, 'Biểu đồ cột, %\nBus: 2005 ~4.5\nTrain: 2005 2')
  assert.deepEqual(s.calls.map((c) => c.name), ['gemini'])
  assert.equal(s.calls[0].body.messages[1].content[1].image_url.url, 'data:image/png;base64,QUJD')
  const other = await s.events(await s.raw({ coach: { kind: 'chart', task: 1, image: 'B/bai1/a.png' } }))
  assert.deepEqual(other, [{ type: 'error', error: 'no_image' }])
  const noKey = setup({ groq: ['x'] })
  noKey.deps.providers = noKey.deps.providers.filter((p) => p.name === 'groq')
  assert.deepEqual(await noKey.events(await noKey.raw({ coach: { kind: 'chart', task: 1, image: 'A/a.png' } })), [{ type: 'error', error: 'no_vision' }])
  assert.equal(noKey.calls.length, 0)
})

test('luyện task: thiếu dữ liệu hoặc không có quyền thì từ chối, không gọi AI', async () => {
  const s = setup({ groq: ['x'] })
  const status = async (coach, token) => (await s.raw({ coach }, token)).status
  assert.equal(await status(coachOf('plan'), 'tokB'), 403)
  assert.equal(await status(coachOf('plan', { prompt: ' ' })), 400)
  assert.equal(await status(coachOf('plan', { lines: [] })), 400)
  assert.equal(await status(coachOf('line', { no: 9 })), 400)
  assert.equal(await status(coachOf('plan', { task: 1 })), 400) // Task 1 chưa có số liệu
  assert.equal(await status(coachOf('chart', { image: 'A/a.png' })), 400) // Task 2 không có biểu đồ
  assert.equal(await status(coachOf('la')), 400)
  assert.equal(await status(coachOf('fix')), 400)
  assert.equal(await status(coachOf('fix', { text: 'a'.repeat(6001) })), 413)
  assert.equal(s.calls.length, 0)
})

test('luyện task: mỗi lượt gọi Groq vừa hạn mức 8.000 token/phút', async () => {
  // Ước lượng dư: tiếng Việt khoảng 2,5 ký tự một token
  const many = Array.from({ length: 13 }, (_, i) => ({ no: i + 1, part: `Phần ${i >> 2}`, role: 'Câu chủ đề', frame: 'The first argument given to support my opinion is that S + V.', guide: 'Lý do thứ nhất ủng hộ quan điểm của bạn.', idea: 'Một ý tiếng Việt dài chừng hai mươi lăm từ cho câu này, nêu rõ đối tượng, hành động và kết quả.' }))
  const dirs = Array.from({ length: 12 }, (_, i) => ({ id: `dir.${i}`, name: 'Chính phủ', hint: 'Chính phủ nên làm gì? Ban hành luật, tăng ngân sách' }))
  const phrases = Array.from({ length: 80 }, () => 'Have access to education')
  await Promise.all(Object.keys(GOOD).map(async (kind) => {
    const s = setup({ groq: 429, gemini: 429 })
    await s.events(await s.raw({ coach: coachOf(kind, { lines: many, directions: kind === 'plan' ? dirs.slice(0, 3) : dirs, phrases, essay: 'word '.repeat(300), text: 'word '.repeat(300), no: 3 }) }))
    const { messages, max_tokens } = s.calls[0].body
    const size = messages.map((m) => m.content).join('').length / 2.5 + max_tokens
    assert.ok(size < 8000, `${kind}: ${Math.round(size)}`)
  }))
})
