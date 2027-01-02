// Cột "Trợ lý AI" bên phải trang giấy của Luyện Task 1 và Luyện Task 2, mặc định đóng. Bốn tab theo thứ tự làm bài:
//   Hướng (Task 2)     chọn trong 12 hướng của tài liệu hướng nào hợp với đề; hướng được chọn dùng để lên ý cho khung
//   Số liệu (Task 1)   đọc số từ ảnh biểu đồ (sửa lại được), rồi chỉ ra mỗi đoạn nên viết gì
//   Khung              khung câu của tài liệu, AI ghi ý cho từng câu và viết câu mẫu cho câu được bấm
//   Từ vựng            cụm từ cho chính đề này, ưu tiên cụm đã có trong tài liệu
//   Viết               gợi ý câu kế tiếp · sửa đoạn đã viết · bài mẫu
// useCoachAi giữ việc đang chạy nên đóng cột AI vẫn làm tiếp. Kết quả lưu trong bài (services/coachAi.ts), trừ câu kế
// tiếp và phần sửa đoạn vì chúng chỉ đúng với bài ở lúc đó. CSS: styles/coachai.css, trang nạp sau task2coach.css.
import { useEffect, useRef, useState, type ReactNode, type RefObject } from 'react'
import Icon from './Icon'
import { Field, clip, countWords, has } from './CoachKit'
import type { SaveWord } from './chat/VocabCards'
import {
  ChatError,
  askCoach,
  type CoachDirection,
  type CoachFix,
  type CoachOption,
  type CoachReply,
  type CoachRequest,
} from '../services/cloud/chatCloud'
import { guessTopic, inTopicVocab, insertAtCaret, replaceInText, topicPhrases, type CoachMemo, type FrameLine } from '../services/coachAi'
import { VOCAB_TOPICS } from '../data/topicVocab'

/** Những gì trang làm bài cung cấp. */
export interface CoachSetup {
  task: 1 | 2
  prompt: string
  typeName: string // rỗng = chưa chọn dạng đề
  lines: FrameLine[]
  /** Khóa của khung: dạng đề + quan điểm. */
  frameKey: string
  bodies: string[]
  stance: string
  /** Dạng Đồng ý / Không đồng ý: người học chọn phía trước khi AI gợi ý. */
  stances?: { id: string; label: string }[]
  directions: CoachDirection[]
  imagePath?: string
  essay: string
  sheetRef: RefObject<HTMLTextAreaElement>
  memo: CoachMemo
  onMemo: (update: (m: CoachMemo) => CoachMemo) => void
  /** Ảnh có sẵn chữ của đề mà ô đề đang trống. */
  onPrompt?: (prompt: string) => void
  onOpenDirection?: (id: string) => void
  onSaveWord: SaveWord
}

const ERRORS: Record<string, string> = {
  busy: 'Groq và Gemini đều đang quá tải hoặc hết lượt. Lượt còn lại xem ở trang Thống kê.',
  network: 'Không tới được máy chủ. Kiểm tra mạng rồi thử lại.',
  interrupted: 'Kết nối bị ngắt giữa chừng.',
  unauthorized: 'Phiên đăng nhập đã hết hạn. Hãy đăng nhập lại.',
  no_access: 'Trợ lý chưa mở cho tài khoản này.',
  no_image: 'Máy chủ không mở được ảnh đề. Tải ảnh lên lại rồi thử.',
  no_vision: 'Đọc ảnh cần Gemini, nhưng hàm chat chưa có GEMINI_API_KEY.',
  too_long: 'Đoạn này quá dài. Hãy chọn một đoạn ngắn hơn.',
  outdated: 'Hàm chat trên Supabase là bản cũ, chưa có trợ lý này. Hãy dán lại file supabase/chat-dashboard.js.',
}
const NO_RETRY = ['no_access', 'unauthorized', 'outdated', 'no_vision', 'too_long']

type Tab = 'ideas' | 'frame' | 'vocab' | 'write'

