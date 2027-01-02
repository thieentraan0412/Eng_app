// Trang "Luyện Task 2" — người học tự viết trọn một bài IELTS Writing Task 2.
//   Trái: đề bài và dạng đề tự chọn (rồi mới so với app).
//   Phải: một trang giấy trắng để viết cả bài, không câu khung, không gợi ý.
//   Nút Tài liệu, mặc định đóng, có 2 tab:
//     12 hướng phát triển ý (DATA/huong-dan-song-ngu.html mục 3): bấm một hướng để xem câu hỏi chính, ý triển khai,
//     6 câu hỏi kèm câu ví dụ, collocation, chuỗi lập luận, đoạn mẫu.
//     Từ vựng theo 20 chủ đề (DATA/voc.html).
//   Nút Trợ lý AI, mặc định đóng: cột bên phải giấy, gợi ý theo khung và 12 hướng của tài liệu (components/CoachAi.tsx).
// Trang mở ra danh sách bài (bảng task2_essays trên Supabase, đồng bộ app ↔ web); bấm một bài mới vào
// giao diện làm bài ở trên, mọi thay đổi tự lưu sau khi ngừng gõ.
// Dữ liệu: src/data/task2MindMap.ts · task2Outlines.ts · task2DirectionGuides.ts
import { useEffect, useMemo, useRef, useState, type ReactNode } from 'react'
import '@fontsource/overpass/600.css'
import '@fontsource/overpass/700.css'
import '@fontsource/overpass/800.css'
import '@fontsource/overpass-mono/500.css'
import '@fontsource/overpass-mono/600.css'
import Icon from '../components/Icon'
import { CoachDesk, Field, Paper, Rich, ToneDots, TypeSelect, WordBar, clip, countWords, has, relTime, useAutosave } from '../components/CoachKit'
import { useTopicVocab } from '../components/TopicVocab'
import CoachAi, { useCoachAi } from '../components/CoachAi'
import type { SaveWord } from '../components/chat/VocabCards'
import type { PageKey } from './pages'
import { DIRECTIONS, ESSAY_TYPES, SIX_W, findDirection, findEssayType } from '../data/task2MindMap'
import { OUTLINE_CHOICES, defaultChoice, outlineFor, type Outline } from '../data/task2Outlines'
import type { PatternLevel } from '../data/task2Patterns'
import { DIRECTION_GUIDES, type DirectionGuide } from '../data/task2DirectionGuides'
import { ideaSentences } from '../data/task2IdeaSentences'
import { detectEssayType } from '../services/essayType'
import { TASK2_DIRECTIONS, asMemo, task2Frame, type CoachMemo } from '../services/coachAi'
import { CloudApi, type Task2Essay } from '../services/cloud/CloudApiClient'
import { errText, isMissingSchema } from '../services/cloud/cloudError'
import '../styles/mindmap.css'
import '../styles/task2coach.css'
import '../styles/coachai.css'

// ------------------------------------------------------------------ Trạng thái
// Bản lưu cũ viết từng câu vào 13 ô (lines, fills), có bước 1 / 2 (step) và trường sixw / bodies: normalize
// ghép 13 câu đó thành bài, còn dữ liệu cũ vẫn giữ nguyên trong bài để không mất.
interface CoachState {
  prompt: string
  typeId: string | null // người học tự chọn, app chỉ đối chiếu khi được hỏi
  choice: string | null // kiểu outline của dạng Ưu / Nhược điểm: listing · adv · dis
  compared: boolean
  essay: string // cả bài viết
  ai: CoachMemo // gợi ý của Trợ lý AI
}

const MIN_WORDS = 250

// Bản cũ chỉ có một bài, lưu trong trình duyệt; lần đầu mở danh sách thì chuyển nó lên cloud.
const STORE_KEY = 'task2_coach_v1'
const NEED_SQL = 'Chưa có bảng lưu bài Luyện Task 2. Mở Supabase → SQL Editor, chạy file supabase/task2_essays.sql rồi tải lại trang.'

