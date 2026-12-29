// ============================================================
// Chủ đề và pattern cho phần luyện viết câu của Trợ lý: danh sách có sẵn cộng phần
// người dùng đã đổi ở mục Tài liệu. Chỉ lưu phần đã đổi, theo tài khoản
// (cột settings.practice_library). Bản trên máy để mở app là có ngay và dùng được
// lúc mất mạng.
// ============================================================
import { useEffect, useSyncExternalStore } from 'react'
import { PATTERN_GROUPS, type PatternLevel } from '../data/task2Patterns'
import { loadPracticeEdits, savePracticeEdits } from './cloud/chatCloud'
import { isMissingSchema } from './cloud/cloudError'

export interface Topic {
  id: string
  name: string
}
export interface Group {
  id: string
  name: string
}
export interface Pattern {
  id: string
  group: string
  level: PatternLevel
  pattern: string
  meaning: string
  example: string
}

const EXAMPLE_VI = new Map(PATTERN_GROUPS.flatMap((g) => g.items.map((i) => [i.ex, i.exVi])))
/** Bản dịch câu mẫu của pattern có sẵn trong app; pattern tự thêm thì không có */
export const exampleVi = (example: string) => EXAMPLE_VI.get(example)

interface Rows {
  topics: Topic[]
  groups: Group[]
  patterns: Pattern[]
}
export type Kind = keyof Rows

/** Phần khác danh sách có sẵn: dòng trùng id mục có sẵn là bản đã sửa, còn lại là mục tự thêm */
export interface Edits extends Rows {
  hidden: string[] // id mục có sẵn đã ẩn
}

/** Danh sách đang dùng, đã gộp phần người dùng đổi */
export interface Library extends Rows {
  hidden: Rows
  /** base: có sẵn · changed: có sẵn, đã sửa · own: tự thêm */
  origin: (id: string) => 'base' | 'changed' | 'own'
}

const BASE: Rows = {
  topics: [
    'Giáo dục', 'Môi trường', 'Công nghệ', 'Sức khỏe', 'Việc làm', 'Giao thông và đô thị',
    'Gia đình và trẻ em', 'Tội phạm và luật pháp', 'Truyền thông và quảng cáo', 'Du lịch và văn hóa',
    'Kinh tế và tiêu dùng', 'Chính phủ và xã hội',
  ].map((name) => ({ id: `t:${name}`, name })),
  groups: PATTERN_GROUPS.map((g) => ({ id: g.id, name: g.vi })),
  patterns: PATTERN_GROUPS.flatMap((g) =>
    g.items.map((i) => ({
      id: `${g.id}:${i.pattern}`, group: g.id, level: i.level, pattern: i.pattern, meaning: i.vi, example: i.ex,
    })),
  ),
}
const baseIds = new Set([...BASE.topics, ...BASE.groups, ...BASE.patterns].map((x) => x.id))

function merge<T extends { id: string }>(base: T[], edits: T[]): T[] {
  const changed = new Map(edits.map((e) => [e.id, e]))
  return [...base.map((b) => changed.get(b.id) ?? b), ...edits.filter((e) => !baseIds.has(e.id))]
}

export function buildLibrary(edits: Edits): Library {
  const off = new Set(edits.hidden)
  const split = <T extends { id: string }>(rows: T[]) => [rows.filter((x) => !off.has(x.id)), rows.filter((x) => off.has(x.id))]
  const [topics, hiddenTopics] = split(merge(BASE.topics, edits.topics))
  const [groups, hiddenGroups] = split(merge(BASE.groups, edits.groups))
  // Nhóm đang ẩn thì pattern bên trong cũng không dùng; xếp theo thứ tự nhóm
  const all = merge(BASE.patterns, edits.patterns)
  const [patterns, hiddenPatterns] = split(groups.flatMap((g) => all.filter((p) => p.group === g.id)))
  const touched = new Set([...edits.topics, ...edits.groups, ...edits.patterns].map((x) => x.id))
  return {
    topics, groups, patterns,
    hidden: { topics: hiddenTopics, groups: hiddenGroups, patterns: hiddenPatterns },
    origin: (id) => (!baseIds.has(id) ? 'own' : touched.has(id) ? 'changed' : 'base'),
  }
}

// ---------- Các phép đổi (chạy trên bản mới nhất vừa đọc từ máy chủ) ----------
export type Change = (e: Edits) => Edits

/** Thêm mới, hoặc ghi đè dòng cùng id */
export const putRow = <K extends Kind>(kind: K, row: Rows[K][number]): Change => (e) => {
  const rows: { id: string }[] = e[kind]
  const next = rows.some((x) => x.id === row.id) ? rows.map((x) => (x.id === row.id ? row : x)) : [...rows, row]
  return { ...e, [kind]: next }
}