// ------------------------------------------------------------------ Trạng thái
export function useCoachAi(setup: CoachSetup) {
  const [tab, setTab] = useState<Tab>('ideas')
  const [job, setJob] = useState<{ id: string; label: string } | null>(null)
  const [error, setError] = useState<{ text: string; retry?: () => void } | null>(null)
  const [next, setNext] = useState<{ no: number; options: CoachOption[] } | null>(null)
  const [fixed, setFixed] = useState<(CoachFix & { from: string }) | null>(null)
  const running = useRef<AbortController | null>(null)
  const latest = useRef(setup)
  latest.current = setup

  useEffect(() => () => running.current?.abort(), [])

  const { memo, prompt, frameKey } = setup
  const stale = Boolean(memo.prompt && memo.prompt !== prompt.trim())
  const ofFrame = memo.frame === frameKey

  /** Ghi kết quả AI. Đề đã đổi thì bỏ gợi ý của đề cũ; khung đã đổi thì bỏ ý, câu mẫu và bài mẫu của khung cũ. */
  const keep = (asked: { prompt: string; frameKey: string }, part: Partial<CoachMemo>, needsFrame: boolean) =>
    latest.current.onMemo((m) => {
      const old: CoachMemo = !m.prompt || m.prompt === asked.prompt ? m : { stance: m.stance, data: m.data, dataOf: m.dataOf }
      const base: CoachMemo = !needsFrame || old.frame === asked.frameKey ? old : { ...old, plan: undefined, samples: undefined, essay: undefined, frame: asked.frameKey }
      const merged = { ...base, ...part, prompt: asked.prompt }
      return part.samples ? { ...merged, samples: { ...base.samples, ...part.samples } } : merged
    })

  /** Mỗi lúc chỉ chạy một việc: gọi dồn dập thì Groq hết mức token trong phút. */
  const ask = async (id: string, label: string, kind: CoachRequest['kind'], extra: Partial<CoachRequest>, done: (r: CoachReply, asked: { prompt: string; frameKey: string }) => void) => {
    if (running.current) return
    const s = latest.current
    const asked = { prompt: s.prompt.trim(), frameKey: s.frameKey }
    const ctrl = new AbortController()
    running.current = ctrl
    setError(null)
    setJob({ id, label })
    try {
      const reply = await askCoach(
        { kind, task: s.task, prompt: asked.prompt, type: s.typeName, stance: s.stance, data: s.task === 1 ? s.memo.data : undefined, bodies: s.bodies, ...extra },
        ctrl.signal,
      )
      if (!ctrl.signal.aborted) done(reply, asked)
    } catch (e) {
      if (!ctrl.signal.aborted) {
        const code = e instanceof ChatError ? e.code : ''
        setError({
          text: ERRORS[code] ?? 'Trợ lý gặp lỗi, chưa làm được việc này.',
          retry: NO_RETRY.includes(code) ? undefined : () => void ask(id, label, kind, extra, done),
        })
      }
    } finally {
      if (running.current === ctrl) {
        running.current = null
        setJob(null)
      }
    }
  }

  /** Khung gửi AI, kèm ý đã lên nếu đúng khung này. */
  const frame = () => {
    const s = latest.current
    const plan = s.memo.frame === s.frameKey ? s.memo.plan : undefined
    return s.lines.map((l) => ({
      no: l.no, part: l.part, role: l.role, guide: l.guide, idea: plan?.[l.no], frame: [l.frame, l.cases].filter(Boolean).join(' / Mẫu: '),
    }))
  }

  return {
    setup, tab, setTab, job, error, next, fixed, stale, ofFrame,
    clearError: () => setError(null),
    stop: () => {
      running.current?.abort()
      running.current = null
      setJob(null)
    },
    patch: (p: Partial<CoachMemo>) => latest.current.onMemo((m) => ({ ...m, ...p })),
    setFixed,

    readChart: () => {
      const image = latest.current.imagePath
      return ask('chart', 'Đang đọc số liệu từ ảnh', 'chart', { image }, (r) => {
        if (r.kind !== 'chart') return
        latest.current.onMemo((m) => ({ ...m, data: r.data, dataOf: image }))
        if (r.question && !has(latest.current.prompt)) latest.current.onPrompt?.(r.question)
      })
    },
    findIdeas: () =>
      ask('ideas', setup.task === 1 ? 'Đang phân tích số liệu' : 'Đang chọn hướng cho đề', 'ideas', { directions: latest.current.directions }, (r, asked) => {
        if (r.kind !== 'ideas') return
        // Chọn sẵn hướng hợp nhất của mỗi thân bài, người học đổi lại được
        const first = (body: number) => r.ideas.find((i) => i.body === body)?.id
        const picked = [first(1), first(2)].filter((x): x is string => Boolean(x))
        keep(asked, { ideas: r.ideas, picked: picked.length ? picked : r.ideas.slice(0, 2).map((i) => i.id) }, false)
      }),
    makePlan: () => {
      const { memo: m, directions, task, bodies } = latest.current
      const chosen = stale ? [] : (m.ideas ?? []).filter((i) => task === 1 || m.picked?.includes(i.id))
      return ask('plan', 'Đang lên ý cho khung', 'plan', {
        lines: frame(),
        directions: chosen.map((i) => ({
          id: i.id,
          name: [directions.find((d) => d.id === i.id)?.name, i.body ? `thân bài ${i.body}: ${bodies[i.body - 1] ?? ''}` : ''].filter(Boolean).join(', '),
          hint: [...i.points.map((p) => p.vi), i.chain].filter(Boolean).join(' '),
        })),
      }, (r, asked) => {
        if (r.kind === 'plan') keep(asked, { plan: r.ideas }, true)
      })
    },
    writeLine: (no: number) =>
      ask(`line${no}`, `Đang viết câu mẫu cho câu ${no}`, 'line', { no, lines: frame(), essay: latest.current.essay }, (r, asked) => {
        if (r.kind === 'line') keep(asked, { samples: { [no]: r.options } }, true)
      }),
    findWords: (topic: string) =>
      ask('vocab', 'Đang chọn từ vựng cho đề', 'vocab', { phrases: topicPhrases(topic) }, (r, asked) => {
        if (r.kind === 'vocab') keep(asked, { words: r.words, topic, topicOf: asked.prompt }, false)
      }),
    writeNext: () =>
      ask('next', 'Đang tìm cách viết tiếp', 'next', { lines: frame(), essay: latest.current.essay }, (r) => {
        if (r.kind === 'next') setNext(r)
      }),
    fixPart: (from: string) =>
      ask('fix', 'Đang sửa đoạn', 'fix', { text: from }, (r) => {
        if (r.kind === 'fix') setFixed({ ...r, from })
      }),
    writeEssay: () =>
      ask('essay', 'Đang viết bài mẫu', 'essay', { lines: frame() }, (r, asked) => {
        if (r.kind === 'essay') keep(asked, { essay: r.paragraphs }, true)
      }),

    insert: (text: string, newPart = false) => {
      const el = latest.current.sheetRef.current
      if (el) insertAtCaret(el, text, newPart)
    },
    replace: (from: string, to: string) => {
      const el = latest.current.sheetRef.current
      return Boolean(el && replaceInText(el, from, to))
    },
  }
}
type Coach = ReturnType<typeof useCoachAi>

