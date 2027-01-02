// Thành phần dùng chung của hai trang luyện viết: Luyện Task 1 và Luyện Task 2.
// Cùng bố cục: danh sách bài → trang làm bài (đề bên trái, một trang giấy trắng bên phải), tự lưu lên cloud.
// Trang giấy không có câu khung hay gợi ý nào: tài liệu tra cứu chỉ hiện khi bấm nút Tài liệu (nằm dưới đề), gợi ý
// của AI chỉ hiện khi bấm nút Trợ lý AI (cột bên phải, components/CoachAi.tsx).
// Class CSS nằm ở styles/mindmap.css (mt-*) và styles/task2coach.css (tc-*).
import { Fragment, useEffect, useLayoutEffect, useRef, useState, type CSSProperties, type KeyboardEvent, type PointerEvent, type ReactNode, type RefObject } from 'react'
import Icon from './Icon'
import EnglishTextarea from './EnglishTextarea'
import type { PageKey } from '../pages/pages'
import type { Tone } from '../data/task2Outlines'
import { CloudApi } from '../services/cloud/CloudApiClient'
import { errText } from '../services/cloud/cloudError'

// ------------------------------------------------------------------ Chữ
export const has = (s: string) => s.trim().length > 0
export const clip = (s: string, n: number) => (s.length > n ? `${s.slice(0, n - 1)}…` : s)
export const countWords = (s: string) => (s.trim() ? s.trim().split(/\s+/).length : 0)

// "Hôm nay · 10:49" · "Hôm qua · 21:12" · "5 ngày trước"
export function relTime(iso: string): string {
  const DAY = 86_400_000
  const d = new Date(iso)
  const midnight = new Date()
  midnight.setHours(0, 0, 0, 0)
  const diffDays = Math.floor((midnight.getTime() - d.getTime()) / DAY) + 1
  const hhmm = d.toLocaleTimeString('vi-VN', { hour: '2-digit', minute: '2-digit' })
  if (diffDays <= 0) return `Hôm nay · ${hhmm}`
  if (diffDays === 1) return `Hôm qua · ${hhmm}`
  if (diffDays < 30) return `${diffDays} ngày trước`
  return d.toLocaleDateString('vi-VN')
}

// ------------------------------------------------------------------ Tự lưu lên cloud
export type SaveState = 'saved' | 'dirty' | 'saving' | 'error'

/** Tự lưu trạng thái một bài: 800ms sau khi ngừng sửa, khi ẩn cửa sổ và khi rời trang.
 *  flush() lưu ngay bản mới nhất, trả false nếu lỗi. */
export function useAutosave<S, R>(st: S, persist: (s: S) => Promise<R>, onSaved: (row: R) => void) {
  const [save, setSave] = useState<SaveState>('saved')
  const [saveErr, setSaveErr] = useState('')
  const latest = useRef(st)
  latest.current = st
  const savedJson = useRef(JSON.stringify(st)) // bản đang nằm trên cloud
  const inFlight = useRef<Promise<boolean> | null>(null)
  // flush gọi lúc rời trang là bản của lần render đầu: luôn đọc hàm lưu mới nhất qua ref
  const io = useRef({ persist, onSaved })
  io.current = { persist, onSaved }

  /** Lưu bản mới nhất nếu khác bản trên cloud; có thay đổi trong lúc đang lưu thì lưu tiếp. */
  const flush = async (): Promise<boolean> => {
    while (inFlight.current) await inFlight.current
    const s = latest.current
    const json = JSON.stringify(s)
    if (json === savedJson.current) {
      setSave('saved')
      return true
    }
    setSave('saving')
    const run = io.current
      .persist(s)
      .then((row) => {
        savedJson.current = json
        io.current.onSaved(row)
        return true
      })
      .catch((e) => {
        setSaveErr(errText(e))
        return false
      })
      .finally(() => {
        inFlight.current = null
      })
    inFlight.current = run
    if (!(await run)) {
      setSave('error')
      return false
    }
    return flush()
  }

  useEffect(() => {
    if (JSON.stringify(st) === savedJson.current) return
    setSave((v) => (v === 'saving' ? v : 'dirty'))
    const t = window.setTimeout(() => void flush(), 800)
    return () => window.clearTimeout(t)
  }, [st])

  // Rời trang (đổi mục ở thanh bên) hoặc ẩn cửa sổ thì lưu ngay, không chờ hết hẹn giờ
  useEffect(() => {
    const onHide = () => {
      if (document.visibilityState === 'hidden') void flush()
    }
    document.addEventListener('visibilitychange', onHide)
    return () => {
      document.removeEventListener('visibilitychange', onHide)
      void flush()
    }
  }, [])

  return { save, saveErr, flush }
}

