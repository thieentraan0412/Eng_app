import { useEffect, useState } from 'react'
import { CloudApi, type Card, type Deck } from '../services/cloud/CloudApiClient'
import { errReason } from '../services/cloud/cloudError'
import { foldQuery } from '../services/docSearch'

// ============================================================
// Hộp "Chuyển cụm từ" (trang Từ vựng, mở từ trong một bộ): bộ đang lẫn từ đơn với cụm
// từ -> chọn các cụm rồi chuyển một lượt sang bộ khác. Thẻ giữ nguyên nội dung và lịch
// ôn. Cụm nào bộ nhận đã có thì ở lại bộ cũ, không tạo thẻ trùng.
// ============================================================

const NEW_DECK = 'Cụm từ' // tên bộ tạo sẵn cho người chưa có bộ cụm từ nào
const LAST_KEY = 'phrase_deck_id' // bộ nhận dùng lần trước

export interface MoveResult {
  to: Deck
  moved: Card[]
  skipped: number // bộ nhận đã có -> ở lại
}

// So trùng: bỏ qua hoa/thường và khoảng trắng thừa
const sameKey = (s: string) => s.trim().toLowerCase().replace(/\s+/g, ' ')

// Bộ nhận gợi ý: dùng lần trước > tên có chữ "cụm" / "phrase" > tạo bộ mới ('')
function suggestDeck(decks: Deck[], canCreate: boolean): string {
  const last = localStorage.getItem(LAST_KEY)
  const hit =
    decks.find((d) => d.id === last) ??
    decks.find((d) => /\bcum\b|phrase/.test(foldQuery(d.name)))
  return hit?.id ?? (canCreate ? '' : (decks[0]?.id ?? ''))
}

export default function MovePhrasesModal({
  from,
  decks,
  phrases,
  onDeckCreated,
  onFailed,
  onDone,
  onClose,
}: {
  from: Deck
  decks: Deck[]
  phrases: Card[]
  onDeckCreated: (deck: Deck) => void
  onFailed: () => void // có thể đã chuyển được một phần -> trang tải lại danh sách thẻ
  onDone: (result: MoveResult) => void
  onClose: () => void
}) {
  const others = decks.filter((d) => d.id !== from.id)
  const canCreate = !decks.some((d) => sameKey(d.name) === sameKey(NEW_DECK))
  const [toId, setToId] = useState(() => suggestDeck(others, canCreate))
  const [unpicked, setUnpicked] = useState<Set<string>>(() => new Set()) // mặc định chọn hết
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState<string | null>(null)

  const picked = phrases.filter((c) => !unpicked.has(c.id))
  const allPicked = picked.length === phrases.length

  const toggle = (id: string) =>
    setUnpicked((cur) => {
      const next = new Set(cur)
      if (!next.delete(id)) next.add(id)
      return next
    })

  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if (e.key === 'Escape' && !busy) onClose()
    }
    window.addEventListener('keydown', onKey)
    return () => window.removeEventListener('keydown', onKey)
  }, [busy, onClose])

  const move = async () => {
    if (busy || picked.length === 0) return
    setBusy(true)
    setError(null)
    try {
      let to = others.find((d) => d.id === toId)
      let have = new Set<string>()
      if (to) {
        have = new Set((await CloudApi.listCards(to.id)).map((c) => sameKey(c.word)))
      } else {
        to = await CloudApi.createDeck(NEW_DECK, 'Các cụm từ tách ra từ bộ từ')
        // Nhớ ngay bộ vừa tạo: chuyển hỏng mà bấm lại thì dùng tiếp, không tạo bộ thứ hai
        onDeckCreated(to)
        setToId(to.id)
      }
      const moved = picked.filter((c) => !have.has(sameKey(c.word)))
      await CloudApi.moveCards(moved.map((c) => c.id), to.id)
      localStorage.setItem(LAST_KEY, to.id)
      onDone({ to, moved, skipped: picked.length - moved.length })
    } catch (e) {
      setError(
        `Chưa chuyển xong: ${errReason(e)}. Các cụm còn lại vẫn ở bộ này, bấm Chuyển để thử lại.`,
      )
      setBusy(false)
      onFailed()
    }
  }

  return (
    <div
      className="modal-overlay"
      onMouseDown={(e) => {
        if (e.target === e.currentTarget && !busy) onClose()
      }}
    >
      <div className="modal vocab-move" role="dialog" aria-modal="true" aria-labelledby="vocabMoveTitle">
        <div className="modal-head">
          <div className="modal-title" id="vocabMoveTitle">
            Chuyển cụm từ khỏi bộ <strong>{from.name}</strong>
          </div>
          <button className="modal-close" onClick={onClose} disabled={busy} aria-label="Đóng">
            ✕
          </button>
        </div>

        {error && (
          <div className="alert error" role="alert">
            {error}
          </div>
        )}

        <div className="modal-body">
          <label className="m-field">
            <span className="m-label">Chuyển sang bộ</span>
            <select
              className="vocab-select"
              autoFocus
              value={toId}
              disabled={busy}
              onChange={(e) => setToId(e.target.value)}
            >
              {canCreate && <option value="">{NEW_DECK} (tạo bộ mới)</option>}
              {others.map((d) => (
                <option key={d.id} value={d.id}>
                  {d.name}
                </option>
              ))}
            </select>
          </label>

          <div className="vocab-move-pick" role="group" aria-labelledby="vocabMovePick">
            <span className="m-label" id="vocabMovePick">
              Cụm từ cần chuyển
            </span>
            <div className="vocab-move-box">
              <label className="is-all">
                <input
                  type="checkbox"
                  checked={allPicked}
                  ref={(el) => {
                    if (el) el.indeterminate = !allPicked && picked.length > 0
                  }}
                  disabled={busy}
                  onChange={() =>
                    setUnpicked(allPicked ? new Set(phrases.map((c) => c.id)) : new Set())
                  }
                />
                <b>Chọn tất cả</b>
                <span>
                  Đã chọn {picked.length}/{phrases.length}
                </span>
              </label>
              <ul>
                {phrases.map((c) => (
                  <li key={c.id}>
                    <label>
                      <input
                        type="checkbox"
                        checked={!unpicked.has(c.id)}
                        disabled={busy}
                        onChange={() => toggle(c.id)}
                      />
                      <b>{c.word.trim()}</b>
                      <span>{c.meaning}</span>
                    </label>
                  </li>
                ))}
              </ul>
            </div>
          </div>

          <p className="vocab-move-note">
            Nghĩa và lịch ôn của thẻ được giữ nguyên. Cụm nào bộ nhận đã có thì ở lại bộ này.
          </p>
        </div>

        <div className="modal-foot">
          <button className="btn" onClick={onClose} disabled={busy}>
            Hủy
          </button>
          <button
            className="btn primary"
            onClick={() => void move()}
            disabled={busy || picked.length === 0 || (!toId && !canCreate)}
          >
            {busy ? 'Đang chuyển…' : `Chuyển ${picked.length} cụm từ`}
          </button>
        </div>
      </div>
    </div>
  )
}
