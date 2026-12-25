import { useEffect, useState } from 'react'
import { translateAsVerbAndNoun, type PosSenses } from './translation'

// ============================================================
// Từ loại ghi ngay trong nghĩa lưu vào bộ từ: "(n) sự bảo vệ", "(n, v) ước lượng".
// Nhãn luôn đứng ĐẦU nghĩa: Bài tập và Mưa từ dựa vào đó để bỏ nhãn khi ra đề.
// ============================================================

const CODE = '(?:n|v|adj|adv|pron|prep|conj|interj|det|num|art|aux|modal)'
const TAG = new RegExp(`^\\s*\\(\\s*(${CODE}\\.?(?:\\s*[,/]\\s*${CODE}\\.?)*)\\s*\\)\\s*`, 'i')
const IS_CODE = new RegExp(`^${CODE}$`)
const POS_ORDER = ['n', 'v', 'adj', 'adv']

export function sortPos(list: string[]): string[] {
  const rank = (p: string) => (POS_ORDER.includes(p) ? POS_ORDER.indexOf(p) : POS_ORDER.length)
  return [...new Set(list)].sort((a, b) => rank(a) - rank(b))
}

export function splitPos(meaning: string): { pos: string[]; text: string } {
  const tag = TAG.exec(meaning)
  if (!tag) return { pos: [], text: meaning.trim() }
  return {
    pos: tag[1].toLowerCase().replace(/\./g, '').split(/\s*[,/]\s*/),
    text: meaning.slice(tag[0].length).trim(),
  }
}

export function withPos(meaning: string, pos: string[]): string {
  const { text } = splitPos(meaning)
  const tags = pos.filter((p) => IS_CODE.test(p))
  return text && tags.length > 0 ? `(${tags.join(', ')}) ${text}` : text
}

// ---------- Tìm từ loại của một nghĩa ----------
// Nghĩa trong bảng từ điển đã chia sẵn theo loại. Riêng BẢN DỊCH CHÍNH thì không dịch vụ
// nào cho biết loại từ, phải suy ra. Không đủ căn cứ thì ghi mọi loại của từ chứ không
// đoán bừa: "(n, v) ước lượng".

// Tiếng đứng đầu một danh từ. "cách", "tính", "độ" chỉ tính khi bỏ đi còn đúng nghĩa đang
// xét ("cách tiếp cận"), vì tự chúng cũng mở đầu động từ ("cách ly", "tính toán"). Bỏ "cuộc"
// thì không kết luận được: còn lại có thể là động từ ("cuộc họp") hay danh từ ("cuộc hành trình").
const NOUN_HEAD = 'sự|việc|nỗi|niềm|mối|lời|phép|lòng|quyền|người|kẻ|biện pháp'
const STARTS_NOUN = new RegExp(`^(?:${NOUN_HEAD}|cuộc) `)
const DROP_HEAD = new RegExp(`^(?:${NOUN_HEAD}|cách|tính|độ) `)

const norm = (s: string) => s.trim().toLowerCase().replace(/\s+/g, ' ')
const afterHead = (s: string) => {
  const t = norm(s)
  return DROP_HEAD.test(t) ? t.replace(DROP_HEAD, '') : null
}

// null = chưa đủ căn cứ
function posFromSenses(meaning: string, senses: PosSenses[]): string[] | null {
  const key = norm(meaning)
  const exact = senses.filter((g) => g.vis.some((v) => norm(v) === key)).map((g) => g.pos)
  if (exact.length > 0) return sortPos(exact)
  const nouns = senses.filter((g) => g.pos === 'n').flatMap((g) => g.vis)
  if (nouns.length > 0 && STARTS_NOUN.test(key)) return ['n']
  // Có danh từ "sự bảo vệ" thì "bảo vệ" là động từ (hoặc tính từ)
  const base = senses.map((g) => g.pos).filter((p) => p === 'v' || p === 'adj')
  return base.length > 0 && nouns.some((v) => afterHead(v) === key) ? sortPos(base) : null
}

type Roles = Awaited<ReturnType<typeof translateAsVerbAndNoun>>

function guessPos(
  meaning: string,
  senses: PosSenses[],
  roles: Roles | undefined, // undefined = chưa có câu trả lời
  dictPos: string[] | null, // null = đang tra
): string[] {
  const sure = posFromSenses(meaning, senses)
  if (sure) return sure
  const key = norm(meaning)
  const own = senses.map((g) => g.pos)
  const known = sortPos([...own, ...(dictPos ?? [])])

  if (STARTS_NOUN.test(key) || (roles && norm(roles.noun) === key)) {
    // "the X" dịch ra đúng nghĩa này -> danh từ, miễn là từ có loại danh từ
    if (known.includes('n')) return own.includes('adj') && !STARTS_NOUN.test(key) ? ['n', 'adj'] : ['n']
    if (!dictPos) return []
  }
  if (roles) {
    const verbs = own.length > 0 ? own : (dictPos ?? [])
    if (verbs.includes('v') && norm(roles.verb) === key) {
      return known.includes('n') && norm(roles.noun) === `cuộc ${key}` ? ['n', 'v'] : ['v']
    }
    const base = own.filter((p) => p === 'v' || p === 'adj')
    if (base.length > 0 && afterHead(roles.noun) === key) return sortPos(base)
  }
  // Hết cách: ghi mọi loại của từ. Từ điển Anh–Anh hay ghi thêm vai danh từ rất hiếm ("a
  // beautiful") nên danh từ chỉ có ở đó thì bỏ. Quá nhiều loại thì liệt kê cũng không giúp gì.
  if (roles === undefined || !dictPos) return []
  const all = known.filter((p) => p !== 'n' || own.length === 0 || own.includes('n'))
  return all.length <= 3 ? all : []
}

// Trả về hàm cho biết từ loại của một nghĩa ([] = chưa biết). Nhãn chỉ hiện khi đã chắc
// là không đổi nữa, để ô nghĩa không nhảy từ loại này sang loại khác lúc đang đọc.
export function useMeaningPos(
  word: string | null, // null = cụm từ / câu: không có từ loại
  main: string | undefined, // bản dịch chính
  senses: PosSenses[] | null, // null = đang tra
  dictPos: string[] | null, // từ loại theo từ điển Anh–Anh; null = đang tra
): (meaning: string) => string[] {
  const [roles, setRoles] = useState<Roles>()
  // Chỉ tốn thêm một lượt hỏi khi bảng từ điển chưa đủ để biết
  const ask = word && main && senses && !posFromSenses(main, senses) ? word : ''
  useEffect(() => {
    setRoles(undefined)
    if (!ask) return
    let cancelled = false
    void translateAsVerbAndNoun(ask).then((r) => !cancelled && setRoles(r))
    return () => {
      cancelled = true
    }
  }, [ask])
  return (meaning) =>
    word && senses ? guessPos(meaning, senses, ask ? roles : null, dictPos) : []
}
