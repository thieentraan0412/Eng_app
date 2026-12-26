import { useEffect, useRef, type FormEvent, type KeyboardEvent, type ReactNode, type RefObject } from 'react'
import Icon, { type IconName } from '../Icon'
import RichText from './RichText'
import { chatErrorText } from './MessageList'
import type { Card } from '../../services/cloud/CloudApiClient'
import { speak, stopSpeaking, ttsSupported } from '../../services/tts'
import {
  isDraft, isRight, letterMask, maxLetters, meaningOf, nextOpen, sentenceHints, study, wordHints, wordsLeft,
  type HintId, type StudyCard, type StudyHint, type StudyResult, type StudySentence, type StudySession,
} from '../../services/vocabStudy'
import '../../styles/chatstudy.css'

const SLOW = 0.6
const autoSpeak = () => localStorage.getItem('fc_autospeak') !== '0'

/** Một lượt học từ vựng: từng nhóm từ, mỗi lúc mở một từ → kết quả. Chọn từ ở StudySetup */
export default function VocabStudy({
  session,
  onNew,
  onOpenThread,
  onLeave,
}: {
  session: StudySession
  onNew: () => void
  onOpenThread: (threadId: string) => void // xem lại các câu đã được chấm
  onLeave: () => void
}) {
  return (
    <div className="chat-scrollwrap">
      <div className="chat-scroll">
        {session.page.length ? (
          <Page key={session.step} session={session} />
        ) : (
          <Summary session={session} onNew={onNew} onOpenThread={onOpenThread} onLeave={onLeave} />
        )}
      </div>
    </div>
  )
}

type StepState = 'new' | 'draft' | 'grading' | 'error' | 'ok' | 'again'
const STEP: Record<StepState, { label: string; icon?: IconName }> = {
  new: { label: 'chưa làm' },
  draft: { label: 'đang viết dở' },
  grading: { label: 'đang chấm' },
  error: { label: 'chưa chấm được', icon: 'alert' },
  ok: { label: 'xong', icon: 'check' },
  again: { label: 'xong, sẽ gặp lại', icon: 'repeat' },
}
function stepState(item: StudyCard): StepState {
  const { solved, missed, grading, error, typed } = item.turn
  if (solved) return missed ? 'again' : 'ok'
  if (grading) return 'grading'
  if (error) return 'error'
  return typed || isDraft(item) ? 'draft' : 'new'
}

