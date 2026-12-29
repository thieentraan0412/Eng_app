import { Fragment, useId, useRef, useState, type ReactNode } from 'react'
import VocabCards, { type SaveProps } from './VocabCards'
import { listNos } from '../../services/chatPractice'
import { exampleVi } from '../../services/practiceLibrary'
import { patternForm } from '../../data/patternForms'
import type { PracticeResult, PracticeReview, PracticeTask } from '../../services/cloud/chatCloud'

export const tone = (r: PracticeResult) => (r.passed ? 'is-ok' : r.score >= 5 ? 'is-warn' : 'is-bad')
export const verdict = (r: PracticeResult) => (r.passed ? 'Đạt' : r.score >= 5 ? 'Gần đạt' : 'Chưa đạt')

interface Piece {
  text: string
  changed: boolean
}

/** So từng từ hai cụm: từ nào chỉ có ở một bên thì đánh dấu, để tô đúng chỗ đã sửa */
function diffWords(from: string, to: string): { from: Piece[]; to: Piece[] } {
  const a = from.split(/\s+/).filter(Boolean)
  const b = to.split(/\s+/).filter(Boolean)
  // same[i][j] = số từ chung nhiều nhất của a[i..] và b[j..]
  const same = Array.from({ length: a.length + 1 }, () => new Array<number>(b.length + 1).fill(0))
  for (let i = a.length - 1; i >= 0; i--)
    for (let j = b.length - 1; j >= 0; j--)
      same[i][j] = a[i] === b[j] ? same[i + 1][j + 1] + 1 : Math.max(same[i + 1][j], same[i][j + 1])
  const out = { from: [] as Piece[], to: [] as Piece[] }
  const push = (side: Piece[], word: string, changed: boolean) => {
    const last = side.at(-1)
    if (last?.changed === changed) last.text += ` ${word}` // từ liền nhau thì tô liền một dải
    else side.push({ text: word, changed })
  }
  let i = 0
  let j = 0
  while (i < a.length || j < b.length) {
    if (i < a.length && j < b.length && a[i] === b[j]) {
      push(out.from, a[i++], false)
      push(out.to, b[j++], false)
    } else if (j >= b.length || (i < a.length && same[i + 1][j] >= same[i][j + 1])) push(out.from, a[i++], true)
    else push(out.to, b[j++], true)
  }
  return out
}

// Đổi cả cụm thì tô đậm luôn khung ngoài, khỏi lồng hai khung
const allChanged = (list: Piece[]) => (list.length === 1 && list[0].changed ? 'is-all' : undefined)
const pieces = (list: Piece[]) =>
  list.map((p, i) => (
    <Fragment key={i}>
      {i > 0 && ' '}
      {p.changed && list.length > 1 ? <b>{p.text}</b> : p.text}
    </Fragment>
  ))

/** Một lỗi: cụm sai → cụm đúng, lời giải thích ở dòng dưới */
export function FixItem({ from, to, why }: { from: string; to: string; why: string }) {
  const diff = diffWords(from, to)
  return (
    <li>
      <div>
        {from ? (
          <del lang="en" className={allChanged(diff.from)}>
            {pieces(diff.from)}
          </del>
        ) : (
          <i>Viết thiếu</i>
        )}
        <span aria-hidden="true"> → </span>
        <span className="chat-sr">sửa thành</span>
        {to ? (
          <ins lang="en" className={allChanged(diff.to)}>
            {pieces(diff.to)}
          </ins>
        ) : (
          <i>Bỏ đi</i>
        )}
      </div>
      <p>{why}</p>
    </li>
  )
}

/** Cụm đáng chú ý trong câu (điểm tốt, chỗ được nâng cấp) kèm lý do */
export function NoteList({ notes, className }: { notes: { text: string; why: string }[]; className: string }) {
  return (
    <ul className={`chat-marks ${className}`}>
      {notes.map((n, i) => (
        <li key={i}>
          <div>
            <mark lang="en">{n.text}</mark>
          </div>
          <p>{n.why}</p>
        </li>
      ))}
    </ul>
  )
}

