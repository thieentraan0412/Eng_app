// Xử lý một tin nhắn gửi tới trợ lý.
//
// App gửi: POST {threadId, messageId, message, practice?}, hai id là uuid do app tự tạo.
//   "Thử lại" = gửi lại đúng ba giá trị cũ: không tạo tin trùng, và nếu câu trả lời
//   đã có sẵn (mất mạng đúng lúc nhận) thì trả lại luôn, không gọi AI lần nữa.
// Lưu buổi học từ vựng: POST {threadId, study, title}, không gọi AI, trả về {ok: true}.
// Trợ lý ở trang Luyện Task: POST {coach}, không thuộc cuộc trò chuyện nào và không lưu gì (coach.ts).
// Trả về: lỗi trước khi trả lời là JSON {error}; còn lại là SSE gồm các sự kiện
//   {type:'delta', text} · {type:'done', message} (hoặc {type:'done', coach}) · {type:'error', error}
// Nhật ký không bao giờ ghi nội dung chat.
import { type CoachReply, type CoachRequest, coachInput, coachPrompt, forCoach, MAX_TEXT, parseCoach, parseReply } from './coach.ts'
import type { ChatDb, MessageData, MessageRow } from './db.ts'
import {
  buildReply, MAX_ANSWERS, newSentencePrompt, parsePart, parsePractice, type Part, type Past, pastOf, type PracticeRequest,
  reviewInput, reviewPrompt, reviewSchema, reviewText, splitPractice, taskText, usedSentences,
} from './practice.ts'
import { SYSTEM_PROMPT } from './prompt.ts'
import { type ChatTurn, forGrading, forSentences, NO_QUOTA, type Provider, ProviderError, streamChat, type Timeouts } from './provider.ts'
import { parseVocab, visibleText, withVocab } from './vocab.ts'

export const MAX_MESSAGE = 2000
const MAX_SUBMIT = MAX_ANSWERS * 900 // tin nộp bài gồm mọi câu trả lời
const MAX_STUDY = 2_000_000 // số ký tự JSON của một buổi học từ vựng
const HISTORY = 10
const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i

export interface Deps {
  db: ChatDb
  providers: Provider[]
  fetch: typeof fetch
  timeouts: Timeouts
  retryDelay: number // nghỉ trước khi gọi lại một AI đang quá tải
  /** Giữ hàm chạy tiếp cho xong việc lưu khi app đã ngắt kết nối */
  waitUntil: (work: Promise<unknown>) => void
  log: (entry: Record<string, unknown>) => void
}

function cors(req: Request): Record<string, string> {
  // Không dùng cookie, chỉ dùng token, nên cho mọi nguồn (app Electron có Origin là "null")
  return {
    'access-control-allow-origin': '*',
    'access-control-allow-methods': 'POST, OPTIONS',
    'access-control-allow-headers':
      req.headers.get('access-control-request-headers') ?? 'authorization, x-client-info, apikey, content-type',
    'access-control-max-age': '86400',
  }
}

