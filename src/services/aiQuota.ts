// ============================================================
// aiQuota — tính hạn mức AI còn lại của Trợ lý từ nhật ký gọi AI (bảng ai_usage).
//  - Groq báo số lượt còn lại ở mỗi phản hồi. Hạn mức ngày của Groq hồi dần đều từng
//    giây chứ không đặt lại lúc nửa đêm, nên tính được số còn lại ở thời điểm đang xem.
//    Token/ngày thì Groq không báo, app tự cộng.
//  - Gemini chỉ báo khi đã hết lượt, nên app tự đếm từ nửa đêm giờ Thái Bình Dương.
// ============================================================
import type { AiCall } from './cloud/chatCloud'

const DAY = 86_400_000

// Hạn mức gói miễn phí dùng khi AI không báo (tra ngày 25/12/2026)
const GROQ_REQUESTS = 100
const GROQ_TOKENS = 200_000
const GEMINI_REQUESTS = 500 // Google không công bố; số này lấy từ thông báo hết lượt thật

export interface Quota {
  left: number
  limit: number // mỗi ngày
  fullAt: number // lúc lại đủ
  blockedUntil: number | null // đang bị từ chối, tới lúc này mới gọi lại được
}

/** Lượng đang bị trừ ở thời điểm now, khi hạn mức hồi đều perDay mỗi ngày */
function used(events: [at: number, amount: number][], perDay: number, now: number): number {
  let sum = 0
  let last = 0
  for (const [at, amount] of [...events, [now, 0]]) {
    sum = Math.max(0, sum - (Math.max(0, at - last) * perDay) / DAY) + amount
    last = at
  }
  return sum
}

function refilling(events: [number, number][], limit: number, now: number, blockedUntil: number | null): Quota {
  const spent = Math.min(limit, used(events, limit, now))
  return { left: Math.floor(limit - spent), limit, fullAt: now + (spent * DAY) / limit, blockedUntil }
}

/** Nửa đêm gần nhất theo giờ Thái Bình Dương, lúc Gemini đặt lại lượt */
function pacificMidnight(now: number): number {
  const [h, m, s] = new Date(now)
    .toLocaleTimeString('en-GB', { timeZone: 'America/Los_Angeles' })
    .split(':')
    .map(Number)
  return now - ((h * 60 + m) * 60 + s) * 1000 - (now % 1000)
}

/** calls: mới trước cũ sau */
export function aiQuota(calls: AiCall[], now = Date.now()): { groq: Quota; tokens: Quota; gemini: Quota } {
  // Hạn mức tính theo từng model: đổi model thì chỉ xét model đang dùng
  const of = (provider: string) => {
    const all = calls.filter((c) => c.provider === provider)
    return all.filter((c) => c.model === all[0].model)
  }
  const at = (c: AiCall) => Date.parse(c.created_at)
  const blocked = (c?: AiCall) => {
    const until = c?.retry_at ? Date.parse(c.retry_at) : 0
    return until > now ? until : null
  }

  const groq = of('groq')
  const seen = groq.find((c) => c.day_left !== null && c.day_limit !== null)
  const limit = seen?.day_limit ?? GROQ_REQUESTS
  const spent: [number, number][] = seen
    ? [[at(seen), limit - (seen.day_left ?? 0)]]
    : groq.map((c): [number, number] => [at(c), 1]).reverse()
  const wait = blocked(groq[0])
  const outOfRequests = groq[0]?.day_left === 0 // còn lượt mà vẫn bị từ chối là do hết token

  const gemini = of('gemini')
  const midnight = pacificMidnight(now)
  const today = gemini.filter((c) => at(c) >= midnight)
  const geminiLimit = gemini.find((c) => c.day_limit !== null)?.day_limit ?? GEMINI_REQUESTS
  const count = today.filter((c) => c.error !== 'http_429').length

  return {
    groq: refilling(spent, limit, now, outOfRequests ? wait : null),
    tokens: refilling(
      groq.map((c): [number, number] => [at(c), c.tokens ?? 0]).reverse(),
      GROQ_TOKENS,
      now,
      outOfRequests ? null : wait,
    ),
    gemini: {
      left: today[0]?.day_left === 0 ? 0 : Math.max(0, geminiLimit - count),
      limit: geminiLimit,
      fullAt: midnight + DAY,
      blockedUntil: blocked(gemini[0]),
    },
  }
}
