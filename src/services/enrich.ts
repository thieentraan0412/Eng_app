// ============================================================
// EnrichService — gợi ý Collocation / Pattern / Câu ví dụ (online, miễn phí).
//  • Datamuse (api.datamuse.com): từ hay đứng trước/sau -> collocation & pattern
//  • Free Dictionary (dictionaryapi.dev): câu ví dụ thật
//  • Bộ pattern Task 2 có sẵn trong app: pattern soạn tay, kèm nghĩa, xếp trước
// Cần internet. Lỗi/không có mạng -> trả mảng rỗng (app vẫn chạy offline).
// ============================================================

import { PATTERN_GROUPS } from '../data/task2Patterns'

export interface Enrichment {
  collocations: string[]
  patterns: string[]
  examples: string[]
  examplesByPos: Record<string, string[]> // ví dụ gom theo từ loại (n, v, adj…)
  pos: string[] // từ loại (đã rút gọn: n, v, adj, adv…)
}

// Rút gọn tên từ loại (Free Dictionary trả "noun", "verb"…) -> nhãn ngắn
const POS_SHORT: Record<string, string> = {
  noun: 'n',
  verb: 'v',
  adjective: 'adj',
  adverb: 'adv',
  pronoun: 'pron',
  preposition: 'prep',
  conjunction: 'conj',
  interjection: 'interj',
  determiner: 'det',
  numeral: 'num',
  article: 'art',
}
export function shortPos(pos: string): string {
  return POS_SHORT[pos.trim().toLowerCase()] ?? pos.trim().toLowerCase()
}

// Từ chức năng (mạo từ, giới từ, trợ động từ…) — bỏ khi dựng collocation
const STOP = new Set([
  'the', 'a', 'an', 'and', 'or', 'but', 'of', 'to', 'in', 'on', 'at', 'for', 'is', 'was', 'are',
  'be', 'been', 'am', 'it', 'this', 'that', 'these', 'those', 'no', 'not', 'as', 'with', 'by',
  'from', 'his', 'her', 'their', 'its', 'my', 'your', 'our', 'i', 'you', 'he', 'she', 'we', 'they',
  'will', 'would', 'can', 'could', 'has', 'have', 'had', 'do', 'does', 'did', 'so',
  'may', 'might', 'must', 'should', 'shall', 'cannot', 'being', 'if', 'than', 'then', 'there', 'here',
  'who', 'whom', 'whose', 'which', 'what', 'when', 'where', 'why', 'how', 'because', 'while', 'until',
  'me', 'him', 'us', 'them', 'himself', 'herself', 'itself', 'themselves', 'myself', 'yourself',
  'were', 'very', 'too', 'also', 'only', 'just', 'even', 'became', 'become',
])
// Giới từ/tiểu từ dùng để dựng mẫu câu (pattern) — mở rộng để nhiều từ có pattern hơn
const PREPS = [
  'to', 'for', 'of', 'in', 'on', 'at', 'with', 'about', 'from', 'into', 'as', 'over',
  'against', 'between', 'through', 'under', 'without', 'upon', 'towards', 'toward', 'after',
  'before', 'by', 'off', 'out', 'up', 'down', 'around', 'along', 'across', 'beyond',
]

// Số đếm / lượng từ — là collocation kém (two main, three main…), bỏ khi dựng collocation
const NUM_QUANT = new Set([
  'one', 'two', 'three', 'four', 'five', 'six', 'seven', 'eight', 'nine', 'ten', 'many', 'much',
  'few', 'several', 'whose', 'each', 'every', 'any', 'all', 'both', 'some', 'most', 'more', 'less',
  'various', 'certain', 'such', 'other', 'another', 'same', 'own', 'first', 'second', 'third',
])

function isContent(t: string): boolean {
  return /^[a-z][a-z-]*$/.test(t) && t.length > 1 && !STOP.has(t)
}
// Collocation chất lượng: là từ nội dung và KHÔNG phải số đếm/lượng từ
function isGoodColloc(t: string): boolean {
  return isContent(t) && !NUM_QUANT.has(t)
}

function dedupe(arr: string[]): string[] {
  return [...new Set(arr.map((s) => s.trim()).filter(Boolean))]
}

interface DMWord {
  word: string
  score?: number
}

// null = không gọi được dịch vụ
async function datamuse(rel: 'rel_bga' | 'rel_bgb', word: string): Promise<DMWord[] | null> {
  try {
    const res = await fetch(
      `https://api.datamuse.com/words?${rel}=${encodeURIComponent(word)}&max=40`,
      { signal: AbortSignal.timeout(6000) },
    )
    if (!res.ok) return null
    return (await res.json()) as DMWord[]
  } catch {
    return null
  }
}