// ------------------------------------------------------------------ Khung trang làm bài
/** Một tab của khung Tài liệu. */
export interface DocTab {
  id: string
  label: string
  /** Mục đang xem trong tab; đổi mục thì tab cuộn về đầu. */
  view: string
  body: ReactNode
}

const SPLIT_KEY = 'coach_split'
const SPLIT = { min: 26, max: 60, base: 40 } // bề rộng cột đề, % của khung
const clampSplit = (n: number) => Math.min(SPLIT.max, Math.max(SPLIT.min, n))
function loadSplit(): number {
  try {
    const n = Number(localStorage.getItem(SPLIT_KEY))
    if (n) return clampSplit(n)
  } catch {
    /* bộ nhớ trình duyệt bị chặn — dùng bề rộng mặc định */
  }
  return SPLIT.base
}

/** Trang làm một bài: hàng trên (về danh sách · trạng thái lưu · nút Tài liệu), dưới là cột đề | vách kéo | giấy viết.
 *  Tài liệu mở ở nửa dưới cột đề nên đề vẫn còn đó và trang giấy không đổi kích thước. */
export function CoachDesk({
  onBack,
  leaving,
  save,
  saveErr,
  onRetry,
  brief,
  docs,
  docsAsk,
  aside,
  children,
}: {
  onBack: () => void
  leaving: boolean
  save: SaveState
  saveErr: string
  onRetry: () => void
  brief: ReactNode
  docs: DocTab[]
  /** Mở khung Tài liệu ở một tab từ chỗ khác trong trang; mỗi lần xin là một đối tượng mới. */
  docsAsk?: { tab: string } | null
  /** Cột Trợ lý AI bên phải trang giấy. Không có = không hiện nút. */
  aside?: { open: boolean; onToggle: () => void; body: ReactNode }
  children: ReactNode
}) {
  const [docsOpen, setDocsOpen] = useState(false) // mỗi lần vào bài đều đóng, không nhớ
  const [tabId, setTabId] = useState(docs[0].id)
  const [split, setSplit] = useState(loadSplit)
  const desk = useRef<HTMLDivElement>(null)
  const docsBtn = useRef<HTMLButtonElement>(null)
  const docsBody = useRef<HTMLDivElement>(null)

  useEffect(() => {
    try {
      localStorage.setItem(SPLIT_KEY, String(split))
    } catch {
      /* không nhớ được thì thôi */
    }
  }, [split])

  // Mở tài liệu hoặc sang mục khác: đưa con trỏ vào khung tài liệu để cuộn / đọc tiếp bằng bàn phím.
  // Chỉ đổi tab thì con trỏ ở lại nút tab.
  const views = docs.map((d) => d.view).join('|')
  useEffect(() => {
    if (docsOpen) docsBody.current?.focus({ preventScroll: true })
  }, [docsOpen, views])

  useEffect(() => {
    if (!docsAsk) return
    setTabId(docsAsk.tab)
    setDocsOpen(true)
  }, [docsAsk])

  const closeDocs = () => {
    setDocsOpen(false)
    docsBtn.current?.focus()
  }

  const onDrag = (e: PointerEvent<HTMLDivElement>) => {
    const box = desk.current?.getBoundingClientRect()
    if (!box?.width || !e.currentTarget.hasPointerCapture(e.pointerId)) return
    setSplit(clampSplit(Math.round(((e.clientX - box.left) / box.width) * 1000) / 10))
  }
  const onSplitKey = (e: KeyboardEvent) => {
    const to = { ArrowLeft: split - 2, ArrowRight: split + 2, Home: SPLIT.min, End: SPLIT.max }[e.key]
    if (to === undefined) return
    e.preventDefault()
    setSplit(clampSplit(to))
  }

  return (
    <div className="page mt-page tc-page tc-editor">
      <div className="tc-top">
        <button type="button" className="mt-link" onClick={onBack} disabled={leaving}>
          <Icon name="left" />
          Danh sách bài
        </button>
        <div className="tc-topend">
          {save === 'error' ? (
            <span className="tc-save is-error" role="alert">
              <Icon name="alert" />
              Chưa lưu được: {saveErr}
              <button type="button" className="mt-mini" onClick={onRetry}>
                Thử lại
              </button>
            </span>
          ) : (
            <span className={save === 'saved' ? 'tc-save is-saved' : 'tc-save'} role="status">
              {save === 'saved' ? <Icon name="cloud" /> : <span className="tc-dot" aria-hidden="true" />}
              {save === 'saved' ? 'Đã lưu' : 'Đang lưu…'}
            </span>
          )}
          <button
            ref={docsBtn}
            type="button"
            className={docsOpen ? 'mt-btn is-on' : 'mt-btn'}
            aria-expanded={docsOpen}
            aria-controls="tc-docs"
            onClick={() => setDocsOpen((v) => !v)}
          >
            <Icon name="book" />
            Tài liệu
          </button>
          {aside && (
            <button type="button" className={aside.open ? 'mt-btn is-on' : 'mt-btn'} aria-expanded={aside.open} aria-controls="tc-ai" onClick={aside.onToggle}>
              <Icon name="sparkle" />
              Trợ lý AI
            </button>
          )}
        </div>
      </div>

      <div className={aside?.open ? 'tc-work has-ai' : 'tc-work'}>
        <div className="tc-desk" ref={desk} style={{ '--tc-left': `${split}%` } as CSSProperties}>
          <div className={docsOpen ? 'tc-left has-docs' : 'tc-left'}>
            <section className="tc-brief" aria-labelledby="tc-brief-h">
              <h2 id="tc-brief-h">Đề bài</h2>
              {brief}
            </section>
            {docsOpen && (
              <section
                id="tc-docs"
                className="tc-docs"
                aria-labelledby="tc-docs-h"
                onKeyDown={(e) => {
                  if (e.key === 'Escape') closeDocs()
                }}
              >
                <header>
                  <h2 id="tc-docs-h" className="mt-sr">
                    Tài liệu
                  </h2>
                  <div className="tc-doctabs" role="group" aria-label="Loại tài liệu">
                    {docs.map((d) => (
                      <button type="button" key={d.id} aria-pressed={d.id === tabId} onClick={() => setTabId(d.id)}>
                        {d.label}
                      </button>
                    ))}
                  </div>
                  <button type="button" className="mt-mini" onClick={closeDocs}>
                    <Icon name="x" />
                    Đóng
                  </button>
                </header>
                {/* Tab kia chỉ ẩn đi, quay lại vẫn đúng chỗ đang đọc */}
                {docs.map((d) => (
                  <div key={`${d.id}:${d.view}`} ref={d.id === tabId ? docsBody : undefined} className="tc-docsbody" tabIndex={-1} hidden={d.id !== tabId}>
                    {d.body}
                  </div>
                ))}
              </section>
            )}
          </div>
          <div
            className="tc-split"
            role="separator"
            aria-orientation="vertical"
            aria-label="Độ rộng cột đề bài"
            aria-valuemin={SPLIT.min}
            aria-valuemax={SPLIT.max}
            aria-valuenow={Math.round(split)}
            tabIndex={0}
            title="Kéo để đổi độ rộng, nhấp đúp để về mặc định"
            onPointerDown={(e) => e.currentTarget.setPointerCapture(e.pointerId)}
            onPointerMove={onDrag}
            onKeyDown={onSplitKey}
            onDoubleClick={() => setSplit(SPLIT.base)}
          />
          {children}
        </div>
        {aside?.open && aside.body}
      </div>
    </div>
  )
}

