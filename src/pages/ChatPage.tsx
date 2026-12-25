import { useCallback, useEffect, useRef, useState } from 'react'
import ConfirmDialog from '../components/ConfirmDialog'
import Icon from '../components/Icon'
import Composer from '../components/chat/Composer'
import { PracticeSetupForm } from '../components/chat/PracticePanel'
import MessageList from '../components/chat/MessageList'
import ThreadList from '../components/chat/ThreadList'
import type { SaveWord } from '../components/chat/VocabCards'
import { useAuth } from '../contexts/AuthContext'
import {
  answerKey, loadSetup, newSentenceText, nextSeed, openTaskId, saveSetup, submitText, type PracticeSetup,
} from '../services/chatPractice'
import { chat, draftKey, useChat } from '../services/chatStore'
import { MESSAGE_PAGE, type ChatThread, type PracticeTask } from '../services/cloud/chatCloud'
import { isMissingSchema } from '../services/cloud/cloudError'
import { CloudApi, type Deck } from '../services/cloud/CloudApiClient'
import '../styles/chat.css'

const NOTICE_KEY = 'chat_notice_ok'
const SUGGESTIONS = [
  'Phân biệt “affect” và “effect”',
  'Sửa câu: I have went to Da Lat last year.',
  'Đóng vai phục vụ nhà hàng, mình là khách. Bắt đầu đi.',
  'Cho mình 5 từ vựng về môi trường để viết IELTS',
]

const loadError = (e: unknown, what: string) =>
  isMissingSchema(e)
    ? 'Database chưa có bảng của trợ lý. Hãy chạy file supabase/chatbot.sql trong SQL Editor của Supabase.'
    : `Chưa tải được ${what}. Kiểm tra kết nối mạng.`