// ------------------------------------------------------------------ Cột Trợ lý AI
export default function CoachAi({ ai, onClose }: { ai: Coach; onClose: () => void }) {
  const { setup, tab, job, error, stale } = ai
  const box = useRef<HTMLElement>(null)

  // Màn hẹp: cột này nằm dưới trang giấy, mở ra thì cuộn tới cho thấy. Chỉ cuộn vùng nội dung:
  // scrollIntoView kéo lệch luôn cả khung app.
  useEffect(() => {
    const el = box.current
    const view = el?.closest('.content')
    if (el && view && window.matchMedia('(max-width: 960px)').matches) view.scrollTop += el.getBoundingClientRect().top - view.getBoundingClientRect().top - 12
  }, [])

  const tabs: { id: Tab; label: string; body: ReactNode }[] = [
    { id: 'ideas', label: setup.task === 1 ? 'Số liệu' : 'Hướng', body: setup.task === 1 ? <DataTab ai={ai} /> : <IdeasTab ai={ai} /> },
    { id: 'frame', label: 'Khung', body: <FrameTab ai={ai} /> },
    { id: 'vocab', label: 'Từ vựng', body: <VocabTab ai={ai} /> },
    { id: 'write', label: 'Viết', body: <WriteTab ai={ai} /> },
  ]

  return (
    <aside
      ref={box}
      id="tc-ai"
      className="tc-ai"
      aria-labelledby="tc-ai-h"
      onKeyDown={(e) => {
        if (e.key === 'Escape') onClose()
      }}
    >
      <header>
        <h2 id="tc-ai-h" className="mt-sr">
          Trợ lý AI
        </h2>
        <div className="tc-doctabs" role="group" aria-label="Việc cần AI giúp">
          {tabs.map((t) => (
            <button type="button" key={t.id} aria-pressed={t.id === tab} onClick={() => ai.setTab(t.id)}>
              {t.label}
            </button>
          ))}
        </div>
        <button type="button" className="mt-mini ai-close" onClick={onClose} title="Đóng Trợ lý AI" aria-label="Đóng Trợ lý AI">
          <Icon name="x" />
        </button>
      </header>

      {setup.stances && (
        <div className="ai-stance">
          <span id="ai-stance-l">Quan điểm</span>
          <div className="mt-seg" role="group" aria-labelledby="ai-stance-l">
            {setup.stances.map((s) => (
              <button type="button" key={s.id} aria-pressed={s.label === setup.stance} onClick={() => ai.patch({ stance: s.id })}>
                {s.label}
              </button>
            ))}
          </div>
        </div>
      )}
      {stale && (
        <p className="mt-warn ai-stale">
          <Icon name="alert" />
          Đề đã đổi. Các gợi ý bên dưới là của đề cũ, gợi ý lại sẽ thay chúng.
        </p>
      )}

      {/* Tab kia chỉ ẩn đi, quay lại vẫn đúng chỗ đang đọc */}
      {tabs.map((t) => (
        <div key={t.id} className="ai-body" hidden={t.id !== tab}>
          {t.body}
        </div>
      ))}

      {job && (
        <p className="ai-status" role="status">
          <span className="ai-spin" aria-hidden="true" />
          <span>{job.label}…</span>
          <button type="button" className="mt-mini" onClick={ai.stop}>
            <Icon name="stop" />
            Dừng
          </button>
        </p>
      )}
      {error && !job && (
        <div className="ai-status is-error" role="alert">
          <Icon name="alert" />
          <span>{error.text}</span>
          {error.retry ? (
            <button type="button" className="mt-mini" onClick={error.retry}>
              <Icon name="refresh" />
              Thử lại
            </button>
          ) : (
            <button type="button" className="mt-mini" onClick={ai.clearError}>
              Ẩn
            </button>
          )}
        </div>
      )}
    </aside>
  )
}