// Câu ví dụ + từ loại từ Free Dictionary API (một lần gọi).
// Ví dụ được gom thêm THEO TỪ LOẠI (examplesByPos) để lưu đúng loại người dùng chọn.
async function fetchDictionary(
  word: string,
): Promise<{ examples: string[]; pos: string[]; examplesByPos: Record<string, string[]> }> {
  try {
    const res = await fetch(
      `https://api.dictionaryapi.dev/api/v2/entries/en/${encodeURIComponent(word)}`,
    )
    if (!res.ok) return { examples: [], pos: [], examplesByPos: {} }
    const data = (await res.json()) as {
      meanings?: { partOfSpeech?: string; definitions?: { example?: string }[] }[]
    }[]
    const examples: string[] = []
    const pos: string[] = []
    const byPos: Record<string, string[]> = {}
    for (const entry of data)
      for (const m of entry.meanings ?? []) {
        const p = m.partOfSpeech ? shortPos(m.partOfSpeech) : ''
        if (p) pos.push(p)
        for (const d of m.definitions ?? [])
          if (d.example) {
            examples.push(d.example)
            if (p) (byPos[p] ??= []).push(d.example)
          }
      }
    for (const p of Object.keys(byPos)) byPos[p] = dedupe(byPos[p]).slice(0, 10)
    return { examples: dedupe(examples).slice(0, 10), pos: dedupe(pos), examplesByPos: byPos }
  } catch {
    return { examples: [], pos: [], examplesByPos: {} }
  }
}

// Tìm câu ví dụ chứa một cụm từ (collocation/pattern) hoặc từ khóa — nguồn Tatoeba.
// Tatoeba trả ~10 câu/trang -> gọi song song nhiều trang cho đủ `limit` (tối đa 3 trang).
export async function searchSentences(query: string, limit = 6): Promise<string[]> {
  const q = query.trim()
  if (q.length < 2) return []

  const fetchPage = async (page: number): Promise<string[]> => {
    try {
      const res = await fetch(
        `https://tatoeba.org/en/api_v0/search?query=${encodeURIComponent(q)}&from=eng&sort=relevance` +
          (page > 1 ? `&page=${page}` : ''),
      )
      if (!res.ok) return []
      const data = (await res.json()) as { results?: { text?: string }[] }
      return (data.results ?? []).map((r) => r.text ?? '').filter(Boolean)
    } catch {
      return []
    }
  }

  const pages = Math.min(Math.ceil(limit / 10), 3)
  const all = await Promise.all(Array.from({ length: pages }, (_, i) => fetchPage(i + 1)))
  return dedupe(all.flat()).slice(0, limit)
}

