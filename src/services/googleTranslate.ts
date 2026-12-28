// ============================================================
// Cửa duy nhất gọi Google Dịch (bản miễn phí, không cần key).
//   - Gọi quá dày thì Google chặn tạm địa chỉ mạng (HTTP 429). Hai địa chỉ dưới đây trả
//     cùng khuôn dữ liệu và bị chặn riêng, nên chỗ này bị chặn thì hỏi chỗ kia.
//   - Nhớ kết quả trong phiên: mở lại từ cũ hay bấm "Thử lại" không tốn thêm lượt.
// ============================================================

// eslint-disable-next-line @typescript-eslint/no-explicit-any
type GoogleData = any[]

export interface GoogleReply {
  data: GoogleData | null // null = không lấy được
  limited: boolean // true = Google đang chặn vì gọi quá nhiều, không phải mất mạng
}

const TIMEOUT_MS = 6000
const CACHE_MAX = 500

// restMs = bị chặn thì nghỉ bao lâu mới hỏi lại. Địa chỉ cuối nghỉ ngắn vì sau nó không
// còn chỗ nào khác, nghỉ lâu là người dùng bấm "Thử lại" cũng vô ích.
const ENDPOINTS = [
  {
    origin: 'https://translate.googleapis.com',
    path: '/translate_a/single?client=gtx',
    restMs: 10 * 60_000,
    restUntil: 0,
  },
  {
    origin: 'https://clients5.google.com',
    path: '/translate_a/single?client=dict-chrome-ex',
    restMs: 60_000,
    restUntil: 0,
  },
]
type Endpoint = (typeof ENDPOINTS)[number]

// Tới được máy chủ không? Chế độ no-cors: chỉ cần có phản hồi, không đọc nội dung.
async function reachable(origin: string): Promise<boolean> {
  try {
    await fetch(`${origin}/generate_204`, {
      mode: 'no-cors',
      cache: 'no-store',
      signal: AbortSignal.timeout(TIMEOUT_MS),
    })
    return true
  } catch {
    return false
  }
}

async function askOne(
  endpoint: Endpoint,
  params: string,
): Promise<GoogleData | 'limited' | 'timeout' | 'failed'> {
  const controller = new AbortController()
  const timer = setTimeout(() => controller.abort(), TIMEOUT_MS)
  try {
    const res = await fetch(endpoint.origin + endpoint.path + params, { signal: controller.signal })
    if (res.status === 429) return 'limited'
    const data = res.ok ? await res.json() : null
    return Array.isArray(data) ? data : 'failed'
  } catch {
    if (controller.signal.aborted) return 'timeout'
    // Phản hồi 429 của Google không kèm header CORS nên fetch chỉ ném "Failed to fetch",
    // y hệt lúc mất mạng. Máy chủ vẫn tới được thì đó là bị chặn.
    return (await reachable(endpoint.origin)) ? 'limited' : 'failed'
  } finally {
    clearTimeout(timer)
  }
}

async function askAny(params: string): Promise<GoogleReply> {
  let limited = true // chỉ đúng khi MỌI địa chỉ đều đang chặn
  for (const endpoint of ENDPOINTS) {
    if (Date.now() < endpoint.restUntil) continue
    const reply = await askOne(endpoint, params)
    if (typeof reply !== 'string') return { data: reply, limited: false }
    if (reply === 'limited') endpoint.restUntil = Date.now() + endpoint.restMs
    else limited = false
    if (reply === 'timeout') break // mạng quá chậm: chờ thêm một địa chỉ nữa chỉ lâu gấp đôi
  }
  return { data: null, limited: limited && navigator.onLine }
}

const cache = new Map<string, Promise<GoogleReply>>()

/** dict = lấy thêm bảng nghĩa theo từ loại (dt=bd) và các nhóm từ đồng nghĩa (dt=ss) */
export function askGoogle(
  text: string,
  { from = 'en', to = 'vi', dict = false }: { from?: string; to?: string; dict?: boolean } = {},
): Promise<GoogleReply> {
  // hl=en: tên từ loại luôn là tiếng Anh (noun, verb…), không đổi theo ngôn ngữ máy
  const params = `&hl=en&sl=${from}&tl=${to}&dt=t${dict ? '&dt=bd&dt=ss' : ''}&q=${encodeURIComponent(text)}`
  let request = cache.get(params)
  if (!request) {
    request = askAny(params).then((reply) => {
      if (!reply.data) cache.delete(params) // hỏng thì lần sau hỏi lại
      return reply
    })
    cache.set(params, request)
    if (cache.size > CACHE_MAX) cache.delete(cache.keys().next().value!)
  }
  return request
}