export async function handleChat(req: Request, deps: Deps): Promise<Response> {
  const headers = cors(req)
  const fail = (status: number, error: string) =>
    new Response(JSON.stringify({ error }), {
      status, headers: { ...headers, 'content-type': 'application/json' },
    })

  if (req.method === 'OPTIONS') return new Response(null, { status: 204, headers })
  if (req.method !== 'POST') return fail(405, 'bad_request')

  try {
    const token = req.headers.get('authorization')?.match(/^Bearer\s+(.+)$/i)?.[1]
    const userId = token ? await deps.db.userId(token) : null
    if (!userId) return fail(401, 'unauthorized')
    if (!(await deps.db.hasAccess(userId))) return fail(403, 'no_access')

    const body = await req.json().catch(() => null)
    const { threadId, messageId } = body ?? {}
    if (body?.study != null) {
      const title = typeof body.title === 'string' ? [...body.title.trim()].slice(0, 60).join('') : ''
      if (!UUID.test(threadId) || !title || typeof body.study !== 'object') return fail(400, 'bad_request')
      if (JSON.stringify(body.study).length > MAX_STUDY) return fail(413, 'too_long')
      if (!(await deps.db.ensureThread(threadId, userId, title))) return fail(404, 'not_found')
      await deps.db.saveStudy(threadId, userId, title, body.study)
      return new Response('{"ok":true}', { headers: { ...headers, 'content-type': 'application/json' } })
    }
    if (body?.coach != null) {
      if (typeof body.coach.text === 'string' && body.coach.text.length > MAX_TEXT) return fail(413, 'too_long')
      const asked = parseCoach(body.coach)
      if (!asked) return fail(400, 'bad_request')
      if (!deps.providers.length) return fail(500, 'server')
      return sse(headers, deps, (send, signal) => answerCoach(asked, userId, deps, send, signal))
    }
    const message = typeof body?.message === 'string' ? body.message.trim() : ''
    if (!UUID.test(threadId) || !UUID.test(messageId) || !message) return fail(400, 'bad_request')
    const asked = body.practice == null ? undefined : parsePractice(body.practice)
    if (asked === null) return fail(400, 'bad_request')
    if (message.length > (asked ? MAX_SUBMIT : MAX_MESSAGE)) return fail(413, 'too_long')
    if (!deps.providers.length) return fail(500, 'server')

    const title = [...message.replace(/\s+/g, ' ')].slice(0, 60).join('')
    if (!(await deps.db.ensureThread(threadId, userId, title))) return fail(404, 'not_found')
    await deps.db.saveUserMessage(messageId, threadId, userId, message, asked ? { practice: asked } : {})

    // Dòng giữ buổi học từ vựng không phải tin nhắn
    const rows = (await deps.db.recentMessages(threadId, userId)).filter((r) => !r.data?.study)
    const at = rows.findIndex((r) => r.id === messageId && r.role === 'user')
    const after = rows.slice(at + 1)
    // Không tìm thấy (id thuộc nơi khác/đã quá cũ) hoặc đã có tin mới hơn: không trả lời lại
    if (at < 0 || after.some((r) => r.role === 'user')) return fail(409, 'conflict')

    const answered = after.find((r) => !r.data?.stopped)
    if (answered) return sse(headers, deps, async (send) => send({ type: 'done', message: answered }))
    for (const r of after) await deps.db.deleteMessage(r.id, userId) // câu bị Dừng, trả lời lại

    // Lấy từ tin đã lưu, để "Thử lại" luôn ra đúng bài cũ. Luyện viết không cần lịch sử chat.
    // Đọc lại qua parsePractice vì tin do bản cũ lưu có dạng khác.
    const practice = parsePractice(rows[at].data?.practice)
    if (practice) {
      const used = usedSentences(rows.map((r) => (r.role === 'assistant' ? r.data?.practice : undefined)))
      const past = pastOf(used, practice.kind === 'new' ? practice.seeds : practice.next)
      return sse(headers, deps, (send, signal) => answerPractice(practice, past, threadId, userId, deps, send, signal))
    }

    const turns: ChatTurn[] = [
      { role: 'system', content: SYSTEM_PROMPT },
      ...rows.slice(Math.max(0, at + 1 - HISTORY), at + 1).map((r): ChatTurn => ({
        role: r.role,
        content: r.role === 'assistant' ? withVocab(r.content, r.data?.vocab) : r.content,
      })),
    ]
    return sse(headers, deps, (send, signal) => answer(turns, threadId, userId, deps, send, signal))
  } catch (e) {
    deps.log({ event: 'failed', reason: e instanceof Error ? e.message : 'unknown' })
    return fail(500, 'server')
  }
}

type Event =
  | { type: 'delta'; text: string }
  | { type: 'done'; message: MessageRow }
  | { type: 'done'; coach: CoachReply }
  | { type: 'error'; error: string }

function sse(
  headers: Record<string, string>,
  deps: Deps,
  run: (send: (e: Event) => void, signal: AbortSignal) => Promise<void>,
): Response {
  const gone = new AbortController()
  const encoder = new TextEncoder()
  const body = new ReadableStream<Uint8Array>({
    start(controller) {
      const send = (e: Event) => {
        if (!gone.signal.aborted) controller.enqueue(encoder.encode(`data: ${JSON.stringify(e)}\n\n`))
      }
      const work = run(send, gone.signal)
        .catch((e) => {
          deps.log({ event: 'failed', reason: e instanceof Error ? e.message : 'unknown' })
          send({ type: 'error', error: 'server' })
        })
        .finally(() => {
          if (!gone.signal.aborted) controller.close()
        })
      deps.waitUntil(work)
    },
    cancel() {
      gone.abort() // app bấm Dừng hoặc mất kết nối
    },
  })
  return new Response(body, {
    headers: { ...headers, 'content-type': 'text/event-stream', 'cache-control': 'no-cache' },
  })
}