// ------------------------------------------------------------------ Thành phần nhỏ
/** Còn thiếu gì thì AI chưa làm được; rỗng = đủ. */
function missing({ setup }: Coach, need: 'prompt' | 'data' | 'frame'): string {
  if (!has(setup.prompt)) return 'Dán đề vào ô Đề bài trước, AI cần đề để gợi ý đúng.'
  if (need === 'prompt') return ''
  if (!setup.typeName) return 'Chọn dạng đề ở cột Đề bài để lấy đúng khung trong tài liệu.'
  if (setup.task === 1 && !has(setup.memo.data ?? '')) return need === 'data' ? 'Nhập số liệu ở ô trên, hoặc đọc từ ảnh đề.' : 'Cần số liệu của biểu đồ trước: mở tab Số liệu.'
  return ''
}

/** Nút gọi AI. Kết quả đã có thì nút nhỏ lại thành "làm lại". */
function AskButton({ ai, id, need, done, label, again, onClick }: { ai: Coach; id: string; need: string; done: boolean; label: string; again: string; onClick: () => void }) {
  const mine = ai.job?.id === id
  return (
    <>
      <button type="button" className={done ? 'mt-mini ai-ask' : 'mt-btn is-primary ai-ask'} onClick={onClick} disabled={Boolean(need || ai.job)}>
        <Icon name={done ? 'refresh' : 'sparkle'} />
        {mine ? 'Đang làm…' : done ? again : label}
      </button>
      {need && <p className="mt-hint ai-need">{need}</p>}
    </>
  )
}

/** Chèn vào trang giấy ở chỗ con trỏ. */
function InsertButton({ onInsert, name }: { onInsert: () => void; name: string }) {
  const [done, setDone] = useState(false)
  useEffect(() => {
    if (!done) return
    const t = window.setTimeout(() => setDone(false), 1400)
    return () => window.clearTimeout(t)
  }, [done])
  return (
    <button
      type="button"
      className="mt-mini"
      aria-label={`Chèn vào bài: ${name}`}
      title="Chèn vào chỗ con trỏ trong bài"
      onMouseDown={(e) => e.preventDefault() /* con trỏ trong bài đứng yên */}
      onClick={() => {
        onInsert()
        setDone(true)
      }}
    >
      <Icon name={done ? 'check' : 'plus'} />
      {done ? 'Đã chèn' : 'Chèn'}
    </button>
  )
}

function Options({ options, onInsert }: { options: CoachOption[]; onInsert: (text: string) => void }) {
  return (
    <ul className="ai-opts">
      {options.map((o) => (
        <li key={o.en}>
          <p lang="en">{o.en}</p>
          <p className="ai-vi">{o.vi}</p>
          <div className="ai-row">
            {o.use && <code lang="en">{o.use}</code>}
            <InsertButton name={clip(o.en, 40)} onInsert={() => onInsert(o.en)} />
          </div>
        </li>
      ))}
    </ul>
  )
}

