// ============================================================
// Chữ đang gõ dở ở mục Trợ lý (câu luyện viết, tin chưa gửi, bài học từ vựng), giữ
// trên máy theo từng tài khoản: tắt app mở lại vẫn còn.
// ============================================================

export type Drafts = Record<string, string>

const MAX_DRAFTS = 300 // bài bỏ dở không ai xóa: quá số này thì bỏ cái cũ nhất
/** Khóa của bài học từ vựng đang làm dở (vocabStudy) */
export const studyKey = (threadId: string) => `study:${threadId}`
const storeKey = (userId: string) => `chat_drafts_${userId}`

export function loadDrafts(userId: string): Drafts {
  try {
    const saved: unknown = JSON.parse(localStorage.getItem(storeKey(userId)) ?? '{}')
    if (!saved || typeof saved !== 'object') return {}
    return Object.fromEntries(Object.entries(saved).filter(([, text]) => typeof text === 'string'))
  } catch {
    return {}
  }
}

/** Ghi các mục vừa đổi; chuỗi trống là xóa. Đọc lại rồi mới ghi, để hai tab web không đè nháp của nhau. */
export function saveDrafts(userId: string, patch: Drafts) {
  const all = loadDrafts(userId)
  for (const [key, text] of Object.entries(patch)) {
    delete all[key] // thêm lại ở cuối: mục vừa sửa là mục mới nhất
    if (text.trim()) all[key] = text
  }
  const kept = Object.entries(all).slice(-MAX_DRAFTS)
  try {
    if (kept.length) localStorage.setItem(storeKey(userId), JSON.stringify(Object.fromEntries(kept)))
    else localStorage.removeItem(storeKey(userId))
  } catch {
    // bộ nhớ trình duyệt đầy hoặc bị chặn: vẫn gõ và nộp được, chỉ không giữ qua lần mở sau
  }
}
