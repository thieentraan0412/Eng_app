// Ô viết chỉ nhận tiếng Anh, kể cả khi bộ gõ tiếng Việt đang bật.
//   Bộ gõ có soạn chữ (Telex / VNI sẵn có của Windows, macOS): trang vẫn biết phím thật đã bấm, nên vừa thấy bộ gõ
//   ghép ra chữ có dấu thì chốt luôn lượt soạn đó và ghi lại đúng các phím: "too" không thành "tô", "was" không thành "ưá".
//   Bộ gõ thay chữ thẳng vào ô (Unikey, EVKey) và bàn phím điện thoại: phím thật đã bị nuốt, chỉ hạ dấu được nên có
//   thể thiếu chữ → gọi onBlocked để trang báo người dùng đổi bộ gõ.
// Chỉ lọc đoạn vừa nhập; chữ đã có sẵn trong bài để nguyên.
import { useRef, type ChangeEvent, type ClipboardEvent, type KeyboardEvent, type Ref, type TextareaHTMLAttributes } from 'react'
import { toEnglishLetters } from '../services/englishInput'

/** Phím không phải chữ cái: ký tự thường + ký tự khi giữ Shift (bàn phím QWERTY). */
const KEYS: Record<string, string> = {
  Digit1: '1!', Digit2: '2@', Digit3: '3#', Digit4: '4$', Digit5: '5%', Digit6: '6^', Digit7: '7&', Digit8: '8*', Digit9: '9(', Digit0: '0)',
  Minus: '-_', Equal: '=+', BracketLeft: '[{', BracketRight: ']}', Semicolon: ';:', Quote: '\'"', Comma: ',<', Period: '.>', Slash: '/?', Space: '  ',
}
const BACK = '\b'

/** Ký tự của phím thật đã bấm (theo vị trí phím, bộ gõ không đổi được); phím không sinh chữ thì null. */
function keyChar(e: KeyboardEvent): string | null {
  if (e.ctrlKey || e.altKey || e.metaKey) return null
  if (e.code === 'Backspace') return BACK
  const letter = /^Key([A-Z])$/.exec(e.code)?.[1]
  if (letter) return e.shiftKey !== e.getModifierState('CapsLock') ? letter : letter.toLowerCase()
  return KEYS[e.code]?.[e.shiftKey ? 1 : 0] ?? null
}

/** Đoạn khác nhau giữa a và b: [đầu, hết đoạn trong a, hết đoạn trong b]. */
function diffSpan(a: string, b: string): [number, number, number] {
  const max = Math.min(a.length, b.length)
  let head = 0
  while (head < max && a[head] === b[head]) head++
  let tail = 0
  while (tail < max - head && a[a.length - 1 - tail] === b[b.length - 1 - tail]) tail++
  return [head, a.length - tail, b.length - tail]
}

type Props = Omit<TextareaHTMLAttributes<HTMLTextAreaElement>, 'value' | 'onChange'> & {
  value: string
  onChange: (v: string) => void
  /** Vừa phải hạ dấu mà không biết phím thật: bài có thể thiếu chữ. */
  onBlocked?: () => void
  inputRef?: Ref<HTMLTextAreaElement>
}