/** Một nhóm từ: dải số để qua lại, bên dưới là từ đang mở */
function Page({ session }: { session: StudySession }) {
  const { page, current, total, atOnce, sentences } = session
  const item = page[current]
  const { card, kind, writing, turn } = item
  const left = wordsLeft(session)
  const open = nextOpen(session)
  const waiting = page.some((c) => c.turn.grading) // còn câu đang chấm thì chưa sang nhóm sau
  const last = open < 0 && !waiting && turn.solved // cả nhóm đã xong
  const drafts = page.filter(isDraft).length
  const rootRef = useRef<HTMLElement>(null)
  const wordRef = useRef<HTMLInputElement>(null)
  const sentenceRef = useRef<HTMLTextAreaElement>(null)
  const nextRef = useRef<HTMLButtonElement>(null)
  const heard = useRef(new Set<number>())

  useEffect(() => stopSpeaking, [])
  // Bài nghe: đọc khi mở từ đó lần đầu. Lùi một nhịp để không đọc hai lần khi component gắn lại.
  useEffect(() => {
    rootRef.current?.parentElement?.scrollTo(0, 0)
    if (kind !== 'listen' || heard.current.has(current)) return
    const timer = window.setTimeout(() => {
      heard.current.add(current)
      speak(card.word)
    }, 0)
    return () => window.clearTimeout(timer)
  }, [current, kind, card.word])

  // Con trỏ luôn ở chỗ cần dùng tiếp: ô gõ từ, ô viết câu, rồi nút sang từ sau
  const answering = !turn.solved && !turn.grading
  useEffect(() => {
    const now = document.activeElement
    if (now?.matches('input, textarea') && !rootRef.current?.contains(now)) return // đang gõ ở chỗ khác
    if (answering) return (turn.typed ? sentenceRef : wordRef).current?.focus()
    nextRef.current?.focus({ preventScroll: true })
    rootRef.current?.querySelector('.vstudy-sentence')?.scrollIntoView({ block: 'nearest' }) // chỗ lời chấm hiện ra
  }, [current, turn.typed, turn.solved, answering, last])

  const submit = (e: FormEvent) => {
    e.preventDefault()
    if (!answering) return
    if (!turn.typed && kind === 'listen' && !turn.text.trim()) return speak(card.word) // Enter lúc ô trống: nghe lại
    if (study.submit(current)) {
      if (!turn.typed && kind === 'vi' && autoSpeak()) speak(card.word) // gõ đúng thì đọc từ vừa gõ
      return
    }
    if (!turn.typed && kind === 'listen') speak(card.word, SLOW)
    ;(turn.typed ? sentenceRef : wordRef).current?.focus() // có thể đang bấm từ ô kia
  }

  const forward = last
    ? { label: left === 0 ? 'Xem kết quả' : left === 1 || atOnce === 1 ? 'Từ tiếp theo' : `${Math.min(left, atOnce)} từ tiếp theo`, go: () => study.next() }
    : answering || open < 0
      ? { label: 'Từ sau', go: () => study.go(current + 1) }
      : { label: 'Từ tiếp theo', go: () => study.go(open) }

  return (
    <section ref={rootRef} className="vstudy" aria-label="Bài học từ vựng">
      <div className="vstudy-progress">
        <span>
          Xong {total - left}/{total} từ
        </span>
        <progress value={total - left} max={total} aria-label="Tiến độ lượt học" />
        <button type="button" className="btn small" onClick={() => study.finish()}>
          Kết thúc lượt
        </button>
      </div>

      {page.length > 1 && (
        <ol className={page.length > 8 ? 'vstudy-steps' : 'vstudy-steps is-linked'} aria-label="Các từ trong nhóm">
          {page.map((c, i) => {
            const state = stepState(c)
            const { label, icon } = STEP[state]
            return (
              <li key={c.card.id}>
                <button
                  type="button"
                  className={`is-${state}`}
                  aria-current={i === current ? 'step' : undefined}
                  aria-label={`Từ ${i + 1}, ${label}`}
                  title={`Từ ${i + 1}, ${label}`}
                  onClick={() => study.go(i)}
                >
                  {icon ? <Icon name={icon} /> : i + 1}
                </button>
              </li>
            )
          })}
        </ol>
      )}

      <form className="vstudy-card" onSubmit={submit} key={current}>
        <h2>
          {page.length > 1 && `Từ ${current + 1}/${page.length} · `}
          {kind === 'listen' ? 'Nghe chép từ' : 'Viết từ'}
        </h2>

        <div className="vstudy-word-part">
          {kind === 'vi' ? (
            <p className="vstudy-ask">
              <Meaning card={card} />
            </p>
          ) : (
            !turn.typed && (
              <div className="vstudy-say">
                <button type="button" className="vstudy-play" onClick={() => speak(card.word)} aria-label="Nghe lại" title="Nghe lại">
                  <Icon name="speak" />
                </button>
                <button type="button" className="btn small" onClick={() => speak(card.word, SLOW)}>
                  Nghe chậm
                </button>
              </div>
            )
          )}

          {turn.typed ? (
            <>
              <div className="vstudy-answer">
                <strong lang="en">{card.word}</strong>
                {card.phonetic && <span>{card.phonetic}</span>}
                <Speak text={card.word} label={`Nghe từ ${card.word}`} />
              </div>
              {kind === 'listen' && card.meaning && (
                <p className="vstudy-sub">
                  <Meaning card={card} />
                </p>
              )}
              <p className={turn.missed ? 'vstudy-verdict' : 'vstudy-verdict is-ok'} role="status">
                <Icon name={turn.missed ? 'repeat' : 'check'} />
                {isRight(card, turn.text) ? 'Đúng rồi.' : 'Đáp án đây.'}
                {turn.missed && ' Từ này sẽ quay lại để bạn gõ thêm lần nữa.'}
              </p>
            </>
          ) : (
            <div className="vstudy-type">
              <label htmlFor="vstudy-word">{kind === 'listen' ? 'Từ bạn nghe được' : 'Từ tiếng Anh'}</label>
              {turn.opened.includes('letters') && <Letters item={item} />}
              <input
                {...ENGLISH}
                ref={wordRef}
                id="vstudy-word"
                type="text"
                value={turn.text}
                maxLength={200}
                aria-invalid={turn.note !== ''}
                aria-describedby="vstudy-note"
                onChange={(e) => study.type(current, e.target.value)}
                onKeyDown={(e) => {
                  if (kind !== 'listen' || !e.ctrlKey || e.code !== 'Space') return
                  e.preventDefault()
                  speak(card.word)
                }}
              />
              <p id="vstudy-note" className="vstudy-status" role="status">
                {turn.note}
              </p>
            </div>
          )}
          <Hints
            title={turn.typed ? 'Xem thêm về từ' : 'Gợi ý'}
            hints={wordHints(item)}
            opened={turn.opened}
            lettersLeft={maxLetters(card) - turn.letters}
            onOpen={(id) => {
              study.hint(current, id)
              if (id === 'sound' && kind === 'vi') speak(card.word)
              if (!turn.typed) wordRef.current?.focus()
            }}
            answer={turn.typed ? undefined : { label: 'Xem đáp án', show: () => study.reveal(current) }}
          />
        </div>

        {writing && (
          <SentencePart
            item={item}
            i={current}
            sentence={sentences[card.id]}
            boxRef={sentenceRef}
            onEnter={(e) => {
              // Enter để nộp, Shift+Enter xuống dòng. Bộ gõ đang ghép chữ thì để yên
              if (e.key !== 'Enter' || e.shiftKey || e.nativeEvent.isComposing || e.keyCode === 229) return
              e.preventDefault()
              submit(e)
            }}
          />
        )}

        <div className="vstudy-bar">
          {page.length > 1 && (
            <button type="button" className="btn vstudy-prev" disabled={current === 0} onClick={() => study.go(current - 1)}>
              <Icon name="left" /> Từ trước
            </button>
          )}
          <div className="vstudy-actions">
            <Actions item={item} i={current} sentence={sentences[card.id]} />
          </div>
          {(page.length > 1 || turn.solved) && (
            <button
              ref={nextRef}
              type="button"
              className={answering ? 'btn vstudy-next' : 'btn primary vstudy-next'}
              disabled={!last && (answering || open < 0) && current === page.length - 1}
              onClick={forward.go}
            >
              {forward.label} <Icon name="right" />
            </button>
          )}
        </div>
      </form>

      {drafts > 1 && (
        <p className="vstudy-drafts">
          {drafts} từ đã viết mà chưa nộp.
          <button type="button" className="btn small" onClick={() => study.submitAll()}>
            Nộp cả {drafts} từ
          </button>
        </p>
      )}
    </section>
  )
}

