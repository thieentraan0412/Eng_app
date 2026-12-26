import { dictionarySynonyms } from './dictionaryDetails'
import { sortPos } from './meaningPos'
import { googleSynonyms, translateAlongside } from './translation'

// ============================================================
// Từ đồng nghĩa của một từ đơn, chia theo từ loại, kèm nghĩa tiếng Việt ngắn.
// Hỏi ba nguồn rồi lấy những từ được ÍT NHẤT HAI nguồn công nhận — nguồn nào đứng một
// mình cũng lẫn từ lạ hoặc lệch nghĩa:
//   · Google (chung lượt hỏi với bảng nghĩa) · Free Dictionary (chung với khối Anh–Anh)
//   · Datamuse: cho biết thêm từ nào thông dụng, để bỏ từ quá hiếm (deoxidise)
// ============================================================

export interface Synonym {
  word: string
  pos: string
  vi?: string // thiếu khi không dịch được
}

export interface SynonymGroup {
  pos: string // n, v, adj, adv…
  words: Synonym[]
}

const MAX_PER_POS = 8
const FILL_TO = 6 // chưa đủ từng này từ thì lấy thêm từ chỉ có ở một nguồn
const MIN_FREQ = 1 // số lần gặp trong một triệu chữ; ít hơn là từ quá hiếm để học
const TIMEOUT_MS = 6000
const USABLE = /^[a-z]+(?:[ '-][a-z]+){0,2}$/

// null = không gọi được dịch vụ (khác với "không có từ nào")
async function datamuse(
  word: string,
): Promise<{ freq: Map<string, number>; items: { word: string; pos: string }[] } | null> {
  try {
    const res = await fetch(
      `https://api.datamuse.com/words?ml=${encodeURIComponent(word)}&md=pf&max=300`,
      { signal: AbortSignal.timeout(TIMEOUT_MS) },
    )
    if (!res.ok) return null
    const data = (await res.json()) as { word: string; tags?: string[] }[]
    const freq = new Map<string, number>()
    const items: { word: string; pos: string }[] = []
    for (const { word: w, tags = [] } of data) {
      freq.set(w, Number(tags.find((t) => t.startsWith('f:'))?.slice(2)) || 0)
      // ml = "nghĩa gần giống"; chỉ những từ gắn thẻ "syn" mới thật là đồng nghĩa
      const pos = tags.find((t) => ['n', 'v', 'adj', 'adv'].includes(t))
      if (pos && tags.includes('syn')) items.push({ word: w, pos })
    }
    return { freq, items }
  } catch {
    return null
  }
}

async function build(word: string): Promise<{ groups: SynonymGroup[] | null; complete: boolean }> {
  const { lemma, items: fromDict } = await dictionarySynonyms(word)
  const base = lemma ?? word
  const [fromGoogle, muse] = await Promise.all([googleSynonyms(base), datamuse(base)])
  if (!fromGoogle && !muse && fromDict.length === 0) return { groups: null, complete: false }

  // Mỗi từ nhớ các nguồn có nó, theo thứ tự gặp: Google trước, Datamuse sau cùng
  const byPos = new Map<string, Map<string, Set<string>>>()
  const vote = (source: string, items: { word: string; pos: string }[]) => {
    for (const item of items) {
      const w = item.word.trim().toLowerCase()
      if (!USABLE.test(w) || w === word || w === base) continue
      const words = byPos.get(item.pos) ?? new Map<string, Set<string>>()
      byPos.set(item.pos, words)
      words.set(w, (words.get(w) ?? new Set<string>()).add(source))
    }
  }
  vote('google', fromGoogle ?? [])
  vote('dict', fromDict)
  vote('muse', muse?.items ?? [])

  const freqOf = (w: string) => muse?.freq.get(w)
  const picked = sortPos([...byPos.keys()]).flatMap((pos) => {
    const all = [...byPos.get(pos)!]
    const agreed = all
      .filter(([w, by]) => by.size > 1 && (freqOf(w) ?? MIN_FREQ) >= MIN_FREQ)
      .sort(([a, x], [b, y]) => y.size - x.size || (freqOf(b) ?? 0) - (freqOf(a) ?? 0))
    // Từ chỉ có ở một nguồn: phải biết chắc là thông dụng. Riêng Datamuse hay lệch nghĩa
    // nên chỉ dùng tới khi không hỏi được Google.
    const single = all.filter(
      ([w, by]) =>
        by.size === 1 && (freqOf(w) ?? 0) >= MIN_FREQ && !(by.has('muse') && fromGoogle),
    )
    return [...agreed, ...single.slice(0, Math.max(0, FILL_TO - agreed.length))]
      .slice(0, MAX_PER_POS)
      .map(([w]): Synonym => ({ word: w, pos }))
  })

  const meanings = picked.length > 0 ? await translateAlongside(base, picked) : []
  const groups: SynonymGroup[] = []
  picked.forEach((s, i) => {
    const vi = meanings?.[i]
    const item = vi ? { ...s, vi } : s
    const last = groups[groups.length - 1]
    if (last?.pos === s.pos) last.words.push(item)
    else groups.push({ pos: s.pos, words: [item] })
  })
  return { groups, complete: Boolean(fromGoogle && muse && meanings) }
}

const cache = new Map<string, Promise<SynonymGroup[] | null>>()
const CACHE_MAX = 300

/** [] = từ này không có từ đồng nghĩa · null = không kết nối được dịch vụ */
export function lookupSynonyms(raw: string): Promise<SynonymGroup[] | null> {
  const word = raw.trim().toLowerCase()
  if (!/^[a-z]+(?:['-][a-z]+)*$/.test(word)) return Promise.resolve([])
  let request = cache.get(word)
  if (!request) {
    request = build(word).then(
      ({ groups, complete }) => {
        if (!complete) cache.delete(word) // thiếu do mạng -> lần sau tra lại
        return groups
      },
      () => {
        cache.delete(word)
        return null
      },
    )
    cache.set(word, request)
    if (cache.size > CACHE_MAX) {
      const oldest = cache.keys().next().value
      if (oldest !== undefined) cache.delete(oldest)
    }
  }
  return request
}

/** Dạng lưu trong thẻ (cột synonyms): mỗi dòng một từ, "glad: vui" */
export function synonymLines(list: Synonym[]): string {
  return list.map((s) => (s.vi ? `${s.word}: ${s.vi}` : s.word)).join('\n')
}