// ------------------------------------------------------------------ Tab Hướng (Task 2)
function IdeasTab({ ai }: { ai: Coach }) {
  const { setup } = ai
  const ideas = setup.memo.ideas ?? []
  const picked = setup.memo.picked ?? []
  return (
    <>
      <div className="ai-top">
        <p className="mt-hint">AI chọn trong 12 hướng của Tài liệu những hướng hợp với đề này.</p>
        <AskButton ai={ai} id="ideas" need={missing(ai, 'frame')} done={ideas.length > 0} label="Tìm hướng cho đề này" again="Tìm lại" onClick={() => void ai.findIdeas()} />
      </div>
      {ideas.map((idea) => {
        const on = picked.includes(idea.id)
        return (
          <article key={idea.id} className={on ? 'ai-idea is-on' : 'ai-idea'}>
            <header>
              <b>{setup.directions.find((d) => d.id === idea.id)?.name}</b>
              {idea.body > 0 && <span className="mt-tag">Thân bài {idea.body}: {setup.bodies[idea.body - 1]}</span>}
            </header>
            <p className="ai-why">{idea.why}</p>
            <ul className="ai-points">
              {idea.points.map((p) => (
                <li key={p.en}>
                  <span>{p.vi}</span>
                  <span lang="en">{p.en}</span>
                </li>
              ))}
            </ul>
            {idea.chain && <p className="ai-chain">{idea.chain}</p>}
            <div className="ai-row">
              <button
                type="button"
                className={on ? 'mt-mini is-on' : 'mt-mini'}
                aria-pressed={on}
                onClick={() => ai.patch({ picked: on ? picked.filter((x) => x !== idea.id) : [...picked, idea.id] })}
              >
                <Icon name={on ? 'check' : 'plus'} />
                {on ? 'Dùng cho khung' : 'Thêm vào khung'}
              </button>
              {setup.onOpenDirection && (
                <button type="button" className="mt-mini" title="Xem hướng này trong Tài liệu" onClick={() => setup.onOpenDirection?.(idea.id)}>
                  <Icon name="book" />
                  Tài liệu
                </button>
              )}
            </div>
          </article>
        )
      })}
      {ideas.length > 0 && (
        <button type="button" className="mt-btn ai-go" onClick={() => ai.setTab('frame')}>
          Sang khung bài
          <Icon name="right" />
        </button>
      )}
    </>
  )
}

// ------------------------------------------------------------------ Tab Số liệu (Task 1)
function DataTab({ ai }: { ai: Coach }) {
  const { setup } = ai
  const ideas = setup.memo.ideas ?? []
  const data = setup.memo.data ?? ''
  const otherImage = Boolean(setup.memo.dataOf && setup.imagePath && setup.memo.dataOf !== setup.imagePath)
  return (
    <>
      <div className="ai-top">
        <label className="ai-h" htmlFor="ai-data">
          Số liệu của biểu đồ
        </label>
        <Field id="ai-data" rows={4} value={data} onChange={(v) => ai.patch({ data: v })} placeholder={'Mỗi đối tượng một dòng, ví dụ:\nBus: 2005 4.5; 2015 3.2'} />
        {setup.imagePath ? (
          <AskButton ai={ai} id="chart" need="" done={has(data)} label="Đọc từ ảnh đề" again="Đọc lại từ ảnh" onClick={() => void ai.readChart()} />
        ) : (
          <p className="mt-hint">Thêm ảnh biểu đồ ở cột Đề bài thì AI đọc số giúp bạn.</p>
        )}
        {has(data) && otherImage && (
          <p className="mt-warn">
            <Icon name="alert" />
            Ảnh đề đã đổi, số liệu này là của ảnh trước. Hãy đọc lại từ ảnh.
          </p>
        )}
        {has(data) && !otherImage && <p className="mt-hint">AI đọc ảnh có thể sai. Đối chiếu với biểu đồ và sửa ngay ở ô trên trước khi viết.</p>}
      </div>
      <section className="ai-sec">
        <h3 className="ai-h">Mỗi đoạn nên viết gì</h3>
        <AskButton ai={ai} id="ideas" need={missing(ai, 'data')} done={ideas.length > 0} label="Phân tích số liệu" again="Phân tích lại" onClick={() => void ai.findIdeas()} />
      </section>
      {ideas.map((idea) => (
        <article key={idea.id} className="ai-idea">
          <header>
            <b>{setup.directions.find((d) => d.id === idea.id)?.name}</b>
          </header>
          <p className="ai-why">{idea.why}</p>
          <ul className="ai-points">
            {idea.points.map((p) => (
              <li key={p.en}>
                <span>{p.vi}</span>
                <span lang="en">{p.en}</span>
              </li>
            ))}
          </ul>
          {idea.chain && <p className="ai-chain">{idea.chain}</p>}
        </article>
      ))}
    </>
  )
}

