// Xử lý một tin nhắn gửi tới trợ lý.
//
// App gửi: POST {threadId, messageId, message, practice?}, hai id là uuid do app tự tạo.
//   "Thử lại" = gửi lại đúng ba giá trị cũ: không tạo tin trùng, và nếu câu trả lời
//   đã có sẵn (mất mạng đúng lúc nhận) thì trả lại luôn, không gọi AI lần nữa.
// Trả về: lỗi trước khi trả lời là JSON {error}; còn lại là SSE gồm các sự kiện
//   {type:'delta', text} · {type:'done', message} · {type:'error', error}
// Nhật ký không bao giờ ghi nội dung chat.
import type { ChatDb, MessageData, MessageRow } from './db.ts'
import {
  cleanSentence, newSentencePrompt, parsePractice, parseReview, type PracticeReply, type PracticeRequest,
  reviewInput, reviewPrompt, reviewText, usedSentences,
} from './practice.ts'
import { SYSTEM_PROMPT } from './prompt.ts'
import { type ChatTurn, forGrading, NO_QUOTA, type Provider, ProviderError, streamChat, type Timeouts } from './provider.ts'
import { parseVocab, visibleText, withVocab } from './vocab.ts'

export const MAX_MESSAGE = 2000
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
    const message = typeof body?.message === 'string' ? body.message.trim() : ''
    if (!UUID.test(threadId) || !UUID.test(messageId) || !message) return fail(400, 'bad_request')
    if (message.length > MAX_MESSAGE) return fail(413, 'too_long')
    const asked = body.practice == null ? undefined : parsePractice(body.practice)
    if (asked === null) return fail(400, 'bad_request')
    if (!deps.providers.length) return fail(500, 'server')

    const title = [...message.replace(/\s+/g, ' ')].slice(0, 60).join('')
    if (!(await deps.db.ensureThread(threadId, userId, title))) return fail(404, 'not_found')
    await deps.db.saveUserMessage(messageId, threadId, userId, message, asked ? { practice: asked } : {})

    const rows = await deps.db.recentMessages(threadId, userId)
    const at = rows.findIndex((r) => r.id === messageId && r.role === 'user')
    const after = rows.slice(at + 1)
    // Không tìm thấy (id thuộc nơi khác/đã quá cũ) hoặc đã có tin mới hơn: không trả lời lại
    if (at < 0 || after.some((r) => r.role === 'user')) return fail(409, 'conflict')

    const answered = after.find((r) => !r.data?.stopped)
    if (answered) return sse(headers, deps, async (send) => send({ type: 'done', message: answered }))
    for (const r of after) await deps.db.deleteMessage(r.id, userId) // câu bị Dừng, trả lời lại

    // Lấy từ tin đã lưu, để "Thử lại" luôn ra đúng bài cũ. Luyện viết không cần lịch sử chat.
    const practice = rows[at].data?.practice
    if (practice?.kind === 'new' || practice?.kind === 'submit') {
      const used = usedSentences(rows.map((r) => (r.role === 'assistant' ? r.data?.practice : undefined)))
      const turns: ChatTurn[] = practice.kind === 'new'
        ? [{ role: 'system', content: newSentencePrompt(practice, used) }, { role: 'user', content: 'Cho tôi câu tiếng Việt.' }]
        : [{ role: 'system', content: reviewPrompt(practice, used) }, { role: 'user', content: reviewInput(practice.answers) }]
      return sse(headers, deps, (send, signal) => answer(turns, threadId, userId, deps, send, signal, practice))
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

async function answer(
  turns: ChatTurn[],
  threadId: string,
  userId: string,
  deps: Deps,
  send: (e: Event) => void,
  signal: AbortSignal,
  practice?: PracticeRequest,
): Promise<void> {
  // Bài chấm là JSON: dài hơn tin thường, và chỉ hiện khi đã đủ. Nhờ vậy AI cuối cùng
  // có đứt giữa chừng, quá tải hay trả sai khuôn thì gọi lại được mà không lộ gì ra màn hình.
  const grading = practice?.kind === 'submit'
  const last = deps.providers[deps.providers.length - 1]
  const order = grading ? [...deps.providers, last, last] : deps.providers
  for (const [i, p] of order.entries()) {
    if (i >= deps.providers.length) await new Promise((r) => setTimeout(r, deps.retryDelay))
    if (signal.aborted) return
    const started = Date.now()
    let full = ''
    let sent = 0
    let firstMs: number | null = null
    let finish: string | null = null
    let tokens: number | null = null
    let error: string | null = null
    let reply: PracticeReply | null = null
    let quota = NO_QUOTA
    const provider = grading ? forGrading(p) : p
    try {
      const result = await streamChat(provider, turns, (text) => {
        firstMs ??= Date.now() - started
        full += text
        if (grading) return
        const visible = visibleText(full, false)
        if (visible.length > sent) {
          send({ type: 'delta', text: visible.slice(sent) })
          sent = visible.length
        }
      }, { fetch: deps.fetch, signal, timeouts: deps.timeouts, onQuota: (q) => { quota = q } })
      finish = result.finish
      tokens = result.tokens
      if (!finish) error = 'interrupted'
      else if (!visibleText(full, true).trim()) error = 'empty'
      else if (practice?.kind === 'submit') {
        reply = parseReview(full, practice)
        if (!reply) error = 'bad_json'
      } else if (practice) {
        const { kind: _, ...seed } = practice
        reply = { kind: 'task', tasks: [{ ...seed, vi: cleanSentence(full) }] }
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
      ...(practice ? { practice: practice.kind } : {}),
    })
    // Ghi ngầm: chưa chạy SQL hay database lỗi thì vẫn phải trả lời bình thường
    deps.waitUntil(deps.db.saveAiCall({
      provider: p.name, model: p.model, error, tokens,
      day_limit: quota.dayLimit, day_left: quota.dayLeft,
      retry_at: quota.retryAfter === null ? null : new Date(Date.now() + quota.retryAfter * 1000).toISOString(),
    }).catch((e) => deps.log({ event: 'usage_failed', reason: e instanceof Error ? e.message : 'unknown' })))

    if (error === 'cancelled') {
      // Giữ phần đã hiện để lịch sử khớp với những gì người dùng thấy
      const partial = full.slice(0, sent).trim()
      if (partial) await deps.db.saveAnswer(threadId, userId, partial, { stopped: true })
      return
    }
    if (!error) {
      const data: MessageData = {}
      if (vocab.items.length) data.vocab = vocab.items
      if (finish === 'length') data.cut = true
      let content = visibleText(full, true).trim()
      if (reply) {
        data.practice = reply
        content = reply.kind === 'review' ? reviewText(reply) : reply.tasks[0].vi
      }
      const message = await deps.db.saveAnswer(threadId, userId, content, data)
      send({ type: 'done', message })
      return
    }
    // Đã hiện chữ thì không đổi sang AI khác, tránh ghép hai câu trả lời
    if (sent > 0) return send({ type: 'error', error: 'interrupted' })
  }
  send({ type: 'error', error: 'busy' })
}