const ENGLISH = { lang: 'en', spellCheck: false, autoComplete: 'off', autoCapitalize: 'off' }

/** Các nút ở giữa chân thẻ, tùy đang làm tới đâu */
function Actions({ item: { turn, writing }, i, sentence }: { item: StudyCard; i: number; sentence?: StudySentence | 'failed' }) {
  if (turn.grading)
    return (
      <button type="button" className="btn" onClick={() => study.endWriting(i, 'skipped')}>
        Bỏ qua, không chấm nữa
      </button>
    )
  if (turn.solved)
    return writing ? (
      <button type="button" className="btn" onClick={() => study.rewrite(i)}>
        {turn.wrote === 'graded' ? 'Viết lại câu này' : 'Tự viết câu này'}
      </button>
    ) : null
  return (
    <>
      <button type="submit" className="btn primary">
        {!turn.typed ? 'Kiểm tra' : turn.error ? 'Chấm lại' : 'Nhờ trợ lý chấm'}
      </button>
      {turn.typed && (!sentence || sentence === 'failed') && (
        <button type="button" className="btn" onClick={() => study.endWriting(i, 'skipped')}>
          Bỏ qua câu này
        </button>
      )}
    </>
  )
}

/** Phần viết lại câu tiếng Việt bằng tiếng Anh, rồi xem lời chấm */
function SentencePart({
  item: { turn },
  i,
  sentence,
  boxRef,
  onEnter,
}: {
  item: StudyCard
  i: number
  sentence?: StudySentence | 'failed'
  boxRef: RefObject<HTMLTextAreaElement>
  onEnter: (e: KeyboardEvent) => void
}) {
  const given = sentence === 'failed' ? undefined : sentence
  const answering = !turn.solved && !turn.grading
  return (
    <div className="vstudy-sentence">
      {!given && !answering ? null : sentence === 'failed' ? (
        <p className="vstudy-lost" role="status">
          Chưa soạn được câu tiếng Việt. Bạn có thể tự đặt một câu với từ này.
          <button type="button" className="btn small" onClick={() => study.recompose()}>
            Soạn lại
          </button>
        </p>
      ) : (
        <>
          <p className="vstudy-label" id="vstudy-task">
            Viết lại câu này bằng tiếng Anh
          </p>
          {given ? <p className="vstudy-vi">{given.vi}</p> : <Waiting>Trợ lý đang soạn câu tiếng Việt…</Waiting>}
        </>
      )}

      {!answering ? (
        <>
          {turn.sentence.trim() && (
            <div className="vstudy-mine">
              <span>Câu của bạn</span>
              <p lang="en">{turn.sentence}</p>
            </div>
          )}
          {given && turn.solved && (
            <div className="vstudy-mine is-model">
              <span>Câu mẫu</span>
              <p lang="en">
                {given.en.split('**').map((part, k) => (k % 2 ? <strong key={k}>{part}</strong> : part))}
                <Speak text={given.en.replace(/\*\*/g, '')} label="Nghe câu mẫu" />
              </p>
            </div>
          )}
          {(turn.grading || turn.feedback) && (
            <div className="vstudy-feedback" aria-busy={turn.grading}>
              {turn.feedback ? <RichText text={turn.feedback} /> : <Waiting>Đang chấm câu của bạn…</Waiting>}
            </div>
          )}
        </>
      ) : (
        <>
          <textarea
            {...ENGLISH}
            ref={boxRef}
            rows={2}
            maxLength={400}
            value={turn.sentence}
            aria-label={given ? 'Câu tiếng Anh của bạn' : 'Câu của bạn với từ này'}
            aria-describedby={given ? 'vstudy-task vstudy-note2' : 'vstudy-note2'}
            aria-invalid={turn.typed && turn.note !== ''}
            onChange={(e) => study.write(i, e.target.value)}
            onKeyDown={onEnter}
          />
          {turn.typed && turn.note && (
            <p id="vstudy-note2" className="vstudy-status" role="status">
              {turn.note}
            </p>
          )}
          {given && (
            <Hints
              title="Gợi ý câu"
              hints={sentenceHints(given)}
              opened={turn.opened}
              onOpen={(id) => {
                study.hint(i, id)
                boxRef.current?.focus()
              }}
              // Câu mẫu có chứa từ đang luyện, nên gõ xong từ mới cho xem
              answer={turn.typed ? { label: 'Xem câu mẫu', show: () => study.endWriting(i, 'shown') } : undefined}
            />
          )}
          {turn.error && (
            <div className="chat-fail" role="alert">
              <Icon name="alert" />
              <span>{chatErrorText(turn.error)} Câu của bạn vẫn còn đây.</span>
            </div>
          )}
        </>
      )}
    </div>
  )
}

