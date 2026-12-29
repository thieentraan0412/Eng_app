import { useState, type FormEvent, type ReactNode } from 'react'
import Icon from '../Icon'
import QuickDecks from '../QuickDecks'
import { phraseKind } from '../../services/enrich'
import { quickDecks } from '../../services/recentDecks'
import type { Deck } from '../../services/cloud/CloudApiClient'
import type { VocabItem } from '../../services/cloud/chatCloud'

export type SaveWord = (item: VocabItem, deckId?: string) => Promise<void>

/** Phần cần để lưu từ, giống nhau ở mọi tin */
export interface SaveProps {
  decks: Deck[]
  saved: Record<string, true>
  onSave: SaveWord
  onSaved: (key: string) => void
}

const useLabel = (use: string) => (phraseKind(use) === 'pattern' ? 'Pattern' : 'Collocation')

// Từ trợ lý gợi ý. Từ loại và nghĩa do AI viết nên luôn cho sửa trước khi lưu.
export default function VocabCards({
  items,
  messageId,
  hint = false,
  lead,
  decks,
  saved,
  onSave,
  onSaved,
}: SaveProps & {
  items: VocabItem[]
  messageId: string
  hint?: boolean // gợi ý cho câu cần dịch: cụm tiếng Việt đứng trước
  lead?: ReactNode // nằm trên danh sách từ, chung khung
}) {
  const [open, setOpen] = useState<number | null>(null)
  return (
    <div className="chat-vocab">
      {!hint && <h3>Từ nên học</h3>}
      {lead}
      {items.length > 0 && (
        <ul aria-label={hint ? 'Gợi ý từ khó' : undefined}>
          {items.map((item, i) => {
            // Câu viết lại mang theo gợi ý cũ sang tin mới: nhớ theo chính từ đó để khỏi lưu trùng
            const key = hint ? `hint:${item.word}:${item.meaning}` : `${messageId}:${i}`
            return (
              <li key={i}>
                {open === i ? (
                  <SaveForm
                    item={item}
                    decks={decks}
                    onCancel={() => setOpen(null)}
                    onSave={async (edited, deckId) => {
                      await onSave(edited, deckId)
                      onSaved(key)
                      setOpen(null)
                    }}
                  />
                ) : (
                  <div className="chat-word">
                    <div>
                      <p>
                        {hint && `${item.meaning} → `}
                        <b lang="en">{item.word}</b>
                        {item.pos && <i>{item.pos}</i>}
                        {!hint && <span>{item.meaning}</span>}
                      </p>
                      {item.use && (
                        <p className="chat-word-ex">
                          {useLabel(item.use)}: <span lang="en">{item.use}</span>
                        </p>
                      )}
                      {item.example && (
                        <p className="chat-word-ex" lang="en">
                          {item.example}
                        </p>
                      )}
                    </div>
                    {saved[key] ? (
                      <span className="chat-word-ok">
                        <Icon name="check" /> Đã lưu
                      </span>
                    ) : (
                      <button
                        type="button"
                        className="btn small"
                        aria-label={`Lưu từ ${item.word}`}
                        onClick={() => setOpen(i)}
                      >
                        <Icon name="save" /> Lưu
                      </button>
                    )}
                  </div>
                )}
              </li>
            )
          })}
        </ul>
      )}
    </div>
  )
}

function SaveForm({
  item,
  decks,
  onSave,
  onCancel,
}: {
  item: VocabItem
  decks: Deck[]
  onSave: SaveWord
  onCancel: () => void
}) {
  const [draft, setDraft] = useState(item)
  const [deckId, setDeckId] = useState(() => quickDecks(decks, 1)[0]?.id ?? '')
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState('')
  const field = (name: keyof VocabItem) => ({
    value: draft[name],
    onChange: (e: { target: { value: string } }) => setDraft({ ...draft, [name]: e.target.value }),
  })
  const missing = !draft.word.trim() ? 'word' : !draft.meaning.trim() ? 'meaning' : null

  const save = async (target: string) => {
    if (busy || missing) return
    setBusy(true)
    setError('')
    try {
      await onSave(draft, target || undefined)
    } catch {
      setBusy(false)
      setError('Chưa lưu được từ này. Kiểm tra mạng rồi bấm lưu lại.')
    }
  }
  const submit = (e: FormEvent) => {
    e.preventDefault()
    void save(deckId)
  }

  return (
    <form className="chat-save" onSubmit={submit} aria-label={`Lưu từ ${item.word}`}>
      <div className="chat-save-row">
        <label>
          <span>Từ</span>
          <input {...field('word')} lang="en" autoFocus aria-invalid={missing === 'word'} />
        </label>
        <label className="is-short">
          <span>Từ loại</span>
          <input {...field('pos')} />
        </label>
      </div>
      <label>
        <span>Nghĩa</span>
        <input {...field('meaning')} aria-invalid={missing === 'meaning'} />
      </label>
      {item.use && (
        <label>
          <span>{useLabel(draft.use || item.use)}</span>
          <input {...field('use')} lang="en" />
        </label>
      )}
      <label>
        <span>Ví dụ</span>
        <textarea {...field('example')} rows={2} lang="en" />
      </label>
      {decks.length > 0 && (
        <label>
          <span>Bộ từ</span>
          <select value={deckId} onChange={(e) => setDeckId(e.target.value)}>
            {!deckId && <option value="">Bộ gần nhất</option>}
            {decks.map((d) => (
              <option key={d.id} value={d.id}>
                {d.name}
              </option>
            ))}
          </select>
        </label>
      )}
      <QuickDecks decks={quickDecks(decks)} disabled={busy || missing !== null} onPick={(id) => void save(id)} />
      {missing && (
        <p className="chat-save-error" role="alert">
          {missing === 'word' ? 'Nhập từ cần lưu.' : 'Nhập nghĩa của từ.'}
        </p>
      )}
      {error && (
        <p className="chat-save-error" role="alert">
          {error}
        </p>
      )}
      <div className="chat-save-foot">
        <button type="button" className="btn small" onClick={onCancel} disabled={busy}>
          Hủy
        </button>
        <button type="submit" className="btn small primary" disabled={busy || missing !== null}>
          {busy ? 'Đang lưu…' : 'Lưu vào bộ từ'}
        </button>
      </div>
    </form>
  )
}
