// Trang "Luyện Task 1" — người học tự viết trọn một bài IELTS Writing Task 1, cùng bố cục với Luyện Task 2.
//   Trái: đề bài (chữ + ảnh biểu đồ, lưu ở Supabase Storage) và dạng đề tự chọn (Compare / Trend + Compare).
//   Phải: một trang giấy trắng để viết cả bài, không câu khung, không gợi ý.
//   Nút Tài liệu, mặc định đóng, có 2 tab: bảng công thức của dạng đã chọn (DATA/compare.md · DATA/trendandcompare.md)
//   và từ vựng theo 20 chủ đề (DATA/voc.html).
//   Nút Trợ lý AI, mặc định đóng: cột bên phải giấy, đọc số liệu từ ảnh đề rồi gợi ý theo khung của tài liệu
//   (components/CoachAi.tsx).
// Trang mở ra danh sách bài (bảng task1_essays trên Supabase, đồng bộ app ↔ web); mọi thay đổi tự lưu sau khi ngừng gõ.
// Dữ liệu: src/data/task1Outlines.ts · Ảnh đề: components/PromptImage.tsx (cần chạy supabase/task1_images.sql)
import { useEffect, useMemo, useRef, useState } from 'react'
import '@fontsource/overpass/600.css'
import '@fontsource/overpass/700.css'
import '@fontsource/overpass/800.css'
import '@fontsource/overpass-mono/500.css'
import '@fontsource/overpass-mono/600.css'
import Icon from '../components/Icon'
import { CoachDesk, Field, Paper, Rich, RichTable, ToneDots, TypeSelect, WordBar, clip, countWords, has, relTime, useAutosave } from '../components/CoachKit'
import type { PageKey } from './pages'
import { T1_TYPES, detectT1Type, findT1Type, type T1Block, type T1Type, type T1TypeId } from '../data/task1Outlines'
import type { Tone } from '../data/task2Outlines'
import { CloudApi, type Task1Essay } from '../services/cloud/CloudApiClient'
import { errText, isMissingSchema } from '../services/cloud/cloudError'
import { asT1Image, removeEssayImages, removeT1Images, type T1Image } from '../services/cloud/task1Images'
import { ImageViewer, PromptImageField, useBlockFileDrop } from '../components/PromptImage'
import { useTopicVocab } from '../components/TopicVocab'
import CoachAi, { useCoachAi } from '../components/CoachAi'
import type { SaveWord } from '../components/chat/VocabCards'
import { asMemo, task1Directions, task1Frame, type CoachMemo } from '../services/coachAi'
import '../styles/mindmap.css'
import '../styles/task2coach.css'
import '../styles/task1coach.css'
import '../styles/coachai.css'

// ------------------------------------------------------------------ Trạng thái
// Bản lưu cũ viết từng câu vào ô riêng (lines, fills) và có bước 1 / 2 (step): normalize ghép các câu đó
// thành bài, còn dữ liệu cũ vẫn giữ nguyên trong bài để không mất.
interface T1State {
  prompt: string
  image: T1Image | null // ảnh biểu đồ của đề (Supabase Storage), bài chỉ giữ đường dẫn
  typeId: T1TypeId | null // người học tự chọn, app chỉ đối chiếu khi được hỏi
  compared: boolean
  essay: string // cả bài viết
  ai: CoachMemo // số liệu của biểu đồ và gợi ý của Trợ lý AI
}

const NEED_SQL = 'Chưa có bảng lưu bài Luyện Task 1. Mở Supabase → SQL Editor, chạy file supabase/task1_essays.sql rồi tải lại trang.'
const MIN_WORDS = 150

const INITIAL: T1State = {
  prompt: '',
  image: null,
  typeId: null,
  compared: false,
  essay: '',
  ai: {},
}

/** Bản lưu cũ: câu viết theo ô, khóa `dạng đề.số câu` → mỗi phần Intro / Overview / Body thành một đoạn.
 *  Lấy câu của dạng đang chọn; dạng đó chưa viết gì thì lấy dạng kia. */
function joinOldLines(lines: Record<string, string>, typeId: unknown): string {
  const textOf = (t: T1Type) =>
    t.parts
      .map((p) => p.lines.map((l) => (lines[`${t.id}.${l.no}`] ?? '').trim()).filter(has).join(' '))
      .filter(has)
      .join('\n\n')
  const cur = T1_TYPES.find((t) => t.id === typeId)
  return (cur && textOf(cur)) || (T1_TYPES.map(textOf).find(has) ?? '')
}

/** Hai tuyến màu của một dạng = màu Body 1 và Body 2 (mép thẻ, chấm lọc). */
const threadsOf = (t: T1Type): [Tone, Tone] => {
  const bodies = t.parts.slice(-2).map((p) => (p.tone === 'm' ? 'o' : p.tone))
  return [bodies[0], bodies[1]]
}

