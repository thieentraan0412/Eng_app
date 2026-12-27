import {
  memo,
  useCallback,
  useEffect,
  useLayoutEffect,
  useMemo,
  useRef,
  useState,
  type ChangeEvent,
  type DragEvent,
  type FormEvent,
  type KeyboardEvent,
  type UIEvent,
} from 'react'
import Icon from '../components/Icon'
import { type SentenceItem, type CefrLevel } from '../data/sentences'
import { errText } from '../services/cloud/cloudError'
import { sanitizeEnglishInput } from '../services/englishInput'
import {
  gradeSentence,
  typedWordMatch,
  wrongWordSegments,
  type GradeResult,
} from '../services/sentencecheck'
import {
  ensureReady,
  listFolders,
  createFolder,
  renameFolder,
  deleteFolder,
  reorderFolders,
  countByFolder,
  countDoneByFolder,
  countCorrectByFolder,
  listSentences,
  createSentence,
  createSentences,
  updateSentence,
  deleteSentence,
  loadProgress,
  saveProgress,
  clearProgress,
  type Folder,
  type StoredSentence,
  type SentenceInput,
  type PracticeRecord,
} from '../services/cloud/sentenceCloud'
import {
  parseRowsFromExcel,
  downloadSampleExcel,
  exportFolderExcel,
} from '../services/excelImport'
import { translateToEnglish } from '../services/translation'
import { speak, ttsSupported, warmUpSpeech } from '../services/tts'
import {
  DICT_RATES,
  loadRate,
  saveRate,
  loadRepeat,
  saveRepeat,
  isDictating,
  playDictation,
  stopDictation,
  stopDictationExcept,
  stopDictationOf,
  type DictRate,
  type DictRepeat,
  type DictState,
} from '../services/dictation'
import { openPipWindow, pipSupported } from '../services/pip'
import { isDesktop } from '../platform'
import { REMINDER_PROGRESS_EVENT, type ReminderProgressDetail } from '../services/sentenceReminder'
import { createPortal } from 'react-dom'
import '../styles/sentence.css'

const LEVELS: CefrLevel[] = ['A1', 'A2', 'B1', 'B2', 'C1', 'C2']

// Số câu hiện lúc đầu ở tab Luyện tập — phần còn lại mở bằng nút "Hiện thêm"
const PAGE_SIZE = 20

// Nhãn tốc độ đọc theo kiểu Việt (0,75×) cho thanh Nghe–chép
const rateLabel = (r: number) => String(r).replace('.', ',') + '×'

const REPEATS: { value: DictRepeat; label: string; hint: string }[] = [
  { value: 1, label: '1 lần', hint: 'Mỗi lần bấm Nghe, máy đọc câu 1 lần' },
  { value: 2, label: '2 lần', hint: 'Máy đọc câu 2 lần liên tiếp rồi dừng' },
  {
    value: 'loop',
    label: 'Lặp lại',
    hint: 'Máy đọc đi đọc lại tới khi bạn gõ đúng — chuyển sang câu khác cũng dừng',
  },
]

const errMsg = errText

