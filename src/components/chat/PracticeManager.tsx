// Màn Quản lý của Trợ lý — thêm, sửa, bỏ chủ đề và pattern dùng khi ra câu luyện viết.
// Mở từ nút Quản lý ở bảng "Luyện viết câu theo pattern", thay chỗ khung chat.
//  - Mục có sẵn: bỏ đi chỉ là ẩn, khôi phục được; sửa rồi vẫn về được bản gốc.
//  - Mục tự thêm: xóa là mất hẳn nên phải hỏi lại.
// Cách gộp và lưu theo tài khoản: src/services/practiceLibrary.ts
import { useCallback, useEffect, useId, useRef, useState, type FormEvent, type ReactNode } from 'react'
import ConfirmDialog from '../ConfirmDialog'
import Icon from '../Icon'
import { useAuth } from '../../contexts/AuthContext'
import type { PatternLevel } from '../../data/task2Patterns'
import { LEVELS } from '../../services/chatPractice'
import { errReason, isMissingSchema } from '../../services/cloud/cloudError'
import { foldQuery } from '../../services/docSearch'
import {
  changeLibrary, dropRow, putRow, reloadLibrary, setHidden, usePracticeLibrary,
  type Change, type Group, type Kind, type Library, type Pattern, type Topic,
} from '../../services/practiceLibrary'
import '../../styles/practicemanager.css'

const levelLabel = (id: string) => LEVELS.find((l) => l.id === id)?.label ?? ''
const tidy = (s: string) => s.replace(/\s+/g, ' ').trim()
const same = (a: string, b: string) => tidy(a).toLowerCase() === tidy(b).toLowerCase()

const saveError = (e: unknown) =>
  isMissingSchema(e, 'practice_library')
    ? 'Chưa lưu được: cần chạy file supabase/practice_library.sql trên Supabase trước.'
    : `Chưa lưu được: ${errReason(e)}. Hãy thử lại.`

// Chữ đang gõ dở, giữ lại khi chuyển tab hoặc sang trang khác. Khóa: id mục đang sửa, hoặc "new:…"
const drafts = new Map<string, unknown>()

function useDraft<T>(key: string, initial: T) {
  const [value, setValue] = useState<T>(() => (drafts.get(key) as T | undefined) ?? initial)
  const change = (next: T) => {
    drafts.set(key, next)
    setValue(next)
  }
  return [value, change, () => drafts.delete(key)] as const
}

/** Mở/đóng ô sửa; đóng lại thì con trỏ về nút đã mở */
function useEditing(key: string) {
  const [editing, setEditing] = useState(() => drafts.has(key))
  const opener = useRef<HTMLButtonElement>(null)
  const was = useRef(editing)
  useEffect(() => {
    if (was.current && !editing) opener.current?.focus()
    was.current = editing
  }, [editing])
  return { editing, setEditing, opener }
}

interface Notice {
  text: string
  error?: boolean
  undo?: () => void
}

/** Việc các dòng cần gọi lên màn Quản lý */
interface Actions {
  lib: Library
  locked: boolean
  /** Lưu rồi báo xong; lỗi thì ném ra để ô nhập hiện tại chỗ và giữ nguyên chữ đã gõ */
  save: (change: Change, done: string) => Promise<void>
  /** Như save nhưng lỗi hiện ở thanh thông báo */
  run: (change: Change, done: string, undo?: Change) => void
  remove: (kind: Kind, id: string, name: string) => void
}