// Chỉ luyện 4 dạng đề có outline trong sách (DATA/outline-dang-de.html): Agree – Disagree,
// Advantages – Disadvantages, Causes & Solutions, Problems & Solutions.
const BOOK_TYPES = ESSAY_TYPES.filter((t) => outlineFor(t.id)?.source === 'book')
const isBookType = (id: string | null | undefined): id is string => BOOK_TYPES.some((t) => t.id === id)

/** Một lựa chọn ở ô Dạng đề. Dạng Ưu / Nhược điểm tách thành 3 theo 3 outline trong sách. */
interface TypeOption {
  id: string
  typeId: string
  choiceId?: string
  vi: string
}
/** Các quan điểm của một dạng đề CHỈ KHI chúng dẫn tới outline khác nhau (Ưu / Nhược điểm → 3 outline);
 *  Đồng ý / Không đồng ý chung một outline nên vẫn là một ô. */
function splitChoices(typeId: string | null | undefined) {
  const choices = typeId ? OUTLINE_CHOICES[typeId] ?? [] : []
  return new Set(choices.map((c) => c.outlineId)).size > 1 ? choices : []
}
const TYPE_OPTIONS: TypeOption[] = BOOK_TYPES.flatMap<TypeOption>((t) => {
  const choices = splitChoices(t.id)
  if (!choices.length) return [{ id: t.id, typeId: t.id, vi: t.vi }]
  return choices.map((c) => ({
    id: `${t.id}.${c.id}`,
    typeId: t.id,
    choiceId: c.id,
    vi: `${t.vi} · ${c.label.toLowerCase()}`,
  }))
})
const optionOf = (typeId: string | null, choice: string | null) =>
  TYPE_OPTIONS.find((o) => o.typeId === typeId && (!o.choiceId || o.choiceId === choice))
const INITIAL: CoachState = {
  prompt: '',
  typeId: null,
  choice: null,
  compared: false,
  essay: '',
  ai: {},
}

/** Bản lưu cũ có 3 ô Mở bài / Thesis / Kết luận → chuyển thành câu 1, 2, 13. */
function migrateLines(s: { intro?: string; thesis?: string; conclusion?: string }): Record<string, string> {
  const out: Record<string, string> = {}
  if (s.intro) out['1'] = s.intro
  if (s.thesis) out['2'] = s.thesis
  if (s.conclusion) out['13'] = s.conclusion
  return out
}

/** Bản lưu cũ: 13 câu viết theo ô, khóa = số câu → 4 đoạn Mở bài, Thân bài 1, Thân bài 2, Kết bài. */
const OLD_PARTS = [
  [1, 2],
  [3, 7],
  [8, 12],
  [13, 13],
]
const joinOldLines = (lines: Record<string, string>) =>
  OLD_PARTS.map(([from, to]) =>
    Array.from({ length: to - from + 1 }, (_, i) => (lines[String(from + i)] ?? '').trim())
      .filter(has)
      .join(' '),
  )
    .filter(has)
    .join('\n\n')

/** Dữ liệu một bài đọc từ cloud (hoặc bản cũ trong trình duyệt) → trạng thái đủ trường. */
function normalize(raw: unknown): CoachState {
  if (!raw || typeof raw !== 'object') return INITIAL
  const s = raw as Partial<CoachState> & { lines?: Record<string, string> }
  return {
    ...INITIAL,
    ...s,
    // Bản lưu cũ có thể chứa dạng đề không còn luyện, hoặc dạng Ưu / Nhược điểm chưa có kiểu outline
    typeId: isBookType(s.typeId) ? s.typeId : null,
    choice: splitChoices(s.typeId).some((c) => c.id === s.choice) ? s.choice! : (splitChoices(s.typeId)[0]?.id ?? null),
    essay: typeof s.essay === 'string' ? s.essay : joinOldLines({ ...migrateLines(s as Record<string, string | undefined>), ...s.lines }),
    ai: asMemo(s.ai),
  }
}

/** Tên bài trong danh sách = câu đầu của đề. */
const titleOf = (s: CoachState) => clip(s.prompt.trim().replace(/\s+/g, ' '), 140)

const hasContent = (s: CoachState) => has(s.prompt) || Boolean(s.typeId) || has(s.essay)