/** Việc cần câu trả lời đúng khuôn. kind: tên trong nhật ký, bad: mã lỗi ghi khi sai khuôn */
interface Job<T> {
  kind: string
  parse: (full: string, finish: string) => T | null
  bad: string
}

/** Gọi AI một lần, luôn ghi nhật ký và hạn mức. parse trả null nghĩa là câu trả lời không dùng được. */
async function callAi<T>(
  p: Provider,
  turns: ChatTurn[],
  deps: Deps,
  signal: AbortSignal,
  opts: {
    onText?: (full: string) => void
    job?: Job<T>
  },
) {
  const started = Date.now()
  let full = ''
  let firstMs: number | null = null
  let finish: string | null = null
  let tokens: number | null = null
  let error: string | null = null
  let value: T | null = null
  let quota = NO_QUOTA
  try {
    const result = await streamChat(p, turns, (text) => {
      firstMs ??= Date.now() - started
      full += text
      opts.onText?.(full)
    }, { fetch: deps.fetch, signal, timeouts: deps.timeouts, onQuota: (q) => { quota = q } })
    finish = result.finish
    tokens = result.tokens
    if (!finish) error = 'interrupted'
    else if (!visibleText(full, true).trim()) error = 'empty'
    else if (opts.job) {
      value = opts.job.parse(full, finish)
      if (value === null) error = opts.job.bad
    }
  } catch (e) {
    error = e instanceof ProviderError ? e.code : 'unknown'
  }
  // Ngắt kết nối đúng lúc AI vừa nói xong thì vẫn lưu trọn câu trả lời
  if (signal.aborted && error) error = 'cancelled'
  const vocab = parseVocab(full)
  deps.log({
    event: 'answer', provider: p.name, model: p.model, error, finish, tokens,
    firstMs, totalMs: Date.now() - started, vocab: vocab.status,
    ...(opts.job ? { job: opts.job.kind } : {}),
  })
  // Ghi ngầm: chưa chạy SQL hay database lỗi thì vẫn phải trả lời bình thường
  deps.waitUntil(deps.db.saveAiCall({
    provider: p.name, model: p.model, error, tokens,
    day_limit: quota.dayLimit, day_left: quota.dayLeft,
    retry_at: quota.retryAfter === null ? null : new Date(Date.now() + quota.retryAfter * 1000).toISOString(),
  }).catch((e) => deps.log({ event: 'usage_failed', reason: e instanceof Error ? e.message : 'unknown' })))
  return { full, finish, error, value, vocab: vocab.items }
}

/** Tin nhắn thường: chữ chạy dần */
async function answer(
  turns: ChatTurn[],
  threadId: string,
  userId: string,
  deps: Deps,
  send: (e: Event) => void,
  signal: AbortSignal,
): Promise<void> {
  for (const p of deps.providers) {
    if (signal.aborted) return
    let sent = 0
    const { full, finish, error, vocab } = await callAi(p, turns, deps, signal, {
      onText: (text) => {
        const visible = visibleText(text, false)
        if (visible.length > sent) {
          send({ type: 'delta', text: visible.slice(sent) })
          sent = visible.length
        }
      },
    })
    if (error === 'cancelled') {
      // Giữ phần đã hiện để lịch sử khớp với những gì người dùng thấy
      const partial = full.slice(0, sent).trim()
      if (partial) await deps.db.saveAnswer(threadId, userId, partial, { stopped: true })
      return
    }
    if (!error) {
      const data: MessageData = {}
      if (vocab.length) data.vocab = vocab
      if (finish === 'length') data.cut = true
      const message = await deps.db.saveAnswer(threadId, userId, visibleText(full, true).trim(), data)
      send({ type: 'done', message })
      return
    }
    // Đã hiện chữ thì không đổi sang AI khác, tránh ghép hai câu trả lời
    if (sent > 0) return send({ type: 'error', error: 'interrupted' })
  }
  send({ type: 'error', error: 'busy' })
}

/**
 * Luyện viết: chỉ hiện khi đã đủ mọi câu. Nhờ vậy AI có đứt giữa chừng, quá tải hay trả sai khuôn
 * thì gọi lại được mà không lộ gì ra màn hình. Bài dài chia thành nhiều lượt gọi chạy song song.
 */