export default function PracticeManager() {
  const { user } = useAuth()
  const { lib, status, saving } = usePracticeLibrary(user?.id)
  const [tab, setTab] = useState<'topics' | 'patterns'>('topics')
  const [notice, setNotice] = useState<Notice | null>(null)
  const [deleting, setDeleting] = useState<{ kind: Kind; id: string; name: string } | null>(null)
  const cancelDelete = useCallback(() => setDeleting(null), [])

  useEffect(() => {
    if (!notice || notice.error) return
    const timer = setTimeout(() => setNotice(null), 8000)
    return () => clearTimeout(timer)
  }, [notice])

  const save = async (change: Change, done: string) => {
    setNotice(null)
    await changeLibrary(change)
    setNotice({ text: done })
  }
  const run = (change: Change, done: string, undo?: Change) => {
    setNotice(null)
    changeLibrary(change).then(
      () => setNotice({ text: done, undo: undo && (() => run(undo, 'Đã hoàn tác.')) }),
      (e) => setNotice({ text: saveError(e), error: true }),
    )
  }
  const remove = (kind: Kind, id: string, name: string) => {
    if (lib.origin(id) === 'own') setDeleting({ kind, id, name })
    else run(setHidden(id, true), `Đã ẩn “${name}”.`, setHidden(id, false))
  }
  const actions: Actions = { lib, locked: saving || status === 'loading' || status === 'setup', save, run, remove }

  return (
    <div className="chat-scrollwrap">
      <div className="chat-scroll lib-scroll">
        <div className="lib-page" aria-busy={status === 'loading'}>
          <p className="lib-intro">
            Trợ lý lấy chủ đề và pattern ở đây để ra câu luyện viết. Thay đổi được lưu theo tài khoản, máy nào cũng thấy.
          </p>

          {(status === 'setup' || status === 'offline') && (
            <div className="lib-alert" role="alert">
              <Icon name="alert" />
              {status === 'setup' ? (
                <p>
                  Chưa thêm, bớt được. Hãy chạy file <code>supabase/practice_library.sql</code> trong SQL Editor của Supabase,
                  rồi bấm Tải lại.
                </p>
              ) : (
                <p>Chưa tải được thay đổi mới nhất, đang hiện bản lưu trên máy này. Kiểm tra kết nối mạng.</p>
              )}
              <button type="button" className="btn small" onClick={reloadLibrary}>
                Tải lại
              </button>
            </div>
          )}

          <div className="lib-tabs" role="group" aria-label="Chọn danh sách">
            <button type="button" aria-pressed={tab === 'topics'} onClick={() => setTab('topics')}>
              Chủ đề <span>{lib.topics.length}</span>
            </button>
            <button type="button" aria-pressed={tab === 'patterns'} onClick={() => setTab('patterns')}>
              Pattern <span>{lib.patterns.length}</span>
            </button>
          </div>

          {tab === 'topics' ? <Topics {...actions} /> : <Patterns {...actions} />}
        </div>
      </div>

      <div className="lib-live" role="status">
        {notice && (
          <div className={notice.error ? 'lib-notice is-error' : 'lib-notice'}>
            <span>{notice.text}</span>
            {notice.undo && (
              <button type="button" className="btn small" onClick={notice.undo}>
                Hoàn tác
              </button>
            )}
            <button type="button" className="chat-ibtn" onClick={() => setNotice(null)} aria-label="Đóng thông báo">
              <Icon name="x" />
            </button>
          </div>
        )}
      </div>

      <ConfirmDialog
        open={deleting !== null}
        title={{ topics: 'Xóa chủ đề?', groups: 'Xóa nhóm?', patterns: 'Xóa pattern?' }[deleting?.kind ?? 'topics']}
        body={deleting && `“${deleting.name}” sẽ bị xóa hẳn, không khôi phục được.${deleting.kind === 'groups' ? groupLoss(lib, deleting.id) : ''}`}
        confirmLabel="Xóa hẳn"
        danger
        onConfirm={() => {
          if (deleting) run(dropRow(deleting.kind, deleting.id), `Đã xóa “${deleting.name}”.`)
          setDeleting(null)
        }}
        onCancel={cancelDelete}
      />
    </div>
  )
}

/** Xóa một nhóm tự thêm thì pattern bên trong ra sao */
function groupLoss(lib: Library, id: string): string {
  const inside = [...lib.patterns, ...lib.hidden.patterns].filter((p) => p.group === id)
  const own = inside.filter((p) => lib.origin(p.id) === 'own').length
  return [
    own ? ` ${own} pattern bạn đã thêm trong nhóm cũng bị xóa.` : '',
    inside.length > own ? ` ${inside.length - own} pattern có sẵn trong nhóm sẽ về lại nhóm cũ.` : '',
  ].join('')
}