/** Bài cũ một-bài-duy-nhất trong trình duyệt → một bài trên cloud. Lỗi thì trả bản cũ về chỗ cũ. */
async function importLocal(): Promise<void> {
  let raw: string | null
  try {
    raw = localStorage.getItem(STORE_KEY)
    // Gỡ trước khi chờ mạng để lần gọi thứ hai (StrictMode) không tạo trùng
    if (raw) localStorage.removeItem(STORE_KEY)
  } catch {
    return
  }
  if (!raw) return
  let s: CoachState
  try {
    s = normalize(JSON.parse(raw))
  } catch {
    return // bản lưu hỏng, bỏ
  }
  if (!hasContent(s)) return
  try {
    await CloudApi.createTask2Essay(titleOf(s), s)
  } catch (e) {
    try {
      localStorage.setItem(STORE_KEY, raw)
    } catch {
      /* không trả lại được thì thôi */
    }
    throw e
  }
}

/** Tóm tắt một bài cho thẻ trong danh sách. */
function summarize(s: CoachState) {
  const outline = s.typeId ? outlineFor(s.typeId, s.choice ?? defaultChoice(s.typeId, s.prompt)) : undefined
  return { outline, words: countWords(s.essay), option: optionOf(s.typeId, s.choice) }
}

// Bộ lọc danh sách — nhớ trong trình duyệt để quay lại trang vẫn còn
type StatusFilter = 'all' | 'doing' | 'done'
interface ListFilter {
  q: string
  type: string // 'all' · id của TypeOption · 'none' (chưa chọn dạng)
  status: StatusFilter
}
const FILTER_KEY = 'task2_list_filter'
const NO_FILTER: ListFilter = { q: '', type: 'all', status: 'all' }
const STATUSES: { id: StatusFilter; label: string }[] = [
  { id: 'all', label: 'Tất cả' },
  { id: 'doing', label: 'Đang làm' },
  { id: 'done', label: 'Đủ số từ' },
]
function loadFilter(): ListFilter {
  try {
    const raw = localStorage.getItem(FILTER_KEY)
    if (raw) return { ...NO_FILTER, ...(JSON.parse(raw) as Partial<ListFilter>) }
  } catch {
    /* bộ nhớ trình duyệt bị chặn — dùng bộ lọc mặc định */
  }
  return NO_FILTER
}

// Tài liệu: 12 hướng chia 2 nhóm như tài liệu — đối tượng (1–5) và khía cạnh (6–12)
const DIR_GROUPS = [
  { kind: 'actor', label: 'Đối tượng · Actor · WHO', tone: 'm', dirs: DIRECTIONS.filter((d) => DIRECTION_GUIDES[d.id]?.kind === 'actor') },
  { kind: 'aspect', label: 'Khía cạnh · Aspect · WHAT / WHEN', tone: 'g', dirs: DIRECTIONS.filter((d) => DIRECTION_GUIDES[d.id]?.kind === 'aspect') },
]
const LEVEL_VI: Record<PatternLevel, string> = { basic: 'Cơ bản', mid: 'Trung cấp', adv: 'Nâng cao' }

// ------------------------------------------------------------------ Trang: danh sách bài
interface PageProps {
  onNavigate?: (p: PageKey) => void
  /** Tài khoản được dùng AI (bảng chat_access). */
  aiAccess: boolean
  onSaveWord: SaveWord
}

