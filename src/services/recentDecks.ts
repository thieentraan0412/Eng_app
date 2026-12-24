import type { Deck } from './cloud/CloudApiClient'

// Các bộ từ vừa lưu vào gần đây nhất (mới nhất đứng đầu) — cho nút "Lưu nhanh"
// của thẻ dịch. last_deck_id vẫn là bộ mặc định mà mọi popup cùng đọc.
const RECENT_KEY = 'recent_deck_ids'
const LAST_KEY = 'last_deck_id'
const KEEP = 6 // giữ dư vài bộ, phòng khi có bộ đã bị xóa

function readIds(): string[] {
  let ids: unknown = []
  try {
    ids = JSON.parse(localStorage.getItem(RECENT_KEY) ?? '[]')
  } catch {
    // dữ liệu hỏng -> coi như chưa có
  }
  const list = Array.isArray(ids) ? ids.filter((x): x is string => typeof x === 'string') : []
  const last = localStorage.getItem(LAST_KEY)
  return last ? [last, ...list.filter((x) => x !== last)] : list
}

export function rememberDeck(id: string) {
  const next = [id, ...readIds().filter((x) => x !== id)].slice(0, KEEP)
  localStorage.setItem(LAST_KEY, id)
  localStorage.setItem(RECENT_KEY, JSON.stringify(next))
}

// Tối đa `max` bộ: bộ lưu gần đây trước, chưa đủ thì lấy thêm theo thứ tự danh sách
export function quickDecks(decks: Deck[], max = 3): Deck[] {
  const recent = readIds()
    .map((id) => decks.find((d) => d.id === id))
    .filter((d): d is Deck => !!d)
  return [...recent, ...decks.filter((d) => !recent.includes(d))].slice(0, max)
}