/** Dữ liệu một bài đọc từ cloud → trạng thái đủ trường. */
function normalize(raw: unknown): T1State {
  if (!raw || typeof raw !== 'object') return INITIAL
  const s = raw as Partial<T1State> & { lines?: Record<string, string> }
  return {
    ...INITIAL,
    ...s,
    prompt: typeof s.prompt === 'string' ? s.prompt : '',
    image: asT1Image(s.image),
    typeId: findT1Type(s.typeId) ? s.typeId! : null,
    essay: typeof s.essay === 'string' ? s.essay : joinOldLines({ ...s.lines }, s.typeId),
    ai: asMemo(s.ai),
  }
}

/** Tên bài trong danh sách = câu đầu của đề. */
const titleOf = (s: T1State) => clip(s.prompt.trim().replace(/\s+/g, ' '), 140)

// Bộ lọc danh sách — nhớ trong trình duyệt để quay lại trang vẫn còn
type StatusFilter = 'all' | 'doing' | 'done'
interface ListFilter {
  q: string
  type: string // 'all' · id dạng đề · 'none' (chưa chọn dạng)
  status: StatusFilter
}
const FILTER_KEY = 'task1_list_filter'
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

// ------------------------------------------------------------------ Trang: danh sách bài
interface PageProps {
  onNavigate?: (p: PageKey) => void
  /** Tài khoản được dùng AI (bảng chat_access). */
  aiAccess: boolean
  onSaveWord: SaveWord
}

export default function Task1CoachPage({ onNavigate, aiAccess, onSaveWord }: PageProps) {
  const [essays, setEssays] = useState<Task1Essay[]>([])
  const [openId, setOpenId] = useState<string | null>(null)
  const [loading, setLoading] = useState(true)
  const [creating, setCreating] = useState(false)
  const [error, setError] = useState<string | null>(null)
  const [filter, setFilter] = useState<ListFilter>(loadFilter)

  const fail = (e: unknown) => setError(isMissingSchema(e, 'task1_essays') ? NEED_SQL : errText(e))

  const load = async (alive: () => boolean = () => true) => {
    setLoading(true)
    setError(null)
    try {
      const rows = await CloudApi.listTask1Essays()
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

  const items = useMemo(
    () =>
      essays.map((e) => {
        const s = normalize(e.data)
        const type = findT1Type(s.typeId)
        const words = countWords(s.essay)
        return { e, s, type, words, typeKey: type?.id ?? 'none', done: words >= MIN_WORDS }
      }),
    [essays],
  )
  // Nút lọc chỉ hiện dạng đề đang có bài, "chưa chọn" ở cuối
  const typeChips = useMemo(() => {
    const count = (key: string) => items.filter((it) => it.typeKey === key).length
    const chips: { id: string; label: string; tones?: [Tone, Tone]; count: number }[] = T1_TYPES.filter((t) => count(t.id) > 0).map((t) => ({
      id: t.id,
      label: t.en,
      tones: threadsOf(t),
      count: count(t.id),
    }))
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
      const row = await CloudApi.createTask1Essay('', INITIAL)
      setEssays((l) => [row, ...l])
      setOpenId(row.id)
    } catch (e) {
      fail(e)
    } finally {
      setCreating(false)
    }
  }

  const remove = async (e: Task1Essay) => {
    const withImage = normalize(e.data).image ? ' cùng ảnh đề bài' : ''
    if (!window.confirm(`Xóa bài "${e.title || 'chưa có đề'}"${withImage}? Thao tác này không hoàn tác được.`)) return
    setError(null)
    try {
      await CloudApi.deleteTask1Essay(e.id)
      setEssays((l) => l.filter((x) => x.id !== e.id))
      // Bài đã xóa thì ảnh đề cũng không còn chỗ dùng: dọn khỏi kho, lỗi thì bỏ qua (không ảnh hưởng bài)
      if (normalize(e.data).image) void removeEssayImages(e.id).catch(() => undefined)
    } catch (err) {
      fail(err)
    }
  }

  // Editor lưu xong một lần thì cập nhật dòng đó, đẩy lên đầu danh sách
  const onSaved = (row: Task1Essay) => setEssays((l) => [row, ...l.filter((x) => x.id !== row.id)])

  const open = essays.find((e) => e.id === openId)
  if (open) return <Task1Editor key={open.id} essay={open} onBack={() => setOpenId(null)} onSaved={onSaved} onNavigate={onNavigate} aiAccess={aiAccess} onSaveWord={onSaveWord} />

  const patchFilter = (p: Partial<ListFilter>) => setFilter((f) => ({ ...f, ...p }))

  return (
    <div className="page mt-page tc-page">
      <div className="tc-lib">
        <div className="mt-head">
          <div>
            <h1>Luyện Task 1</h1>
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
        ) : !error || items.length ? (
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
                type={it.type}
                hasImage={Boolean(it.s.image)}
                words={it.words}
                onOpen={() => setOpenId(it.e.id)}
                onDelete={() => remove(it.e)}
              />
            ))}
          </ul>
        ) : null}
      </div>
    </div>
  )
}