export default function Task2CoachPage({ onNavigate, aiAccess, onSaveWord }: PageProps) {
  const [essays, setEssays] = useState<Task2Essay[]>([])
  const [openId, setOpenId] = useState<string | null>(null)
  const [loading, setLoading] = useState(true)
  const [creating, setCreating] = useState(false)
  const [error, setError] = useState<string | null>(null)
  const [filter, setFilter] = useState<ListFilter>(loadFilter)

  const fail = (e: unknown) => setError(isMissingSchema(e, 'task2_essays') ? NEED_SQL : errText(e))

  const load = async (alive: () => boolean = () => true) => {
    setLoading(true)
    setError(null)
    try {
      await importLocal()
      const rows = await CloudApi.listTask2Essays()
      if (alive()) setEssays(rows)
    } catch (e) {
      if (alive()) fail(e)
    } finally {
      if (alive()) setLoading(false)
    }
  }

  useEffect(() => {
    let alive = true
    void load(() => alive)
    return () => {
      alive = false
    }
  }, [])

  useEffect(() => {
    try {
      localStorage.setItem(FILTER_KEY, JSON.stringify(filter))
    } catch {
      /* không nhớ được bộ lọc thì thôi */
    }
  }, [filter])

  // Mỗi bài tóm tắt một lần; bộ lọc và thẻ dùng chung
  const items = useMemo(
    () =>
      essays.map((e) => {
        const s = normalize(e.data)
        const sum = summarize(s)
        return { e, s, ...sum, typeKey: sum.option?.id ?? 'none', done: sum.words >= MIN_WORDS }
      }),
    [essays],
  )
  // Nút lọc chỉ hiện dạng đề đang có bài, theo thứ tự ở ô Dạng đề, "chưa chọn" ở cuối
  const typeChips = useMemo(() => {
    const count = (key: string) => items.filter((it) => it.typeKey === key).length
    const chips = TYPE_OPTIONS.filter((o) => count(o.id) > 0).map((o) => {
      const outline = outlineFor(o.typeId, o.choiceId ?? defaultChoice(o.typeId, ''))
      return { id: o.id, label: o.vi, tones: outline?.threads, count: count(o.id) }
    })
    if (count('none')) chips.push({ id: 'none', label: 'Chưa chọn dạng đề', tones: undefined, count: count('none') })
    return chips
  }, [items])
  const q = filter.q.trim().toLowerCase()
  const shown = items.filter(
    (it) =>
      (filter.type === 'all' || it.typeKey === filter.type) &&
      (filter.status === 'all' || (filter.status === 'done') === it.done) &&
      (!q || it.s.prompt.toLowerCase().includes(q)),
  )
  const filtered = filter.q.trim() !== '' || filter.type !== 'all' || filter.status !== 'all'
  const doneCount = items.filter((it) => it.done).length

  const create = async () => {
    if (creating) return
    setCreating(true)
    setError(null)
    try {
      const row = await CloudApi.createTask2Essay('', INITIAL)
      setEssays((l) => [row, ...l])
      setOpenId(row.id)
    } catch (e) {
      fail(e)
    } finally {
      setCreating(false)
    }
  }

  const remove = async (e: Task2Essay) => {
    if (!window.confirm(`Xóa bài "${e.title || 'chưa có đề'}"? Thao tác này không hoàn tác được.`)) return
    setError(null)
    try {
      await CloudApi.deleteTask2Essay(e.id)
      setEssays((l) => l.filter((x) => x.id !== e.id))
    } catch (err) {
      fail(err)
    }
  }

  // Editor lưu xong một lần thì cập nhật dòng đó, đẩy lên đầu danh sách
  const onSaved = (row: Task2Essay) => setEssays((l) => [row, ...l.filter((x) => x.id !== row.id)])

  const open = essays.find((e) => e.id === openId)
  if (open) return <Task2Editor key={open.id} essay={open} onBack={() => setOpenId(null)} onSaved={onSaved} onNavigate={onNavigate} aiAccess={aiAccess} onSaveWord={onSaveWord} />

  const patchFilter = (p: Partial<ListFilter>) => setFilter((f) => ({ ...f, ...p }))

  return (
    <div className="page mt-page tc-page">
      <div className="tc-lib">
        <div className="mt-head">
          <div>
            <h1>Luyện Task 2</h1>
            <p>
              {loading
                ? 'Đang tải danh sách bài…'
                : `${filtered ? `Hiện ${shown.length} / ` : ''}${items.length} bài · ${doneCount} bài đủ ${MIN_WORDS} từ`}
            </p>
          </div>
          <button type="button" className="mt-btn is-primary" onClick={create} disabled={creating || loading}>
            <Icon name="plus" />
            {creating ? 'Đang tạo…' : 'Bài mới'}
          </button>
        </div>

        {error && (
          <div className="mt-warn tc-liberr" role="alert">
            <Icon name="alert" />
            <span>{error}</span>
            <button type="button" className="mt-mini" onClick={() => void load()} disabled={loading}>
              <Icon name="refresh" />
              Tải lại
            </button>
          </div>
        )}

        {items.length > 0 && (
          <div className="tc-tools">
            <div className="tc-toolrow">
              <label className="tc-search">
                <Icon name="search" />
                <span className="mt-sr">Tìm trong đề bài</span>
                <input type="search" lang="en" value={filter.q} onChange={(e) => patchFilter({ q: e.target.value })} placeholder="Tìm trong đề bài…" />
              </label>
              <div className="mt-seg" role="group" aria-label="Trạng thái">
                {STATUSES.map((st) => (
                  <button type="button" key={st.id} aria-pressed={filter.status === st.id} onClick={() => patchFilter({ status: st.id })}>
                    {st.label}
                  </button>
                ))}
              </div>
            </div>
            <div className="tc-fchips" role="group" aria-label="Dạng đề">
              <button type="button" className="tc-fchip" aria-pressed={filter.type === 'all'} onClick={() => patchFilter({ type: 'all' })}>
                Mọi dạng đề
                <small>{items.length}</small>
              </button>
              {typeChips.map((c) => (
                <button type="button" key={c.id} className="tc-fchip" aria-pressed={filter.type === c.id} onClick={() => patchFilter({ type: c.id })}>
                  <ToneDots tones={c.tones} />
                  {c.label}
                  <small>{c.count}</small>
                </button>
              ))}
            </div>
          </div>
        )}

        {loading && !items.length ? (
          <ul className="tc-grid" aria-busy="true" aria-label="Đang tải danh sách bài">
            {[0, 1, 2].map((k) => (
              <li key={k} className="tc-ecard is-skel" aria-hidden="true">
                <i />
                <i />
                <i />
                <i />
              </li>
            ))}
          </ul>
        ) : filtered && !shown.length ? (
          <div className="mt-empty tc-noresult">
            <p>
              Không có bài nào khớp bộ lọc
              {filter.q.trim() ? (
                <>
                  {' '}
                  có chữ “<span lang="en">{filter.q.trim()}</span>”
                </>
              ) : null}
              .
            </p>
            <button type="button" className="mt-mini" onClick={() => setFilter(NO_FILTER)}>
              <Icon name="x" />
              Xóa bộ lọc
            </button>
          </div>
        ) : (
          !error || items.length ? (
            <ul className="tc-grid">
              {!filtered && (
                <li className="tc-newcard">
                  <button type="button" onClick={create} disabled={creating || loading}>
                    <span className="tc-newplus" aria-hidden="true">
                      <Icon name="plus" />
                    </span>
                    <b>{creating ? 'Đang tạo…' : 'Bài mới'}</b>
                    <small>{items.length ? 'Dán một đề khác rồi viết cả bài.' : 'Chưa có bài nào. Tạo bài đầu tiên, dán đề rồi viết cả bài.'}</small>
                  </button>
                </li>
              )}
              {shown.map((it) => (
                <EssayCard
                  key={it.e.id}
                  title={it.e.title || ''}
                  updated={it.e.updated_at}
                  typeLabel={it.option?.vi}
                  outline={it.outline}
                  words={it.words}
                  onOpen={() => setOpenId(it.e.id)}
                  onDelete={() => remove(it.e)}
                />
              ))}
            </ul>
          ) : null
        )}
      </div>
    </div>
  )
}