// ------------------------------------------------------------------ Tab Khung
function FrameTab({ ai }: { ai: Coach }) {
  const { setup, ofFrame, stale } = ai
  const { lines, memo } = setup
  const plan = ofFrame ? memo.plan : undefined
  const samples = ofFrame ? memo.samples : undefined
  const need = missing(ai, 'frame')
  const used = stale ? [] : (memo.ideas ?? []).filter((i) => memo.picked?.includes(i.id)).map((i) => setup.directions.find((d) => d.id === i.id)?.name)
  if (!lines.length) return <p className="mt-empty">Chọn dạng đề ở cột Đề bài để lấy đúng khung trong tài liệu.</p>
  return (
    <>
      <div className="ai-top">
        {setup.task === 2 && <p className="mt-hint">{used.length ? `Lên ý theo hướng: ${used.join(', ')}.` : 'Chưa chọn hướng nào ở tab Hướng, AI sẽ tự tìm ý.'}</p>}
        <AskButton ai={ai} id="plan" need={need} done={Boolean(plan)} label={`Lên ý cho ${lines.length} câu`} again="Lên ý lại" onClick={() => void ai.makePlan()} />
      </div>
      <ol className="ai-lines">
        {lines.map((l, i) => {
          const first = l.part !== lines[i - 1]?.part
          const idea = plan?.[l.no]
          const options = samples?.[l.no]
          const mine = ai.job?.id === `line${l.no}`
          return (
            <li key={l.no} className={`t-${l.tone}`}>
              {first && <h3 className="ai-part">{l.part}</h3>}
              <div className="ai-line">
                <span className="ai-no">{l.no}</span>
                <div className="ai-linehead">
                  <b>{l.role}</b>
                  <button type="button" className="mt-mini" onClick={() => void ai.writeLine(l.no)} disabled={Boolean(need || ai.job)} aria-label={`${options ? 'Viết lại câu mẫu' : 'Câu mẫu'} cho câu ${l.no}`}>
                    <Icon name={options ? 'refresh' : 'sparkle'} />
                    {mine ? 'Đang viết…' : 'Câu mẫu'}
                  </button>
                </div>
                <p className="ai-frame" lang="en">
                  {l.frame}
                </p>
                <p className={idea ? 'ai-plan' : 'ai-vi'}>{idea ?? l.guide}</p>
                {options && <Options options={options} onInsert={(t) => ai.insert(t, first)} />}
              </div>
            </li>
          )
        })}
      </ol>
    </>
  )
}