/** Phân tích một câu đã chấm. Đủ rộng: các bản của câu xếp chồng bên trái để so với nhau, nhận xét bên phải */
export function GradedSentence({ result: r }: { result: PracticeResult }) {
  return (
    <div className="chat-grade">
      <div>
        <h4>Câu của bạn</h4>
        <blockquote lang="en">{r.answer}</blockquote>
      </div>
      {r.fixes.length + r.good.length > 0 && (
        <div className="chat-grade-notes">
          {r.fixes.length > 0 && (
            <>
              <h4>Điểm cần sửa</h4>
              <ul className="chat-marks">
                {r.fixes.map((f, i) => (
                  <FixItem key={i} {...f} />
                ))}
              </ul>
            </>
          )}
          {r.good.length > 0 && (
            <>
              <h4>Điểm tốt</h4>
              <NoteList notes={r.good} className="is-good" />
            </>
          )}
        </div>
      )}
      {r.corrected && (
        <div>
          <h4>Câu hoàn chỉnh</h4>
          <blockquote lang="en">{r.corrected}</blockquote>
        </div>
      )}
      <div>
        <h4>Nâng cấp câu này</h4>
        <blockquote lang="en" className="is-better">
          {r.better}
        </blockquote>
        {r.betterNotes.length > 0 && <NoteList notes={r.betterNotes} className="is-upgrade" />}
      </div>
    </div>
  )
}

export function StructureList({ structures }: { structures: PracticeReview['structures'] }) {
  return (
    <ol className="chat-structures">
      {structures.map((s, i) => (
        <li key={i}>
          <b lang="en">{s.name}</b>
          <p>{s.meaning}</p>
          <ul lang="en">
            {s.examples.map((e, k) => (
              <li key={k}>{e}</li>
            ))}
          </ul>
        </li>
      ))}
    </ol>
  )
}

/** Bài chấm: điểm từng câu, phân tích, câu nâng cấp, rồi cấu trúc cần học */
function PracticeReviewCard({
  review,
  next,
  redoBox,
}: {
  review: PracticeReview
  next: string
  redoBox: (no: number) => ReactNode // ô viết lại câu chưa đạt, để vừa viết vừa nhìn được chỗ sai
}) {
  return (
    <div className="chat-review">
      <h2>1. Chấm điểm</h2>
      {review.results.map((r) => (
        <section key={r.no}>
          <div className={`chat-score ${tone(r)}`}>
            <strong>{r.score.toLocaleString('vi-VN')}/10</strong>
            <div>
              <h3>
                Câu {r.no} – {r.redo ? 'Viết lại câu cũ' : 'Câu mới'} <span className="chat-chip">{verdict(r)}</span>
              </h3>
              {r.comment && <p>{r.comment}</p>}
            </div>
          </div>
          <GradedSentence result={r} />
          {redoBox(r.no)}
        </section>
      ))}

      {review.structures.length > 0 && (
        <>
          <h2>2. Cấu trúc cần học</h2>
          <StructureList structures={review.structures} />
        </>
      )}
      <div className="chat-next">
        <h2>{review.structures.length > 0 ? 3 : 2}. Bài tập tiếp theo</h2>
        <p>{next}</p>
      </div>
    </div>
  )
}

/** Pattern ghi rõ loại từ ở từng chỗ trống. Pattern tự thêm thì hiện như đã nhập, chữ trong [ ] cũng thành chỗ trống */
function PatternText({ pattern }: { pattern: string }) {
  const form = patternForm(pattern)?.form ?? pattern
  return (
    <>
      {form.split(/\[(.+?)\]/).map((part, i) =>
        i % 2 ? (
          <span className="chat-slot" key={i}>
            {part}
          </span>
        ) : (
          <b lang="en" key={i}>
            {part}
          </b>
        ),
      )}
    </>
  )
}

