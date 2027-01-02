// Gọi AI theo chuẩn OpenAI (Groq và Gemini dùng chung), đọc chữ chạy dần.

export interface Provider {
  name: 'groq' | 'gemini'
  url: string
  key: string
  model: string
  extra: Record<string, unknown>
}

/** Cấu hình cho bài chấm: câu trả lời là JSON, dài hơn tin thường. 5400 là vừa sát mức 8.000 token/phút của Groq. */
export const forGrading = (p: Provider, answers: number, schema: unknown): Provider => ({
  ...p,
  // Groq không cho ép khuôn JSON cùng lúc với chữ chạy dần
  extra: { ...p.extra, max_tokens: answers <= 2 ? 3000 : p.name === 'groq' ? 5400 : 7000, ...(p.name === 'gemini' ? { response_format: { type: 'json_schema', json_schema: { name: 'review', schema } } } : {}) },
})

/** Cấu hình khi ra câu mới: mỗi câu kèm gợi ý chừng 250 token, và phần suy nghĩ của Groq cũng tính vào độ dài */
export const forSentences = (p: Provider, count: number): Provider => {
  const most = p.name === 'groq' ? 5400 : 8000
  return { ...p, extra: { ...p.extra, max_tokens: count > 10 ? most : count > 5 ? 4500 : count > 1 ? 2500 : 2000 } }
}

export interface ChatTurn {
  role: 'system' | 'user' | 'assistant'
  /** Mảng khi gửi kèm ảnh (data URL), chỉ Gemini nhận */
  content: string | ({ type: 'text'; text: string } | { type: 'image_url'; image_url: { url: string } })[]
}

export interface Timeouts {
  first: number // chờ chữ đầu tiên
  idle: number // chờ giữa hai đoạn chữ
}

/** Hạn mức do AI báo kèm phản hồi; null = bên đó không nói */
export interface Quota {
  dayLimit: number | null // lượt mỗi ngày
  dayLeft: number | null // lượt còn lại ngay sau lần gọi này
  retryAfter: number | null // bị từ chối vì hết hạn mức: số giây phải chờ
}
export const NO_QUOTA: Quota = { dayLimit: null, dayLeft: null, retryAfter: null }

/** Groq ghi hạn mức vào header của mọi phản hồi; Gemini chỉ nói trong thân lỗi 429 */
async function readQuota(res: Response): Promise<Quota> {
  const int = (value: string | null | undefined) => {
    const n = parseInt(value ?? '', 10)
    return Number.isNaN(n) ? null : n
  }
  const quota: Quota = {
    dayLimit: int(res.headers.get('x-ratelimit-limit-requests')),
    dayLeft: int(res.headers.get('x-ratelimit-remaining-requests')),
    retryAfter: int(res.headers.get('retry-after')),
  }
  if (res.status !== 429 || quota.dayLimit !== null) return quota
  try {
    // [{error:{details:[{violations:[{quotaId:'…PerDay…',quotaValue:'500'}]},{retryDelay:'86260s'}]}}]
    const details = [await res.json()].flat()[0].error.details as {
      violations?: { quotaId: string; quotaValue: string }[]
      retryDelay?: string
    }[]
    const day = details.flatMap((d) => d.violations ?? []).find((v) => v.quotaId.includes('PerDay'))
    return {
      dayLimit: int(day?.quotaValue),
      dayLeft: day ? 0 : null,
      retryAfter: int(details.find((d) => d.retryDelay)?.retryDelay),
    }
  } catch {
    return quota // không đọc được thì thôi, vẫn báo lỗi 429 như thường
  }
}

export function buildProviders(env: (name: string) => string | undefined): Provider[] {
  const all: Provider[] = [
    {
      name: 'groq',
      url: 'https://api.groq.com/openai/v1/chat/completions',
      key: env('GROQ_API_KEY') ?? '',
      model: env('CHAT_PRIMARY_MODEL') || 'openai/gpt-oss-120b',
      // Mức low từng sửa sai câu trong bộ thử, nên dùng medium
      extra: { reasoning_effort: 'medium', max_tokens: 1200 },
    },
    {
      name: 'gemini',
      url: 'https://generativelanguage.googleapis.com/v1beta/openai/chat/completions',
      key: env('GEMINI_API_KEY') ?? '',
      model: env('CHAT_FALLBACK_MODEL') || 'gemini-3.5-flash-lite',
      extra: { max_tokens: 800 },
    },
  ]
  return all.filter((p) => p.key)
}

export class ProviderError extends Error {
  readonly code: string
  constructor(code: string) {
    super(code)
    this.code = code
  }
}

/**
 * Trả về finish_reason; null nghĩa là kết nối đứt trước khi AI nói xong.
 * Ném ProviderError khi bị từ chối hoặc quá thời gian chờ.
 * onQuota được gọi ngay khi có phản hồi, kể cả khi bị từ chối.
 */
export async function streamChat(
  p: Provider,
  messages: ChatTurn[],
  onText: (text: string) => void,
  opts: { fetch: typeof fetch; signal: AbortSignal; timeouts: Timeouts; onQuota?: (quota: Quota) => void },
): Promise<{ finish: string | null; tokens: number | null }> {
  const ctrl = new AbortController()
  const abort = () => ctrl.abort()
  if (opts.signal.aborted) abort()
  opts.signal.addEventListener('abort', abort)
  let timedOut = false
  const expire = () => {
    timedOut = true
    ctrl.abort()
  }
  let timer = setTimeout(expire, opts.timeouts.first)

  try {
    const res = await opts.fetch(p.url, {
      method: 'POST',
      headers: { 'content-type': 'application/json', authorization: `Bearer ${p.key}` },
      body: JSON.stringify({ model: p.model, messages, stream: true, ...p.extra }),
      signal: ctrl.signal,
    })
    opts.onQuota?.(await readQuota(res))
    if (!res.ok || !res.body) {
      await res.body?.cancel().catch(() => {})
      throw new ProviderError(`http_${res.status}`)
    }

    let finish: string | null = null
    let tokens: number | null = null
    let buffer = ''
    const take = (line: string) => {
      if (!line.startsWith('data:')) return
      const payload = line.slice(5).trim()
      if (!payload || payload === '[DONE]') return
      const event = JSON.parse(payload)
      if (event.error) throw new ProviderError('stream_error')
      const choice = event.choices?.[0]
      if (choice?.delta?.content) {
        clearTimeout(timer)
        timer = setTimeout(expire, opts.timeouts.idle)
        onText(choice.delta.content)
      }
      if (choice?.finish_reason) finish = choice.finish_reason
      const usage = event.usage ?? event.x_groq?.usage
      // Phần prompt Groq lấy lại từ bộ nhớ đệm không tính vào hạn mức
      if (usage?.total_tokens) tokens = usage.total_tokens - (usage.prompt_tokens_details?.cached_tokens ?? 0)
    }

    const reader = res.body.pipeThrough(new TextDecoderStream()).getReader()
    for (;;) {
      const { done, value } = await reader.read()
      if (done) break
      buffer += value
      const lines = buffer.split(/\r?\n/)
      buffer = lines.pop() ?? ''
      lines.forEach(take)
    }
    take(buffer)
    return { finish, tokens }
  } catch (e) {
    if (e instanceof ProviderError) throw e
    throw new ProviderError(timedOut ? 'timeout' : opts.signal.aborted ? 'cancelled' : 'network')
  } finally {
    clearTimeout(timer)
    opts.signal.removeEventListener('abort', abort)
  }
}
