import type { Deck } from '../services/cloud/CloudApiClient'

// Hàng "Lưu nhanh": 2–3 bộ từ hay dùng, bấm bộ nào là lưu thẳng vào bộ đó.
// Dùng trong popup bôi chữ và khung tra từ trang Đọc (thẻ dịch nổi có hàng riêng
// kèm phím tắt, xem DesktopTranslatePopup).
export default function QuickDecks({
  decks,
  disabled,
  onPick,
}: {
  decks: Deck[]
  disabled?: boolean
  onPick: (deckId: string) => void
}) {
  if (decks.length < 2) return null // chỉ có 1 bộ thì nút Lưu là đủ
  return (
    <div className="quick-decks" role="group" aria-label="Lưu nhanh vào bộ từ">
      <span>Lưu nhanh vào</span>
      {decks.map((d) => (
        <button
          key={d.id}
          type="button"
          disabled={disabled}
          title={`Lưu ngay vào “${d.name}”`}
          onClick={() => onPick(d.id)}
        >
          {d.name}
        </button>
      ))}
    </div>
  )
}