export default function ChatPage({ onSaveWord }: { onSaveWord: SaveWord }) {
  const { user } = useAuth()
  const s = useChat()
  const [listOpen, setListOpen] = useState(false) // danh sách dạng ngăn kéo ở màn hẹp
  const closeRef = useRef<HTMLButtonElement>(null)
  const toggleRef = useRef<HTMLButtonElement>(null)
  const inputRef = useRef<HTMLTextAreaElement>(null)
  const [setupOpen, setSetupOpen] = useState(false) // đang chọn chủ đề, pattern để luyện viết
  const [decks, setDecks] = useState<Deck[]>([])
  const [noticeOk, setNoticeOk] = useState(() => localStorage.getItem(NOTICE_KEY) === '1')
  const [deleting, setDeleting] = useState<ChatThread | null>(null)
  const [deleteBusy, setDeleteBusy] = useState(false)
  const [actionError, setActionError] = useState('')

  const userId = user?.id
  useEffect(() => {
    if (!userId) return
    chat.open(userId)
    // Không tải được bộ từ thì vẫn chat được; lưu từ sẽ vào bộ gần nhất
    CloudApi.listDecks().then(setDecks, () => {})
  }, [userId])

  useEffect(() => {
    if (!listOpen) return
    const toggle = toggleRef.current
    closeRef.current?.focus() // bàn phím đi vào ngăn kéo, đóng thì về nút đã mở
    const onKey = (e: KeyboardEvent) => {
      if (e.key === 'Escape') setListOpen(false)
    }
    document.addEventListener('keydown', onKey)
    return () => {
      document.removeEventListener('keydown', onKey)
      toggle?.focus()
    }
  }, [listOpen])

  const cancelDelete = useCallback(() => setDeleting(null), [])

  if (!userId || s.userId !== userId) return null

  const messages = s.activeId ? (s.messages[s.activeId] ?? []) : []
  const here = s.pending !== null && s.pending.threadId === s.activeId
  const loading = s.activeId !== null && s.loadingId === s.activeId && messages.length === 0
  const openId = openTaskId(messages)

  const newSentence = (setup: PracticeSetup) => {
    const seed = nextSeed(setup, messages)
    if (!seed || s.pending) return
    setSetupOpen(false)
    chat.send(newSentenceText(seed), { kind: 'new', ...seed })
  }

  const submitTasks = (messageId: string, tasks: PracticeTask[]) => {
    const next = nextSeed(loadSetup(), messages)
    const answers = tasks.map((t) => ({ ...t, answer: (s.drafts[answerKey(messageId, t.no)] ?? '').replace(/\s+/g, ' ').trim() }))
    if (!next || s.pending || answers.some((a) => !a.answer)) return
    setSetupOpen(false)
    chat.send(submitText(answers), { kind: 'submit', answers, next })
  }

  const title = s.threads?.find((t) => t.id === s.activeId)?.title ?? 'Cuộc trò chuyện mới'

  const pick = (id: string | null) => {
    chat.select(id)
    setListOpen(false)
    setSetupOpen(false)
    setActionError('')
  }

  const rename = async (id: string, name: string) => {
    setActionError('')
    try {
      await chat.rename(id, name)
    } catch {
      setActionError('Chưa đổi được tên. Kiểm tra mạng rồi thử lại.')
    }
  }

  const confirmDelete = async () => {
    if (!deleting) return
    setDeleteBusy(true)
    setActionError('')
    try {
      await chat.remove(deleting.id)
    } catch {
      setActionError('Chưa xóa được cuộc trò chuyện. Kiểm tra mạng rồi thử lại.')
    }
    setDeleteBusy(false)
    setDeleting(null)
  }

  return (
    <div className={listOpen ? 'chat-page is-list-open' : 'chat-page'}>
      <div className="chat-scrim" onClick={() => setListOpen(false)} />
      <section className="chat-main" aria-label="Khung nhắn tin">
        <header className="chat-head">
          <h1 title={title}>{title}</h1>
          {s.activeId !== null && !openId && !setupOpen && (
            <button type="button" className="btn small" onClick={() => setSetupOpen(true)}>
              Luyện viết
            </button>
          )}
          <button
            type="button"
            className="chat-ibtn chat-new-mini"
            onClick={() => pick(null)}
            aria-label="Cuộc trò chuyện mới"
          >
            <Icon name="plus" />
          </button>
          <button
            ref={toggleRef}
            type="button"
            className="chat-ibtn chat-list-toggle"
            onClick={() => setListOpen(true)}
            aria-label="Mở danh sách cuộc trò chuyện"
            aria-expanded={listOpen}
          >
            <Icon name="clock" />
          </button>
        </header>

        {!noticeOk && (
          <div className="chat-notice">
            <p>
              Nội dung bạn nhắn được gửi tới Groq hoặc Google để tạo câu trả lời. Google có thể dùng
              nội dung đó để cải thiện sản phẩm, nên đừng nhập thông tin cá nhân.
            </p>
            <button
              type="button"
              className="btn small"
              onClick={() => {
                localStorage.setItem(NOTICE_KEY, '1')
                setNoticeOk(true)
              }}
            >
              Đã hiểu
            </button>
          </div>
        )}
        {actionError && (
          <div className="chat-notice is-error" role="alert">
            <p>{actionError}</p>
            <button type="button" className="chat-ibtn" onClick={() => setActionError('')} aria-label="Đóng thông báo">
              <Icon name="x" />
            </button>
          </div>
        )}

        <MessageList
          threadId={s.activeId}
          messages={messages}
          streaming={here ? s.pending!.text : null}
          failed={s.failed}
          decks={decks}
          savedWords={s.savedWords}
          busyElsewhere={s.pending !== null && !here}
          onRetry={chat.retry}
          onSaveWord={onSaveWord}
          onSavedWord={chat.markSaved}
          answers={s.drafts}
          onAnswer={chat.setAnswer}
          onSubmit={submitTasks}
          onSetup={() => setSetupOpen(true)}
        >
          {s.activeId === null && (
            <div className="chat-empty">
              <h2>Hôm nay bạn muốn học gì?</h2>
              <p>Hỏi nghĩa từ, nhờ sửa câu, hoặc trò chuyện bằng tiếng Anh.</p>
              <button type="button" className="chat-start" onClick={() => setSetupOpen(true)}>
                <Icon name="pen" />
                <span>
                  <b>Luyện viết câu theo pattern</b>
                  Trợ lý đưa câu tiếng Việt, bạn viết tiếng Anh, rồi được chấm và chỉ cách viết hay hơn.
                </span>
              </button>
              <div className="chat-suggest">
                {SUGGESTIONS.map((q) => (
                  <button key={q} type="button" onClick={() => chat.send(q)} disabled={s.pending !== null}>
                    {q}
                  </button>
                ))}
              </div>
            </div>
          )}
          {loading && (
            <div className="chat-skel" aria-label="Đang tải tin nhắn">
              <i />
              <i />
              <i />
            </div>
          )}
          {s.messagesError !== null && (
            <div className="chat-fail" role="alert">
              <Icon name="alert" />
              <span>{loadError(s.messagesError, 'tin nhắn')}</span>
              <button type="button" className="btn small" onClick={() => s.activeId && void chat.loadMessages(s.activeId)}>
                Tải lại
              </button>
            </div>
          )}
          {messages.length >= MESSAGE_PAGE && (
            <p className="chat-flag">Chỉ hiện {MESSAGE_PAGE} tin gần nhất.</p>
          )}
        </MessageList>

        {setupOpen ? (
          <PracticeSetupForm
            initial={loadSetup()}
            busy={s.pending !== null}
            onStart={(setup) => {
              saveSetup(setup)
              newSentence(setup)
            }}
            onClose={() => setSetupOpen(false)}
          />
        ) : openId && openId !== messages.at(-1)?.id && !here ? (
          <div className="chat-practice is-bar">
            <p>Bạn còn bài luyện viết chưa nộp.</p>
            <button
              type="button"
              className="btn small"
              onClick={() => document.getElementById('chat-open-task')?.scrollIntoView({ block: 'center' })}
            >
              Về bài đang làm
            </button>
          </div>
        ) : null}
        <Composer
          inputRef={inputRef}
          placeholder={openId ? 'Chưa hiểu chỗ nào thì hỏi ở đây…' : 'Hỏi về từ vựng, ngữ pháp, hoặc dán câu cần sửa…'}
          value={s.drafts[draftKey(s.activeId)] ?? ''}
          busy={s.pending !== null}
          onChange={chat.setDraft}
          onSend={() => chat.send(s.drafts[draftKey(s.activeId)] ?? '')}
          onStop={chat.stop}
        />
      </section>

      <aside className="chat-side" aria-label="Các cuộc trò chuyện">
        <div className="chat-side-head">
          <h2>Cuộc trò chuyện</h2>
          <button ref={closeRef} type="button" className="chat-ibtn chat-side-close" onClick={() => setListOpen(false)} aria-label="Đóng danh sách">
            <Icon name="x" />
          </button>
        </div>
        <button type="button" className="btn chat-new" onClick={() => pick(null)}>
          <Icon name="plus" /> Cuộc trò chuyện mới
        </button>
        <ThreadList
          threads={s.threads}
          error={s.threadsError ? loadError(s.threadsError, 'danh sách') : null}
          activeId={s.activeId}
          onSelect={pick}
          onRetry={() => void chat.refreshThreads()}
          onRename={(id, name) => void rename(id, name)}
          onDelete={setDeleting}
        />
      </aside>

      <ConfirmDialog
        open={deleting !== null}
        title="Xóa cuộc trò chuyện?"
        body={deleting ? `“${deleting.title}” và toàn bộ tin nhắn trong đó sẽ bị xóa hẳn, không khôi phục được. Từ đã lưu vào bộ từ vẫn còn.` : ''}
        confirmLabel="Xóa cuộc trò chuyện"
        danger
        busy={deleteBusy}
        onConfirm={() => void confirmDelete()}
        onCancel={cancelDelete}
      />
    </div>
  )
}
