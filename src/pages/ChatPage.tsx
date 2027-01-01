import { useCallback, useEffect, useRef, useState } from 'react'
import ConfirmDialog from '../components/ConfirmDialog'
import Icon from '../components/Icon'
import Composer from '../components/chat/Composer'
import PracticeManager from '../components/chat/PracticeManager'
import { PracticeSetupForm } from '../components/chat/PracticePanel'
import MessageList from '../components/chat/MessageList'
import StudySetup from '../components/chat/StudySetup'
import ThreadList from '../components/chat/ThreadList'
import type { SaveWord } from '../components/chat/VocabCards'
import VocabStudy from '../components/chat/VocabStudy'
import { useAuth } from '../contexts/AuthContext'
import {
  answerKey, loadSetup, newRequest, newSentenceText, nextFor, nextSeeds, openTaskId, saveSetup, submitRequest, submitText,
  type PracticeSetup,
} from '../services/chatPractice'
import { chat, draftKey, useChat } from '../services/chatStore'
import { MESSAGE_PAGE, type ChatThread, type PracticeTask } from '../services/cloud/chatCloud'
import { isMissingSchema } from '../services/cloud/cloudError'
import { CloudApi, type Deck } from '../services/cloud/CloudApiClient'
import { usePracticeLibrary } from '../services/practiceLibrary'
import { unlockSpeech } from '../services/tts'
import { isStudy, study, useStudy, wordsLeft } from '../services/vocabStudy'
import '../styles/chat.css'

const NOTICE_KEY = 'chat_notice_ok'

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
  // write, study: bảng chọn bài đang mở trên ô nhập · manage: màn quản lý chủ đề và pattern, thay chỗ khung chat
  const [setup, setSetup] = useState<'write' | 'study' | 'manage' | null>(null)
  const { lib } = usePracticeLibrary(user?.id)
  const lesson = useStudy(user?.id)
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

  // Cuộc trò chuyện là một buổi học từ vựng: tải xong bản mới nhất thì mở lại buổi đó
  const fresh = s.loadingId !== s.activeId && s.messagesError === null
  const savedStudy = s.activeId ? s.messages[s.activeId]?.find((m) => isStudy(m.data.study))?.data.study : undefined
  useEffect(() => {
    if (userId && fresh && isStudy(savedStudy)) study.open(userId, savedStudy)
  }, [userId, fresh, savedStudy])

  const cancelDelete = useCallback(() => setDeleting(null), [])

  if (!userId || s.userId !== userId) return null

  const studyOpen = lesson !== null && lesson.threadId === s.activeId // buổi học thay chỗ khung chat
  const managing = setup === 'manage' && !studyOpen
  // Buổi học đang được mở lại: chờ, đừng hiện các tin nộp bài bên trong
  const messages = s.activeId && !savedStudy ? (s.messages[s.activeId] ?? []) : []
  const here = s.pending !== null && s.pending.threadId === s.activeId
  const loading = s.activeId !== null && s.loadingId === s.activeId && messages.length === 0
  const openId = openTaskId(messages)

  const newSentences = (setup: PracticeSetup) => {
    const seeds = nextSeeds(lib, setup, messages)
    if (!seeds.length || s.pending) return
    setSetup(null)
    chat.send(newSentenceText(seeds), newRequest(seeds))
  }

  const submitTasks = (messageId: string, tasks: PracticeTask[]) => {
    const answers = tasks.map((t) => ({ ...t, answer: (s.drafts[answerKey(messageId, t.no)] ?? '').replace(/\s+/g, ' ').trim() }))
    if (s.pending || answers.some((a) => !a.answer)) return
    setSetup(null)
    chat.send(submitText(answers), submitRequest(answers, nextFor(lib, messageId, tasks, messages)))
  }

  const learning = lesson !== null && !lesson.done
  /** Đang học dở thì học tiếp, không thì mở bảng chọn bộ từ */
  const openStudy = () => {
    if (learning) pick(lesson.threadId)
    else newLesson()
  }
  const newLesson = () => {
    pick(null)
    study.close()
    setSetup('study')
  }

  const title = s.threads?.find((t) => t.id === s.activeId)?.title ?? (studyOpen ? 'Học từ vựng' : 'Cuộc trò chuyện mới')

  const pick = (id: string | null) => {
    chat.select(id)
    setListOpen(false)
    setSetup(null)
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
      await study.remove(deleting.id, () => chat.remove(deleting.id))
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
          {managing && (
            <button type="button" autoFocus className="btn small chat-back" onClick={() => setSetup('write')}>
              <Icon name="left" /> Quay lại
            </button>
          )}
          <h1 title={managing ? undefined : title}>{managing ? 'Quản lý chủ đề và pattern' : title}</h1>
          {managing ? null : studyOpen ? (
            <button type="button" className="btn small" onClick={() => pick(null)}>
              Về trò chuyện
            </button>
          ) : (
            s.activeId !== null && setup !== 'study' && (
              <button type="button" className="btn small" onClick={openStudy}>
                Học từ vựng
              </button>
            )
          )}
          {!studyOpen && !managing && s.activeId !== null && !openId && setup !== 'write' && (
            <button type="button" className="btn small" onClick={() => setSetup('write')}>
              Luyện viết
            </button>
          )}
          {!managing && (
            <>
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
            </>
          )}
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

        {studyOpen ? (
          <VocabStudy session={lesson} onNew={newLesson} onLeave={() => pick(null)} />
        ) : managing ? (
          <PracticeManager />
        ) : (
          <>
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
              onSetup={() => setSetup('write')}
            >
              {s.activeId === null && (
                <div className="chat-empty">
                  <h2>Hôm nay bạn muốn học gì?</h2>
                  <p>Hỏi nghĩa từ, nhờ sửa câu, hoặc trò chuyện bằng tiếng Anh.</p>
                  <button type="button" className="chat-start" onClick={() => setSetup('write')}>
                    <Icon name="pen" />
                    <span>
                      <b>Luyện viết câu theo pattern</b>
                      Trợ lý đưa câu tiếng Việt, bạn viết tiếng Anh, rồi được chấm và chỉ cách viết hay hơn.
                    </span>
                  </button>
                  <button type="button" className="chat-start" onClick={openStudy}>
                    <Icon name="stack" />
                    <span>
                      <b>{learning ? 'Học tiếp từ vựng' : 'Học từ vựng'}</b>
                      {learning
                        ? `Bộ ${lesson.deckName}, còn ${wordsLeft(lesson)} từ chưa xong.`
                        : 'Chọn bộ từ, rồi nghe chép từ, hoặc nhìn nghĩa viết từ và đặt câu cho trợ lý chấm.'}
                    </span>
                  </button>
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

            {setup === 'study' ? (
              <StudySetup
                onStart={(deckName, cards, choice) => {
                  unlockSpeech() // Safari chỉ cho tự đọc sau một lượt đọc nằm trong thao tác bấm
                  pick(study.start(userId, deckName, cards, choice))
                }}
                onClose={() => setSetup(null)}
              />
            ) : setup === 'write' ? (
              <PracticeSetupForm
                lib={lib}
                initial={loadSetup(lib)}
                busy={s.pending !== null}
                onStart={(choice) => {
                  saveSetup(choice)
                  newSentences(choice)
                }}
                onManage={(choice) => {
                  saveSetup(choice)
                  setSetup('manage')
                }}
                onClose={() => setSetup(null)}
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
          </>
        )}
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