/** held: số câu mới đang chờ các câu viết lại đạt hết */
function nextLine(tasks: PracticeTask[], open: boolean, held: number): string {
  const redo = tasks.filter((t) => t.redo)
  const fresh = tasks.filter((t) => !t.redo)
  const where = open ? ' (ở phần chấm bên trên)' : ''
  if (!tasks.length) return 'Bạn đã đạt hết các câu của lượt này.'
  if (!redo.length) return `Bạn đã đạt. Làm tiếp câu ${listNos(fresh)}.`
  if (!fresh.length)
    return `Câu ${listNos(redo)} chưa đạt. Viết lại cho đạt${where} thì ${held ? `${held} câu mới sẽ hiện ra` : 'mới sang câu mới'}.`
  // Bài làm từ bản cũ: câu mới được làm chung với câu viết lại
  return `Câu ${listNos(redo)} chưa đạt: viết lại câu ${listNos(redo)}${where} và làm thêm câu ${listNos(fresh)}.`
}

/**
 * Một lượt luyện viết: bài chấm (nếu có) và các câu cần làm. Ô viết lại nằm ngay dưới phần chấm
 * của câu đó, câu mới nằm cuối, nút nộp đi theo ô cuối cùng. Còn câu viết lại thì chưa có câu mới
 * (xem practiceView). Bài cũ (đã nộp hoặc đã có đề khác)
 * không còn ô nhập, chỉ giữ đề của câu mới. Không dùng thẻ <form> vì phần lưu từ gợi ý nằm bên
 * trong đã là một form.
 */