/** Trang giấy trắng để viết cả bài: không câu khung, không gạch lỗi, chỉ có số từ ở chân trang.
 *  Chỉ nhận tiếng Anh, kể cả khi bộ gõ tiếng Việt đang bật. */
export function Paper({
  task,
  prompt,
  value,
  min,
  sheetRef,
  onChange,
  onNavigate,
}: {
  task: 1 | 2
  prompt: string
  value: string
  min: number
  /** Ô viết, để Trợ lý AI chèn chữ vào đúng chỗ con trỏ. */
  sheetRef: RefObject<HTMLTextAreaElement>
  onChange: (v: string) => void
  onNavigate?: (p: PageKey) => void
}) {
  const [copied, setCopied] = useState(false)
  const [busy, setBusy] = useState(false)
  const [err, setErr] = useState('')
  const [viWarn, setViWarn] = useState<'none' | 'show' | 'hidden'>('none') // đã ẩn thì thôi báo tới khi mở lại bài
  const empty = !has(value)

  // Con trỏ bắt đầu ở cuối bài: viết tiếp, hay chèn gợi ý khi chưa bấm vào giấy, đều nối vào cuối
  useEffect(() => {
    const el = sheetRef.current
    el?.setSelectionRange(el.value.length, el.value.length)
  }, [sheetRef])

  const copy = async () => {
    try {
      await navigator.clipboard.writeText(value)
    } catch {
      const ta = document.createElement('textarea')
      ta.value = value
      document.body.appendChild(ta)
      ta.select()
      document.execCommand('copy')
      ta.remove()
    }
    setCopied(true)
    window.setTimeout(() => setCopied(false), 1400)
  }

  /** Tạo một bản sao của bài ở trang Viết (có kiểm tra chính tả, ngữ pháp) rồi mở trang đó. */
  const toWriting = async () => {
    if (busy) return
    setBusy(true)
    setErr('')
    try {
      const head = prompt.trim().replace(/\s+/g, ' ')
      await CloudApi.createWriting(head ? `Task ${task} – ${clip(head, 60)}` : `Bài Task ${task}`, value, countWords(value), `IELTS Task ${task}`)
      onNavigate?.('writing')
    } catch (e) {
      setErr(`Không chép được sang trang Viết: ${errText(e)}. Bài vẫn còn ở đây.`)
    } finally {
      setBusy(false)
    }
  }

  return (
    <section className="tc-paper" aria-label="Bài viết">
      <EnglishTextarea
        inputRef={sheetRef}
        className="tc-sheet"
        lang="en"
        value={value}
        onChange={onChange}
        onBlocked={() => setViWarn((v) => (v === 'none' ? 'show' : v))}
        placeholder="Viết bài ở đây…"
        aria-label="Nội dung bài viết"
        spellCheck={false}
        autoComplete="off"
        autoCorrect="off"
        autoCapitalize="off"
        data-lpignore="true"
      />
      {viWarn === 'show' && (
        <p className="mt-warn" role="status">
          <Icon name="alert" />
          <span>Ô này chỉ nhận tiếng Anh. Bộ gõ tiếng Việt đang bật nên có thể mất chữ (“too” còn “to”), hãy chuyển bộ gõ sang tiếng Anh.</span>
          <button type="button" className="mt-mini" onClick={() => setViWarn('hidden')}>
            Ẩn
          </button>
        </p>
      )}
      {err && (
        <p className="mt-warn" role="alert">
          <Icon name="alert" />
          {err}
        </p>
      )}
      <footer className="tc-paperfoot">
        <WordBar words={countWords(value)} min={min} />
        <button type="button" className="mt-mini" onClick={() => void toWriting()} disabled={busy || empty} title="Tạo một bản sao ở trang Viết để kiểm tra chính tả, ngữ pháp">
          <Icon name="pen" />
          {busy ? 'Đang chép…' : 'Chép sang trang Viết'}
        </button>
        <button type="button" className="mt-mini" onClick={() => void copy()} disabled={empty}>
          <Icon name={copied ? 'check' : 'copy'} />
          {copied ? 'Đã chép' : 'Chép bài'}
        </button>
      </footer>
    </section>
  )
}