/** Hàng nút gợi ý; bấm nút nào thì nội dung của nút đó hiện bên dưới. Cuối hàng là nút xem đáp án */
function Hints({
  title,
  hints,
  opened,
  lettersLeft = 0,
  onOpen,
  answer,
}: {
  title: string
  hints: StudyHint[]
  opened: HintId[]
  lettersLeft?: number
  onOpen: (id: HintId) => void
  answer?: { label: string; show: () => void }
}) {
  if (!hints.length) return null
  const shown = hints.filter((h) => opened.includes(h.id) && h.lines.length > 0)
  return (
    <div className="vstudy-help">
      <div className="vstudy-chips" role="group" aria-label={title}>
        <span>
          <Icon name="bulb" /> {title}
        </span>
        {hints.map(({ id, label }) => (
          <button
            key={id}
            type="button"
            aria-pressed={opened.includes(id)}
            disabled={id === 'letters' && lettersLeft === 0}
            onClick={() => onOpen(id)}
          >
            {id === 'letters' && opened.includes(id) && lettersLeft > 0 ? 'Thêm một chữ' : label}
          </button>
        ))}
        {answer && (
          <button type="button" className="is-answer" onClick={answer.show}>
            <Icon name="eye" /> {answer.label}
          </button>
        )}
      </div>
      {shown.length > 0 && (
        <dl role="status">
          {shown.map(({ id, label, lines }) => (
            <div key={id}>
              <dt>{label}</dt>
              <dd className={LISTED.has(id) ? 'is-listed' : undefined}>
                {lines.map((line, k) => (
                  <span key={k}>{line}</span>
                ))}
              </dd>
            </div>
          ))}
        </dl>
      )}
    </div>
  )
}
const LISTED = new Set<HintId>(['phrases', 'synonyms', 'words']) // nhiều mục ngắn: xếp ngang