/** Thẻ một bài: mép trên hai màu thân bài, đề bài, số từ đã viết. */
function EssayCard({
  title,
  updated,
  type,
  hasImage,
  words,
  onOpen,
  onDelete,
}: {
  title: string
  updated: string
  type?: T1Type
  hasImage: boolean
  words: number
  onOpen: () => void
  onDelete: () => void
}) {
  const tones = type ? threadsOf(type) : undefined
  const done = words >= MIN_WORDS
  return (
    <li className={tones ? 'tc-ecard' : 'tc-ecard is-untyped'}>
      <span className="tc-estripe" aria-hidden="true">
        <i className={tones ? `t-${tones[0]}` : undefined} />
        <i className={tones ? `t-${tones[1]}` : undefined} />
      </span>
      <span className="tc-etype">
        <ToneDots tones={tones} />
        {type?.en ?? 'Chưa chọn dạng đề'}
      </span>
      <button type="button" className="tc-eopen" onClick={onOpen}>
        <span className="mt-sr">Mở bài: </span>
        {title ? (
          <span className="tc-eprompt" lang="en">
            {title}
          </span>
        ) : (
          <span className="tc-eprompt is-empty">{hasImage ? 'Đề bài dạng ảnh, chưa dán chữ của đề' : 'Bài chưa có đề'}</span>
        )}
      </button>
      <WordBar words={words} min={MIN_WORDS} />
      <span className="tc-efoot">
        <span className="t1-emeta">
          <span>{relTime(updated)}</span>
          {hasImage && (
            <span className="t1-ehas" title="Bài có ảnh biểu đồ của đề">
              <Icon name="image" />
              Có ảnh đề
            </span>
          )}
        </span>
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
function Task1Editor({
  essay,
  onBack,
  onSaved,
  onNavigate,
  aiAccess,
  onSaveWord,
}: PageProps & {
  essay: Task1Essay
  onBack: () => void
  onSaved: (row: Task1Essay) => void
}) {
  const [st, setSt] = useState<T1State>(() => normalize(essay.data))
  const [leaving, setLeaving] = useState(false)
  const [tab, setTab] = useState<string>('') // phần công thức đang xem trong Tài liệu
  const [viewing, setViewing] = useState(false) // trình xem ảnh đề toàn màn hình
  const vocab = useTopicVocab()
  const [aiOpen, setAiOpen] = useState(false)
  const sheetRef = useRef<HTMLTextAreaElement>(null)
  const stRef = useRef(st)
  stRef.current = st
  // Ảnh đề đã bị thay / xóa: chỉ xóa khỏi kho sau khi bài trên cloud đã thôi trỏ tới nó,
  // để lỡ lưu lỗi hay đóng app giữa chừng thì bài vẫn mở được ảnh cũ.
  const staleImages = useRef(new Set<string>())

  useBlockFileDrop()

  const persist = async (s: T1State) => {
    const row = await CloudApi.updateTask1Essay(essay.id, titleOf(s), s)
    const gone = [...staleImages.current].filter((p) => p !== s.image?.path)
    if (gone.length) {
      gone.forEach((p) => staleImages.current.delete(p))
      void removeT1Images(gone).catch(() => undefined)
    }
    return row
  }
  const { save, saveErr, flush } = useAutosave(st, persist, onSaved)

  const back = async () => {
    setLeaving(true)
    const ok = await flush()
    setLeaving(false)
    if (!ok && !window.confirm('Chưa lưu được thay đổi mới nhất lên cloud. Vẫn quay lại danh sách? Phần chưa lưu sẽ mất.')) return
    onBack()
  }

  const patch = (p: Partial<T1State>) => setSt((s) => ({ ...s, ...p }))

  const setImage = (img: T1Image | null) => {
    const old = stRef.current.image
    if (old && old.path !== img?.path) staleImages.current.add(old.path)
    if (!img) setViewing(false)
    patch({ image: img })
  }

  // ---------------------------------------------------------------- Cột trái: đề bài
  const detected = useMemo(() => detectT1Type(st.prompt), [st.prompt])
  const type = findT1Type(st.typeId)

  const brief = (
    <>
      <PromptImageField essayId={essay.id} image={st.image} onChange={setImage} onView={() => setViewing(true)}>
        <Field
          id="t1-prompt"
          lang="en"
          rows={3}
          value={st.prompt}
          onChange={(v) => patch({ prompt: v, compared: false })}
          placeholder="Dán nguyên văn đề vào đây"
          ariaLabel="Chữ của đề bài"
        />
      </PromptImageField>
      <TypeSelect
        value={type?.id ?? ''}
        options={T1_TYPES.map((t) => ({ id: t.id, label: t.vi }))}
        onChange={(id) => patch({ typeId: findT1Type(id)?.id ?? null })}
        canCompare={Boolean(type && detected)}
        compared={st.compared}
        onCompare={() => patch({ compared: true })}
      >
        {st.compared && type && detected && (
          <p className={detected === type.id ? 'mt-note' : 'mt-warn'} role="status">
            {detected === type.id ? (
              'App cũng nhận ra dạng này. Bạn đọc đúng mốc thời gian.'
            ) : (
              <>
                <Icon name="alert" />
                App đoán là {findT1Type(detected)?.vi}. Đọc lại mốc thời gian trong đề: có mấy năm? App chỉ dò số năm nên có thể sai, bạn quyết định.
              </>
            )}
          </p>
        )}
      </TypeSelect>
    </>
  )

  // ---------------------------------------------------------------- Trợ lý AI
  const ai = useCoachAi({
    task: 1,
    prompt: st.prompt,
    typeName: type?.vi ?? '',
    lines: useMemo(() => (type ? task1Frame(type) : []), [type]),
    frameKey: type?.id ?? '',
    bodies: [],
    stance: '',
    directions: useMemo(() => (type ? task1Directions(type) : []), [type]),
    imagePath: st.image?.path,
    essay: st.essay,
    sheetRef,
    memo: st.ai,
    onMemo: (update) => setSt((s) => ({ ...s, ai: update(s.ai) })),
    onPrompt: (prompt) => patch({ prompt, compared: false }),
    onSaveWord,
  })

  // ---------------------------------------------------------------- Tài liệu: bảng công thức của dạng đề
  const renderGuide = () => {
    if (!type) return <p className="mt-empty">Chọn dạng đề ở phần Đề bài để xem công thức của dạng đó.</p>
    const cur = type.guide.find((g) => g.id === tab) ?? type.guide[0]
    return (
      <section className="tc-guide t-m" aria-label={`Công thức ${type.en}`}>
        <div className="mt-seg tc-gtabs" role="group" aria-label="Phần của bài">
          {type.guide.map((g) => (
            <button type="button" key={g.id} aria-pressed={cur.id === g.id} onClick={() => setTab(g.id)}>
              {g.label}
            </button>
          ))}
        </div>
        {cur.blocks.map((b, i) => (
          <GuideBlock key={i} b={b} />
        ))}
      </section>
    )
  }

  return (
    <>
      <CoachDesk
        onBack={() => void back()}
        leaving={leaving}
        save={save}
        saveErr={saveErr}
        onRetry={() => void flush()}
        brief={brief}
        docs={[{ id: 'guide', label: 'Công thức', view: '', body: renderGuide() }, vocab]}
        aside={aiAccess ? { open: aiOpen, onToggle: () => setAiOpen((v) => !v), body: <CoachAi ai={ai} onClose={() => setAiOpen(false)} /> } : undefined}
      >
        <Paper sheetRef={sheetRef} task={1} prompt={st.prompt} value={st.essay} min={MIN_WORDS} onChange={(v) => patch({ essay: v })} onNavigate={onNavigate} />
      </CoachDesk>
      {viewing && st.image && <ImageViewer image={st.image} prompt={st.prompt} onClose={() => setViewing(false)} />}
    </>
  )
}

// ------------------------------------------------------------------ Bảng công thức
/** Một khối trong bảng công thức: tiêu đề, giải thích, khung công thức, danh sách, bảng, bài mẫu, ghi chú. */
function GuideBlock({ b }: { b: T1Block }) {
  return (
    <div className="tc-gblock t1-block">
      {b.title && <small>{b.title}</small>}
      {b.text && (
        <p>
          <Rich text={b.text} />
        </p>
      )}
      {b.formula && (
        <p className="t1-formula" lang="en">
          {b.formula}
        </p>
      )}
      {b.list && (
        <ul className="tc-gex is-plain">
          {b.list.map((x) => (
            <li key={x}>
              <Rich className="tc-gen" text={x} />
            </li>
          ))}
        </ul>
      )}
      {b.rows && <RichTable head={b.head} rows={b.rows} />}
      {b.essay && (
        <div className="t1-essay" lang="en">
          {b.essay.map((p) => (
            <p key={p}>{p}</p>
          ))}
        </div>
      )}
      {b.note && (
        <p className="tc-gvi">
          <Rich text={b.note} />
        </p>
      )}
    </div>
  )
}
