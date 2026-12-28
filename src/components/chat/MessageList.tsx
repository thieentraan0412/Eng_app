import { useEffect, useLayoutEffect, useMemo, useRef, useState, type ReactNode } from 'react'
import Icon from '../Icon'
import { PracticeForm } from './PracticeCards'
import RichText from './RichText'
import { answerKey, openTaskId, practiceView } from '../../services/chatPractice'
import VocabCards, { type SaveProps, type SaveWord } from './VocabCards'
import type { ChatMessage, PracticeTask } from '../../services/cloud/chatCloud'
import type { FailedReply } from '../../services/chatStore'
import type { Deck } from '../../services/cloud/CloudApiClient'

const ERRORS: Record<string, string> = {
  busy: 'Trợ lý đang quá tải, hãy thử lại sau.',
  interrupted: 'Câu trả lời bị ngắt giữa chừng.',
  network: 'Chưa gửi được tin. Kiểm tra kết nối mạng.',
  no_access: 'Trợ lý chưa mở cho tài khoản này.',
  unauthorized: 'Phiên đăng nhập đã hết hạn. Hãy đăng nhập lại.',
  not_found: 'Cuộc trò chuyện này không còn nữa. Hãy tạo cuộc trò chuyện mới.',
  too_long: 'Tin nhắn quá dài.',
  outdated: 'Hàm chat trên Supabase là bản cũ, chưa làm được bài này. Hãy dán lại file supabase/chat-dashboard.js.',
}

export const chatErrorText = (code?: string) => ERRORS[code ?? ''] ?? 'Trợ lý gặp lỗi, chưa trả lời được.'

// Bôi chữ trong lúc chữ đang chạy vẫn giữ được, nên chỉ cuộn khi đang ở sát đáy
const NEAR_BOTTOM = 80