/** Ô chữ của từ cần gõ, mở dần từng chữ */
function Letters({ item: { card, turn } }: { item: StudyCard }) {
  const parts = letterMask(card, turn.letters)
  const count = parts.flat().length
  return (
    <p className="vstudy-letters" role="img" aria-label={`${count} chữ cái, đã mở: ${parts.flat().join('')}`}>
      {parts.map((part, k) => (
        <span key={k}>
          {part.map((c, j) => (
            <i key={j}>{c}</i>
          ))}
        </span>
      ))}
    </p>
  )
}

function Waiting({ children }: { children: ReactNode }) {
  return (
    <div className="chat-typing" role="status">
      <i />
      <i />
      <i />
      <span>{children}</span>
    </div>
  )
}

function Speak({ text, label }: { text: string; label: string }) {
  if (!ttsSupported) return null
  return (
    <button type="button" className="chat-ibtn" onClick={() => speak(text)} aria-label={label} title={label}>
      <Icon name="speak" />
    </button>
  )
}

function Meaning({ card }: { card: Card }) {
  const { text, pos } = meaningOf(card)
  return (
    <>
      {text} {pos && <small>({pos})</small>}
    </>
  )
}

const GROUPS: { result: StudyResult; title: string }[] = [
  { result: 'wrong', title: 'Từng sai' },
  { result: 'hint', title: 'Cần gợi ý' },
  { result: 'ok', title: 'Đúng ngay' },
]

function Summary({
  session,
  onNew,
  onOpenThread,
  onLeave,
}: {
  session: StudySession
  onNew: () => void
  onOpenThread: (threadId: string) => void
  onLeave: () => void
}) {
  const { results, total, deckName } = session
  const learned = results.length
  return (
    <section className="vstudy" aria-label="Kết quả lượt học">
      <h2>{learned ? `Bạn đã học ${learned}/${total} từ` : 'Bạn chưa học từ nào ở lượt này'}</h2>
      <p className="vstudy-note">Bộ từ: {deckName}. Kết quả này không làm đổi lịch ôn ở mục Ôn tập.</p>
      {GROUPS.map(({ result, title }) => {
        const list = results.filter((r) => r.result === result)
        return (
          list.length > 0 && (
            <div className="vstudy-group" key={result}>
              <h3>
                {title} ({list.length})
              </h3>
              <ul>
                {list.map(({ card, wrote }) => (
                  <li key={card.id}>
                    <b lang="en">{card.word}</b> <Meaning card={card} />
                    {wrote !== undefined && <span className="chat-chip">{wrote ? 'Đã viết câu' : 'Chưa viết câu'}</span>}
                  </li>
                ))}
              </ul>
            </div>
          )
        )
      })}
      <div className="vstudy-actions">
        <button type="button" className="btn primary" autoFocus onClick={onNew}>
          Học lượt mới
        </button>
        {session.graded > 0 && (
          <button type="button" className="btn" onClick={() => onOpenThread(session.threadId)}>
            Xem lại câu đã chấm
          </button>
        )}
        <button
          type="button"
          className="btn"
          onClick={() => {
            study.close()
            onLeave()
          }}
        >
          Về trò chuyện
        </button>
      </div>
    </section>
  )
}