/** Thẻ một bài: mép trên hai màu vế, đề bài, số từ đã viết. */
function EssayCard({
  title,
  updated,
  typeLabel,
  outline,
  words,
  onOpen,
  onDelete,
}: {
  title: string
  updated: string
  typeLabel?: string
  outline?: Outline
  words: number
  onOpen: () => void
  onDelete: () => void
}) {
  const tones = outline?.threads
  const done = words >= MIN_WORDS
  return (
    <li className={tones ? 'tc-ecard' : 'tc-ecard is-untyped'}>
      <span className="tc-estripe" aria-hidden="true">
        <i className={tones ? `t-${tones[0]}` : undefined} />
        <i className={tones ? `t-${tones[1]}` : undefined} />
      </span>
      <span className="tc-etype">
        <ToneDots tones={tones} />
        {typeLabel ?? 'Chưa chọn dạng đề'}
      </span>
      <button type="button" className="tc-eopen" onClick={onOpen}>
        <span className="mt-sr">Mở bài: </span>
        {title ? (
          <span className="tc-eprompt" lang="en">
            {title}
          </span>
        ) : (
          <span className="tc-eprompt is-empty">Bài chưa có đề</span>
        )}
      </button>
      <WordBar words={words} min={MIN_WORDS} />
      <span className="tc-efoot">
        <span>{relTime(updated)}</span>
        {done ? (
          <span className="tc-estate is-done">
            <Icon name="check" />
            Đủ số từ
          </span>
        ) : (
          <span className="tc-estate">{words ? 'Đang làm' : 'Chưa viết'}</span>
        )}
      </span>
      <button type="button" className="tc-edel" onClick={onDelete} title="Xóa bài" aria-label={`Xóa bài ${title || 'chưa có đề'}`}>
        <Icon name="trash" />
      </button>
    </li>
  )
}