export default function MessageList({
  threadId,
  messages,
  streaming,
  failed,
  decks,
  savedWords,
  busyElsewhere,
  onRetry,
  onSaveWord,
  onSavedWord,
  answers,
  onAnswer,
  onSubmit,
  onSetup,
  children,
}: {
  threadId: string | null
  messages: ChatMessage[]
  streaming: string | null // chữ đang chạy; '' = đang chờ chữ đầu tiên; null = không trả lời
  failed: Record<string, FailedReply>
  decks: Deck[]
  savedWords: Record<string, true>
  busyElsewhere: boolean // đang trả lời ở cuộc trò chuyện khác
  onRetry: () => void
  onSaveWord: SaveWord
  onSavedWord: (key: string) => void
  answers: Record<string, string> // luyện viết: câu đang viết dở, theo answerKey
  onAnswer: (key: string, text: string) => void
  onSubmit: (messageId: string, tasks: PracticeTask[]) => void
  onSetup: () => void
  children?: ReactNode // màn hình trống / đang tải / lỗi
}) {
  const scroller = useRef<HTMLDivElement>(null)
  const pinned = useRef(true)
  const [away, setAway] = useState(false)

  const toBottom = () => {
    const el = scroller.current
    if (!el) return
    pinned.current = true
    setAway(false)
    el.scrollTop = el.scrollHeight
  }

  const last = messages.at(-1)
  // Còn câu chưa đạt thì tin đó chỉ có các câu viết lại; câu mới chờ tới khi đạt hết (practiceView)
  const view = useMemo(() => practiceView(messages), [messages])
  const tasksAt = (m: ChatMessage) => view.shown.get(m.id) ?? []
  const openId = openTaskId(messages, view)
  const grading = streaming !== null && last?.data.practice?.kind === 'submit'
  const lastUserId = messages.filter((m) => m.role === 'user').at(-1)?.id
  // Mở cuộc trò chuyện khác hoặc vừa gửi tin: luôn về cuối
  useLayoutEffect(toBottom, [threadId, lastUserId])
  // Chữ đang chạy: chỉ bám đáy khi người dùng không cuộn lên đọc
  useLayoutEffect(() => {
    const el = scroller.current
    if (el && pinned.current) el.scrollTop = el.scrollHeight
  }, [messages, streaming, failed])
  // Bài chấm dài hơn màn hình và ô viết lại nằm ngay trong đó: vừa chấm xong hay mở lại
  // đều đọc từ điểm số, không nhảy xuống cuối. Đề nhiều câu cũng vậy: bắt đầu từ câu đầu
  const reviewId = last && (last.data.practice?.kind === 'review' || tasksAt(last).length > 1) ? last.id : null
  useLayoutEffect(() => {
    const el = scroller.current
    const card = reviewId ? document.getElementById(`msg-${reviewId}`) : null
    if (!el || !card || !pinned.current) return
    pinned.current = false
    el.scrollTop += card.getBoundingClientRect().top - el.getBoundingClientRect().top - 16
  }, [reviewId])
  // Bàn phím ảo bật lên làm khung thấp đi: giữ tin cuối trong tầm nhìn
  useEffect(() => {
    const el = scroller.current
    if (!el) return
    const watch = new ResizeObserver(() => {
      if (pinned.current) el.scrollTop = el.scrollHeight
    })
    watch.observe(el)
    return () => watch.disconnect()
  }, [])

  const onScroll = () => {
    const el = scroller.current
    if (!el) return
    pinned.current = el.scrollHeight - el.scrollTop - el.clientHeight < NEAR_BOTTOM
    setAway(!pinned.current)
  }

  const saving: SaveProps = { decks, saved: savedWords, onSave: onSaveWord, onSaved: onSavedWord }
  const waiting = streaming === null && last?.role === 'user'
  const failure = waiting ? failed[last.id] : undefined

  return (
    <div className="chat-scrollwrap">
      <div className="chat-scroll" ref={scroller} onScroll={onScroll}>
        <div className="chat-column">
          {children}
          {messages.map((m, i) =>
            m.role === 'user' ? (
              <div className="chat-msg is-user" key={m.id}>
                <span className="chat-sr">Bạn: </span>
                <div className="chat-bubble">{m.content}</div>
              </div>
            ) : (
              <div className="chat-msg" key={m.id} id={`msg-${m.id}`}>
                <span className="chat-sr">Trợ lý: </span>
                {m.data.practice?.kind === 'review' || tasksAt(m).length > 0 ? (
                  <PracticeForm
                    review={m.data.practice?.kind === 'review' ? m.data.practice : undefined}
                    tasks={tasksAt(m)}
                    held={m.id === openId ? view.held.length : 0}
                    messageId={m.id}
                    saving={saving}
                    open={m.id === openId}
                    busy={streaming !== null || busyElsewhere}
                    answers={tasksAt(m).map((t) => answers[answerKey(m.id, t.no)] ?? '')}
                    onAnswer={(k, text) => onAnswer(answerKey(m.id, tasksAt(m)[k].no), text)}
                    onSubmit={() => onSubmit(m.id, tasksAt(m))}
                    onSetup={onSetup}
                  />
                ) : (
                  <RichText text={m.content} />
                )}
                {m.data.cut && <p className="chat-flag">Câu trả lời dừng ở đây vì quá dài. Nhắn “tiếp tục” để xem thêm.</p>}
                {m.data.vocab && m.data.vocab.length > 0 && (
                  <VocabCards items={m.data.vocab} messageId={m.id} {...saving} />
                )}
                <div className="chat-actions">
                  {m.data.stopped && <span className="chat-flag">Đã dừng</span>}
                  <CopyButton text={m.content} />
                  {m.data.stopped && i === messages.length - 1 && streaming === null && (
                    <button type="button" onClick={onRetry} disabled={busyElsewhere}>
                      <Icon name="refresh" /> Trả lời lại
                    </button>
                  )}
                </div>
              </div>
            ),
          )}
          {streaming !== null && (
            <div className="chat-msg" aria-busy="true">
              {streaming ? (
                <RichText text={hideOpenMark(streaming)} />
              ) : (
                <div className="chat-typing">
                  <i />
                  <i />
                  <i />
                  <span>{grading ? 'Đang chấm bài và soạn câu tiếp theo…' : 'Đang soạn câu trả lời…'}</span>
                </div>
              )}
            </div>
          )}
          {waiting && (
            <div className="chat-msg">
              {failure?.partial.trim() && <RichText text={failure.partial} />}
              <div className="chat-fail" role="alert">
                <Icon name="alert" />
                <span>
                  {failure
                    ? chatErrorText(failure.code)
                    : 'Tin này chưa có câu trả lời.'}
                </span>
                {!['no_access', 'not_found', 'too_long', 'outdated'].includes(failure?.code ?? '') && (
                  <button type="button" className="btn small" onClick={onRetry} disabled={busyElsewhere}>
                    Thử lại
                  </button>
                )}
              </div>
            </div>
          )}
        </div>
      </div>
      {away && (
        <button type="button" className="chat-tobottom" onClick={toBottom} title="Xuống tin mới nhất" aria-label="Xuống tin mới nhất">
          <Icon name="down" />
        </button>
      )}
      <span className="chat-sr" role="status">
        {streaming !== null ? 'Trợ lý đang trả lời' : last?.role === 'assistant' ? 'Trợ lý đã trả lời' : ''}
      </span>
    </div>
  )
}

/** Dấu ** mới mở mà chưa đóng thì tạm giấu, khỏi nháy dấu sao khi chữ đang chạy */
function hideOpenMark(text: string): string {
  const line = text.slice(text.lastIndexOf('\n') + 1)
  if ((line.match(/\*\*/g) ?? []).length % 2 === 0) return text
  const at = text.lastIndexOf('**')
  return text.slice(0, at) + text.slice(at + 2)
}

function CopyButton({ text }: { text: string }) {
  const [state, setState] = useState<'idle' | 'ok' | 'fail'>('idle')
  const timer = useRef(0)
  useEffect(() => () => window.clearTimeout(timer.current), [])
  const copy = async () => {
    try {
      // Bỏ dấu ** và ` để dán ra ngoài thành chữ thường
      await navigator.clipboard.writeText(text.replace(/\*\*|`/g, ''))
      setState('ok')
    } catch {
      setState('fail')
    }
    window.clearTimeout(timer.current)
    timer.current = window.setTimeout(() => setState('idle'), 1800)
  }
  return (
    <button type="button" onClick={() => void copy()}>
      <Icon name={state === 'ok' ? 'check' : 'copy'} />
      {state === 'ok' ? 'Đã sao chép' : state === 'fail' ? 'Không sao chép được' : 'Sao chép'}
    </button>
  )
}