// ------------------------------------------------------------------ Tab Từ vựng
function VocabTab({ ai }: { ai: Coach }) {
  const { setup } = ai
  const words = setup.memo.words ?? []
  const prompt = setup.prompt.trim()
  const topic = (setup.memo.topicOf === prompt ? setup.memo.topic : undefined) ?? guessTopic(prompt) ?? ''
  const [saving, setSaving] = useState('')
  const [failed, setFailed] = useState('')

  const save = async (i: number) => {
    const w = words[i]
    setSaving(w.word)
    setFailed('')
    try {
      await setup.onSaveWord({ word: w.word, pos: w.pos, meaning: w.meaning, example: w.example, use: w.use })
      setup.onMemo((m) => ({ ...m, words: m.words?.map((x) => (x.word === w.word ? { ...x, saved: true } : x)) }))
    } catch {
      setFailed(w.word)
    } finally {
      setSaving('')
    }
  }

  return (
    <>
      <div className="ai-top">
        <label className="ai-h" htmlFor="ai-topic">
          Chủ đề trong tài liệu
        </label>
        <span className="tc-select">
          <select id="ai-topic" value={topic} onChange={(e) => ai.patch({ topic: e.target.value, topicOf: prompt })}>
            <option value="">Không lấy từ tài liệu</option>
            {VOCAB_TOPICS.map((t) => (
              <option key={t.id} value={t.id}>
                {t.no}. {t.name}
              </option>
            ))}
          </select>
          <Icon name="down" />
        </span>
        <AskButton ai={ai} id="vocab" need={missing(ai, 'prompt')} done={words.length > 0} label="Gợi ý từ vựng cho đề" again="Gợi ý lại" onClick={() => void ai.findWords(topic)} />
      </div>
      {words.length > 0 && (
        <ul className="ai-words">
          {words.map((w, i) => (
            <li key={w.word}>
              <p className="ai-word">
                <b lang="en">{w.word}</b>
                {w.pos && <i>{w.pos}</i>}
                <span>{w.meaning}</span>
              </p>
              {w.use && w.use.toLowerCase() !== w.word.toLowerCase() && <code lang="en">{w.use}</code>}
              {w.example && (
                <p className="ai-ex">
                  <span lang="en">{w.example}</span>
                  <span className="ai-vi">{w.vi}</span>
                </p>
              )}
              <div className="ai-row">
                {inTopicVocab(w.word) && <span className="mt-tag is-on">Trong tài liệu</span>}
                <span className="ai-acts">
                  <InsertButton name={w.word} onInsert={() => ai.insert(w.word)} />
                  <button type="button" className="mt-mini" onClick={() => void save(i)} disabled={w.saved || Boolean(saving)} title="Lưu vào bộ từ dùng gần nhất" aria-label={`Lưu từ ${w.word}`}>
                    <Icon name={w.saved ? 'check' : 'save'} />
                    {w.saved ? 'Đã lưu' : saving === w.word ? 'Đang lưu…' : 'Lưu'}
                  </button>
                </span>
              </div>
              {failed === w.word && (
                <p className="ai-bad" role="alert">
                  Chưa lưu được từ này. Kiểm tra mạng rồi bấm Lưu lại.
                </p>
              )}
            </li>
          ))}
        </ul>
      )}
    </>
  )
}