// ================================================================== Chủ đề
function Topics(a: Actions) {
  const { lib } = a
  return (
    <>
      <div className="lib-new">
        <NameForm draftKey="new:topic" label="Chủ đề mới" placeholder="Ví dụ: Thể thao" submitLabel="Thêm chủ đề" {...topicRules(a)} />
      </div>
      {lib.topics.length ? (
        <ul className="lib-card">
          {lib.topics.map((t) => (
            <TopicRow key={t.id} topic={t} a={a} />
          ))}
        </ul>
      ) : (
        <p className="lib-empty">Chưa có chủ đề nào. Trợ lý cần ít nhất một chủ đề để ra câu.</p>
      )}
      <HiddenList a={a} rows={[{ title: 'Chủ đề', items: lib.hidden.topics.map((t) => [t.id, t.name]) }]} />
    </>
  )
}

function topicRules({ lib, locked, save }: Actions, topic?: Topic) {
  return {
    locked,
    check: (name: string) =>
      lib.topics.some((t) => t.id !== topic?.id && same(t.name, name))
        ? 'Chủ đề này đã có.'
        : lib.hidden.topics.some((t) => same(t.name, name))
          ? 'Chủ đề này đang ẩn. Hãy khôi phục ở cuối danh sách.'
          : '',
    onSave: (name: string) =>
      save(putRow('topics', { id: topic?.id ?? crypto.randomUUID(), name }), topic ? `Đã lưu “${name}”.` : `Đã thêm “${name}”.`),
  }
}

function TopicRow({ topic, a }: { topic: Topic; a: Actions }) {
  const { editing, setEditing, opener } = useEditing(topic.id)
  return (
    <li className="lib-row">
      {editing ? (
        <NameForm draftKey={topic.id} initial={topic.name} label="Tên chủ đề" submitLabel="Lưu" onClose={() => setEditing(false)} {...topicRules(a, topic)} />
      ) : (
        <>
          <div className="lib-main">
            <b>{topic.name}</b>
            <Origin a={a} id={topic.id} />
          </div>
          <RowActions a={a} kind="topics" id={topic.id} name={topic.name} opener={opener} onEdit={() => setEditing(true)} />
        </>
      )}
    </li>
  )
}

// ================================================================== Pattern
function Patterns(a: Actions) {
  const { lib, locked, save } = a
  const [query, setQuery] = useState('')
  const [open, setOpen] = useState<string[]>(() => [
    ...lib.groups.filter((g) => drafts.has(`new:${g.id}`)).map((g) => g.id),
    ...lib.patterns.filter((p) => drafts.has(p.id)).map((p) => p.group),
  ])
  const { editing: adding, setEditing: setAdding, opener } = useEditing('new:group')

  const q = foldQuery(query)
  const hits = q
    ? lib.patterns.filter((p) => {
        const group = lib.groups.find((g) => g.id === p.group)
        return foldQuery(`${p.pattern} ${p.meaning} ${p.example} ${group?.name}`).includes(q)
      })
    : lib.patterns
  const groups = q ? lib.groups.filter((g) => hits.some((p) => p.group === g.id)) : lib.groups
  const show = (id: string) => setOpen((o) => [...new Set([...o, id])])

  return (
    <>
      <div className="lib-tools">
        <label className="lib-search">
          <Icon name="search" />
          <input
            type="search"
            value={query}
            onChange={(e) => setQuery(e.target.value)}
            placeholder="Tìm pattern, nghĩa, câu mẫu"
            aria-label="Tìm pattern, nghĩa hoặc câu mẫu"
          />
        </label>
        <button ref={opener} type="button" className="btn" onClick={() => setAdding(true)} disabled={locked || adding}>
          <Icon name="plus" /> Thêm nhóm
        </button>
      </div>
      {adding && (
        <div className="lib-new">
          <NameForm
            draftKey="new:group"
            label="Tên nhóm mới"
            placeholder="Ví dụ: Nêu số liệu"
            submitLabel="Thêm nhóm"
            locked={locked}
            check={groupCheck(lib)}
            onSave={async (name) => {
              const id = crypto.randomUUID()
              await save(putRow('groups', { id, name }), `Đã thêm nhóm “${name}”. Nhóm nằm ở cuối danh sách.`)
              show(id)
            }}
            onClose={() => setAdding(false)}
          />
        </div>
      )}
      {q !== '' && (
        <p className="lib-count" role="status">
          {hits.length ? `Tìm thấy ${hits.length} pattern.` : `Không có pattern nào khớp “${query.trim()}”.`}
        </p>
      )}
      {!lib.groups.length && <p className="lib-empty">Chưa có nhóm nào. Bấm “Thêm nhóm” để bắt đầu.</p>}
      {groups.map((g) => (
        <GroupCard
          key={g.id}
          group={g}
          items={hits.filter((p) => p.group === g.id)}
          open={q !== '' || open.includes(g.id)}
          fixedOpen={q !== ''}
          onToggle={() => setOpen((o) => (o.includes(g.id) ? o.filter((x) => x !== g.id) : [...o, g.id]))}
          onMoved={show}
          a={a}
        />
      ))}
      <HiddenList
        a={a}
        rows={[
          { title: 'Nhóm', items: lib.hidden.groups.map((g) => [g.id, g.name]) },
          { title: 'Pattern', items: lib.hidden.patterns.map((p) => [p.id, p.pattern]) },
        ]}
      />
    </>
  )
}

