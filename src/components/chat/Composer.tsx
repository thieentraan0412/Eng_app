import { useLayoutEffect, type KeyboardEvent, type RefObject } from 'react'
import Icon from '../Icon'
import { MAX_MESSAGE } from '../../services/cloud/chatCloud'

export default function Composer({
  inputRef,
  placeholder,
  value,
  busy,
  onChange,
  onSend,
  onStop,
}: {
  inputRef: RefObject<HTMLTextAreaElement>
  placeholder: string
  value: string
  busy: boolean // đang trả lời: vẫn gõ được, nhưng nút Gửi đổi thành Dừng
  onChange: (text: string) => void
  onSend: () => void
  onStop: () => void
}) {
  const ref = inputRef
  const tooLong = value.trim().length > MAX_MESSAGE
  const canSend = !busy && !tooLong && value.trim().length > 0

  // Ô nhập cao dần theo nội dung, tối đa theo max-height trong CSS
  useLayoutEffect(() => {
    const el = ref.current
    if (!el) return
    el.style.height = 'auto'
    el.style.height = `${el.scrollHeight}px`
  }, [ref, value])

  const submit = () => {
    if (!canSend) return
    onSend()
    ref.current?.focus()
  }

  const onKeyDown = (e: KeyboardEvent) => {
    if (e.key !== 'Enter' || e.shiftKey) return
    // Bộ gõ đang ghép chữ: Enter là để chốt chữ, không phải để gửi (229 cho Safari)
    if (e.nativeEvent.isComposing || e.keyCode === 229) return
    e.preventDefault()
    submit()
  }

  return (
    <div className="chat-composer">
      <div className={tooLong ? 'chat-inputbox is-invalid' : 'chat-inputbox'}>
        <textarea
          ref={ref}
          rows={1}
          value={value}
          onChange={(e) => onChange(e.target.value)}
          onKeyDown={onKeyDown}
          placeholder={placeholder}
          aria-label="Tin nhắn gửi trợ lý"
          aria-invalid={tooLong}
          aria-describedby="chat-composer-note"
          enterKeyHint="send"
        />
        {busy ? (
          <button type="button" className="chat-send is-stop" onClick={onStop} title="Dừng trả lời" aria-label="Dừng trả lời">
            <Icon name="stop" />
          </button>
        ) : (
          <button type="button" className="chat-send" onClick={submit} disabled={!canSend} title="Gửi (Enter)" aria-label="Gửi">
            <Icon name="send" />
          </button>
        )}
      </div>
      <p id="chat-composer-note" className={tooLong ? 'chat-note is-error' : 'chat-note'}>
        {tooLong
          ? `Tin dài ${value.trim().length.toLocaleString('vi-VN')} ký tự, tối đa ${MAX_MESSAGE.toLocaleString('vi-VN')}. Hãy rút ngắn hoặc chia thành nhiều tin.`
          : 'AI có thể sai. Đừng nhập thông tin cá nhân.'}
      </p>
    </div>
  )
}
