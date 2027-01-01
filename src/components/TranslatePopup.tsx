import { useEffect, useLayoutEffect, useRef, useState } from 'react'
import {
  bareWord,
  translateOnlineDetailed,
  translateSenses,
  groupSensesByPos,
  isSingleWord,
  isAllProperNouns,
  hasVietnameseMarks,
  type PosSenses,
} from '../services/translation'
import { lookupWordDetails, posLabelVi } from '../services/dictionaryDetails'
import { splitPos, useMeaningPos, withPos } from '../services/meaningPos'
import { isTaggable, shownPos } from '../services/phrasePos'
import { usePhraseParts } from '../services/usePhraseParts'
import { CloudApi, type Deck } from '../services/cloud/CloudApiClient'
import { quickDecks } from '../services/recentDecks'
import QuickDecks from './QuickDecks'

interface PopupState {
  x: number
  top: number // đỉnh vùng chọn (toạ độ viewport)
  bottom: number // đáy vùng chọn (toạ độ viewport)
  text: string
}

// Kết quả hiển thị trong popup
type View =
  | { kind: 'online'; text: string; vi: string } // dịch được
  | { kind: 'loading' }
  // Dịch vụ CÓ trả lời nhưng không ra nghĩa để lưu (gõ sai, tên riêng, viết tắt)
  | { kind: 'note'; text: string }
  | { kind: 'error'; limited?: boolean } // không dịch vụ nào trả lời: mất mạng, hoặc bị chặn vì gọi quá nhiều
  | null

interface SaveEntry {
  word: string
  meaning: string
  phonetic?: string
  pos?: string
}

interface Props {
  onSave: (entry: SaveEntry, deckId?: string) => Promise<void>
}