// ------------------------------------------------------------------ Tab Viết
function WriteTab({ ai }: { ai: Coach }) {
  const { setup, next, fixed, ofFrame } = ai
  const { essay, lines, memo } = setup
  const need = missing(ai, 'frame')
  const sample = ofFrame ? memo.essay : undefined
  const [showVi, setShowVi] = useState(false)
  const [copied, setCopied] = useState(false)

  // Đoạn cần sửa: mặc định là đoạn cuối, nơi người học vừa viết
  const parts = essay.split(/\n+/).map((p) => p.trim()).filter(Boolean)
  const choices = parts.length > 1 ? [...parts.map((p, i) => ({ id: String(i), label: `Đoạn ${i + 1}: ${clip(p, 46)}`, text: p })), { id: 'all', label: 'Cả bài', text: essay.trim() }] : parts.map((p) => ({ id: '0', label: `Đoạn 1: ${clip(p, 46)}`, text: p }))
  const [chosen, setChosen] = useState('')
  const target = choices.find((c) => c.id === chosen) ?? choices[parts.length - 1]

  const nextLine = next ? lines.find((l) => l.no === next.no) : undefined
  const nextIsNewPart = Boolean(nextLine && lines.find((l) => l.part === nextLine.part)?.no === nextLine.no)
  const here = Boolean(fixed && essay.includes(fixed.from))
  const swap = (to: string) => {
    if (fixed && ai.replace(fixed.from, to)) ai.setFixed({ ...fixed, from: to })
  }

  const copy = async () => {
    await navigator.clipboard.writeText((sample ?? []).map((p) => p.en).join('\n\n')).catch(() => undefined)
    setCopied(true)
    window.setTimeout(() => setCopied(false), 1400)
  }

  return (
    <>
      <section className="ai-sec">
        <h3 className="ai-h">Viết tiếp</h3>
        <AskButton ai={ai} id="next" need={need} done={Boolean(next)} label="Gợi ý câu kế tiếp" again="Gợi ý câu khác" onClick={() => void ai.writeNext()} />
        {nextLine && (
          <p className="mt-hint">
            Câu {nextLine.no} trong khung · {nextLine.role}
          </p>
        )}
        {next && <Options options={next.options} onInsert={(t) => ai.insert(t, nextIsNewPart)} />}
      </section>

      <section className="ai-sec">
        <h3 className="ai-h">Sửa đoạn đã viết</h3>
        {target && (
          <span className="tc-select">
            <select aria-label="Đoạn cần sửa" value={target.id} onChange={(e) => setChosen(e.target.value)}>
              {choices.map((c) => (
                <option key={c.id} value={c.id}>
                  {c.label}
                </option>
              ))}
            </select>
            <Icon name="down" />
          </span>
        )}
        <AskButton
          ai={ai}
          id="fix"
          need={target ? missing(ai, 'prompt') : 'Viết ít nhất một câu trong trang giấy rồi nhờ AI sửa.'}
          done={Boolean(fixed)}
          label={target?.id === 'all' ? 'Sửa cả bài' : 'Sửa đoạn này'}
          again={target?.id === 'all' ? 'Sửa cả bài' : 'Sửa đoạn đang chọn'}
          onClick={() => target && void ai.fixPart(target.text)}
        />
        {fixed && (
          <div className="ai-fix">
            {fixed.comment && <p className="ai-why">{fixed.comment}</p>}
            {fixed.fixes.length > 0 ? (
              <ul className="ai-fixes" aria-label="Lỗi cần sửa">
                {fixed.fixes.map((f, i) => (
                  <li key={i}>
                    <p lang="en">
                      {f.from && <del>{f.from}</del>} {f.to ? <ins>{f.to}</ins> : <em lang="vi">bỏ</em>}
                    </p>
                    <p className="ai-vi">{f.why}</p>
                  </li>
                ))}
              </ul>
            ) : (
              <p className="ai-good">
                <Icon name="check" />
                Đoạn này không có lỗi.
              </p>
            )}
            {!here && <p className="mt-hint">Đoạn này đã đổi trong bài nên không thay tự động được.</p>}
            {fixed.corrected && <Version title="Bản đã sửa lỗi" text={fixed.corrected} used={fixed.from === fixed.corrected} disabled={!here} onUse={() => swap(fixed.corrected)} />}
            <Version title="Bản viết hay hơn" text={fixed.better} used={fixed.from === fixed.better} disabled={!here} onUse={() => swap(fixed.better)}>
              {fixed.notes.length > 0 && (
                <ul className="ai-notes">
                  {fixed.notes.map((n) => (
                    <li key={n.text}>
                      <b lang="en">{n.text}</b> {n.why}
                    </li>
                  ))}
                </ul>
              )}
            </Version>
          </div>
        )}
      </section>

      <section className="ai-sec">
        <h3 className="ai-h">Bài mẫu</h3>
        <p className="mt-hint">Tự viết xong rồi hãy xem để so. Bài mẫu viết đúng theo khung và ý ở tab Khung.</p>
        <AskButton ai={ai} id="essay" need={need} done={Boolean(sample)} label="Viết bài mẫu" again="Viết bài khác" onClick={() => void ai.writeEssay()} />
        {sample && (
          <div className="ai-sample">
            <div className="ai-row">
              <span className="ai-count">{sample.reduce((n, p) => n + countWords(p.en), 0)} từ</span>
              <span className="ai-acts">
                <button type="button" className="mt-mini" aria-pressed={showVi} onClick={() => setShowVi((v) => !v)}>
                  <Icon name="lang" />
                  {showVi ? 'Ẩn nghĩa' : 'Hiện nghĩa'}
                </button>
                <button type="button" className="mt-mini" onClick={() => void copy()}>
                  <Icon name={copied ? 'check' : 'copy'} />
                  {copied ? 'Đã chép' : 'Chép'}
                </button>
              </span>
            </div>
            {sample.map((p) => (
              <div key={p.part}>
                <small>{p.part}</small>
                <p lang="en">{p.en}</p>
                {showVi && <p className="ai-vi">{p.vi}</p>}
              </div>
            ))}
          </div>
        )}
      </section>
    </>
  )
}

/** Một bản AI viết lại của đoạn, kèm nút thay vào bài. */
function Version({ title, text, used, disabled, onUse, children }: { title: string; text: string; used: boolean; disabled: boolean; onUse: () => void; children?: ReactNode }) {
  return (
    <div className="ai-version">
      <div className="ai-row">
        <b>{title}</b>
        <button type="button" className="mt-mini" onClick={onUse} disabled={disabled || used} aria-label={`Thay vào bài: ${title}`}>
          <Icon name={used ? 'check' : 'repeat'} />
          {used ? 'Đang dùng' : 'Thay vào bài'}
        </button>
      </div>
      <p className="ai-text" lang="en">
        {text}
      </p>
      {children}
    </div>
  )
}