const groupCheck = (lib: Library, id?: string) => (name: string) =>
  lib.groups.some((g) => g.id !== id && same(g.name, name))
    ? 'Nhóm này đã có.'
    : lib.hidden.groups.some((g) => same(g.name, name))
      ? 'Nhóm này đang ẩn. Hãy khôi phục ở cuối danh sách.'
      : ''

function GroupCard({
  group, items, open, fixedOpen, onToggle, onMoved, a,
}: {
  group: Group
  items: Pattern[]
  open: boolean
  fixedOpen: boolean // đang tìm: luôn mở
  onToggle: () => void
  onMoved: (group: string) => void
  a: Actions
}) {
  const { editing, setEditing, opener } = useEditing(group.id)
  const add = useEditing(`new:${group.id}`)
  const bodyId = useId()
  return (
    <section className="lib-card">
      <div className="lib-row lib-group">
        {editing ? (
          <NameForm
            draftKey={group.id}
            initial={group.name}
            label="Tên nhóm"
            submitLabel="Lưu"
            locked={a.locked}
            check={groupCheck(a.lib, group.id)}
            onSave={(name) => a.save(putRow('groups', { id: group.id, name }), `Đã lưu “${name}”.`)}
            onClose={() => setEditing(false)}
          />
        ) : (
          <>
            <button type="button" className="lib-toggle" onClick={onToggle} aria-expanded={open} aria-controls={bodyId} disabled={fixedOpen}>
              <Icon name={open ? 'down' : 'right'} />
              <b>{group.name}</b>
              <span>{items.length} pattern</span>
              <Origin a={a} id={group.id} />
            </button>
            <RowActions a={a} kind="groups" id={group.id} name={group.name} opener={opener} onEdit={() => setEditing(true)} />
          </>
        )}
      </div>
      {open && (
        <div id={bodyId}>
          {items.length > 0 ? (
            <ul>
              {items.map((p) => (
                <PatternRow key={p.id} row={p} a={a} onMoved={onMoved} />
              ))}
            </ul>
          ) : (
            <p className="lib-empty">Nhóm này chưa có pattern nào.</p>
          )}
          <div className="lib-row">
            {add.editing ? (
              <PatternForm
                draftKey={`new:${group.id}`}
                initial={{ group: group.id, level: 'basic', pattern: '', meaning: '', example: '' }}
                submitLabel="Thêm pattern"
                a={a}
                onSaved={onMoved}
                onClose={() => add.setEditing(false)}
              />
            ) : (
              <button ref={add.opener} type="button" className="btn small" onClick={() => add.setEditing(true)} disabled={a.locked}>
                <Icon name="plus" /> Thêm pattern vào nhóm này
              </button>
            )}
          </div>
        </div>
      )}
    </section>
  )
}

function PatternRow({ row, a, onMoved }: { row: Pattern; a: Actions; onMoved: (group: string) => void }) {
  const { editing, setEditing, opener } = useEditing(row.id)
  const { id, ...fields } = row
  return (
    <li className="lib-row">
      {editing ? (
        <PatternForm draftKey={id} id={id} initial={fields} submitLabel="Lưu" a={a} onSaved={onMoved} onClose={() => setEditing(false)} />
      ) : (
        <>
          <div className="lib-main">
            <b>{row.pattern}</b>
            <span className="lib-tag">{levelLabel(row.level)}</span>
            <Origin a={a} id={id} />
            <p>{row.meaning}</p>
            <p lang="en">{row.example}</p>
          </div>
          <RowActions a={a} kind="patterns" id={id} name={row.pattern} opener={opener} onEdit={() => setEditing(true)} />
        </>
      )}
    </li>
  )
}

