// Gập chữ để tìm không phân biệt hoa/thường và dấu tiếng Việt: gõ "chinh phu" vẫn ra "Chính phủ".

const isAsciiUpper = (c: number) => c >= 65 && c <= 90

/** Gập một ký tự: bỏ dấu, chữ thường, đ → d. Có thể ra chuỗi rỗng (dấu rời). */
function foldChar(ch: string): string {
  const code = ch.charCodeAt(0)
  if (code < 128) return isAsciiUpper(code) ? String.fromCharCode(code + 32) : ch
  return ch
    .normalize('NFD')
    .replace(/[̀-ͯ]/g, '')
    .toLowerCase()
    .replace(/đ/g, 'd')
}

export function foldQuery(query: string): string {
  let out = ''
  for (const ch of query.trim()) out += /\s/.test(ch) ? ' ' : foldChar(ch)
  return out.replace(/ +/g, ' ')
}