// Vừa gõ thêm ĐÚNG MỘT dấu cách / dấu câu ngay sau một từ (không phải xoá, dán
// hay gõ giữa từ) -> trả về phần chữ đứng trước dấu đó, ngược lại null.
function endedWord(prev: string, next: string, caret: number): string | null {
  if (next.length !== prev.length + 1 || caret < 2) return null
  if (!/[\s.,!?;:")]/.test(next[caret - 1])) return null
  const before = next.slice(0, caret - 1)
  if (!/[A-Za-z0-9']$/.test(before)) return null
  return before + next.slice(caret) === prev ? before : null
}

// Vừa gõ thêm MỘT chữ cái / chữ số ở cuối một từ (sau con trỏ là hết câu hoặc
// dấu ngăn cách) -> trả về phần chữ tới con trỏ, ngược lại null.
function grewWordEnd(prev: string, next: string, caret: number): string | null {
  if (next.length !== prev.length + 1 || caret < 1) return null
  if (!/[A-Za-z0-9']/.test(next[caret - 1])) return null
  if (caret < next.length && !/[\s.,!?;:")]/.test(next[caret])) return null
  const before = next.slice(0, caret)
  return before.slice(0, -1) + next.slice(caret) === prev ? before : null
}

// Màn hẹp (mobile) -> dùng chế độ luyện tập "tập trung" 1 câu/màn.
// Màn rộng (desktop) -> giữ danh sách như mockup thu-muc.html.
function useIsNarrow(maxWidth = 860): boolean {
  const [narrow, setNarrow] = useState(
    typeof window !== 'undefined'
      ? window.matchMedia(`(max-width:${maxWidth}px)`).matches
      : false,
  )
  useEffect(() => {
    const mq = window.matchMedia(`(max-width:${maxWidth}px)`)
    const onChange = () => setNarrow(mq.matches)
    mq.addEventListener('change', onChange)
    return () => mq.removeEventListener('change', onChange)
  }, [maxWidth])
  return narrow
}

// Khoảng thở giữa ô nhập và mép bàn phím / mép trên màn hình.
const ANSWER_GAP = 14

// Kéo ô nhập vào phần màn hình bàn phím chưa che — nhưng chỉ đúng chừng cần
// thiết, và không bao giờ cuộn quá mức làm đề bài trôi khỏi mép trên: người học
// phải vừa đọc được câu hỏi vừa gõ. Đo bằng visualViewport vì đó mới là phần
// màn hình thật còn lại trên Safari/Chrome mobile; scrollIntoView chỉ biết
// layout viewport nên hay đẩy ô nhập xuống sau bàn phím.
function alignAnswerToVisualViewport(answer: HTMLTextAreaElement): void {
  if (!window.matchMedia('(max-width:860px)').matches || !answer.isConnected) return
  const scrollHost = answer.closest<HTMLElement>('.content')
  if (!scrollHost) return
  const card = answer.closest<HTMLElement>('.cc-sent')
  const viewport = window.visualViewport
  const visibleTop = viewport?.offsetTop ?? 0
  const visibleHeight = viewport?.height ?? window.innerHeight
  const visibleBottom = visibleTop + visibleHeight
  const rect = answer.getBoundingClientRect()
  const cardRect = (card ?? answer).getBoundingClientRect()

  const missingBelow = rect.bottom + ANSWER_GAP - visibleBottom
  let delta = 0
  if (missingBelow > 0) {
    // Chỗ thừa phía trên thẻ câu — cuộn quá số này là bắt đầu ăn vào đề bài.
    const roomAbove = Math.max(0, cardRect.top - visibleTop - ANSWER_GAP)
    const cardFits = cardRect.height + ANSWER_GAP * 2 <= visibleHeight
    delta = cardFits ? Math.min(missingBelow, roomAbove) : missingBelow
  } else if (rect.top < visibleTop + ANSWER_GAP) {
    delta = rect.top - visibleTop - ANSWER_GAP
  }
  if (Math.abs(delta) < 1) return
  scrollHost.scrollBy({ top: delta, behavior: 'auto' })
}

// Bàn phím bật lên theo hiệu ứng trượt, mỗi máy một tốc độ, nên phải chỉnh lại
// vài nhịp thay vì tin vào lần đo đầu tiên.
const KEYBOARD_SETTLE_MS = [120, 320, 600]

function settleFocusedAnswer(answer: HTMLTextAreaElement): void {
  const align = () => {
    if (document.activeElement === answer) alignAnswerToVisualViewport(answer)
  }
  window.requestAnimationFrame(align)
  KEYBOARD_SETTLE_MS.forEach((ms) => window.setTimeout(align, ms))
}

// Chuyển focus sang một ô nhập khác (Tab / nút điều hướng). Tự cuộn của trình
// duyệt chỉ kéo vừa đủ để ô lọt vào màn, nên trên desktop câu mới hay dính sát
// mép dưới — đọc đề bài phải liếc xuống. Tắt cuộn mặc định rồi tự canh:
//  - màn rộng: đưa cả THẺ CÂU ra giữa khung cuộn theo chiều cao;
//  - màn hẹp: giữ nguyên cách canh theo bàn phím (xem alignAnswerToVisualViewport).
function focusAnswer(answer: HTMLTextAreaElement): void {
  answer.focus({ preventScroll: true })
  if (window.matchMedia('(max-width:860px)').matches) {
    settleFocusedAnswer(answer)
    return
  }
  const card = answer.closest<HTMLElement>('.cc-sent') ?? answer
  card.scrollIntoView({ block: 'center', behavior: 'smooth' })
}

// Ô nhập đang được gõ, nếu có — dùng khi bàn phím đổi kích thước.
function focusedAnswer(): HTMLTextAreaElement | null {
  const el = document.activeElement
  return el instanceof HTMLTextAreaElement && el.classList.contains('cc-answer') ? el : null
}

// ---- Chế độ "đang gõ": thu gọn màn hình còn đề + ô nhập + kết quả ----
// Trước đây CSS tự nhận biết bằng :has(.cc-answer:focus). Nhưng gõ Enter sang
// câu kế tiếp sẽ DỰNG LẠI thẻ câu: ô nhập cũ mất focus trước khi ô mới nhận
// được, nên trong nhịp đó :has(...) sai, toàn bộ thanh điều hướng/tiêu đề chớp
// hiện lại và bố cục nhảy một cái ngay dưới ngón tay đang gõ. Giữ trạng thái
// qua một khoảng trễ ngắn để nhịp chuyển câu liền mạch.
const TYPING_OFF_DELAY_MS = 300
let typingOffTimer = 0

function setTypingMode(on: boolean): void {
  if (typingOffTimer) {
    window.clearTimeout(typingOffTimer)
    typingOffTimer = 0
  }
  if (on) {
    document.documentElement.classList.add('cc-typing')
    return
  }
  // Rời ô nhập: chỉ tắt khi thật sự không còn ô chép câu nào đang được gõ.
  typingOffTimer = window.setTimeout(() => {
    typingOffTimer = 0
    if (!focusedAnswer()) document.documentElement.classList.remove('cc-typing')
  }, TYPING_OFF_DELAY_MS)
}

function clearTypingMode(): void {
  if (typingOffTimer) {
    window.clearTimeout(typingOffTimer)
    typingOffTimer = 0
  }
  document.documentElement.classList.remove('cc-typing')
}

// ================= TRANG CHÉP CÂU =================
// Bố cục theo mockup 08-chep-cau/index.html: lưới thẻ THƯ MỤC + ô "Tạo thư
// mục mới"; bấm mở 1 thư mục -> chi tiết (Luyện tập / Quản lý câu bên trong).
// Dữ liệu lưu trên Supabase (đồng bộ đa máy).
export default function SentencePage() {
  const [folders, setFolders] = useState<Folder[]>([])
  const [counts, setCounts] = useState<Record<string, number>>({})
  // Số câu ĐÃ LÀM (đã chấm) / ĐÚNG theo thư mục — hiện trên thẻ
  const [doneCounts, setDoneCounts] = useState<Record<string, number>>({})
  const [correctCounts, setCorrectCounts] = useState<Record<string, number>>({})
  const [selected, setSelected] = useState<Folder | null>(null)
  const [creating, setCreating] = useState(false)
  const [newName, setNewName] = useState('')
  const [loading, setLoading] = useState(true)
  const [error, setError] = useState<string | null>(null)
  // Đổi tên thư mục ngay trên thẻ
  const [editingId, setEditingId] = useState<string | null>(null)
  const [editName, setEditName] = useState('')
  const [savingRenameId, setSavingRenameId] = useState<string | null>(null)
  const renameInFlight = useRef<string | null>(null)
  // Kéo thả đổi vị trí: thả lên thẻ nào thì thư mục chiếm chỗ thẻ đó
  const [draggingId, setDraggingId] = useState<string | null>(null)
  const [dropTargetId, setDropTargetId] = useState<string | null>(null)
  const justDragged = useRef(false)

  const refresh = async () => {
    const [fs, cs, ds, ok] = await Promise.all([
      listFolders(),
      countByFolder(),
      countDoneByFolder().catch(() => ({})), // lỗi -> chỉ ẩn phần "đã làm"
      countCorrectByFolder().catch(() => ({})),
    ])
    setFolders(fs)
    setCounts(cs)
    setDoneCounts(ds)
    setCorrectCounts(ok)
  }

  // Nạp lần đầu: đảm bảo tài khoản có dữ liệu (migrate/seed nếu cần)
  useEffect(() => {
    let alive = true
    ;(async () => {
      setLoading(true)
      setError(null)
      try {
        const fs = await ensureReady()
        if (!alive) return
        setFolders(fs)
        const [cs, ds, ok] = await Promise.all([
          countByFolder(),
          countDoneByFolder().catch(() => ({})),
          countCorrectByFolder().catch(() => ({})),
        ])
        if (!alive) return
        setCounts(cs)
        setDoneCounts(ds)
        setCorrectCounts(ok)
      } catch (e) {
        if (alive) setError(errMsg(e))
      } finally {
        if (alive) setLoading(false)
      }
    })()
    return () => {
      alive = false
    }
  }, [])

  const openCreate = () => {
    setCreating(true)
    window.setTimeout(() => document.getElementById('ccNewFolder')?.focus(), 0)
  }

  const addFolder = async (e: FormEvent) => {
    e.preventDefault()
    if (!newName.trim()) return
    try {
      await createFolder(newName)
      setNewName('')
      setCreating(false)
      await refresh()
    } catch (err) {
      alert('Không tạo được thư mục: ' + errMsg(err))
    }
  }

  const startRename = (f: Folder) => {
    if (renameInFlight.current) return
    setEditingId(f.id)
    setEditName(f.name)
  }
  const cancelRename = () => {
    if (renameInFlight.current) return
    setEditingId(null)
    setEditName('')
  }
  const saveRename = async (folderId = editingId) => {
    const id = folderId
    const name = editName.trim()
    if (!id || renameInFlight.current) return

    const current = folders.find((folder) => folder.id === id)
    if (!name || current?.name === name) {
      cancelRename()
      return
    }

    renameInFlight.current = id
    setSavingRenameId(id)
    setFolders((items) =>
      items.map((folder) => (folder.id === id ? { ...folder, name } : folder)),
    )
    setEditingId((editing) => (editing === id ? null : editing))
    try {
      const updated = await renameFolder(id, name)
      setFolders((items) => items.map((folder) => (folder.id === updated.id ? updated : folder)))
      setEditName('')
    } catch (err) {
      if (current) {
        setFolders((items) => items.map((folder) => (folder.id === id ? current : folder)))
      }
      setEditingId(id)
      setEditName(name)
      alert('Không đổi được tên: ' + errMsg(err))
    } finally {
      renameInFlight.current = null
      setSavingRenameId(null)
    }
  }
  const startDrag = (e: DragEvent<HTMLDivElement>, f: Folder) => {
    if (editingId) {
      e.preventDefault()
      return
    }
    justDragged.current = true
    setDraggingId(f.id)
    e.dataTransfer.effectAllowed = 'move'
    e.dataTransfer.setData('text/plain', f.id)
  }

  const finishDrag = () => {
    setDraggingId(null)
    setDropTargetId(null)
    window.setTimeout(() => {
      justDragged.current = false
    }, 0)
  }

  const dragOverFolder = (e: DragEvent<HTMLDivElement>, targetId: string) => {
    if (!draggingId) return // kéo thứ khác (chữ, file) qua thẻ -> bỏ qua
    e.preventDefault()
    e.stopPropagation()
    e.dataTransfer.dropEffect = 'move'
    const next = targetId === draggingId ? null : targetId
    setDropTargetId((current) => (current === next ? current : next))
  }

  const dropFolder = (e: DragEvent<HTMLElement>, targetId: string) => {
    if (!draggingId) return
    e.preventDefault()
    e.stopPropagation()
    const fromId = draggingId
    finishDrag()
    const from = folders.findIndex((folder) => folder.id === fromId)
    const to = folders.findIndex((folder) => folder.id === targetId)
    if (from < 0 || to < 0 || from === to) return
    const next = folders.slice()
    next.splice(to, 0, ...next.splice(from, 1))
    void saveOrder(next)
  }

  // Đổi chỗ ngay trên màn hình rồi mới lưu; lỗi thì trả về thứ tự cũ
  const saveOrder = async (next: Folder[]) => {
    const prev = folders
    setFolders(next.map((folder, i) => ({ ...folder, position: i })))
    try {
      await reorderFolders(next)
    } catch (err) {
      setFolders(prev)
      alert('Không lưu được vị trí thư mục: ' + errMsg(err))
    }
  }

  const remove = async (f: Folder) => {
    if (!confirm(`Xóa thư mục "${f.name}" và toàn bộ câu bên trong?`)) return
    try {
      await deleteFolder(f.id)
      if (selected?.id === f.id) setSelected(null)
      await refresh()
    } catch (err) {
      alert('Không xóa được: ' + errMsg(err))
    }
  }

  if (selected) {
    return (
      <FolderDetail
        folder={selected}
        total={counts[selected.id] ?? 0}
        done={doneCounts[selected.id] ?? 0}
        correct={correctCounts[selected.id] ?? 0}
        onBack={() => {
          setSelected(null)
          refresh()
        }}
      />
    )
  }

  return (
    <div className="page cc-page">
      <div className="cc-head">
        <div>
          <h1>Chép câu</h1>
          <p>
            Tạo thư mục và quản lý các câu luyện dịch Việt → Anh. Dữ liệu đồng bộ đám mây.
            Kéo thả thẻ để đổi vị trí.
          </p>
        </div>
        <div className="cc-head-actions">
          <button className="cc-btn cc-btn-primary" onClick={openCreate}>
            <Icon name="plus" /> Tạo thư mục
          </button>
        </div>
      </div>

      {creating && (
        <form className="cc-create" onSubmit={addFolder}>
          <input
            id="ccNewFolder"
            className="cc-input"
            placeholder="Tên thư mục mới (VD: Session 2)"
            value={newName}
            onChange={(e) => setNewName(e.target.value)}
            onKeyDown={(e) => e.key === 'Escape' && setCreating(false)}
          />
          <button className="cc-btn cc-btn-primary" type="submit">
            <Icon name="plus" /> Tạo thư mục
          </button>
          <button className="cc-btn cc-btn-ghost" type="button" onClick={() => setCreating(false)}>
            Hủy
          </button>
        </form>
      )}

      {loading ? (
        <p className="cc-loading">Đang tải dữ liệu…</p>
      ) : error ? (
        <div className="cc-empty">
          <Icon name="alert" />
          <b>Không tải được dữ liệu</b>
          <p>{error}</p>
        </div>
      ) : folders.length === 0 ? (
        <div className="cc-empty">
          <Icon name="folder" />
          <b>Chưa có thư mục nào</b>
          <p>Tạo thư mục đầu tiên để nhóm các câu luyện dịch theo buổi học hoặc trình độ.</p>
        </div>
      ) : (
        <section
          className="cc-grid"
          // Thả vào khe giữa các thẻ: dùng chỗ vạch báo đang hiện
          onDragOver={(e) => {
            if (!draggingId) return
            e.preventDefault()
            e.dataTransfer.dropEffect = 'move'
          }}
          onDrop={(e) => {
            if (!draggingId) return
            if (dropTargetId) dropFolder(e, dropTargetId)
            else e.preventDefault()
          }}
        >
          {folders.map((f, index) => {
            const total = counts[f.id] ?? 0
            const done = Math.min(doneCounts[f.id] ?? 0, total)
            const ok = Math.min(correctCounts[f.id] ?? 0, total)
            const isEditing = editingId === f.id
            const isSavingRename = savingRenameId === f.id
            // Vạch báo chỗ thả: kéo về sau thì nằm sau thẻ đích, kéo lên trước thì nằm trước
            const dropSide =
              dropTargetId === f.id
                ? folders.findIndex((folder) => folder.id === draggingId) < index
                  ? ' is-drop-after'
                  : ' is-drop-before'
                : ''
            return (
              <div
                key={f.id}
                className={`cc-deck${isEditing ? ' is-renaming' : ''}${
                  draggingId === f.id ? ' is-dragging' : ''
                }${dropSide}`}
                role="button"
                tabIndex={0}
                aria-busy={isSavingRename || undefined}
                draggable={!editingId}
                onDragStart={(e) => startDrag(e, f)}
                onDragEnd={finishDrag}
                onDragOver={(e) => dragOverFolder(e, f.id)}
                onDrop={(e) => dropFolder(e, f.id)}
                onClick={() => (editingId || justDragged.current ? undefined : setSelected(f))}
                onBlur={(e) => {
                  if (isEditing && !e.currentTarget.contains(e.relatedTarget as Node | null)) {
                    void saveRename(f.id)
                  }
                }}
                onKeyDown={(e) => {
                  if (!editingId && (e.key === 'Enter' || e.key === ' ')) {
                    e.preventDefault()
                    setSelected(f)
                  }
                }}
              >
                <span className="cc-deck-tools">
                  {isEditing ? (
                    <>
                      <button
                        type="button"
                        className="cc-ibtn cc-rename-save"
                        title={isSavingRename ? 'Đang lưu…' : 'Lưu tên mới'}
                        aria-label={isSavingRename ? 'Đang lưu tên mới' : 'Lưu tên mới'}
                        disabled={isSavingRename}
                        onMouseDown={(e) => e.preventDefault()}
                        onClick={(e) => {
                          e.stopPropagation()
                          void saveRename(f.id)
                        }}
                      >
                        <Icon name="check" />
                      </button>
                      <button
                        type="button"
                        className="cc-ibtn"
                        title="Hủy đổi tên"
                        aria-label="Hủy đổi tên"
                        disabled={isSavingRename}
                        onMouseDown={(e) => e.preventDefault()}
                        onClick={(e) => {
                          e.stopPropagation()
                          cancelRename()
                        }}
                      >
                        <Icon name="x" />
                      </button>
                    </>
                  ) : (
                    <>
                      <button
                        type="button"
                        className="cc-ibtn"
                        title="Đổi tên thư mục"
                        onClick={(e) => {
                          e.stopPropagation()
                          startRename(f)
                        }}
                      >
                        <Icon name="pencil" />
                      </button>
                      <button
                        type="button"
                        className="cc-ibtn danger"
                        title="Xóa thư mục"
                        onClick={(e) => {
                          e.stopPropagation()
                          remove(f)
                        }}
                      >
                        <Icon name="trash" />
                      </button>
                    </>
                  )}
                </span>

                <span className="cc-deck-top">
                  <span className="cc-deck-mark">
                    <Icon name="folder" />
                  </span>
                  <span className="cc-deck-txt">
                    {isEditing ? (
                      <input
                        className="cc-input cc-rename"
                        autoFocus
                        value={editName}
                        disabled={isSavingRename}
                        onClick={(e) => e.stopPropagation()}
                        onFocus={(e) => e.currentTarget.select()}
                        onChange={(e) => setEditName(e.target.value)}
                        onKeyDown={(e) => {
                          e.stopPropagation()
                          if (e.nativeEvent.isComposing) return
                          if (e.key === 'Enter') {
                            e.preventDefault()
                            void saveRename(f.id)
                          } else if (e.key === 'Escape') {
                            e.preventDefault()
                            cancelRename()
                          }
                        }}
                      />
                    ) : (
                      <span className="cc-deck-name">{f.name}</span>
                    )}
                    <span className="cc-deck-desc">
                      Đã làm {done} / {total} câu
                    </span>
                  </span>
                </span>

                <span className="cc-bar">
                  <i style={{ width: `${total ? (done / total) * 100 : 0}%` }} />
                </span>

                <span className="cc-deck-meta">
                  {done > 0 ? (
                    <span className="cc-badge cc-badge-ok">
                      <Icon name="check" /> Đã làm {done}/{total} · {ok} đúng
                    </span>
                  ) : (
                    <span className="cc-badge">Đã làm 0/{total} câu</span>
                  )}
                  <span className="cc-deck-go">
                    Mở thư mục <Icon name="right" />
                  </span>
                </span>
              </div>
            )
          })}

          <button className="cc-new-folder" onClick={openCreate}>
            <Icon name="plus" />
            <b>Tạo thư mục mới</b>
            <span>Nhóm câu luyện dịch theo buổi học hoặc trình độ</span>
          </button>
        </section>
      )}
    </div>
  )
}

interface FolderStats {
  total: number
  done: number
  correct: number
}

// ================= CHI TIẾT MỘT THƯ MỤC =================
function FolderDetail({
  folder,
  total,
  done,
  correct,
  onBack,
}: {
  folder: Folder
  total: number
  done: number
  correct: number
  onBack: () => void
}) {
  const [mode, setMode] = useState<'practice' | 'manage'>('practice')
  // Số liệu ở phụ đề: lấy tạm từ lưới thư mục, cập nhật theo phiên luyện tập
  const [stats, setStats] = useState<FolderStats>({ total, done, correct })

  return (
    <div className="page cc-page cc-detail">
      <button className="cc-crumb" onClick={onBack}>
        <Icon name="left" /> Tất cả thư mục
      </button>

      <div className="cc-head">
        <div>
          <h1>{folder.name}</h1>
          <p>
            {stats.total} câu luyện dịch Việt → Anh · đã làm {Math.min(stats.done, stats.total)} ·
            đúng {Math.min(stats.correct, stats.total)}
          </p>
        </div>
      </div>

      <nav className="cc-tabs">
        <button
          className={mode === 'practice' ? 'is-active' : ''}
          onClick={() => setMode('practice')}
        >
          Luyện tập
        </button>
        <button className={mode === 'manage' ? 'is-active' : ''} onClick={() => setMode('manage')}>
          Quản lý câu
        </button>
      </nav>

      {mode === 'practice' ? (
        <PracticeView folder={folder} onStats={setStats} />
      ) : (
        <ManageView folder={folder} />
      )}
    </div>
  )
}

// ================= CHẾ ĐỘ LUYỆN TẬP =================
function PracticeView({
  folder,
  onStats,
}: {
  folder: Folder
  onStats: (s: FolderStats) => void
}) {
  const [items, setItems] = useState<StoredSentence[]>([])
  const [inputs, setInputs] = useState<Record<string, string>>({})
  const [results, setResults] = useState<Record<string, GradeResult>>({})
  const [revealed, setRevealed] = useState<Record<string, boolean>>({})
  const [loading, setLoading] = useState(true)
  const [error, setError] = useState<string | null>(null)
  // Chỉ số câu hiện tại (chế độ tập trung) + id thẻ cần cuộn tới sau khi nạp
  const [cur, setCur] = useState(0)
  const [jumpId, setJumpId] = useState<string | null>(null)
  // Sau khi gõ Enter ĐÚNG -> id câu kế tiếp cần cuộn ra giữa + focus
  const [advanceTo, setAdvanceTo] = useState<string | null>(null)
  const focusMoveRef = useRef(0)
  // Số câu đang hiện trong danh sách (mockup: nút "Hiện thêm (… câu còn lại)")
  const [limit, setLimit] = useState(PAGE_SIZE)
  // Chế độ NGHE-CHÉP (dictation): nghe TTS đọc câu tiếng Anh rồi gõ lại
  const [dictation, setDictation] = useState(() => localStorage.getItem('sc_dictation') === '1')
  const toggleDictation = (on: boolean) => {
    setDictation(on)
    localStorage.setItem('sc_dictation', on ? '1' : '0')
    if (!on) stopDictation()
  }
  // Tốc độ đọc + số lần nghe lại — nhớ theo máy, áp dụng cho mọi câu
  const [dictRate, setDictRate] = useState<DictRate>(loadRate)
  const [dictRepeat, setDictRepeat] = useState<DictRepeat>(loadRepeat)
  const changeRate = (r: DictRate) => {
    setDictRate(r)
    saveRate(r)
    stopDictation() // tốc độ mới chỉ nghe được ở lượt đọc sau
  }
  const changeRepeat = (r: DictRepeat) => {
    setDictRepeat(r)
    saveRepeat(r)
    stopDictation()
  }
  // Lọc câu theo cấp độ (A1–C2) / chủ đề
  const [levelF, setLevelF] = useState('')
  const [topicF, setTopicF] = useState('')

  // Bộ đếm số lượt lưu đang chạy -> hiển thị "đang lưu…"
  // Hẹn giờ debounce khi gõ, theo từng câu
  const saveTimers = useRef<Record<string, ReturnType<typeof setTimeout>>>({})

  // Ref giữ trạng thái mới nhất để callback ổn định (không phụ thuộc state)
  // -> tránh re-render toàn bộ 100 thẻ mỗi lần gõ 1 phím.
  const itemsRef = useRef(items)
  itemsRef.current = items
  const inputsRef = useRef(inputs)
  inputsRef.current = inputs
  const resultsRef = useRef(results)
  resultsRef.current = results
  const revealedRef = useRef(revealed)
  revealedRef.current = revealed
  const dictRateRef = useRef(dictRate)
  dictRateRef.current = dictRate

  // Đổi thư mục -> nạp câu + bài đã làm từ cloud, dựng lại trạng thái
  useEffect(() => {
    let alive = true
    ;(async () => {
      setLoading(true)
      setError(null)
      try {
        const list = await listSentences(folder.id)
        if (!alive) return
        setItems(list)
        const prog = await loadProgress(list.map((s) => s.id))
        if (!alive) return
        const byId = new Map(list.map((s) => [s.id, s]))
        const ni: Record<string, string> = {}
        const nr: Record<string, GradeResult> = {}
        const nv: Record<string, boolean> = {}
        for (const [sid, rec] of Object.entries(prog)) {
          if (rec.answer) ni[sid] = rec.answer
          if (rec.revealed) nv[sid] = true
          // Đã chấm trước đó -> chấm lại để dựng đủ diff/chính tả/ngữ pháp
          if (rec.status && rec.answer && byId.has(sid)) {
            nr[sid] = gradeSentence(byId.get(sid)!, rec.answer)
          }
        }
        setInputs(ni)
        setResults(nr)
        setRevealed(nv)
        // Nhảy tới câu làm gần nhất (updated_at mới nhất) thay vì luôn ở câu 1
        let lastSid: string | null = null
        let lastAt = 0
        for (const [sid, rec] of Object.entries(prog)) {
          if (byId.has(sid) && (rec.updatedAt ?? 0) > lastAt) {
            lastAt = rec.updatedAt ?? 0
            lastSid = sid
          }
        }
        if (lastSid) {
          const li = list.findIndex((s) => s.id === lastSid)
          if (li > 0) {
            setCur(li) // chế độ tập trung (mobile)
            setJumpId(lastSid) // chế độ danh sách (desktop): cuộn tới thẻ
            // Mở đủ số câu để thẻ cần cuộn tới đã được render
            setLimit(Math.max(PAGE_SIZE, Math.ceil((li + 1) / PAGE_SIZE) * PAGE_SIZE))
          }
        }
      } catch (e) {
        if (alive) setError(errMsg(e))
      } finally {
        if (alive) setLoading(false)
      }
    })()
    return () => {
      alive = false
    }
  }, [folder.id])

  // Dọn hẹn giờ khi rời trang
  useEffect(() => {
    const timers = saveTimers.current
    return () => {
      Object.values(timers).forEach(clearTimeout)
    }
  }, [])

  // Câu vừa được làm trong cửa sổ "Nhắc chép câu" -> cập nhật thẻ ở đây, và bỏ
  // lượt lưu cũ đang chờ của thẻ đó để không ghi đè bài mới hơn.
  useEffect(() => {
    const onReminderProgress = (e: Event) => {
      const { sentenceId, record } = (e as CustomEvent<ReminderProgressDetail>).detail
      const item = itemsRef.current.find((s) => s.id === sentenceId)
      if (!item) return
      const pending = saveTimers.current[sentenceId]
      if (pending) clearTimeout(pending)
      setInputs((m) => ({ ...m, [sentenceId]: record.answer }))
      setRevealed((m) => ({ ...m, [sentenceId]: record.revealed }))
      setResults((m) => {
        const next = { ...m }
        if (record.status && record.answer.trim()) next[sentenceId] = gradeSentence(item, record.answer)
        else delete next[sentenceId]
        return next
      })
    }
    window.addEventListener(REMINDER_PROGRESS_EVENT, onReminderProgress)
    return () => window.removeEventListener(REMINDER_PROGRESS_EVENT, onReminderProgress)
  }, [])

  // Lưu bài 1 câu lên cloud — ÂM THẦM, không hiện chỉ báo nào.
  // Trước đây có dòng "đang lưu…" hiện/ẩn liên tục khi gõ, làm hàng tiến độ
  // co giãn và cả trang nhảy lên nhảy xuống trên điện thoại.
  const persist = useCallback((id: string, rec: PracticeRecord) => {
    saveProgress(id, rec).catch(() => {
      /* lỗi mạng -> bỏ qua, lần thao tác sau sẽ ghi lại */
    })
  }, [])

  // Danh sách sau khi lọc theo cấp độ / chủ đề — dùng cho cả 2 chế độ hiển thị
  const levels = useMemo(() => LEVELS.filter((l) => items.some((s) => s.level === l)), [items])
  const topics = useMemo(
    () => [...new Set(items.map((s) => s.topic).filter(Boolean))] as string[],
    [items],
  )
  const shown = useMemo(
    () => items.filter((s) => (!levelF || s.level === levelF) && (!topicF || s.topic === topicF)),
    [items, levelF, topicF],
  )
  const shownRef = useRef(shown)
  shownRef.current = shown

  const correctCount = useMemo(
    () => shown.filter((s) => results[s.id]?.status === 'correct').length,
    [shown, results],
  )

  // Báo số liệu lên phụ đề của thư mục (đã làm / đúng)
  useEffect(() => {
    onStats({
      total: items.length,
      done: items.filter((s) => results[s.id]).length,
      correct: items.filter((s) => results[s.id]?.status === 'correct').length,
    })
  }, [items, results, onStats])

  // Chế độ tập trung (mobile): chỉ trỏ 1 câu/màn
  const narrow = useIsNarrow()
  const narrowRef = useRef(narrow)
  narrowRef.current = narrow
  const curRef = useRef(cur)
  curRef.current = cur

  // Cửa sổ nổi "hình trong hình" (bản web): câu đang làm được dựng qua portal
  // sang cửa sổ đó nên dùng chung state với trang này.
  const [pipWin, setPipWin] = useState<Window | null>(null)
  const pipRef = useRef<Window | null>(null)
  pipRef.current = pipWin
  // Rời thư mục / sang tab Quản lý câu -> đóng luôn, không để cửa sổ mồ côi
  useEffect(() => () => pipRef.current?.close(), [])
  // Giữ chỉ số hợp lệ khi danh sách đổi (nạp xong / xóa câu / đổi bộ lọc)
  useEffect(() => {
    setCur((c) => Math.min(Math.max(0, c), Math.max(0, shown.length - 1)))
  }, [shown.length])
  // Đổi bộ lọc -> danh sách hiện lại từ đầu
  useEffect(() => {
    setLimit(PAGE_SIZE)
  }, [levelF, topicF])

  // Chuyển sang câu KẾ TIẾP (sau khi gõ Enter đúng): chế độ tập trung thì đổi
  // chỉ số câu, chế độ danh sách thì đặt id để effect cuộn ra giữa + focus.
  const goToNext = useCallback((fromId: string) => {
    const list = shownRef.current
    const i = list.findIndex((s) => s.id === fromId)
    if (i < 0 || i + 1 >= list.length) return
    const next = list[i + 1]
    if (narrowRef.current) setCur(i + 1)
    // Câu kế tiếp có thể đang nằm ngoài phần đã hiện -> mở thêm cho đủ
    setLimit((l) => (i + 2 > l ? Math.ceil((i + 2) / PAGE_SIZE) * PAGE_SIZE : l))
    setAdvanceTo(next.id)
  }, [])

  // Focus câu mới rồi kéo ô nhập vào vùng nhìn thấy (xem alignAnswerToVisualViewport).
  //
  // useLayoutEffect (không phải useEffect): iOS chỉ cho phép focus() mở lại bàn
  // phím khi lệnh đó còn nằm trong cùng tác vụ với thao tác của người dùng. Gõ
  // Enter là sự kiện rời rạc nên React cập nhật state đồng bộ ngay trong tác vụ
  // đó — layout effect vẫn kịp, còn passive effect thì chạy sau khi vẽ xong, lúc
  // ấy iOS coi là focus "tự động" và ĐÓNG bàn phím.
  useLayoutEffect(() => {
    if (!advanceTo) return
    // Đang mở cửa sổ nổi thì thẻ câu nằm trong document của cửa sổ đó
    const card = (pipWin?.document ?? document).getElementById(`cc-${advanceTo}`)
    if (!card) {
      setAdvanceTo(null)
      return
    }

    const token = ++focusMoveRef.current
    const answer = card.querySelector<HTMLTextAreaElement>('.cc-answer')
    answer?.focus({ preventScroll: true })

    const alignAnswer = () => {
      if (token !== focusMoveRef.current || !answer?.isConnected) return
      alignAnswerToVisualViewport(answer)
    }

    const frame = window.requestAnimationFrame(alignAnswer)
    const retries = KEYBOARD_SETTLE_MS.map((ms) => window.setTimeout(alignAnswer, ms))
    const finish = window.setTimeout(() => setAdvanceTo(null), 700)
    return () => {
      window.cancelAnimationFrame(frame)
      retries.forEach(window.clearTimeout)
      window.clearTimeout(finish)
    }
  }, [advanceTo, pipWin])

  // Rời trang Chép câu (hoặc đóng thư mục) thì bỏ chế độ thu gọn, nếu không lớp
  // .cc-typing còn sót lại trên <html> và làm hỏng bố cục các trang khác.
  useEffect(() => clearTypingMode, [])

  // Rời trang Chép câu -> tắt tiếng đang đọc, nhất là khi đang để "Lặp lại"
  useEffect(() => stopDictation, [])

  // Bàn phím bật/tắt/đổi cỡ (đổi bộ gõ, mở emoji, xoay máy) làm vùng nhìn thấy
  // co giãn — chỉnh lại ô đang gõ, nếu không nó trôi xuống dưới bàn phím.
  useEffect(() => {
    const viewport = window.visualViewport
    if (!viewport) return
    const realign = () => {
      const answer = focusedAnswer()
      // Đợi một khung hình cho padding --kb-inset kịp áp dụng rồi mới đo.
      if (answer) window.requestAnimationFrame(() => alignAnswerToVisualViewport(answer))
    }
    viewport.addEventListener('resize', realign)
    return () => viewport.removeEventListener('resize', realign)
  }, [])

  // Cuộn tới thẻ của câu làm gần nhất sau khi nạp xong (chế độ danh sách)
  useEffect(() => {
    if (loading || !jumpId) return
    document.getElementById(`cc-${jumpId}`)?.scrollIntoView({ block: 'center' })
    setJumpId(null)
  }, [loading, jumpId])

  // Gõ 1 câu: chỉ cập nhật input của câu đó + hẹn giờ lưu. Callback ổn định
  // nên chỉ thẻ đang gõ re-render, 99 thẻ còn lại bỏ qua (React.memo).
  const setInput = useCallback(
    (id: string, value: string) => {
      setInputs((m) => ({ ...m, [id]: value }))
      const prev = saveTimers.current[id]
      if (prev) clearTimeout(prev)
      saveTimers.current[id] = setTimeout(() => {
        persist(id, {
          answer: value,
          status: resultsRef.current[id]?.status ?? null,
          score: resultsRef.current[id]?.score ?? null,
          revealed: !!revealedRef.current[id],
        })
      }, 800)
    },
    [persist],
  )

  const checkOne = useCallback(
    (id: string, advance = false) => {
      const item = itemsRef.current.find((s) => s.id === id)
      if (!item) return
      const val = (inputsRef.current[id] ?? '').trim()
      if (!val) return
      const gr = gradeSentence(item, val)
      setResults((m) => ({ ...m, [id]: gr }))
      const t = saveTimers.current[id]
      if (t) clearTimeout(t)
      persist(id, {
        answer: inputsRef.current[id] ?? '',
        status: gr.status,
        score: gr.score,
        revealed: !!revealedRef.current[id],
      })
      // Làm ĐÚNG -> đọc to câu hoàn chỉnh (tắt được ở Cài đặt › Chép câu).
      // Gọi ngay trong nhịp bấm/gõ Enter: iOS chỉ cho phát tiếng khi còn trong
      // thao tác của người dùng. Đọc đáp án tham chiếu khớp nhất thay vì chữ
      // người dùng gõ để có đúng hoa/thường, dấu câu -> ngữ điệu tự nhiên hơn.
      if (gr.status === 'correct') {
        // Gõ đúng rồi thì thôi lặp (chế độ "Lặp lại" đọc mãi tới lúc này)
        stopDictationOf(id)
        if (localStorage.getItem('sc_autospeak') !== '0') speak(gr.bestAnswer, dictRateRef.current)
      }
      // Gõ Enter mà ĐÚNG -> tự nhảy sang câu kế tiếp (cuộn ra giữa + focus).
      // CHỈ ở màn hẹp (mobile, chế độ tập trung 1 câu/màn): bàn phím che gần hết
      // màn nên phải tự nhảy mới gõ liên tục được. Trên desktop danh sách hiện
      // sẵn nhiều câu, tự nhảy làm mất chỗ đang đọc -> ở lại ô vừa gõ, người học
      // tự bấm (hoặc Tab) sang câu kế tiếp.
      if (advance && narrowRef.current && gr.status === 'correct') goToNext(id)
    },
    [persist, goToNext],
  )

  const checkAll = () => {
    const next: Record<string, GradeResult> = {}
    const toSave: { id: string; rec: PracticeRecord }[] = []
    for (const item of shown) {
      const val = (inputs[item.id] ?? '').trim()
      if (!val) continue
      const gr = gradeSentence(item, val)
      next[item.id] = gr
      if (gr.status === 'correct') stopDictationOf(item.id)
      toSave.push({
        id: item.id,
        rec: {
          answer: inputs[item.id] ?? '',
          status: gr.status,
          score: gr.score,
          revealed: !!revealed[item.id],
        },
      })
    }
    // Gộp thay vì thay cả map: kết quả của câu đang bị bộ lọc ẩn (hoặc câu chưa
    // gõ gì) không bị mất khi bấm "Kiểm tra tất cả".
    setResults((m) => ({ ...m, ...next }))
    toSave.forEach(({ id, rec }) => persist(id, rec))
  }

  const reveal = useCallback(
    (id: string) => {
      // Đã xem đáp án thì không cần máy đọc lại nữa (nhất là khi đang "Lặp lại")
      stopDictationOf(id)
      setRevealed((m) => ({ ...m, [id]: true }))
      persist(id, {
        answer: inputsRef.current[id] ?? '',
        status: resultsRef.current[id]?.status ?? null,
        score: resultsRef.current[id]?.score ?? null,
        revealed: true,
      })
    },
    [persist],
  )

  const resetProgress = async () => {
    if (!confirm('Làm lại từ đầu? Toàn bộ câu đã gõ và kết quả của thư mục này sẽ bị xóa.')) return
    stopDictation()
    try {
      await clearProgress(items.map((s) => s.id))
      Object.values(saveTimers.current).forEach(clearTimeout)
      saveTimers.current = {}
      setInputs({})
      setResults({})
      setRevealed({})
    } catch (e) {
      alert('Không xóa được bài: ' + errMsg(e))
    }
  }

  const pct = shown.length ? Math.round((correctCount / shown.length) * 100) : 0

  if (loading) return <p className="cc-loading">Đang tải bài luyện tập…</p>
  if (error) {
    return (
      <div className="cc-empty">
        <Icon name="alert" />
        <b>Không tải được bài luyện tập</b>
        <p>{error}</p>
      </div>
    )
  }
  if (items.length === 0) {
    return (
      <div className="cc-empty">
        <Icon name="file" />
        <b>Thư mục này chưa có câu nào</b>
        <p>Chuyển sang tab “Quản lý câu” để thêm câu hoặc nhập từ file Excel.</p>
      </div>
    )
  }

  // Hàng lọc: kiểu luyện (Dịch / Nghe–chép) · chip cấp độ · chọn chủ đề
  const filterRow = (
    <div className="cc-filters">
      {ttsSupported && (
        <div className="cc-seg">
          <button
            className={!dictation ? 'is-active' : ''}
            onClick={() => toggleDictation(false)}
            title="Nhìn câu tiếng Việt, dịch sang tiếng Anh"
          >
            <Icon name="pen" /> Dịch
          </button>
          <button
            className={dictation ? 'is-active' : ''}
            onClick={() => toggleDictation(true)}
            title="Nghe máy đọc câu tiếng Anh rồi gõ lại (dictation)"
          >
            <Icon name="headphone" /> Nghe–chép
          </button>
        </div>
      )}
      {levels.length > 0 && (
        <div className="cc-chipset">
          <button
            className={levelF === '' ? 'cc-chip is-active' : 'cc-chip'}
            onClick={() => setLevelF('')}
          >
            Tất cả
          </button>
          {levels.map((l) => (
            <button
              key={l}
              className={levelF === l ? 'cc-chip is-active' : 'cc-chip'}
              onClick={() => setLevelF(l)}
            >
              {l}
            </button>
          ))}
        </div>
      )}
      <div className="cc-spacer" />
      {topics.length > 1 && (
        <select
          className="cc-select"
          value={topicF}
          onChange={(e) => setTopicF(e.target.value)}
          title="Lọc theo chủ đề"
        >
          <option value="">Mọi chủ đề</option>
          {topics.map((t) => (
            <option key={t} value={t}>
              {t}
            </option>
          ))}
        </select>
      )}
    </div>
  )

  // Hàng chỉnh cách máy đọc: tốc độ 0,5×–1,5× và số lần nghe lại mỗi câu.
  // Chỉ hiện ở chế độ Nghe–chép để không làm rối tab Dịch.
  const dictBar = dictation && ttsSupported && (
    <div className="cc-dictbar">
      <span className="cc-dictbar-label">
        <Icon name="speak" /> Tốc độ
      </span>
      <div className="cc-chipset">
        {DICT_RATES.map((r) => (
          <button
            key={r}
            className={dictRate === r ? 'cc-chip is-active' : 'cc-chip'}
            onClick={() => changeRate(r)}
            title={`Máy đọc ở tốc độ ${rateLabel(r)}`}
          >
            {rateLabel(r)}
          </button>
        ))}
      </div>
      <span className="cc-dictbar-label">
        <Icon name="repeat" /> Nghe lại
      </span>
      <div className="cc-chipset">
        {REPEATS.map((r) => (
          <button
            key={String(r.value)}
            className={dictRepeat === r.value ? 'cc-chip is-active' : 'cc-chip'}
            onClick={() => changeRepeat(r.value)}
            title={r.hint}
          >
            {r.label}
          </button>
        ))}
      </div>
    </div>
  )

  // Đổi sang câu trước/kế tiếp ở khung 1 câu/màn (mobile + cửa sổ nổi)
  const stepFocus = (from: number, dir: 1 | -1) => {
    const target = shown[from + dir]
    if (!target) return
    stopDictation() // sang câu khác là câu cũ thôi đọc
    setCur(from + dir)
    setAdvanceTo(target.id)
  }

  const openPip = async () => {
    if (pipRef.current) {
      pipRef.current.focus()
      return
    }
    const idx = Math.min(cur, shown.length - 1)
    try {
      const win = await openPipWindow({
        title: `Chép câu · ${folder.name}`,
        width: 480,
        height: 460,
        bodyClass: 'cc-pip-body',
      })
      win.addEventListener(
        'pagehide',
        () => {
          setPipWin(null)
          // Về lại trang: cuộn tới câu vừa làm dở trong cửa sổ nổi
          const list = shownRef.current
          const i = Math.min(curRef.current, list.length - 1)
          if (i < 0) return
          setLimit((l) => (i + 1 > l ? Math.ceil((i + 1) / PAGE_SIZE) * PAGE_SIZE : l))
          setJumpId(list[i].id)
        },
        { once: true },
      )
      setPipWin(win)
      if (shown[idx]) setAdvanceTo(shown[idx].id)
    } catch (e) {
      alert('Không mở được cửa sổ nổi: ' + errMsg(e))
    }
  }

  // Khung 1 câu/màn: tiến độ + thẻ câu + Trước/Tiếp
  const focusBody = (floating: boolean) => {
    const idx = Math.min(cur, shown.length - 1)
    const item = shown[idx]
    return (
      <>
        <div className="cc-progress">
          <span className="cc-pb-num">
            Câu <b>{idx + 1}</b> / {shown.length}
          </span>
          <span className="cc-bar cc-bar-ok cc-bar-lg">
            <i style={{ width: `${((idx + 1) / shown.length) * 100}%` }} />
          </span>
          <span className="cc-pb-num">
            <b>{correctCount}</b> đúng
          </span>
        </div>

        <SentenceCard
          key={item.id}
          index={idx + 1}
          item={item}
          value={inputs[item.id] ?? ''}
          result={results[item.id]}
          revealed={!!revealed[item.id]}
          dictation={dictation}
          rate={dictRate}
          repeat={dictRepeat}
          onChange={setInput}
          onCheck={checkOne}
          onReveal={reveal}
          floating={floating}
          onStep={floating ? (dir) => stepFocus(idx, dir) : undefined}
        />

        <div className="cc-focus-nav">
          <button className="cc-btn" disabled={idx === 0} onClick={() => stepFocus(idx, -1)}>
            <Icon name="left" /> Trước
          </button>
          <button
            className="cc-btn"
            disabled={idx >= shown.length - 1}
            onClick={() => stepFocus(idx, 1)}
          >
            Tiếp <Icon name="right" />
          </button>
        </div>
      </>
    )
  }

  const pipButton = pipSupported && (
    <button
      className="cc-btn cc-btn-sm"
      onClick={openPip}
      title="Mở câu đang làm trong cửa sổ nhỏ luôn nổi trên các tab và ứng dụng khác"
    >
      <Icon name="pip" /> Cửa sổ nổi
    </button>
  )

  if (pipWin) {
    return (
      <>
        {filterRow}
        {dictBar}
        <div className="cc-empty cc-pip-placeholder">
          <Icon name="pip" />
          <b>Đang luyện trong cửa sổ nổi</b>
          <p>
            Cửa sổ nhỏ luôn nằm trên các tab và ứng dụng khác — vừa xem video, đọc tài liệu vừa
            chép câu. Đóng cửa sổ đó là quay lại luyện ở đây.
          </p>
          <button className="cc-btn" onClick={() => pipWin.close()}>
            <Icon name="left" /> Đưa về trang
          </button>
        </div>
        {createPortal(
          <div className="cc-page cc-pip">
            {shown.length === 0 ? (
              <div className="cc-empty">
                <Icon name="search" />
                <b>Không có câu nào khớp bộ lọc</b>
              </div>
            ) : (
              <div className="cc-focus">
                {dictBar}
                {focusBody(true)}
              </div>
            )}
          </div>,
          pipWin.document.body,
        )}
      </>
    )
  }

  if (shown.length === 0) {
    return (
      <>
        {filterRow}
        {dictBar}
        <div className="cc-empty">
          <Icon name="search" />
          <b>Không có câu nào khớp bộ lọc</b>
          <p>Chọn cấp độ hoặc chủ đề khác nhé.</p>
        </div>
      </>
    )
  }

  // ===== Chế độ TẬP TRUNG (mobile): 1 câu/màn + điều hướng Trước/Tiếp =====
  if (narrow) {
    return (
      <div className="cc-focus">
        {filterRow}
        {dictBar}
        {focusBody(false)}

        <div className="cc-focus-tools">
          <button className="cc-btn cc-btn-sm" onClick={checkAll}>
            <Icon name="check" /> Kiểm tra tất cả
          </button>
          <button
            className="cc-btn cc-btn-sm"
            onClick={resetProgress}
            title="Xóa bài đã làm của thư mục này"
          >
            <Icon name="refresh" /> Làm lại
          </button>
          {pipButton}
        </div>
      </div>
    )
  }

  const rest = shown.length - Math.min(limit, shown.length)

  return (
    <>
      {filterRow}
      {dictBar}

      <div className="cc-progress">
        <span className="cc-pb-num">
          <b>{correctCount}</b> đúng / {shown.length}
        </span>
        <span className="cc-bar cc-bar-ok cc-bar-lg">
          <i style={{ width: `${pct}%` }} />
        </span>
        <button className="cc-btn cc-btn-primary cc-btn-sm" onClick={checkAll}>
          <Icon name="check" /> Kiểm tra tất cả
        </button>
        <button
          className="cc-btn cc-btn-sm"
          onClick={resetProgress}
          title="Xóa bài đã làm và bắt đầu lại"
        >
          <Icon name="refresh" /> Làm lại
        </button>
        {pipButton}
      </div>

      {/* Nhớ câu đang gõ -> mở cửa sổ nổi là tiếp đúng câu đó */}
      <section
        onFocus={(e) => {
          const id = (e.target as HTMLElement).closest('.cc-sent')?.id.slice(3)
          const i = id ? shownRef.current.findIndex((s) => s.id === id) : -1
          if (i >= 0) setCur(i)
        }}
      >
        {shown.slice(0, limit).map((item, idx) => (
          <SentenceCard
            key={item.id}
            index={idx + 1}
            item={item}
            value={inputs[item.id] ?? ''}
            result={results[item.id]}
            revealed={!!revealed[item.id]}
            dictation={dictation}
            rate={dictRate}
            repeat={dictRepeat}
            onChange={setInput}
            onCheck={checkOne}
            onReveal={reveal}
          />
        ))}
      </section>

      {rest > 0 && (
        <div className="cc-more">
          <button className="cc-btn" onClick={() => setLimit((l) => l + PAGE_SIZE)}>
            <Icon name="down" /> Hiện thêm ({rest} câu còn lại)
          </button>
        </div>
      )}
    </>
  )
}

const STATUS_TEXT: Record<GradeResult['status'], string> = {
  correct: 'Đúng',
  close: 'Gần đúng',
  wrong: 'Chưa đúng',
}
const STATUS_BADGE: Record<GradeResult['status'], string> = {
  correct: 'cc-badge cc-badge-ok',
  close: 'cc-badge cc-badge-warn',
  wrong: 'cc-badge cc-badge-err',
}

/**
 * Tách gợi ý đã lưu ("local authorities = chính quyền địa phương; budget = ngân sách")
 * thành từng cụm. Dòng không có dấu "=" là ghi chú, giữ nguyên trong `en`.
 */
function splitHints(hints: string[] = []): { en: string; vi: string }[] {
  const seen = new Set<string>()
  return hints
    .flatMap((h) => h.split(';'))
    .map((h) => {
      const s = h.replace(/\(mục [\d.]+\)/g, '').trim()
      const at = s.lastIndexOf(' = ')
      return at > 0 ? { en: s.slice(0, at).trim(), vi: s.slice(at + 3).trim() } : { en: s, vi: '' }
    })
    .filter(({ en }) => {
      const key = en.toLowerCase()
      if (!en || seen.has(key)) return false
      seen.add(key)
      return true
    })
}

// ================= THẺ MỘT CÂU (luyện tập) =================
// Bọc memo + callback ổn định (nhận id) -> gõ ở 1 thẻ không re-render 99 thẻ kia.
// Dùng lại ở cửa sổ "Nhắc chép câu" (components/SentenceReminderWindow.tsx).
export const SentenceCard = memo(function SentenceCard({
  index,
  item,
  value,
  result,
  revealed,
  dictation = false,
  rate = 1,
  repeat = 1,
  onChange,
  onCheck,
  onReveal,
  floating = false,
  onStep,
}: {
  index: number
  item: SentenceItem
  value: string
  result?: GradeResult
  revealed: boolean
  dictation?: boolean // nghe-chép: nghe TTS đọc câu tiếng Anh rồi gõ lại
  rate?: number // tốc độ máy đọc (0,5×–1,5×)
  repeat?: DictRepeat // số lần đọc mỗi khi bấm Nghe (1 / 2 / lặp tới khi đúng)
  floating?: boolean // nằm trong cửa sổ nổi — document riêng, không bàn phím ảo
  onStep?: (dir: 1 | -1) => void // có thì Tab / Shift+Tab đổi câu thay vì nhảy ô
  onChange: (id: string, v: string) => void
  onCheck: (id: string, advance?: boolean) => void
  onReveal: (id: string) => void
}) {
  const taRef = useRef<HTMLTextAreaElement>(null)
  const backdropRef = useRef<HTMLDivElement>(null)
  // Bộ gõ (tiếng Việt, tiếng Nhật…) đang soạn dở một chữ: cấm đụng vào giá trị
  // ô nhập cho tới khi soạn xong, nếu không chữ sẽ bị nuốt và chèn lặp.
  const composing = useRef(false)

  // Lượt đọc của CHÍNH câu này: đổi nút Nghe ↔ Dừng, hiện đang ở lần thứ mấy
  const [dictState, setDictState] = useState<DictState>({
    playing: false,
    round: 0,
    total: null,
  })
  // Thẻ biến mất (đổi thư mục, đổi bộ lọc, đóng cửa sổ nổi) -> câu này thôi đọc
  useEffect(() => () => stopDictationOf(item.id), [item.id])

  // Sau khi chấm (sai/gần đúng): tô ĐỎ các từ gõ sai vị trí ngay trong ô nhập.
  // Tính lại theo văn bản hiện tại nên tự cập nhật khi người dùng sửa từ.
  const wrongSegs = useMemo(() => {
    if (!result || result.status === 'correct') return null
    return wrongWordSegments(value, result.bestAnswer)
  }, [result, value])
  // Giữ lớp đánh dấu cả khi đang focus để vị trí sai luôn hiện đỏ ngay trong ô.
  const showOverlay = !!wrongSegs && wrongSegs.some((s) => s.wrong)

  // Bộ lọc vừa sửa chữ trong ô -> ghi lại vào ô và đặt con trỏ NGAY trong nhịp
  // sự kiện này. Không chờ React vẽ lại được vì:
  //  • trình duyệt đẩy con trỏ về cuối câu ngay lúc giá trị ô bị thay;
  //  • nếu chuỗi sau khi lọc trùng chuỗi đang giữ (VD gõ emoji rồi bị bỏ), React
  //    bỏ qua lần vẽ đó, ô nhập giữ nguyên chữ đáng lẽ đã bị lọc.
  const writeBack = (el: HTMLTextAreaElement, next: string, caretAt: number) => {
    if (el.value === next) return
    el.value = next
    const at = Math.max(0, Math.min(caretAt, next.length))
    el.setSelectionRange(at, at)
  }
  // Cuộn ô nhập -> cuộn lớp phủ theo để chữ đỏ luôn khớp vị trí
  const syncScroll = (e: UIEvent<HTMLTextAreaElement>) => {
    if (backdropRef.current) {
      backdropRef.current.scrollTop = e.currentTarget.scrollTop
      backdropRef.current.scrollLeft = e.currentTarget.scrollLeft
    }
  }

  // Cài đặt › Chép câu › "Đọc từng từ khi gõ đúng": gõ xong một từ đúng chỗ ->
  // đọc ngay từ đó, gõ sai thì im. Gọi thẳng trong nhịp gõ (không hẹn giờ) để
  // tiếng ra sát phím cách; speak() ngắt từ đang đọc dở nên gõ nhanh cũng không
  // bị đọc dồn, trễ dần so với tay gõ.
  // spokenUpTo: phần chữ tới hết từ vừa đọc — gõ tiếp dấu chấm hay bấm Enter
  // ngay sau từ cuối câu (đã đọc lúc gõ đủ chữ) thì không đọc lại lần nữa.
  const spokenUpTo = useRef('')
  // Cửa sổ nhắc dùng lại thẻ này cho câu khác -> quên từ vừa đọc của câu cũ
  useEffect(() => {
    spokenUpTo.current = ''
  }, [item.id])
  const speakTypedWord = (typed: string | null, atEnd = false) => {
    if (!typed || typed === spokenUpTo.current) return
    if (!ttsSupported || localStorage.getItem('sc_wordspeak') !== '1') return
    // Máy đang đọc câu cho nghe–chép -> không đọc chen, kẻo cắt mất câu đang nghe
    if (isDictating(item.id)) return
    const word = typedWordMatch(item, typed, atEnd)
    if (!word) return
    spokenUpTo.current = typed
    speak(word, rate)
  }
  // Mỗi lần ô nhập đổi: gõ dấu cách / dấu câu sau một từ -> từ đó xong; gõ chữ
  // cuối của TỪ CUỐI CÂU -> xong luôn, không cần dấu cách hay Enter.
  const onTyped = (prev: string, next: string, caret: number) => {
    if (next.length < prev.length) spokenUpTo.current = '' // xoá rồi gõ lại -> đọc lại
    const ended = endedWord(prev, next, caret)
    if (ended) speakTypedWord(ended)
    else speakTypedWord(grewWordEnd(prev, next, caret), true)
  }

  // Chuyển focus sang ô nhập của câu kế tiếp (dir=1) hoặc trước đó (dir=-1)
  const focusSibling = (dir: 1 | -1) => {
    const inputs = Array.from(document.querySelectorAll<HTMLTextAreaElement>('.cc-answer'))
    const cur = taRef.current ? inputs.indexOf(taRef.current) : -1
    const next = inputs[cur + dir]
    if (next) focusAnswer(next)
  }

  const onKeyDown = (e: KeyboardEvent<HTMLTextAreaElement>) => {
    // Enter/Tab lúc bộ gõ đang chọn chữ là để CHỐT chữ đó, không phải để chấm bài
    if (composing.current || (e.nativeEvent as unknown as { isComposing?: boolean }).isComposing) {
      return
    }
    // Enter (không Shift) → kiểm tra đáp án; đúng thì tự nhảy sang câu kế tiếp.
    // Shift+Enter để xuống dòng.
    if (e.key === 'Enter' && !e.shiftKey) {
      e.preventDefault()
      // Enter cũng là gõ xong từ đứng trước con trỏ (thường là từ cuối câu). Đọc
      // TRƯỚC khi chấm: câu đúng thì lượt đọc cả câu sẽ thay luôn từ này.
      const typed = e.currentTarget.value.slice(0, e.currentTarget.selectionStart)
      if (/[A-Za-z0-9']$/.test(typed)) speakTypedWord(typed)
      onCheck(item.id, true)
      return
    }
    // Tab → nhảy sang ô câu kế tiếp (Shift+Tab quay lại ô trước đó).
    if (e.key === 'Tab') {
      e.preventDefault()
      if (onStep) onStep(e.shiftKey ? -1 : 1)
      else focusSibling(e.shiftKey ? -1 : 1)
    }
  }

  const statusClass = result ? ` is-${result.status}` : ''
  // Nghe-chép chỉ dùng được khi câu CÓ đáp án tiếng Anh để máy đọc
  const dict = dictation && !!item.en
  // Đề tiếng Việt bị GIẤU khi nghe-chép, chỉ lộ sau khi chấm / xem đáp án
  const hidePrompt = dict && !result && !revealed
  // Gợi ý cụm khó: bấm nút mới hiện. Nhớ theo id câu để sang câu khác là ẩn lại
  // (cửa sổ nhắc dùng chung một thẻ cho nhiều câu).
  const [hintFor, setHintFor] = useState<string | null>(null)
  const hints = useMemo(() => splitHints(item.hints), [item.hints])
  const canHint = hints.length > 0 && !hidePrompt
  const showHints = canHint && hintFor === item.id
  const hintsId = `cc-hints-${item.id}`
  // Đang đọc lượt thứ mấy: "2/3" khi biết trước số lần, "lần 4" khi đang lặp
  const roundLabel = dictState.total
    ? `${dictState.round}/${dictState.total}`
    : `lần ${dictState.round}`

  return (
    <article id={`cc-${item.id}`} className={`cc-sent${statusClass}`}>
      <div className="cc-sent-vi">
        <span className="cc-sent-i">{index}</span>
        <span className={hidePrompt ? 'cc-sent-txt is-hidden' : 'cc-sent-txt'}>
          {hidePrompt ? 'Nghe máy đọc rồi gõ lại câu tiếng Anh…' : item.vi}
        </span>
        {dict && (
          <span className="cc-listen">
            <button
              type="button"
              className={dictState.playing ? 'cc-btn cc-btn-sm is-playing' : 'cc-btn cc-btn-sm'}
              title={
                dictState.playing
                  ? 'Dừng đọc'
                  : repeat === 'loop'
                    ? 'Đọc lặp lại tới khi bạn gõ đúng'
                    : `Đọc ${repeat} lần ở tốc độ ${rateLabel(rate)}`
              }
              onClick={() =>
                dictState.playing
                  ? stopDictation()
                  : playDictation(item.id, item.en, {
                      rate,
                      repeat,
                      onState: setDictState,
                    })
              }
            >
              {dictState.playing ? (
                <>
                  <Icon name="stop" /> Dừng
                  <span className="cc-listen-round">{roundLabel}</span>
                </>
              ) : (
                <>
                  <Icon name="speak" /> Nghe
                </>
              )}
            </button>
            <button
              type="button"
              className="cc-btn cc-btn-sm"
              title="Nghe lại thật chậm 1 lần (không đổi tốc độ đã chọn)"
              onClick={() =>
                playDictation(item.id, item.en, { rate: 0.5, repeat: 1, onState: setDictState })
              }
            >
              <Icon name="clock" /> Chậm
            </button>
          </span>
        )}
        {item.level && <span className="cc-badge">{item.level}</span>}
      </div>

      {showHints && (
        <ul className="cc-hints" id={hintsId} aria-label="Gợi ý cụm khó">
          {hints.map((h) => (
            <li key={h.en} className="cc-hint">
              {h.vi && <>{h.vi} → </>}
              <b>{h.en}</b>
            </li>
          ))}
        </ul>
      )}

      <div className="cc-input-wrap">
        {showOverlay && wrongSegs && (
          <div className="cc-backdrop" ref={backdropRef} aria-hidden="true">
            {wrongSegs.map((s, i) =>
              s.wrong ? (
                <mark className="cc-wrong" key={i}>
                  {s.text}
                </mark>
              ) : (
                <span key={i}>{s.text}</span>
              ),
            )}
            {'\n'}
          </div>
        )}
        <textarea
          ref={taRef}
          className={`cc-answer${showOverlay ? ' has-overlay' : ''}`}
          placeholder={
            dict
              ? 'Gõ lại câu bạn nghe được… (Enter để kiểm tra)'
              : 'Nhập câu tiếng Anh của bạn… (Enter để kiểm tra)'
          }
          spellCheck={false}
          autoComplete="off"
          autoCorrect="off"
          autoCapitalize="none"
          inputMode="text"
          // Chặn gợi ý mật khẩu / tự điền của các trình quản lý mật khẩu và Grammarly
          data-lpignore="true"
          data-1p-ignore="true"
          data-bwignore="true"
          data-dashlane-ignore="true"
          data-gramm="false"
          data-gramm_editor="false"
          data-enable-grammarly="false"
          data-form-type="other"
          name="cc-translation"
          rows={2}
          value={value}
          onChange={(e) => {
            const el = e.currentTarget
            const raw = el.value
            const rawCaret = el.selectionStart
            // Đang soạn dở bằng bộ gõ -> nhận nguyên chuỗi thô, lọc sau khi chốt
            const isComposing =
              composing.current || Boolean((e.nativeEvent as InputEvent).isComposing)
            if (isComposing) {
              onChange(item.id, raw)
              return
            }
            const nextValue = sanitizeEnglishInput(raw)
            // Bộ lọc có thể thêm/bớt ký tự ("…" -> "...", dán chữ có dấu, emoji
            // bị bỏ) nên con trỏ phải bám ĐÚNG phần chữ đứng trước nó: lọc riêng
            // đoạn trước con trỏ rồi lấy độ dài, thay vì giữ nguyên số đếm cũ.
            const nextCaret = sanitizeEnglishInput(raw.slice(0, rawCaret)).length
            writeBack(el, nextValue, nextCaret)
            onChange(item.id, nextValue)
            onTyped(value, nextValue, nextCaret)
          }}
          onCompositionStart={() => {
            composing.current = true
          }}
          onCompositionEnd={(e) => {
            composing.current = false
            const el = e.currentTarget
            const raw = el.value
            const nextValue = sanitizeEnglishInput(raw)
            const nextCaret = sanitizeEnglishInput(raw.slice(0, el.selectionStart)).length
            writeBack(el, nextValue, nextCaret)
            onChange(item.id, nextValue)
            onTyped(value, nextValue, nextCaret)
          }}
          onKeyDown={onKeyDown}
          onScroll={syncScroll}
          onFocus={(e) => {
            // Chuyển sang gõ câu khác -> câu đang được đọc (kể cả đang lặp) dừng
            stopDictationExcept(item.id)
            // Bật "Đọc từng từ" -> nạp sẵn giọng đọc để từ đầu tiên cũng ra tiếng ngay
            if (isDesktop && localStorage.getItem('sc_wordspeak') === '1') warmUpSpeech()
            // Chế độ thu gọn khi gõ là cho bàn phím ảo trên trang chính — cửa sổ
            // nổi mà bật thì trang chính phía sau bị cất mất tiêu đề/điều hướng.
            if (floating) return
            setTypingMode(true)
            settleFocusedAnswer(e.currentTarget)
          }}
          onBlur={() => {
            if (!floating) setTypingMode(false)
          }}
        />
      </div>

      <div className="cc-sent-actions">
        <button
          type="button"
          className="cc-btn cc-btn-primary cc-btn-sm"
          onClick={() => onCheck(item.id, true)}
        >
          <Icon name="check" /> Kiểm tra
        </button>
        {canHint && (
          <button
            type="button"
            className="cc-btn cc-btn-sm"
            aria-expanded={showHints}
            aria-controls={showHints ? hintsId : undefined}
            onClick={() => setHintFor(showHints ? null : item.id)}
          >
            <Icon name="bulb" /> {showHints ? 'Ẩn gợi ý' : 'Gợi ý'}
          </button>
        )}
        <button type="button" className="cc-btn cc-btn-sm" onClick={() => onReveal(item.id)}>
          <Icon name="eye" /> Xem đáp án
        </button>
      </div>

      {revealed && !result && (
        <div className="cc-result">
          <span className="cc-note cc-reveal">
            Đáp án: <strong>{item.en}</strong>
          </span>
        </div>
      )}

      {result && <ResultRow item={item} result={result} revealed={revealed} rate={rate} />}
    </article>
  )
})

// ---------- Hàng kết quả sau khi chấm (mockup .sent-result) ----------
// Chỉ gợi ý MỘT từ kế tiếp — người học tự nghĩ ra phần còn lại.
// Cả câu chỉ hiện khi người dùng chủ động bấm "Xem đáp án".
function ResultRow({
  item,
  result,
  revealed,
  rate = 1,
}: {
  item: SentenceItem
  result: GradeResult
  revealed: boolean
  rate?: number
}) {
  const hint = result.nextWord
  return (
    <div className="cc-result">
      <span className={STATUS_BADGE[result.status]}>
        {result.status === 'correct' && <Icon name="check" />}
        {STATUS_TEXT[result.status]} · {Math.round(result.score * 100)}%
      </span>

      {result.status === 'correct' && ttsSupported && (
        <button
          type="button"
          className="cc-ibtn cc-speak"
          title="Nghe lại câu"
          aria-label="Nghe lại câu"
          onClick={() => speak(result.bestAnswer, rate)}
        >
          <Icon name="speak" />
        </button>
      )}

      {result.status !== 'correct' && (
        <span className="cc-note cc-next-word">
          <span className="cc-note-key">Gợi ý:</span>{' '}
          {!hint ? (
            'câu của bạn đủ ý nhưng đang thừa từ — hãy bỏ bớt.'
          ) : hint.okCount > 0 ? (
            <>
              đúng {hint.okCount} từ đầu · từ tiếp theo là <strong>{hint.word}</strong>
            </>
          ) : (
            <>
              câu bắt đầu bằng <strong>{hint.word}</strong>
            </>
          )}
        </span>
      )}

      {revealed && (
        <span className="cc-note cc-reveal">
          Đáp án: <strong>{item.en}</strong>
        </span>
      )}

      {result.spell.length > 0 && (
        <span className="cc-note">
          <span className="cc-note-key">Chính tả:</span>{' '}
          {result.spell.map((s, i) => (
            <span key={s.word}>
              {i > 0 && ', '}
              <b>{s.word}</b>
              {s.suggestions.length > 0 && <em> → {s.suggestions.join(', ')}</em>}
            </span>
          ))}
        </span>
      )}

      {result.grammar.length > 0 && (
        <span className="cc-note">
          <span className="cc-note-key">Ngữ pháp:</span>{' '}
          {result.grammar.map((g, i) => (
            <span key={i} title={g.message}>
              {i > 0 && ', '}
              <b>{g.errorText || '⚠'}</b>
              {g.replacements.length > 0 && <em> → {g.replacements[0]}</em>}
            </span>
          ))}
        </span>
      )}
    </div>
  )
}

// ================= CHẾ ĐỘ QUẢN LÝ =================
const EMPTY_FORM: SentenceInput = {
  vi: '',
  en: '',
  altAnswers: [],
  hints: [],
  level: undefined,
  topic: '',
}

function ManageView({ folder }: { folder: Folder }) {
  const [items, setItems] = useState<StoredSentence[]>([])
  const [editingId, setEditingId] = useState<string | 'new' | null>(null)
  const [selected, setSelected] = useState<Set<string>>(new Set())
  const [loading, setLoading] = useState(true)
  const [error, setError] = useState<string | null>(null)
  const fileRef = useRef<HTMLInputElement>(null)
  const [importing, setImporting] = useState(false)
  const [progress, setProgress] = useState({ done: 0, total: 0 })
  const [importMsg, setImportMsg] = useState<string | null>(null)

  const load = async () => {
    setLoading(true)
    setError(null)
    try {
      setItems(await listSentences(folder.id))
    } catch (e) {
      setError(errMsg(e))
    } finally {
      setLoading(false)
    }
  }
  useEffect(() => {
    load()
    setEditingId(null)
    setSelected(new Set())
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [folder.id])

  const afterMutate = async () => {
    await load()
    setEditingId(null)
    setSelected(new Set())
  }

  // ----- Chọn nhiều / chọn tất cả -----
  const allSelected = items.length > 0 && selected.size === items.length
  const toggleOne = (id: string) =>
    setSelected((prev) => {
      const next = new Set(prev)
      next.has(id) ? next.delete(id) : next.add(id)
      return next
    })
  const toggleAll = () =>
    setSelected((prev) => (prev.size === items.length ? new Set() : new Set(items.map((s) => s.id))))
  const deleteSelected = async () => {
    if (selected.size === 0) return
    if (!confirm(`Xóa ${selected.size} câu đã chọn?`)) return
    try {
      for (const id of selected) await deleteSentence(id)
      await afterMutate()
    } catch (e) {
      alert('Xóa thất bại: ' + errMsg(e))
    }
  }

  const save = async (data: SentenceInput, id?: string) => {
    if (!data.vi.trim() || !data.en.trim()) {
      alert('Cần nhập cả câu tiếng Việt và đáp án tiếng Anh.')
      return
    }
    try {
      if (id) await updateSentence(id, data)
      else await createSentence(folder.id, data)
      await afterMutate()
    } catch (e) {
      alert('Lưu câu thất bại: ' + errMsg(e))
    }
  }

  const remove = async (s: StoredSentence) => {
    if (!confirm(`Xóa câu:\n"${s.vi}"?`)) return
    try {
      await deleteSentence(s.id)
      await afterMutate()
    } catch (e) {
      alert('Xóa thất bại: ' + errMsg(e))
    }
  }

  // Import Excel: bắt buộc cột tiếng Việt; các cột khác nếu có thì lấy,
  // thiếu đáp án tiếng Anh thì tự dịch VI→EN.
  const onPickFile = async (e: ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0]
    e.target.value = '' // cho phép chọn lại cùng file
    if (!file) return

    setImportMsg(null)
    let result
    try {
      const buf = await file.arrayBuffer()
      result = parseRowsFromExcel(buf)
    } catch {
      setImportMsg('❌ Không đọc được file. Hãy dùng file .xlsx / .xls / .csv hợp lệ.')
      return
    }

    const parsed = result.rows
    if (parsed.length === 0) {
      setImportMsg(`Không tìm thấy câu nào (đã đọc ${result.usedColumn}).`)
      return
    }

    // Số câu thiếu đáp án tiếng Anh -> cần tự dịch
    const needTranslate = parsed.filter((r) => !r.en?.trim()).length
    const extra = result.extraCols.length ? `\nCột phụ đọc được: ${result.extraCols.join(', ')}.` : ''
    if (
      !confirm(
        `Tìm thấy ${parsed.length} câu ở ${result.usedColumn}.${extra}\n` +
          (needTranslate > 0
            ? `${needTranslate} câu chưa có đáp án tiếng Anh sẽ được tự dịch (cần internet).\n`
            : '') +
          `Thêm vào "${folder.name}"? Tiếp tục?`,
      )
    )
      return

    setImporting(true)
    setProgress({ done: 0, total: parsed.length })
    const rows: SentenceInput[] = []
    let translated = 0
    for (let i = 0; i < parsed.length; i++) {
      const r = parsed[i]
      let en = r.en?.trim() ?? ''
      if (!en) {
        try {
          en = (await translateToEnglish(r.vi)) ?? ''
        } catch {
          en = ''
        }
        if (en) translated += 1
      }
      rows.push({
        vi: r.vi,
        en,
        altAnswers: r.altAnswers ?? [],
        hints: r.hints ?? [],
        level: (r.level as CefrLevel | undefined) || undefined,
        topic: r.topic,
      })
      setProgress({ done: i + 1, total: parsed.length })
    }
    try {
      const added = await createSentences(folder.id, rows)
      const missing = rows.filter((r) => !r.en.trim()).length
      setImportMsg(
        `✅ Đã thêm ${added} câu` +
          (needTranslate > 0 ? ` · tự dịch ${translated}/${needTranslate} câu thiếu đáp án` : '') +
          (missing > 0 ? ` · còn ${missing} câu chưa có đáp án (hãy sửa thủ công).` : '.'),
      )
      await afterMutate()
    } catch (err) {
      setImportMsg('❌ Lưu lên đám mây thất bại: ' + errMsg(err))
    } finally {
      setImporting(false)
    }
  }

  return (
    <div>
      <input
        ref={fileRef}
        type="file"
        accept=".xlsx,.xls,.csv"
        style={{ display: 'none' }}
        onChange={onPickFile}
      />

      <div className="cc-manage-head">
        <h2 className="cc-manage-title">
          Quản lý câu <span>· {items.length} câu</span>
        </h2>
        <div className="cc-manage-actions">
          <ExcelMenu
            disabled={importing}
            canExport={items.length > 0}
            onSample={() => downloadSampleExcel()}
            onImport={() => fileRef.current?.click()}
            onExport={() => exportFolderExcel(folder.name, items)}
          />
          {editingId !== 'new' && (
            <button
              className="cc-btn cc-btn-primary"
              onClick={() => setEditingId('new')}
              disabled={importing}
            >
              <Icon name="plus" /> Thêm câu
            </button>
          )}
        </div>
      </div>

      {importing && (
        <div className="cc-import">
          <span>
            Đang dịch &amp; nhập… {progress.done}/{progress.total}
          </span>
          <span className="cc-bar cc-bar-lg">
            <i style={{ width: `${progress.total ? (progress.done / progress.total) * 100 : 0}%` }} />
          </span>
        </div>
      )}
      {importMsg && !importing && <div className="cc-import-msg">{importMsg}</div>}

      {editingId === 'new' && (
        <SentenceForm
          key="new"
          initial={EMPTY_FORM}
          onSave={(d) => save(d)}
          onCancel={() => setEditingId(null)}
        />
      )}

      {loading ? (
        <p className="cc-loading">Đang tải câu…</p>
      ) : error ? (
        <div className="cc-empty">
          <Icon name="alert" />
          <b>Không tải được danh sách câu</b>
          <p>{error}</p>
        </div>
      ) : items.length === 0 && editingId !== 'new' ? (
        <div className="cc-empty">
          <Icon name="file" />
          <b>Chưa có câu nào</b>
          <p>Bấm “Thêm câu” để nhập tay, hoặc dùng menu Excel để nhập hàng loạt.</p>
        </div>
      ) : (
        <>
          {items.length > 0 && (
            <div className="cc-manage-toolbar">
              <label className="cc-check">
                <input type="checkbox" checked={allSelected} onChange={toggleAll} />
                Chọn tất cả
              </label>
              {selected.size > 0 && (
                <>
                  <span>{selected.size} đã chọn</span>
                  <button className="cc-btn cc-btn-sm cc-btn-danger" onClick={deleteSelected}>
                    <Icon name="trash" /> Xóa đã chọn ({selected.size})
                  </button>
                </>
              )}
            </div>
          )}

          <div className="cc-list">
            {items.map((s, i) =>
              editingId === s.id ? (
                <SentenceForm
                  key={s.id}
                  initial={toForm(s)}
                  onSave={(d) => save(d, s.id)}
                  onCancel={() => setEditingId(null)}
                />
              ) : (
                <div key={s.id} className={`cc-row${selected.has(s.id) ? ' is-selected' : ''}`}>
                  <label className="cc-check">
                    <input
                      type="checkbox"
                      checked={selected.has(s.id)}
                      onChange={() => toggleOne(s.id)}
                    />
                  </label>
                  <div className="cc-row-num">{i + 1}</div>
                  <div className="cc-row-body">
                    <div className="cc-row-vi">{s.vi}</div>
                    <div className="cc-row-en">{s.en || <em>(chưa có đáp án)</em>}</div>
                    {(s.level || s.topic || (s.altAnswers && s.altAnswers.length > 0)) && (
                      <div className="cc-row-meta">
                        {s.level && <span className="cc-badge">{s.level}</span>}
                        {s.topic && <span className="cc-badge">{s.topic}</span>}
                        {s.altAnswers && s.altAnswers.length > 0 && (
                          <span className="cc-badge">+{s.altAnswers.length} cách khác</span>
                        )}
                      </div>
                    )}
                  </div>
                  <div className="cc-row-side">
                    <button className="cc-ibtn" title="Sửa câu" onClick={() => setEditingId(s.id)}>
                      <Icon name="pencil" />
                    </button>
                    <button className="cc-ibtn danger" title="Xóa câu" onClick={() => remove(s)}>
                      <Icon name="trash" />
                    </button>
                  </div>
                </div>
              ),
            )}
          </div>
        </>
      )}
    </div>
  )
}

// ---------- Nút Excel dạng dropdown (Mẫu / Nhập / Xuất) ----------
function ExcelMenu({
  disabled,
  canExport,
  onSample,
  onImport,
  onExport,
}: {
  disabled: boolean
  canExport: boolean
  onSample: () => void
  onImport: () => void
  onExport: () => void
}) {
  const [open, setOpen] = useState(false)
  const ref = useRef<HTMLDivElement>(null)

  useEffect(() => {
    if (!open) return
    const onDown = (e: MouseEvent) => {
      if (ref.current && !ref.current.contains(e.target as Node)) setOpen(false)
    }
    document.addEventListener('mousedown', onDown)
    return () => document.removeEventListener('mousedown', onDown)
  }, [open])

  const pick = (fn: () => void) => {
    setOpen(false)
    fn()
  }

  return (
    <div className="cc-menu" ref={ref}>
      <button
        className="cc-btn"
        onClick={() => setOpen((o) => !o)}
        disabled={disabled}
        title="Thao tác Excel"
      >
        <Icon name="grid" /> Excel <Icon name="down" />
      </button>
      {open && (
        <div className="cc-menu-list">
          <button className="cc-menu-item" onClick={() => pick(onImport)}>
            <Icon name="save" /> Nhập từ Excel
          </button>
          <button className="cc-menu-item" onClick={() => pick(onExport)} disabled={!canExport}>
            <Icon name="down" /> Xuất ra Excel
          </button>
          <div className="cc-menu-sep" />
          <button className="cc-menu-item" onClick={() => pick(onSample)}>
            <Icon name="file" /> Tải file mẫu
          </button>
        </div>
      )}
    </div>
  )
}

function toForm(s: StoredSentence): SentenceInput {
  return {
    vi: s.vi,
    en: s.en,
    altAnswers: s.altAnswers ?? [],
    hints: s.hints ?? [],
    level: s.level,
    topic: s.topic ?? '',
  }
}

// ---------- Form thêm / sửa câu ----------
function SentenceForm({
  initial,
  onSave,
  onCancel,
}: {
  initial: SentenceInput
  onSave: (data: SentenceInput) => void
  onCancel: () => void
}) {
  const [vi, setVi] = useState(initial.vi)
  const [en, setEn] = useState(initial.en)
  const [alt, setAlt] = useState((initial.altAnswers ?? []).join('\n'))
  const [hints, setHints] = useState((initial.hints ?? []).join('\n'))
  const [level, setLevel] = useState<CefrLevel | ''>(initial.level ?? '')
  const [topic, setTopic] = useState(initial.topic ?? '')

  const submit = (e: FormEvent) => {
    e.preventDefault()
    onSave({
      vi,
      en,
      altAnswers: alt.split('\n'),
      hints: hints.split('\n'),
      level: level || undefined,
      topic,
    })
  }

  return (
    <form className="cc-form" onSubmit={submit}>
      <label className="cc-field">
        <span>Câu tiếng Việt *</span>
        <input
          className="cc-input"
          value={vi}
          onChange={(e) => setVi(e.target.value)}
          placeholder="VD: Cô ấy sống ở Hà Nội."
        />
      </label>
      <label className="cc-field">
        <span>Đáp án tiếng Anh *</span>
        <input
          className="cc-input"
          value={en}
          onChange={(e) => setEn(e.target.value)}
          placeholder="VD: She lives in Hanoi."
        />
      </label>
      <div className="cc-form-row">
        <label className="cc-field">
          <span>Đáp án khác (mỗi dòng 1 câu)</span>
          <textarea rows={2} value={alt} onChange={(e) => setAlt(e.target.value)} />
        </label>
        <label className="cc-field">
          <span>Gợi ý (mỗi dòng 1 ý)</span>
          <textarea rows={2} value={hints} onChange={(e) => setHints(e.target.value)} />
        </label>
      </div>
      <div className="cc-form-row">
        <label className="cc-field is-narrow">
          <span>Cấp độ</span>
          <select
            className="cc-select"
            value={level}
            onChange={(e) => setLevel(e.target.value as CefrLevel | '')}
          >
            <option value="">—</option>
            {LEVELS.map((l) => (
              <option key={l} value={l}>
                {l}
              </option>
            ))}
          </select>
        </label>
        <label className="cc-field">
          <span>Chủ đề</span>
          <input
            className="cc-input"
            value={topic}
            onChange={(e) => setTopic(e.target.value)}
            placeholder="VD: Du lịch"
          />
        </label>
      </div>
      <div className="cc-form-actions">
        <button type="button" className="cc-btn cc-btn-ghost" onClick={onCancel}>
          Hủy
        </button>
        <button type="submit" className="cc-btn cc-btn-primary">
          <Icon name="save" /> Lưu câu
        </button>
      </div>
    </form>
  )
}
