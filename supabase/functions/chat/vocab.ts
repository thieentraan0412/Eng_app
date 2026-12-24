// Tách khối từ vựng ở cuối câu trả lời của AI. Không phụ thuộc Deno để script thử dùng chung.

export interface VocabItem {
  word: string
  pos: string
  meaning: string
  example: string
}

const MAX_WORDS = 5
// Dòng mở khối: "```vocab", hoặc chỉ "vocab" (Groq đôi khi quên dấu ```)
const OPEN = /(?:^|\n)[ \t]*(?:```)?[ \t]*vocab[ \t]*(?:\r?\n|$)/

/**
 * Phần chữ được phép hiện cho người dùng (đã bỏ khối từ vựng).
 * Khi chữ còn đang chạy (final = false), giữ lại dòng cuối nếu nó có thể là đầu khối.
 */
export function visibleText(full: string, final: boolean): string {
  const open = full.match(final ? OPEN : /(?:^|\n)[ \t]*(?:```)?[ \t]*vocab[ \t]*\r?\n/)
  if (open) return full.slice(0, open.index)
  if (final) return full
  const lineStart = full.lastIndexOf('\n') + 1
  const line = full.slice(lineStart).trim()
  const mayOpen = '```vocab'.startsWith(line) || 'vocab'.startsWith(line)
  // Giữ cả ký tự xuống dòng đứng trước, vì nó thuộc về khối
  return mayOpen ? full.slice(0, Math.max(0, lineStart - 1)) : full
}

/** status: 'none' không có từ | 'valid' | 'invalid' có khối nhưng hỏng (bỏ qua, vẫn hiện chữ) */
export function parseVocab(full: string): { status: 'none' | 'valid' | 'invalid'; items: VocabItem[] } {
  const open = full.match(OPEN)
  if (!open) return { status: /"word"\s*:/.test(full) ? 'invalid' : 'none', items: [] }
  const block = full.slice(open.index)
  const from = block.indexOf('[')
  const to = block.lastIndexOf(']')
  if (from < 0 || to < from) return { status: 'invalid', items: [] }
  try {
    const raw: unknown = JSON.parse(block.slice(from, to + 1))
    if (!Array.isArray(raw)) return { status: 'invalid', items: [] }
    if (!raw.length) return { status: 'none', items: [] }
    const text = (v: unknown, max: number) => (typeof v === 'string' ? v.trim().slice(0, max) : '')
    const items = raw
      .map((x) => ({
        word: text(x?.word, 100),
        pos: text(x?.pos, 40),
        meaning: text(x?.meaning, 300),
        example: text(x?.example, 500),
      }))
      .filter((x) => x.word && x.meaning)
      .slice(0, MAX_WORDS)
    return items.length ? { status: 'valid', items } : { status: 'invalid', items: [] }
  } catch {
    return { status: 'invalid', items: [] }
  }
}

/** Ghép lại khối từ vựng khi gửi lịch sử, để AI giữ đúng khuôn trả lời. */
export function withVocab(content: string, items: VocabItem[] | undefined): string {
  return items?.length ? `${content}\n\n\`\`\`vocab\n${JSON.stringify(items)}\n\`\`\`` : content
}