export default function EnglishTextarea({ value, onChange, onBlocked, inputRef, ...rest }: Props) {
  const last = useRef(value)
  last.current = value
  const fixing = useRef(false)
  // Lượt soạn chữ đang chạy của bộ gõ: bài lúc bắt đầu, phím đã vào chữ, phím chờ xem có vào chữ không
  const ime = useRef({ on: false, forcing: false, base: '', start: 0, end: 0, keys: [] as string[], wait: [] as string[] })

  const emit = (v: string) => {
    last.current = v
    onChange(v)
  }

  /** Đổi chữ trong ô qua lệnh soạn thảo để Ctrl+Z vẫn chạy; không được thì ghi thẳng. */
  const rewrite = (el: HTMLTextAreaElement, next: string, caret: number) => {
    const [from, to, end] = diffSpan(el.value, next)
    if (document.activeElement === el) {
      fixing.current = true
      el.setSelectionRange(from, to)
      if (end > from) document.execCommand('insertText', false, next.slice(from, end))
      else document.execCommand('delete')
      fixing.current = false
    }
    if (el.value !== next) el.value = next
    el.setSelectionRange(caret, caret)
    emit(next)
  }

  /** Hạ dấu đoạn vừa nhập so với bản trước. Trả về false nếu đoạn đó vốn không có chữ nào phải sửa. */
  const strip = (el: HTMLTextAreaElement, prev: string): boolean => {
    const now = el.value
    const [from, , to] = diffSpan(prev, now)
    const typed = now.slice(from, to)
    const clean = toEnglishLetters(typed)
    if (clean === typed) return false
    rewrite(el, now.slice(0, from) + clean + now.slice(to), from + clean.length)
    return true
  }

  const hasMarks = (now: string) => {
    const [from, , to] = diffSpan(ime.current.base, now)
    const typed = now.slice(from, to)
    return toEnglishLetters(typed) !== typed
  }

  /** Lượt soạn đã xong: có chữ bị ghép dấu thì dựng lại từ bài lúc bắt đầu + các phím thật. */
  const settle = (el: HTMLTextAreaElement) => {
    const s = ime.current
    s.on = false
    s.wait = []
    if (!hasMarks(el.value)) {
      emit(el.value)
    } else if (s.keys.length) {
      const typed = s.keys.join('')
      rewrite(el, s.base.slice(0, s.start) + typed + s.base.slice(s.end), s.start + typed.length)
    } else if (strip(el, s.base)) {
      onBlocked?.()
    }
    s.keys = []
  }

  /** Chốt sớm lượt soạn để chữ có dấu không kịp hiện. Rời ô rồi vào lại là cách duy nhất trình duyệt cho. */
  const force = (el: HTMLTextAreaElement) => {
    const s = ime.current
    if (!s.on || s.forcing || document.activeElement !== el) return
    s.forcing = true
    el.blur()
    el.focus({ preventScroll: true })
    s.forcing = false
    settle(el)
  }

  const onInput = (e: ChangeEvent<HTMLTextAreaElement>) => {
    const el = e.currentTarget
    const s = ime.current
    if (fixing.current) {
      emit(el.value)
      return
    }
    if (s.on) {
      // Phím kết thúc lượt soạn (dấu cách, dấu chấm…) không đổi chữ đang soạn nên không được tính vào
      if (el.value !== last.current) {
        for (const k of s.wait.splice(0)) {
          if (k === BACK) s.keys.pop()
          else s.keys.push(k)
        }
      }
      emit(el.value)
      // Không sửa ngay trong lúc trình duyệt còn đang xử lý lượt soạn: để sang nhịp sau
      if (s.keys.length && hasMarks(el.value)) window.setTimeout(() => force(el), 0)
      return
    }
    if (strip(el, last.current)) onBlocked?.()
    else emit(el.value)
  }

  return (
    <textarea
      {...rest}
      ref={inputRef}
      value={value}
      onChange={onInput}
      onKeyDown={(e) => {
        const k = keyChar(e)
        if (k && ime.current.on) ime.current.wait.push(k)
        // Phím mở đầu lượt soạn tới trước sự kiện compositionstart
        else ime.current.wait = k && k !== BACK && e.keyCode === 229 ? [k] : []
      }}
      onCompositionStart={(e) => {
        const el = e.currentTarget
        Object.assign(ime.current, { on: true, base: el.value, start: el.selectionStart, end: el.selectionEnd, keys: [] })
      }}
      onCompositionEnd={(e) => {
        if (ime.current.on && !ime.current.forcing) settle(e.currentTarget)
      }}
      onPaste={(e: ClipboardEvent<HTMLTextAreaElement>) => {
        const text = e.clipboardData.getData('text/plain')
        const clean = toEnglishLetters(text)
        if (clean === text) return
        e.preventDefault()
        const el = e.currentTarget
        const at = el.selectionStart
        const now = el.value
        const fixed = clean.replace(/\r\n?/g, '\n')
        rewrite(el, now.slice(0, at) + fixed + now.slice(el.selectionEnd), at + fixed.length)
      }}
    />
  )
}