// ================================================================== Ô nhập
function Field({ label, error, children }: { label: string; error?: string; children: ReactNode }) {
  return (
    <label className="lib-field">
      <span>{label}</span>
      {children}
      {error && (
        <em role="alert">
          <Icon name="alert" /> {error}
        </em>
      )}
    </label>
  )
}

/** Một ô tên: chủ đề hoặc nhóm. Không có onClose thì ô luôn mở, lưu xong để trống cho lần sau. */
function NameForm({
  draftKey, initial = '', label, placeholder, submitLabel, locked, check, onSave, onClose,
}: {
  draftKey: string
  initial?: string
  label: string
  placeholder?: string
  submitLabel: string
  locked: boolean
  check: (name: string) => string
  onSave: (name: string) => Promise<void>
  onClose?: () => void
}) {
  const [name, setName, forget] = useDraft(draftKey, initial)
  const [error, setError] = useState('')
  const submit = async (e: FormEvent) => {
    e.preventDefault()
    if (locked) return
    const value = tidy(name)
    const problem = value ? check(value) : 'Hãy nhập tên.'
    setError(problem)
    if (problem) return
    try {
      await onSave(value)
      setName('')
      forget()
      onClose?.()
    } catch (err) {
      setError(saveError(err))
    }
  }
  return (
    <form className="lib-form is-name" onSubmit={(e) => void submit(e)}>
      <Field label={label} error={error}>
        <input
          autoFocus={onClose !== undefined}
          value={name}
          maxLength={60}
          placeholder={placeholder}
          aria-invalid={error !== ''}
          onChange={(e) => {
            setName(e.target.value)
            setError('')
          }}
        />
      </Field>
      <FormButtons locked={locked} submitLabel={submitLabel} onCancel={onClose && (() => (forget(), onClose()))} />
    </form>
  )
}

type PatternFields = Omit<Pattern, 'id'>

function PatternForm({
  draftKey, id, initial, submitLabel, a, onSaved, onClose,
}: {
  draftKey: string
  id?: string // có id là đang sửa
  initial: PatternFields
  submitLabel: string
  a: Actions
  onSaved: (group: string) => void
  onClose: () => void
}) {
  const { lib, locked, save } = a
  const [v, setV, forget] = useDraft(draftKey, initial)
  const [errors, setErrors] = useState<Partial<Record<keyof PatternFields | 'save', string>>>({})
  const change = (patch: Partial<PatternFields>) => {
    setV({ ...v, ...patch })
    setErrors({})
  }
  const submit = async (e: FormEvent) => {
    e.preventDefault()
    if (locked) return
    const row = { ...v, pattern: tidy(v.pattern), meaning: tidy(v.meaning), example: tidy(v.example) }
    const twin = [...lib.patterns, ...lib.hidden.patterns].find((p) => p.id !== id && same(p.pattern, row.pattern))
    const groupName = lib.groups.find((g) => g.id === twin?.group)?.name
    const found: typeof errors = {
      pattern: !row.pattern
        ? 'Hãy nhập công thức.'
        : twin && (lib.patterns.includes(twin) ? `Pattern này đã có trong nhóm “${groupName}”.` : 'Pattern này đang ẩn. Hãy khôi phục ở cuối trang.'),
      meaning: row.meaning ? undefined : 'Hãy nhập nghĩa tiếng Việt.',
      example: row.example ? undefined : 'Hãy nhập một câu mẫu, Trợ lý dựa vào đó để ra câu.',
    }
    setErrors(found)
    if (Object.values(found).some(Boolean)) return
    try {
      await save(putRow('patterns', { id: id ?? crypto.randomUUID(), ...row }), id ? `Đã lưu “${row.pattern}”.` : `Đã thêm “${row.pattern}”.`)
      forget()
      onSaved(row.group)
      onClose()
    } catch (err) {
      setErrors({ save: saveError(err) })
    }
  }
  const text = (key: 'pattern' | 'meaning' | 'example', label: string, placeholder: string, max: number) => (
    <Field label={label} error={errors[key]}>
      <input
        autoFocus={key === 'pattern'}
        value={v[key]}
        maxLength={max}
        placeholder={placeholder}
        lang={key === 'meaning' ? 'vi' : 'en'}
        aria-invalid={Boolean(errors[key])}
        onChange={(e) => change({ [key]: e.target.value })}
      />
    </Field>
  )
  return (
    <form className="lib-form" onSubmit={(e) => void submit(e)}>
      {text('pattern', 'Công thức', 'Ví dụ: be likely to do sth', 120)}
      {text('meaning', 'Nghĩa tiếng Việt', 'Ví dụ: có khả năng làm gì', 150)}
      {text('example', 'Câu mẫu tiếng Anh', 'Ví dụ: Young people are likely to move to cities.', 300)}
      <div className="lib-pair">
        <Field label="Nhóm">
          <select value={v.group} onChange={(e) => change({ group: e.target.value })}>
            {lib.groups.map((g) => (
              <option key={g.id} value={g.id}>
                {g.name}
              </option>
            ))}
          </select>
        </Field>
        <Field label="Mức độ">
          <select value={v.level} onChange={(e) => change({ level: e.target.value as PatternLevel })}>
            {LEVELS.map((l) => (
              <option key={l.id} value={l.id}>
                {l.label}
              </option>
            ))}
          </select>
        </Field>
      </div>
      {errors.save && (
        <p className="lib-formerror" role="alert">
          <Icon name="alert" /> {errors.save}
        </p>
      )}
      <FormButtons locked={locked} submitLabel={submitLabel} onCancel={() => (forget(), onClose())} />
    </form>
  )
}