// ------------------------------------------------------------------ Trang: làm một bài
function Task2Editor({
  essay,
  onBack,
  onSaved,
  onNavigate,
  aiAccess,
  onSaveWord,
}: PageProps & {
  essay: Task2Essay
  onBack: () => void
  onSaved: (row: Task2Essay) => void
}) {
  const [st, setSt] = useState<CoachState>(() => normalize(essay.data))
  const [leaving, setLeaving] = useState(false)
  // Hướng đang xem trong Tài liệu (null = danh sách 12 hướng)
  const [dir, setDir] = useState<string | null>(null)
  const vocab = useTopicVocab()
  const [docsAsk, setDocsAsk] = useState<{ tab: string } | null>(null)
  const [aiOpen, setAiOpen] = useState(false)
  const sheetRef = useRef<HTMLTextAreaElement>(null)

  // Tự lưu lên cloud
  const { save, saveErr, flush } = useAutosave(st, (s) => CloudApi.updateTask2Essay(essay.id, titleOf(s), s), onSaved)

  const back = async () => {
    setLeaving(true)
    const ok = await flush()
    setLeaving(false)
    if (!ok && !window.confirm('Chưa lưu được thay đổi mới nhất lên cloud. Vẫn quay lại danh sách? Phần chưa lưu sẽ mất.')) return
    onBack()
  }

  const patch = (p: Partial<CoachState>) => setSt((s) => ({ ...s, ...p }))

  // ---------------------------------------------------------------- Cột trái: đề bài
  // App chỉ đoán trong 4 dạng đang luyện; đề thuộc dạng khác thì coi như không đoán được.
  const detected = useMemo(() => {
    const id = detectEssayType(st.prompt)
    return isBookType(id) ? id : null
  }, [st.prompt])
  const option = optionOf(st.typeId, st.choice)

  const brief = (
    <>
      <Field id="tc-prompt" lang="en" rows={3} value={st.prompt} onChange={(v) => patch({ prompt: v, compared: false })} placeholder="Dán nguyên văn đề vào đây" ariaLabel="Chữ của đề bài" />
      <TypeSelect
        value={option?.id ?? ''}
        options={TYPE_OPTIONS.map((o) => ({ id: o.id, label: o.vi }))}
        onChange={(id) => {
          const o = TYPE_OPTIONS.find((x) => x.id === id)
          patch({ typeId: o?.typeId ?? null, choice: o?.choiceId ?? null })
        }}
        canCompare={Boolean(option && detected)}
        compared={st.compared}
        onCompare={() => patch({ compared: true })}
      >
        {st.compared && option && detected && (
          <p className={detected === option.typeId ? 'mt-note' : 'mt-warn'} role="status">
            {detected === option.typeId ? (
              'App cũng nhận ra dạng này. Bạn đọc đúng câu lệnh.'
            ) : (
              <>
                <Icon name="alert" />
                App đoán là {findEssayType(detected)?.vi}. Đọc lại câu lệnh cuối đề: dấu hiệu nào khớp hơn? App chỉ dò từ khóa nên có thể sai, bạn quyết định.
              </>
            )}
          </p>
        )}
      </TypeSelect>
    </>
  )

  // ---------------------------------------------------------------- Trợ lý AI
  const outline = st.typeId ? outlineFor(st.typeId, st.choice ?? defaultChoice(st.typeId, st.prompt)) : undefined
  // Dạng đề có nhiều quan điểm nhưng chung một khung (Đồng ý / Không đồng ý): chọn phía ngay trong cột AI.
  // Dạng Ưu / Nhược điểm thì phía đã nằm trong ô Dạng đề.
  const sides = st.typeId ? OUTLINE_CHOICES[st.typeId] ?? [] : []
  const askSide = sides.length > 0 && !splitChoices(st.typeId).length
  const side = sides.find((c) => c.id === (askSide ? st.ai.stance : st.choice)) ?? sides[0]
  const ai = useCoachAi({
    task: 2,
    prompt: st.prompt,
    typeName: outline && option ? option.vi : '',
    lines: useMemo(() => (outline ? task2Frame(outline, side?.id) : []), [outline, side?.id]),
    frameKey: `${outline?.id ?? ''}.${side?.id ?? ''}`,
    bodies: outline?.bodyNames ?? [],
    stance: side?.label ?? '',
    stances: askSide ? sides : undefined,
    directions: TASK2_DIRECTIONS,
    essay: st.essay,
    sheetRef,
    memo: st.ai,
    onMemo: (update) => setSt((s) => ({ ...s, ai: update(s.ai) })),
    onOpenDirection: (id) => {
      setDir(id)
      setDocsAsk({ tab: 'dirs' })
    },
    onSaveWord,
  })

  // ---------------------------------------------------------------- Tài liệu: 12 hướng phát triển ý (DATA/huong-dan-song-ngu.html mục 3)
  const renderDirections = () => {
    const g = dir ? DIRECTION_GUIDES[dir] : undefined
    if (g && dir) return <DirectionView id={dir} no={findDirection(dir)?.no ?? 0} g={g} onClose={() => setDir(null)} />
    return DIR_GROUPS.map((gr) => (
      <div key={gr.kind} className="tc-field">
        <span className="tc-flabel">
          <b>{gr.label}</b>
        </span>
        <div className="tc-dirs">
          {gr.dirs.map((d) => {
            const x = DIRECTION_GUIDES[d.id]
            return (
              <button key={d.id} type="button" className={`tc-dir t-${gr.tone}`} onClick={() => setDir(d.id)}>
                <span className="tc-gno">{d.no}</span>
                <span className="tc-dirtxt">
                  <b>{x.name.vi}</b>
                  <small lang="en">{x.name.en}</small>
                  <span>{x.question.vi}</span>
                </span>
              </button>
            )
          })}
        </div>
      </div>
    ))
  }

  return (
    <CoachDesk
      onBack={() => void back()}
      leaving={leaving}
      save={save}
      saveErr={saveErr}
      onRetry={() => void flush()}
      brief={brief}
      docs={[{ id: 'dirs', label: '12 hướng', view: dir ?? '', body: renderDirections() }, vocab]}
      docsAsk={docsAsk}
      aside={aiAccess ? { open: aiOpen, onToggle: () => setAiOpen((v) => !v), body: <CoachAi ai={ai} onClose={() => setAiOpen(false)} /> } : undefined}
    >
      <Paper sheetRef={sheetRef} task={2} prompt={st.prompt} value={st.essay} min={MIN_WORDS} onChange={(v) => patch({ essay: v })} onNavigate={onNavigate} />
    </CoachDesk>
  )
}