// Bôi/tô văn bản tiếng Anh bất kỳ (kể cả trong ô nhập) -> dịch online sang tiếng Việt.
// Chỉ dùng cho bản web; app desktop dùng AppSelectionTranslate.
export default function TranslatePopup({ onSave }: Props) {
  const [popup, setPopup] = useState<PopupState | null>(null)
  const [view, setView] = useState<View>(null)
  const [saved, setSaved] = useState(false)
  const [saving, setSaving] = useState(false)
  const [saveError, setSaveError] = useState(false)
  const [quick, setQuick] = useState<Deck[]>([]) // bộ hay dùng cho hàng Lưu nhanh
  const popupNow = useRef<PopupState | null>(null) // popup hiện tại, để biết lượt lưu cũ đã lỗi thời
  popupNow.current = popup
  const [decks, setDecks] = useState<Deck[]>([])
  const [deckId, setDeckId] = useState('')
  const [typed, setTyped] = useState<string | null>(null) // nghĩa người dùng tự sửa
  // Nghĩa gom theo TỪ LOẠI (n, v, adj…) — bấm chip để đổi nghĩa theo loại. null = đang tra
  const [senses, setSenses] = useState<PosSenses[] | null>(null)
  const [dictPos, setDictPos] = useState<string[] | null>(null)
  const [posSel, setPosSel] = useState<string | null>(null)
  const [phonetic, setPhonetic] = useState<string>()
  // Vị trí top thực tế của popup (đo được sau khi render để lật lên/xuống)
  const popupRef = useRef<HTMLDivElement>(null)
  const [posTop, setPosTop] = useState(0)
  const [attempt, setAttempt] = useState(0) // bấm "Thử lại" khi mất mạng

  // Kết quả dịch mới -> bỏ chữ đã sửa của lần trước
  useEffect(() => setTyped(null), [view])

  // Ô nghĩa SỬA ĐƯỢC trước khi lưu: chữ tự sửa > nghĩa của từ loại vừa bấm > bản dịch chính.
  // Hai loại sau luôn kèm từ loại: "(n) sự bảo vệ".
  const main = view?.kind === 'online' ? view.vi : ''
  const posOf = useMeaningPos(
    view?.kind === 'online' && isSingleWord(view.text) ? view.text : null,
    main,
    senses,
    dictPos,
  )
  // Cụm từ: từ loại của từng từ, lưu kèm vào thẻ
  const parts = usePhraseParts(view?.kind === 'online' && isTaggable(view.text) ? view.text : null)
  const posGroups = senses ?? []
  const group = posGroups.find((g) => g.pos === posSel)
  const chosen = group // nghĩa đổi theo từ loại (tối đa 3 nghĩa)
    ? withPos(group.vis.slice(0, 3).join(', '), [group.pos])
    : withPos(main, posOf(main))
  const vi = typed ?? chosen

  // Từ đơn -> tra phiên âm và đa nghĩa online, gom theo từ loại để hiện dãy chip n/v/adj…
  useEffect(() => {
    const text = popup?.text
    setPosSel(null)
    setSenses(null)
    setDictPos(null)
    setPhonetic(undefined)
    if (!text || !isSingleWord(text)) return
    let cancelled = false
    const word = bareWord(text).toLowerCase()
    translateSenses(word).then((list) => {
      if (!cancelled) setSenses(groupSensesByPos(list))
    })
    lookupWordDetails(word, { usagesVi: false }).then((d) => {
      if (cancelled) return
      setPhonetic(d.phonetic)
      setDictPos(d.groups.filter((g) => g.usages.length > 0).map((g) => g.pos))
    })
    return () => {
      cancelled = true
    }
  }, [popup?.text])

  // Nạp danh sách bộ từ khi popup mở; mặc định chọn bộ dùng gần nhất / mới nhất
  useEffect(() => {
    if (!popup) return
    CloudApi.listDecks()
      .then((ds) => {
        setDecks(ds)
        setQuick(quickDecks(ds))
        setDeckId((cur) => {
          if (cur && ds.some((d) => d.id === cur)) return cur
          const last = localStorage.getItem('last_deck_id')
          if (last && ds.some((d) => d.id === last)) return last
          return ds[0]?.id ?? ''
        })
      })
      .catch(() => {})
  }, [popup?.text])

  // Bắt sự kiện bôi chọn
  useEffect(() => {
    function handleMouseUp(e: MouseEvent) {
      // Bôi chữ BÊN TRONG popup (VD: đang sửa nghĩa) -> không mở popup mới
      const target = e.target as HTMLElement
      if (target.closest('.translate-popup') || target.closest('.reading-text')) return
      let text = ''
      let x = 0
      let top = 0
      let bottom = 0

      const active = document.activeElement as HTMLTextAreaElement | HTMLInputElement | null
      if (active && (active.tagName === 'TEXTAREA' || active.tagName === 'INPUT')) {
        const start = active.selectionStart ?? 0
        const end = active.selectionEnd ?? 0
        if (end > start) {
          text = active.value.substring(start, end).trim()
          x = e.clientX
          top = e.clientY
          bottom = e.clientY + 14
        }
      }
      if (!text) {
        const sel = window.getSelection()
        const t = sel?.toString().trim() ?? ''
        if (t && sel && sel.rangeCount > 0) {
          const rect = sel.getRangeAt(0).getBoundingClientRect()
          text = t
          x = rect.left + rect.width / 2
          top = rect.top
          bottom = rect.bottom
        }
      }

      if (!text || text.length > 200) return
      // Popup chỉ dịch Anh -> Việt. Giao diện app toàn tiếng Việt: bôi trúng một
      // nhãn / một nghĩa tiếng Việt (thường để sao chép) thì không bật popup —
      // trước đây chỗ này luôn ra "Không dịch được (cần kết nối mạng)".
      if (!/[A-Za-z]/.test(text) || hasVietnameseMarks(text)) return
      setSaved(false)
      setSaving(false)
      setSaveError(false)
      setPopup({ x, top, bottom, text })
    }

    function handleMouseDown(e: MouseEvent) {
      // Bấm vào thanh chọn màu -> KHÔNG đóng popup dịch (cho 2 popup cùng tồn tại)
      const el = e.target as HTMLElement
      if (!el.closest('.translate-popup') && !el.closest('.hl-toolbar')) setPopup(null)
    }

    document.addEventListener('mouseup', handleMouseUp)
    document.addEventListener('mousedown', handleMouseDown)
    return () => {
      document.removeEventListener('mouseup', handleMouseUp)
      document.removeEventListener('mousedown', handleMouseDown)
    }
  }, [])

  // Dịch khi có vùng chọn mới
  useEffect(() => {
    if (!popup) {
      setView(null)
      return
    }
    // Từ đơn: bỏ dấu câu dính theo khi bôi ("accessible,"), lưu bằng chữ thường
    const single = isSingleWord(popup.text)
    const text = single ? bareWord(popup.text) : popup.text
    let cancelled = false

    setView({ kind: 'loading' })
    // Bản có lý do: "không có nghĩa" và "giữ nguyên" là dịch vụ vẫn trả lời bình
    // thường — đừng đổ cho mạng (xem TranslateOutcome).
    translateOnlineDetailed(text)
      .then((o) => {
        if (cancelled) return
        if (o.status === 'ok' && !o.unchanged) setView({ kind: 'online', text: single ? text.toLowerCase() : text, vi: o.text })
        else if (o.status === 'ok')
          setView({
            kind: 'note',
            text: isAllProperNouns(text)
              ? 'Đây là tên riêng hoặc viết tắt nên được giữ nguyên.'
              : 'Đoạn này được giữ nguyên — thường là tên riêng, viết tắt hoặc chữ gõ sai.',
          })
        else if (o.status === 'no-meaning')
          setView({
            kind: 'note',
            text: `Không tìm thấy nghĩa tiếng Việt của “${text}”. Có thể là chữ gõ sai, tên riêng hoặc viết tắt.`,
          })
        else setView({ kind: 'error', limited: o.status === 'limited' })
      })
      .catch(() => !cancelled && setView({ kind: 'error' }))
    return () => {
      cancelled = true
    }
  }, [popup?.text, attempt])

  // Đặt popup dưới vùng chọn; nếu tràn đáy màn hình -> lật lên trên (đo chiều cao thật)
  useLayoutEffect(() => {
    const el = popupRef.current
    if (!popup || !el) return
    const h = el.offsetHeight
    const below = popup.bottom + 8
    const above = popup.top - 8 - h
    setPosTop(below + h <= window.innerHeight - 8 ? below : Math.max(8, above))
  }, [popup, view, vi, senses, parts])

  if (!popup || !view) return null

  // Từ loại lưu kèm: đúng nhãn trong ô nghĩa. Không có nhãn (tự sửa) thì chip vừa bấm > loại
  // suy ra từ nghĩa đang hiện > loại đầu danh sách
  const label = splitPos(vi)
  const activePos = label.pos[0] ?? posSel ?? posOf(label.text)[0] ?? posGroups[0]?.pos

  const pickPos = (g: PosSenses) => {
    setPosSel(g.pos)
    setTyped(null)
    setSaved(false)
  }

  // target: bấm nút Lưu nhanh -> lưu thẳng vào bộ đó, ô chọn bộ đổi theo
  const handleSave = async (target = deckId) => {
    if (saving || saved) return
    // Lưu nghĩa người dùng đã chỉnh; bỏ trống -> dùng nghĩa đang chọn
    const meaning = label.text ? vi.trim() : chosen
    setDeckId(target)
    setSaving(true)
    setSaveError(false)
    let ok = true
    try {
      if (view.kind === 'online')
        await onSave({ word: view.text, meaning, phonetic, pos: activePos }, target || undefined)
    } catch {
      ok = false
    }
    // Đã bôi chữ khác trong lúc chờ -> đừng báo "Đã lưu" cho chữ mới
    if (popupNow.current !== popup) return
    setSaving(false)
    setSaved(ok)
    setSaveError(!ok)
  }

  const canSave = view.kind === 'online'

  // Dãy chip từ loại — bấm để đổi nghĩa theo n / v / adj / adv…
  const posChips = posGroups.length > 0 && (
    <div className="tp-pos-row">
      {posGroups.map((g) => (
        <button
          key={g.pos}
          type="button"
          className={g.pos === activePos ? 'tp-pos-chip active' : 'tp-pos-chip'}
          title={g.vis.join(', ')}
          onMouseDown={(e) => e.stopPropagation()}
          onClick={() => pickPos(g)}
        >
          {g.pos}
        </button>
      ))}
    </div>
  )

  // Ô nghĩa sửa được — textarea tự giãn theo nội dung (nghĩa dài không bị cắt);
  // Enter = lưu luôn, Shift+Enter = xuống dòng
  const viInput = (
    <textarea
      className="tp-edit"
      rows={1}
      value={vi}
      title="Sửa nghĩa trước khi lưu"
      onChange={(e) => {
        setTyped(e.target.value)
        setSaved(false) // sửa lại sau khi lưu -> cho lưu tiếp
      }}
      onMouseDown={(e) => e.stopPropagation()}
      onKeyDown={(e) => {
        if (e.key === 'Enter' && !e.shiftKey && canSave && !saved) {
          e.preventDefault()
          handleSave()
        }
      }}
    />
  )

  return (
    <div
      ref={popupRef}
      className="translate-popup"
      style={{ left: popup.x, top: posTop, transform: 'translateX(-50%)' }}
    >
      {view.kind === 'loading' && <div className="tp-vi tp-empty">Đang dịch…</div>}

      {view.kind === 'note' && <div className="tp-vi tp-empty">{view.text}</div>}

      {view.kind === 'error' && (
        <>
          <div className="tp-vi tp-empty">
            {view.limited
              ? 'Dịch vụ dịch đang tạm giới hạn lượt gọi. Đợi ít phút rồi thử lại.'
              : 'Không kết nối được dịch vụ dịch. Kiểm tra mạng rồi thử lại.'}
          </div>
          <button className="btn small full" onClick={() => setAttempt((n) => n + 1)}>
            Thử lại
          </button>
        </>
      )}

      {view.kind === 'online' && (
        <>
          <div className="tp-word">
            {view.text}
            {phonetic && <span className="tp-phonetic">{phonetic}</span>}
          </div>
          {posChips}
          {parts && parts.length > 0 && (
            <div className="tp-parts">
              {parts.map((p, i) => (
                <span key={i}>
                  {p.word} {shownPos(p) && <i title={posLabelVi(p.pos)}>{shownPos(p)}</i>}
                </span>
              ))}
            </div>
          )}
          <div className="tp-vi edit">{viInput}</div>
        </>
      )}

      {canSave && (
        <>
          {!saved && <QuickDecks decks={quick} disabled={saving} onPick={(id) => void handleSave(id)} />}
          {decks.length > 0 && (
            <select
              className="tp-deck"
              value={deckId}
              disabled={saved || saving}
              onMouseDown={(e) => e.stopPropagation()}
              onChange={(e) => setDeckId(e.target.value)}
              title="Chọn bộ từ để lưu vào"
            >
              {decks.map((d) => (
                <option key={d.id} value={d.id}>
                  {d.name}
                </option>
              ))}
            </select>
          )}
          <button className="btn small full" onClick={() => void handleSave()} disabled={saved || saving}>
            {saved ? '✓ Đã lưu' : saving ? 'Đang lưu…' : '➕ Lưu vào bộ từ'}
          </button>
          {saveError && (
            <div className="tp-vi tp-empty" role="alert">
              Không lưu được. Kiểm tra mạng rồi thử lại.
            </div>
          )}
        </>
      )}
    </div>
  )
}