/** Mục tự thêm: xóa hẳn. Mục có sẵn đã sửa: về bản gốc. Xóa nhóm thì xóa cả pattern tự thêm trong đó. */
export const dropRow = (kind: Kind, id: string): Change => (e) => {
  const rows: { id: string }[] = e[kind]
  const next = { ...e, [kind]: rows.filter((x) => x.id !== id) }
  return kind === 'groups' && !baseIds.has(id) ? { ...next, patterns: e.patterns.filter((p) => p.group !== id) } : next
}

export const setHidden = (id: string, hidden: boolean): Change => (e) => ({
  ...e,
  hidden: [...e.hidden.filter((x) => x !== id), ...(hidden ? [id] : [])],
})

// ---------- Trạng thái dùng chung ----------
interface LibraryState {
  userId: string | null
  lib: Library
  /** setup: database chưa có cột practice_library · offline: chưa đọc được máy chủ, đang dùng bản trên máy */
  status: 'loading' | 'ready' | 'setup' | 'offline'
  saving: boolean
}

const cacheKey = (userId: string) => `practice_library_${userId}`

/** Dữ liệu lạ hoặc hỏng thì bỏ dòng đó, không làm hỏng cả trang */
function clean(raw: unknown): Edits {
  const r = (raw && typeof raw === 'object' ? raw : {}) as Record<string, unknown>
  const isText = (v: unknown) => typeof v === 'string' && v !== ''
  const rows = <T>(v: unknown, ...keys: string[]) =>
    (Array.isArray(v) ? v.filter((x) => x && keys.every((k) => isText(x[k]))) : []) as T[]
  return {
    topics: rows<Topic>(r.topics, 'id', 'name'),
    groups: rows<Group>(r.groups, 'id', 'name'),
    patterns: rows<Pattern>(r.patterns, 'id', 'group', 'level', 'pattern', 'meaning', 'example'),
    hidden: Array.isArray(r.hidden) ? r.hidden.filter(isText) : [],
  }
}

function readCache(userId: string): Edits {
  try {
    return clean(JSON.parse(localStorage.getItem(cacheKey(userId)) ?? 'null'))
  } catch {
    return clean(null)
  }
}

let state: LibraryState = { userId: null, lib: buildLibrary(clean(null)), status: 'loading', saving: false }
let version = 0 // tăng mỗi lần lưu, để lượt đọc bắt đầu trước đó không ghi đè bản vừa lưu
const listeners = new Set<() => void>()

function set(patch: Partial<LibraryState>) {
  state = { ...state, ...patch }
  listeners.forEach((fn) => fn())
}

function accept(userId: string, edits: Edits) {
  if (state.userId !== userId) return
  localStorage.setItem(cacheKey(userId), JSON.stringify(edits))
  set({ lib: buildLibrary(edits), status: 'ready' })
}

async function load(userId: string) {
  if (state.userId !== userId) set({ userId, lib: buildLibrary(readCache(userId)), status: 'loading' })
  const at = version
  try {
    const edits = clean(await loadPracticeEdits())
    if (version === at) accept(userId, edits)
  } catch (e) {
    if (version === at && state.userId === userId) set({ status: isMissingSchema(e, 'practice_library') ? 'setup' : 'offline' })
  }
}

export function reloadLibrary() {
  if (state.userId) void load(state.userId)
}

/** Lưu một thay đổi. Đọc lại bản mới nhất trước khi ghi để không đè mất phần vừa đổi ở máy khác. */
export async function changeLibrary(change: Change): Promise<void> {
  const { userId, saving } = state
  if (!userId || saving) throw new Error('Đang lưu thay đổi trước')
  version++
  set({ saving: true })
  try {
    const edits = change(clean(await loadPracticeEdits()))
    await savePracticeEdits(userId, edits)
    accept(userId, edits)
  } catch (e) {
    if (isMissingSchema(e, 'practice_library')) set({ status: 'setup' })
    throw e
  } finally {
    version++
    set({ saving: false })
  }
}

export function usePracticeLibrary(userId: string | undefined): LibraryState {
  const s = useSyncExternalStore(
    (fn) => {
      listeners.add(fn)
      return () => listeners.delete(fn)
    },
    () => state,
  )
  useEffect(() => {
    if (!userId) return
    const refresh = () => void load(userId) // quay lại cửa sổ: lấy phần vừa đổi ở máy khác
    refresh()
    window.addEventListener('focus', refresh)
    return () => window.removeEventListener('focus', refresh)
  }, [userId])
  return s
}