/** Nội dung một hướng ở mục 3 của tài liệu, đủ các phần theo đúng thứ tự: câu hỏi chính, ý triển khai,
 *  đào sâu bằng 6 câu hỏi, collocation & pattern áp dụng, chuỗi lập luận, đoạn mẫu. */
function DirectionView({ id, no, g, onClose }: { id: string; no: number; g: DirectionGuide; onClose: () => void }) {
  return (
    <section className={`tc-guide ${g.kind === 'actor' ? 't-m' : 't-g'}`} aria-label={`Hướng ${no}: ${g.name.vi}`}>
      <header className="tc-ghead">
        <span className="tc-gno">{no}</span>
        <span className="tc-gname">
          <b>{g.name.vi}</b>
          <small lang="en">{g.name.en}</small>
        </span>
        <span className="mt-tag">{g.kind === 'actor' ? 'Đối tượng · WHO' : 'Khía cạnh · WHAT / WHEN'}</span>
        <button type="button" className="mt-mini" onClick={onClose}>
          <Icon name="left" />
          12 hướng
        </button>
      </header>
      <p className="tc-gq">
        {g.question.vi}
        <small lang="en">{g.question.en}</small>
      </p>

      <DirSection
        title="Ý triển khai"
        en="Ideas to develop"
        hint="Dưới mỗi ý là câu hoàn chỉnh dùng được cho mọi đề (phần bổ sung, không có trong tài liệu): thay “this problem / this policy” bằng chủ đề của đề."
      >
        <ul className="tc-gex is-plain">
          {g.ideas.map((p) => {
            const ex = ideaSentences(id, p.en)
            return (
              <li key={p.vi}>
                <span className="tc-gvi is-main">{p.vi}</span>
                <Rich className="tc-gen is-sub" lang="en" text={p.en} />
                {ex.length > 0 && (
                  <ul className="tc-ideaex" aria-label="Câu hoàn chỉnh">
                    {ex.map((e) => (
                      <li key={e.en}>
                        <Rich className="tc-gen" lang="en" text={e.en} />
                        <span className="tc-gvi">{e.vi}</span>
                      </li>
                    ))}
                  </ul>
                )}
              </li>
            )
          })}
        </ul>
      </DirSection>

      <DirSection
        title="Đào sâu bằng 6 câu hỏi · ý triển khai"
        en="Six questions · ideas to develop"
        hint="Mỗi câu tiếng Anh áp dụng một pattern ở mục 2; nhãn dưới câu là pattern đó và mức độ."
      >
        {SIX_W.map((w) => {
          const row = g.six[w.key]
          return (
            <div key={w.key} className="tc-wblock">
              <p className="tc-gsum">
                <span className="tc-wtag">{w.label}</span>
                <span>{row.vi}</span>
                <Rich lang="en" text={row.en} />
              </p>
              <ol className="tc-gex">
                {row.ex.map((e) => (
                  <li key={e.en}>
                    <Rich className="tc-gen" lang="en" text={e.en} />
                    <span className="tc-gvi">{e.vi}</span>
                    <PatTag pattern={e.pattern} meaning={e.meaning} level={e.level} />
                  </li>
                ))}
              </ol>
            </div>
          )
        })}
      </DirSection>

      <DirSection title="Collocation & pattern áp dụng" en="Collocations & patterns in use">
        <ul className="tc-gex is-plain">
          {g.colls.map((c) => (
            <li key={c.pattern}>
              <PatTag pattern={c.pattern} meaning={c.meaning} level={c.level} />
              <Rich className="tc-gen" lang="en" text={c.en} />
              <span className="tc-gvi">{c.vi}</span>
            </li>
          ))}
        </ul>
      </DirSection>

      <DirSection title="Chuỗi lập luận" en="Line of reasoning">
        <p className="tc-gvi is-main">{g.chain.vi}</p>
        <p className="tc-gen is-sub" lang="en">
          {g.chain.en}
        </p>
      </DirSection>

      <DirSection title="Đoạn mẫu · band 6.0–6.5" en="Model paragraph">
        <p className="tc-gen" lang="en">
          {g.sample.en}
        </p>
        <p className="tc-gvi">{g.sample.vi}</p>
      </DirSection>
    </section>
  )
}

/** Một phần của hướng, tiêu đề song ngữ như tài liệu. */
function DirSection({ title, en, hint, children }: { title: string; en: string; hint?: string; children: ReactNode }) {
  return (
    <div className="tc-gblock tc-dirsec">
      <small>
        {title} <span lang="en">· {en}</span>
      </small>
      {hint && <p className="mt-hint">{hint}</p>}
      {children}
    </div>
  )
}

/** Nhãn pattern dưới câu ví dụ: khung câu, nghĩa (nếu có), mức độ. */
function PatTag({ pattern, meaning, level }: { pattern: string; meaning?: string; level: PatternLevel }) {
  return (
    <span className={`tc-gpat lv-${level}`}>
      <code lang="en">{pattern}</code>
      <span>{meaning ? `${meaning} · ${LEVEL_VI[level]}` : LEVEL_VI[level]}</span>
    </span>
  )
}
