import { Fragment, type ReactNode } from 'react'

// Hiển thị câu trả lời của trợ lý: đoạn văn, danh sách, **đậm**, *nghiêng*, `code`.
// Tự dựng phần tử React chứ không chèn HTML, nên thẻ HTML trong nội dung chỉ là chữ.

const INLINE = /\*\*(.+?)\*\*|\*(?![\s*])((?:\*\*[^*\n]+\*\*|[^*\n])*[^\s])\*(?!\*)|`([^`\n]+)`/g

function inline(text: string): ReactNode[] {
  const out: ReactNode[] = []
  let last = 0
  for (const m of text.matchAll(INLINE)) {
    if (m.index > last) out.push(text.slice(last, m.index))
    const key = m.index
    if (m[1] !== undefined) out.push(<strong key={key}>{inline(m[1])}</strong>)
    else if (m[2] !== undefined) out.push(<em key={key}>{inline(m[2])}</em>)
    else out.push(<code key={key}>{m[3]}</code>)
    last = m.index + m[0].length
  }
  if (last < text.length) out.push(text.slice(last))
  return out
}

interface Block {
  kind: 'p' | 'li' | 'code'
  lines: string[]
  marker?: string // "•" hoặc "1."
  depth?: number
}

function parse(text: string): Block[] {
  const blocks: Block[] = []
  let code: Block | null = null
  let gap = true
  for (const raw of text.split(/\r?\n/)) {
    if (/^\s*```/.test(raw)) {
      if (code) code = null
      else blocks.push((code = { kind: 'code', lines: [] }))
      gap = true
      continue
    }
    if (code) {
      code.lines.push(raw)
      continue
    }
    const line = raw.trimEnd()
    if (!line.trim()) {
      gap = true
      continue
    }
    const item = line.match(/^(\s*)(?:[-*•]|(\d{1,2})[.)])\s+(.*)$/)
    const prev = blocks.at(-1)
    if (item) {
      const depth = Math.min(2, Math.floor(item[1].length / 2))
      blocks.push({ kind: 'li', lines: [item[3]], marker: item[2] ? `${item[2]}.` : '•', depth })
    } else if (!gap && prev && prev.kind !== 'code') {
      prev.lines.push(line.trim()) // dòng nối tiếp của cùng đoạn/cùng ý
    } else {
      blocks.push({ kind: 'p', lines: [line.replace(/^#{1,6}\s+/, '').trim()] })
    }
    gap = false
  }
  return blocks
}

const lines = (list: string[]) =>
  list.map((l, i) => (
    <Fragment key={i}>
      {i > 0 && <br />}
      {inline(l)}
    </Fragment>
  ))

export default function RichText({ text }: { text: string }) {
  const out: ReactNode[] = []
  let items: Block[] = []
  const flush = () => {
    if (!items.length) return
    out.push(
      <ul key={out.length}>
        {items.map((b, i) => (
          <li key={i} data-depth={b.depth} data-marker={b.marker}>
            {lines(b.lines)}
          </li>
        ))}
      </ul>,
    )
    items = []
  }
  for (const b of parse(text)) {
    if (b.kind === 'li') {
      items.push(b)
      continue
    }
    flush()
    out.push(
      b.kind === 'code' ? (
        <pre key={out.length}>{b.lines.join('\n')}</pre>
      ) : (
        <p key={out.length}>{lines(b.lines)}</p>
      ),
    )
  }
  flush()
  return <div className="chat-rich">{out}</div>
}