export function PracticeForm({
  review,
  tasks,
  held = 0,
  messageId,
  saving,
  open,
  busy,
  answers,
  onAnswer,
  onSubmit,
  onSetup,
}: {
  review?: PracticeReview
  tasks: PracticeTask[]
  held?: number
  messageId: string
  saving: SaveProps
  open: boolean
  busy: boolean
  answers: string[]
  onAnswer: (index: number, text: string) => void
  onSubmit: () => void
  onSetup: () => void
}) {
  const formRef = useRef<HTMLDivElement>(null)
  const [hinted, setHinted] = useState<number[]>([]) // số thứ tự các câu đang mở gợi ý
  const formId = useId()
  const missing = tasks.filter((_, i) => !answers[i]?.trim())
  const ready = missing.length === 0 && !busy
  const boxes = () => [...(formRef.current?.querySelectorAll<HTMLTextAreaElement>('.chat-task-card > textarea') ?? [])]
  /** Sang ô khác: cuộn cho thấy cả đề lẫn ô viết. Thẻ cao hơn khung nhìn thì ưu tiên ô viết */
  const goTo = (b: HTMLTextAreaElement) => {
    b.focus({ preventScroll: true })
    b.closest('.chat-task')?.scrollIntoView({ block: 'nearest' })
    b.scrollIntoView({ block: 'nearest' })
  }
  /** Các ô có thể nằm xa nhau: đưa con trỏ tới ô đầu tiên còn trống. false = đã viết đủ */
  const toEmptyBox = () => {
    const empty = boxes().find((b) => !b.value.trim())
    if (empty) goTo(empty)
    return Boolean(empty)
  }

  const box = (t: PracticeTask) => {
    const i = tasks.indexOf(t)
    const current = open && t === (missing[0] ?? tasks.at(-1)) // nơi "Về bài đang làm" dẫn tới
    const inputId = `${formId}-${t.no}`
    const hints = t.hints ?? []
    const usage = patternForm(t.pattern)?.note
    const hasHints = hints.length > 0 || Boolean(t.example || usage)
    const showHints = hasHints && hinted.includes(t.no)
    const sampleVi = exampleVi(t.example)
    const name = t.redo ? `Viết lại câu ${t.no}` : open ? `Dịch câu ${t.no} sang tiếng Anh` : `Câu ${t.no} – Câu mới`
    return (
      <div className="chat-task" key={t.no} id={current ? 'chat-open-task' : undefined}>
        <div className="chat-task-head">
          <h3>{open ? <label htmlFor={inputId}>{name}</label> : name}</h3>
          {!t.redo && <span className="chat-chip">{t.level || 'Mới'}</span>}
        </div>
        <div className={open ? 'chat-task-card is-open' : 'chat-task-card'}>
          <div>
            <p>{t.vi}</p>
            <small>
              Chủ đề: {t.topic} · Pattern: <PatternText pattern={t.pattern} /> ({t.meaning})
            </small>
            {hasHints && (
              <button
                type="button"
                className="btn small chat-hint-btn"
                aria-expanded={showHints}
                onClick={() => setHinted(showHints ? hinted.filter((no) => no !== t.no) : [...hinted, t.no])}
              >
                {showHints ? 'Ẩn gợi ý' : hints.length ? `Gợi ý (${hints.length} từ)` : 'Gợi ý'}
              </button>
            )}
          </div>
          {showHints && (
            <VocabCards
              hint
              lead={
                (t.example || usage) && (
                  <div className="chat-hint-ex">
                    {t.example && (
                      <p>
                        Ví dụ dùng pattern: <b lang="en">{t.example}</b>
                      </p>
                    )}
                    {sampleVi && <p className="is-soft">{sampleVi}</p>}
                    {usage && <p>Cách dùng: {usage}</p>}
                  </div>
                )
              }
              items={hints.map((h) => ({ word: h.word, pos: h.pos, meaning: h.vi, example: '', use: h.use }))}
              messageId={messageId}
              {...saving}
            />
          )}
          {open && (
            <textarea
              id={inputId}
              rows={2}
              lang="en"
              spellCheck={false}
              maxLength={380}
              value={answers[i] ?? ''}
              onChange={(e) => onAnswer(i, e.target.value)}
              onKeyDown={(e) => {
                // Bộ gõ đang ghép chữ thì để yên
                if (e.shiftKey || e.nativeEvent.isComposing || e.keyCode === 229) return
                // Tab: sang thẳng ô kế, bỏ qua nút gợi ý (Shift+Tab vẫn tới được). Ô cuối thì theo mặc định: tới nút nộp.
                if (e.key === 'Tab' && !e.ctrlKey && !e.altKey && !e.metaKey) {
                  const list = boxes()
                  const next = list[list.indexOf(e.currentTarget) + 1]
                  if (!next) return
                  e.preventDefault()
                  goTo(next)
                  return
                }
                // Enter: sang ô còn trống, đủ hết thì nộp
                if (e.key !== 'Enter') return
                e.preventDefault()
                if (!toEmptyBox() && ready) onSubmit()
              }}
            />
          )}
        </div>
        {open && i === tasks.length - 1 && (
          <div className="chat-task-foot">
            <button type="button" className="btn primary" disabled={!ready} onClick={onSubmit}>
              {tasks.length > 2 ? `Nộp cả ${tasks.length} câu` : tasks.length > 1 ? 'Nộp cả hai câu' : 'Nộp bài'}
            </button>
            <button type="button" className="btn" onClick={onSetup} disabled={busy}>
              Đổi chủ đề
            </button>
            <span role="status">
              {missing.length > 0 && (
                <button type="button" onClick={toEmptyBox} title="Tới ô chưa viết">
                  Còn câu {listNos(missing)} chưa viết
                </button>
              )}
            </span>
          </div>
        )}
      </div>
    )
  }

  const graded = (t: PracticeTask) => Boolean(review?.results.some((r) => r.no === t.no))
  return (
    <div ref={formRef} role={open ? 'group' : undefined} aria-label={open ? 'Bài tập' : undefined}>
      {review && (
        <PracticeReviewCard
          review={review}
          next={nextLine(tasks, open, held)}
          redoBox={(no) => open && tasks.filter((t) => t.no === no).map(box)}
        />
      )}
      {tasks.filter((t) => !graded(t)).map(box)}
    </div>
  )
}