/** Chọn dạng đề; đã chọn thì có nút so với dạng app đoán. */
export function TypeSelect({
  value,
  options,
  onChange,
  canCompare,
  compared,
  onCompare,
  children,
}: {
  value: string
  options: { id: string; label: string }[]
  onChange: (id: string) => void
  canCompare: boolean
  compared: boolean
  onCompare: () => void
  /** Kết quả so với app. */
  children?: ReactNode
}) {
  return (
    <div className="tc-typebox">
      <label htmlFor="tc-type">Dạng đề</label>
      <div className="tc-typerow">
        <span className="tc-select">
          <select id="tc-type" value={value} onChange={(e) => onChange(e.target.value)}>
            <option value="">Chưa chọn</option>
            {options.map((o) => (
              <option key={o.id} value={o.id}>
                {o.label}
              </option>
            ))}
          </select>
          <Icon name="down" />
        </span>
        {canCompare && (
          <button type="button" className="mt-btn" onClick={onCompare} disabled={compared}>
            <Icon name="eye" />
            So với app
          </button>
        )}
      </div>
      {children}
    </div>
  )
}

// ------------------------------------------------------------------ Thành phần nhỏ
/** Ô nhập tự giãn theo nội dung. */
export function Field({
  id,
  value,
  onChange,
  placeholder,
  rows = 2,
  lang,
  className = 'tc-input',
  ariaLabel,
}: {
  id: string
  value: string
  onChange: (v: string) => void
  placeholder?: string
  rows?: number
  lang?: string
  className?: string
  ariaLabel?: string
}) {
  const ref = useRef<HTMLTextAreaElement>(null)
  const fit = () => {
    const el = ref.current
    if (!el) return
    el.style.height = 'auto'
    el.style.height = `${el.scrollHeight + 2}px`
  }
  useLayoutEffect(fit, [value, placeholder])
  // Kéo vách hoặc đổi cỡ cửa sổ làm chữ xuống dòng khác đi: tính lại chiều cao
  useEffect(() => {
    const el = ref.current
    if (!el) return
    let width = el.clientWidth
    let frame = 0
    const ro = new ResizeObserver(() => {
      if (el.clientWidth === width) return
      width = el.clientWidth
      // Đổi chiều cao ngay trong lượt báo này thì trình duyệt báo lỗi lặp: để sang khung hình sau
      cancelAnimationFrame(frame)
      frame = requestAnimationFrame(fit)
    })
    ro.observe(el)
    return () => {
      cancelAnimationFrame(frame)
      ro.disconnect()
    }
  }, [])
  return (
    <textarea
      ref={ref}
      id={id}
      className={className}
      rows={rows}
      lang={lang}
      value={value}
      placeholder={placeholder}
      aria-label={ariaLabel}
      onChange={(e) => onChange(e.target.value)}
    />
  )
}