function FormButtons({ locked, submitLabel, onCancel }: { locked: boolean; submitLabel: string; onCancel?: () => void }) {
  return (
    <div className="lib-formbtns">
      <button type="submit" className="btn primary" disabled={locked}>
        {submitLabel}
      </button>
      {onCancel && (
        <button type="button" className="btn" onClick={onCancel}>
          Hủy
        </button>
      )}
    </div>
  )
}

// ================================================================== Mảnh dùng chung
function Origin({ a, id }: { a: Actions; id: string }) {
  const from = a.lib.origin(id)
  return from === 'base' ? null : <span className="lib-tag is-own">{from === 'own' ? 'Tự thêm' : 'Đã sửa'}</span>
}

function RowActions({
  a, kind, id, name, opener, onEdit,
}: {
  a: Actions
  kind: Kind
  id: string
  name: string
  opener: React.RefObject<HTMLButtonElement>
  onEdit: () => void
}) {
  const from = a.lib.origin(id)
  const removeLabel = from === 'own' ? `Xóa “${name}”` : `Ẩn “${name}”`
  return (
    <div className="lib-actions">
      {from === 'changed' && (
        <button type="button" className="btn small" onClick={() => a.run(dropRow(kind, id), 'Đã về bản gốc.')} disabled={a.locked}>
          Về bản gốc
        </button>
      )}
      <button ref={opener} type="button" className="chat-ibtn" onClick={onEdit} disabled={a.locked} aria-label={`Sửa “${name}”`} title="Sửa">
        <Icon name="pencil" />
      </button>
      <button
        type="button"
        className="chat-ibtn is-remove"
        onClick={() => a.remove(kind, id, name)}
        disabled={a.locked}
        aria-label={removeLabel}
        title={from === 'own' ? 'Xóa' : 'Ẩn, khôi phục được'}
      >
        <Icon name={from === 'own' ? 'trash' : 'x'} />
      </button>
    </div>
  )
}

function HiddenList({ a, rows }: { a: Actions; rows: { title: string; items: string[][] }[] }) {
  const count = rows.reduce((n, r) => n + r.items.length, 0)
  if (!count) return null
  return (
    <details className="lib-card lib-hidden">
      <summary>
        Đã ẩn <span>{count}</span>
      </summary>
      <ul>
        {rows.flatMap((r) =>
          r.items.map(([id, name]) => (
            <li key={id} className="lib-row">
              <div className="lib-main">
                <b>{name}</b>
                {rows.length > 1 && <span className="lib-tag">{r.title}</span>}
              </div>
              <button
                type="button"
                className="btn small"
                onClick={() => a.run(setHidden(id, false), `Đã khôi phục “${name}”.`)}
                disabled={a.locked}
                aria-label={`Khôi phục “${name}”`}
              >
                Khôi phục
              </button>
            </li>
          )),
        )}
      </ul>
    </details>
  )
}