// Bỏ ký hiệu chỗ trống trong pattern (sth/sb/do…) để tìm câu tự nhiên hơn
export function cleanPhrase(p: string): string {
  return p
    .replace(/\b(sth|sb|sthg|something|someone|one's|somebody)\b/gi, '')
    .replace(/\s+/g, ' ')
    .trim()
}

// Lấy từ loại (n/v/adj/adv) cho các từ theo tiền tố — dùng cho dropdown gợi ý
export async function fetchPosByPrefix(prefix: string): Promise<Record<string, string>> {
  const p = prefix.trim().toLowerCase()
  if (p.length < 2 || !/^[a-z]+$/.test(p)) return {}
  try {
    const res = await fetch(
      `https://api.datamuse.com/words?sp=${encodeURIComponent(p)}*&md=p&max=30`,
    )
    if (!res.ok) return {}
    const data = (await res.json()) as { word: string; tags?: string[] }[]
    const map: Record<string, string> = {}
    for (const w of data) {
      const pos = (w.tags ?? []).find((t) => t === 'n' || t === 'v' || t === 'adj' || t === 'adv')
      if (pos && /^[a-z]+$/.test(w.word)) map[w.word] = pos
    }
    return map
  } catch {
    return {}
  }
}

export interface Pattern {
  text: string
  vi?: string // chỉ có ở pattern soạn sẵn
}
export interface Phrases {
  collocations: string[]
  patterns: Pattern[]
}

/** Cụm có chỗ trống (sb, sth, doing…) là pattern, còn lại là collocation */
export const phraseKind = (phrase: string): 'pattern' | 'collocation' =>
  /\b(sb|sth|doing|v-ing|adj)\b|\bto (do|v)$|\+|…/i.test(phrase) ? 'pattern' : 'collocation'

// Giới từ đứng sau gần như từ nào cũng được (chỉ nơi chốn, thời gian…): đòi hỏi gặp nhiều hơn hẳn
const LOOSE = new Set(['in', 'as', 'by', 'from', 'at'])

// Chữ trong pattern soạn sẵn không dùng để tìm: "sth", "do", giới từ…
const NOT_KEY = new Set([...STOP, ...PREPS, 'sb', 'sth', 'doing', 'done', 'comparative'])

/** Từ đang tra có phải là `base`, tính cả dạng thêm -s, -ed, -ing */
function isFormOf(word: string, base: string): boolean {
  const stems = [base, base.replace(/e$/, ''), base.replace(/y$/, 'i')]
  return word === base || stems.some((s) => ['s', 'es', 'd', 'ed', 'ing'].some((end) => word === s + end))
}

function curatedPatterns(word: string): Pattern[] {
  if (NOT_KEY.has(word)) return []
  return PATTERN_GROUPS.flatMap((g) => g.items)
    .filter((p) => p.pattern.toLowerCase().split(/[^a-z-]+/).some((t) => t && !NOT_KEY.has(t) && isFormOf(word, t)))
    .slice(0, 3)
    .map((p) => ({ text: p.pattern, vi: p.vi }))
}

async function buildPhrases(w: string): Promise<Phrases | null> {
  const [after, before] = await Promise.all([
    datamuse('rel_bga', w), // từ đứng sau
    datamuse('rel_bgb', w), // từ đứng trước
  ])
  const curated = curatedPatterns(w)
  if (!after || !before) return curated.length ? { collocations: [], patterns: curated } : null

  // Gộp collocation trước/sau, ưu tiên theo điểm phổ biến (datamuse score) -> cụm hay lên đầu.
  // Cụm có giới từ đã nằm ở pattern.
  const good = (x: DMWord) => isGoodColloc(x.word) && !PREPS.includes(x.word) && x.word !== w
  const collocations = [
    ...before.filter(good).map((x) => ({ t: `${x.word} ${w}`, s: x.score ?? 0 })),
    ...after.filter(good).map((x) => ({ t: `${w} ${x.word}`, s: x.score ?? 0 })),
  ].sort((a, b) => b.s - a.s)

  // Giới từ phải đứng sau từ này đủ thường xuyên so với chữ hay gặp nhất, để tránh pattern nhiễu
  const next = after.filter((x) => /^[a-z]/.test(x.word))
  const top = Math.max(0, ...next.map((x) => x.score ?? 0))
  const common = next
    .filter((x) => PREPS.includes(x.word) && (x.score ?? 0) >= top * (LOOSE.has(x.word) ? 0.45 : 0.15))
    .map((x) => ({ text: x.word === 'to' ? `${w} to do sth` : `${w} ${x.word} sth` }))
  const seen = new Set(curated.map((p) => p.text))
  return {
    collocations: dedupe(collocations.map((c) => c.t)).slice(0, 8),
    patterns: [...curated, ...common.filter((p) => !seen.has(p.text))].slice(0, 5),
  }
}

const phraseCache = new Map<string, Promise<Phrases | null>>()

/** Collocation + pattern của một từ đơn. null = không kết nối được dịch vụ */
export function lookupPhrases(raw: string): Promise<Phrases | null> {
  const word = raw.trim().toLowerCase()
  if (!/^[a-z]+$/.test(word)) return Promise.resolve({ collocations: [], patterns: [] })
  let request = phraseCache.get(word)
  if (!request) {
    request = buildPhrases(word)
    phraseCache.set(word, request)
    void request.then((r) => {
      if (!r?.collocations.length) phraseCache.delete(word) // có thể do mạng -> lần sau tra lại
    })
    if (phraseCache.size > 300) phraseCache.delete(phraseCache.keys().next().value!)
  }
  return request
}

/** Trạng từ không đi với giới từ thành mẫu câu ("significantly in sth"): chỉ giữ pattern soạn sẵn */
export const patternsFor = (patterns: Pattern[], pos: string[]): Pattern[] =>
  pos.length > 0 && pos.every((p) => p === 'adv') ? patterns.filter((p) => p.vi) : patterns

// Lấy đồng thời collocation + pattern + ví dụ cho một từ
export async function fetchEnrichment(word: string): Promise<Enrichment> {
  const w = word.trim().toLowerCase()
  if (!/^[a-z]+$/.test(w))
    return { collocations: [], patterns: [], examples: [], examplesByPos: {}, pos: [] }

  const [phrases, dict] = await Promise.all([lookupPhrases(w), fetchDictionary(w)])

  return {
    collocations: phrases?.collocations ?? [],
    patterns: patternsFor(phrases?.patterns ?? [], dict.pos).map((p) => p.text),
    examples: dict.examples,
    examplesByPos: dict.examplesByPos,
    pos: dict.pos,
  }
}