async function answerPractice(
  practice: PracticeRequest,
  past: Past,
  threadId: string,
  userId: string,
  deps: Deps,
  send: (e: Event) => void,
  signal: AbortSignal,
): Promise<void> {
  const parts = await Promise.all(splitPractice(practice).map((job) => runJob(job, past, deps, signal)))
  if (parts.includes(null)) return send({ type: 'error', error: 'busy' })
  const reply = buildReply(practice, parts as Part[])
  const content = reply.kind === 'review' ? reviewText(reply) : taskText(reply.tasks)
  const message = await deps.db.saveAnswer(threadId, userId, content, { practice: reply })
  send({ type: 'done', message })
}

/** null = mọi AI đều lỗi, hoặc người dùng bấm Dừng */
async function runJob(job: PracticeRequest, past: Past, deps: Deps, signal: AbortSignal): Promise<Part | null> {
  const grading = job.kind === 'submit'
  const count = grading ? job.answers.length : job.seeds.length
  const turns: ChatTurn[] = grading
    ? [{ role: 'system', content: reviewPrompt(job, past) }, { role: 'user', content: reviewInput(job.answers) }]
    : [{ role: 'system', content: newSentencePrompt(job.seeds, past) }, { role: 'user', content: 'Cho tôi câu tiếng Việt.' }]
  // Chấm từ 3 câu, hoặc ra trên 10 câu: Groq (8.000 token/phút) hay bị cắt giữa chừng, nên để Gemini làm trước
  const first = count > (grading ? 2 : 10) ? [...deps.providers].reverse() : deps.providers
  return askUntilValid(first, (p) => (grading ? forGrading(p, count, reviewSchema(job)) : forSentences(p, count)), turns, deps, signal, {
    kind: job.kind,
    // Đề bị cắt vì quá dài: câu cuối có thể dở dang. Bài chấm bị cắt thì JSON đã hỏng sẵn.
    parse: (full, finish) => (!grading && finish === 'length' ? null : parsePart(full, job)),
    bad: grading ? 'bad_json' : 'missing_sentence',
  })
}

/**
 * Hỏi lần lượt từng AI tới khi có câu trả lời đúng khuôn; hết lượt thì gọi lại Gemini (đứng cuối danh sách của
 * deps) hai lần. null = mọi AI đều lỗi, hoặc người dùng bấm Dừng.
 */
async function askUntilValid<T>(
  order: Provider[],
  setup: (p: Provider) => Provider,
  turns: ChatTurn[],
  deps: Deps,
  signal: AbortSignal,
  job: Job<T>,
): Promise<T | null> {
  const last = deps.providers[deps.providers.length - 1]
  for (const [i, p] of [...order, last, last].entries()) {
    const again = i - order.length + 1 // lần gọi lại thứ mấy, càng về sau nghỉ càng lâu
    if (again > 0) await new Promise((r) => setTimeout(r, deps.retryDelay * again))
    if (signal.aborted) return null
    const { value } = await callAi(setup(p), turns, deps, signal, { job })
    if (value) return value
  }
  return null
}

/** Trợ lý ở trang Luyện Task: trả về một lần khi đã đủ khuôn, không lưu vào database */
async function answerCoach(r: CoachRequest, userId: string, deps: Deps, send: (e: Event) => void, signal: AbortSignal): Promise<void> {
  const turns: ChatTurn[] = [{ role: 'system', content: coachPrompt(r) }, { role: 'user', content: coachInput(r) }]
  let order = deps.providers
  if (r.kind === 'chart') {
    order = order.filter((p) => p.name === 'gemini') // model của Groq không xem được ảnh
    if (!order.length) return send({ type: 'error', error: 'no_vision' })
    const url = await deps.db.chartImage(r.image, userId)
    if (!url) return send({ type: 'error', error: 'no_image' })
    turns[1].content = [{ type: 'text', text: coachInput(r) }, { type: 'image_url', image_url: { url } }]
  }
  const coach = await askUntilValid(order, (p) => forCoach(p, r), turns, deps, signal, {
    kind: `coach_${r.kind}`, parse: (full) => parseReply(full, r), bad: 'bad_json',
  })
  send(coach ? { type: 'done', coach } : { type: 'error', error: 'busy' })
}