/** Số từ so với mức tối thiểu của đề. */
export function WordBar({ words, min }: { words: number; min: number }) {
  return (
    <span className={words >= min ? 'tc-words is-full' : 'tc-words'} title={`Đề yêu cầu ít nhất ${min} từ`}>
      <span className="tc-bar" aria-hidden="true">
        <i style={{ width: `${Math.min(100, (words / min) * 100)}%` }} />
      </span>
      <b>
        {words}/{min} từ
      </b>
    </span>
  )
}

/** Hai chấm màu = hai tuyến thân bài của outline. */
export function ToneDots({ tones }: { tones?: [Tone, Tone] }) {
  if (!tones) return null
  return (
    <span className="tc-dots" aria-hidden="true">
      <i className={`t-${tones[0]}`} />
      <i className={`t-${tones[1]}`} />
    </span>
  )
}

/** Bảng chép từ tài liệu: ô có **đậm**, '\n' là xuống dòng (dòng sau nhỏ, nhạt hơn). mark = hàng đang áp dụng. */
export function RichTable({ head, rows, mark }: { head?: string[]; rows: string[][]; mark?: number }) {
  return (
    <div className="tc-tablewrap">
      <table className="tc-table">
        {head && (
          <thead>
            <tr>
              {head.map((h, i) => (
                <th key={i}>{h}</th>
              ))}
            </tr>
          </thead>
        )}
        <tbody>
          {rows.map((r, i) => (
            <tr key={i} className={i === mark ? 'is-mark' : undefined}>
              {r.map((c, j) => (
                <td key={j}>
                  {c.split('\n').map((ln, k) => (
                    <Rich key={k} className={k > 0 ? 'tc-cellline is-more' : 'tc-cellline'} text={ln} />
                  ))}
                </td>
              ))}
            </tr>
          ))}
        </tbody>
      </table>
    </div>
  )
}

/** Chữ có đánh dấu **…** của tài liệu → phần in đậm. */
export function Rich({ text, className, lang }: { text: string; className?: string; lang?: string }) {
  return (
    <span className={className} lang={lang}>
      {text.split('**').map((p, i) => (i % 2 ? <b key={i}>{p}</b> : <Fragment key={i}>{p}</Fragment>))}
    </span>
  )
}
