import { useRef, type FormEvent } from 'react'
import type { PracticeResult, PracticeReview, PracticeTask } from '../../services/cloud/chatCloud'

const tone = (r: PracticeResult) => (r.passed ? 'is-ok' : r.score >= 5 ? 'is-warn' : 'is-bad')
const verdict = (r: PracticeResult) => (r.passed ? 'Đạt' : r.score >= 5 ? 'Gần đạt' : 'Chưa đạt')

/** Bài chấm: điểm từng câu, phân tích, câu nâng cấp, rồi cấu trúc cần học */
export function PracticeReviewCard({ review }: { review: PracticeReview }) {
  return (
    <div className="chat-review">
      <h2>1. Chấm điểm</h2>
      {review.results.map((r) => (
        <section key={r.no}>
          <h3>
            Câu {r.no} – {r.redo ? 'Viết lại câu cũ' : 'Câu mới'}
          </h3>
          <div className={`chat-score ${tone(r)}`}>
            <strong>{r.score.toLocaleString('vi-VN')}/10</strong>
            <span className="chat-chip">{verdict(r)}</span>
          </div>
          {r.comment && <p>{r.comment}</p>}
          <h4>Câu của bạn</h4>
          <blockquote lang="en">{r.answer}</blockquote>
          {r.fixes.length > 0 && (
            <>
              <h4>Điểm cần sửa</h4>
              <ul>
                {r.fixes.map((f, i) => (
                  <li key={i}>
                    <code lang="en">
                      {f.from || '(thiếu)'} → {f.to || '(bỏ)'}
                    </code>{' '}
                    {f.why}
                  </li>
                ))}
              </ul>
            </>
          )}
          {r.good.length > 0 && (
            <>
              <h4>Điểm tốt</h4>
              <ul>
                {r.good.map((g, i) => (
                  <li key={i}>
                    <code lang="en">{g.text}</code> {g.why}
                  </li>
                ))}
              </ul>
            </>
          )}
          {r.corrected && (
            <>
              <h4>Câu hoàn chỉnh</h4>
              <blockquote lang="en">{r.corrected}</blockquote>
            </>
          )}
          <h4>Nâng cấp câu này</h4>
          <blockquote lang="en" className="is-better">
            {r.better}
          </blockquote>
          {r.betterNotes.length > 0 && (
            <ul>
              {r.betterNotes.map((n, i) => (
                <li key={i}>
                  <code lang="en">{n.text}</code> {n.why}
                </li>
              ))}
            </ul>
          )}
        </section>
      ))}

      {review.structures.length > 0 && (
        <>
          <h2>2. Cấu trúc cần học</h2>
          <ol className="chat-structures">
            {review.structures.map((s, i) => (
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
        </>
      )}
      <h2>{review.structures.length > 0 ? 3 : 2}. Bài tập tiếp theo</h2>
      <p>{nextLine(review.tasks)}</p>
    </div>
  )
}

function nextLine(tasks: PracticeTask[]): string {
  const redo = tasks.filter((t) => t.redo).map((t) => t.no)
  const fresh = tasks.find((t) => !t.redo)
  if (!redo.length) return `Bạn đã đạt. Làm tiếp câu ${fresh?.no ?? ''}.`
  if (!fresh) return `Câu ${redo.join(' và câu ')} chưa đạt. Viết lại hai câu này trước, rồi mới sang câu mới.`
  return `Câu ${redo[0]} chưa đạt: viết lại câu ${redo[0]} và làm thêm câu ${fresh.no}.`
}

/** Phiếu làm bài. Bài cũ (đã nộp hoặc đã có đề khác) chỉ hiện đề, không có ô nhập. */
export function PracticeForm({
  tasks,
  open,
  busy,
  answers,
  onAnswer,
  onSubmit,
  onSetup,
}: {
  tasks: PracticeTask[]
  open: boolean
  busy: boolean
  answers: string[]
  onAnswer: (index: number, text: string) => void
  onSubmit: () => void
  onSetup: () => void
}) {
  const formRef = useRef<HTMLFormElement>(null)
  const missing = tasks.filter((_, i) => !answers[i]?.trim()).map((t) => t.no)
  const ready = missing.length === 0 && !busy
  const submit = (e?: FormEvent) => {
    e?.preventDefault()
    if (ready) onSubmit()
  }
  return (
    <form className="chat-task" ref={formRef} onSubmit={submit} id={open ? 'chat-open-task' : undefined} aria-label="Bài tập">
      {tasks.map((t, i) => (
        <section key={t.no}>
          <div className="chat-task-head">
            <h3>
              Câu {t.no} – {t.redo ? 'Viết lại' : 'Câu mới'}
            </h3>
            <span className={t.redo ? 'chat-chip is-redo' : 'chat-chip'}>{t.redo ? 'Làm lại' : t.level || 'Mới'}</span>
          </div>
          <p>{t.vi}</p>
          <small>
            Chủ đề: {t.topic} · Pattern: <b lang="en">{t.pattern}</b> ({t.meaning})
          </small>
          {open && (
            <label>
              <span>{t.redo ? `Viết lại câu ${t.no}` : `Dịch câu ${t.no} sang tiếng Anh`}</span>
              <textarea
                rows={2}
                lang="en"
                spellCheck={false}
                maxLength={800}
                value={answers[i] ?? ''}
                onChange={(e) => onAnswer(i, e.target.value)}
                onKeyDown={(e) => {
                  // Enter: sang ô còn trống, đủ hết thì nộp. Bộ gõ đang ghép chữ thì để yên.
                  if (e.key !== 'Enter' || e.shiftKey || e.nativeEvent.isComposing || e.keyCode === 229) return
                  e.preventDefault()
                  const boxes = [...(formRef.current?.querySelectorAll('textarea') ?? [])]
                  const empty = boxes.find((b) => !b.value.trim())
                  if (empty) empty.focus()
                  else submit()
                }}
              />
            </label>
          )}
        </section>
      ))}
      {open && (
        <div className="chat-task-foot">
          <button type="submit" className="btn primary" disabled={!ready}>
            {tasks.length > 1 ? 'Nộp cả hai câu' : 'Nộp bài'}
          </button>
          <button type="button" className="btn" onClick={onSetup} disabled={busy}>
            Đổi chủ đề
          </button>
          <span role="status">{missing.length ? `Còn câu ${missing.join(' và câu ')} chưa viết` : ''}</span>
        </div>
      )}
    </form>
  )
}
