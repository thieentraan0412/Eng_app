import { useEffect, useId, useLayoutEffect, useRef, useState, type KeyboardEvent, type ReactNode } from 'react'
import Icon from '../Icon'
import { chatErrorText } from './MessageList'
import { FixItem, GradedSentence, NoteList, StructureList, tone, verdict } from './PracticeCards'
import { listNos } from '../../services/chatPractice'
import { speak, stopSpeaking, ttsSupported } from '../../services/tts'
import {
  activeTasks, countParts, meaningOf, roundsOf, sentenceHints, sentenceOf, study, unfinished, wordHints, wordMask, wordsLeft,
  type HintId, type StudyCard, type StudyGrade, type StudyHint, type StudyResult, type StudyRound, type StudySession,
  type StudyTask,
} from '../../services/vocabStudy'
import '../../styles/chatstudy.css'

const SLOW = 0.6

/** Một lượt học từ vựng: từng danh sách từ, nộp một lần, chấm xong ra danh sách kế. Chọn từ ở StudySetup */
export default function VocabStudy({
  session,
  onNew,
  onLeave,
}: {
  session: StudySession
  onNew: () => void
  onLeave: () => void
}) {
  const scroller = useRef<HTMLDivElement>(null)
  // Danh sách mới, bài chấm mới: đọc từ đầu
  useLayoutEffect(() => {
    scroller.current?.scrollTo(0, 0) // có ngoặc: Chrome mới trả về Promise, React tưởng là hàm dọn dẹp
  }, [session.round, session.done])
  useEffect(() => stopSpeaking, [])
  return (
    <div className="chat-scrollwrap">
      <div className="chat-scroll" ref={scroller}>
        {session.done ? (
          <Summary session={session} onNew={onNew} onLeave={onLeave} />
        ) : (
          <Lesson key={session.round} session={session} />
        )}
      </div>
    </div>
  )
}

/** Lời chấm của danh sách vừa nộp (nếu có), rồi danh sách cần làm. Trình bày như PracticeForm bên Luyện viết câu */
function Lesson({ session }: { session: StudySession }) {
  const { total, grades, structures, tasks, queue, perList, grading, error, composeError } = session
  const formRef = useRef<HTMLDivElement>(null)
  const heard = useRef(new Set<number>()) // các bài nghe đã đọc lần đầu
  const active = activeTasks(session)
  const missing = unfinished(session)
  const left = wordsLeft(session)
  const fresh = tasks.filter((t) => !t.redo)
  const lost = active.some((t) => t.askSentence && session.sentences[t.card.id] === 'failed')

  /**
   * Đưa con trỏ tới ô trống đầu tiên nằm sau ô `from` (không có `from` thì tính từ đầu). Ô câu để trống
   * được nên `wordsOnly` chỉ tìm ô gõ từ. false = không còn ô nào như vậy
   */
  const toEmptyBox = (from?: HTMLElement, wordsOnly = false) => {
    const boxes = [...(formRef.current?.querySelectorAll<HTMLInputElement>(`.vlist-fields ${wordsOnly ? 'input' : ':is(input, textarea)'}`) ?? [])]
    const empty = boxes.slice(boxes.indexOf(from as HTMLInputElement) + 1).find((b) => !b.value.trim())
    empty?.focus()
    return Boolean(empty)
  }
  // Danh sách đầu tiên thì gõ được ngay. Có lời chấm thì để người học đọc trước
  useEffect(() => {
    if (!grades.length && !document.activeElement?.matches('input, textarea')) toEmptyBox()
  }, [grades.length])

  const onEnter = (e: KeyboardEvent<HTMLElement>) => {
    // Enter: xuống ô trống bên dưới. Hết ô thì về từ chưa gõ, đủ từ rồi thì nộp (ô câu để trống được).
    // Bộ gõ đang ghép chữ thì để yên.
    if (e.key !== 'Enter' || e.shiftKey || e.nativeEvent.isComposing || e.keyCode === 229) return
    e.preventDefault()
    if (!toEmptyBox(e.currentTarget) && !toEmptyBox(undefined, true)) void study.submit()
  }

  const foot = (
    <>
      {error && !grading && (
        <div className="chat-fail vlist-fail" role="alert">
          <Icon name="alert" />
          <span>{chatErrorText(error)} Bài của bạn vẫn còn đây.</span>
          <button type="button" className="btn small" onClick={() => study.skipGrading()}>
            Bỏ qua phần chấm câu
          </button>
        </div>
      )}
      <div className="chat-task-foot">
        {grading ? (
          <>
            <Waiting>Đang chấm bài và soạn câu tiếp theo…</Waiting>
            <button type="button" className="btn small" onClick={() => study.stop()}>
              Dừng chấm
            </button>
          </>
        ) : (
          <button type="button" className="btn primary" disabled={missing.length > 0} onClick={() => void study.submit()}>
            {active.length > 2 ? `Nộp cả ${active.length} từ`
              : active.length === 2 ? 'Nộp cả hai từ'
                : active.length ? 'Nộp bài'
                  : queue.length ? `${Math.min(queue.length, perList)} từ tiếp theo` : 'Xem kết quả'}
          </button>
        )}
        <span role="status">
          {missing.length > 0 && (
            <button type="button" onClick={() => toEmptyBox(undefined, true)} title="Tới từ chưa gõ">
              Còn từ {listNos(missing)} chưa làm xong
            </button>
          )}
        </span>
      </div>
    </>
  )
  const card = (t: StudyTask) => (
    <div className="chat-task" key={t.no}>
      <TaskCard task={t} session={session} heard={heard.current} onEnter={onEnter} />
      {t === tasks.at(-1) && foot}
    </div>
  )

  return (
    <section className="chat-column" aria-label="Bài học từ vựng">
      <div className="vstudy-progress">
        <span>
          Xong {total - left}/{total} từ
        </span>
        <progress value={total - left} max={total} aria-label="Tiến độ lượt học" />
        <button type="button" className="btn small" onClick={() => study.finish()}>
          Kết thúc lượt
        </button>
      </div>
      <SaveError code={session.saveError} />
      <Rounds rounds={session.history} />
      <div className="chat-msg" ref={formRef} role="group" aria-label="Danh sách từ">
        {grades.length > 0 && (
          <div className="chat-review">
            <h2>1. Chấm điểm</h2>
            {grades.map((g) => (
              <section key={g.no}>
                <Graded grade={g} />
                {tasks.filter((t) => t.redo && t.no === g.no).map(card)}
              </section>
            ))}
            {structures.length > 0 && (
              <>
                <h2>2. Cấu trúc cần học</h2>
                <StructureList structures={structures} />
              </>
            )}
            <div className="chat-next">
              <h2>{structures.length > 0 ? 3 : 2}. Bài tập tiếp theo</h2>
              <p>{nextLine(tasks)}</p>
            </div>
          </div>
        )}
        {lost && (
          <div className="chat-fail vlist-lost" role="alert">
            <Icon name="alert" />
            <span>Chưa soạn được câu tiếng Việt. {chatErrorText(composeError)} Bạn vẫn gõ từ và nộp được.</span>
            <button type="button" className="btn small" disabled={grading} onClick={() => study.recompose()}>
              Soạn lại
            </button>
          </div>
        )}
        {fresh.map(card)}
        {!tasks.length && foot}
      </div>
    </section>
  )
}

function nextLine(tasks: StudyTask[]): string {
  const redo = tasks.filter((t) => t.redo)
  const fresh = tasks.filter((t) => !t.redo)
  if (!tasks.length) return 'Bạn đã làm hết các từ của lượt này.'
  if (!redo.length) return `Bạn đã đạt. Làm tiếp từ ${listNos(fresh)}.`
  if (!fresh.length) return `Từ ${listNos(redo)} chưa đạt: làm lại ở phần chấm bên trên.`
  return `Từ ${listNos(redo)} chưa đạt: làm lại ở phần chấm bên trên, và làm thêm từ ${listNos(fresh)}.`
}

function SaveError({ code }: { code: string }) {
  if (!code) return null
  return (
    <div className="chat-fail" role="alert">
      <Icon name="alert" />
      <span>Chưa lưu được buổi học vào hộp chat. {chatErrorText(code)}</span>
    </div>
  )
}

/** Các danh sách đã chấm trước đó, bấm vào thì mở ra xem lại */
function Rounds({ rounds }: { rounds: StudyRound[] }) {
  return rounds.map(({ grades, structures }, i) => (
    <details className="vlist-round" key={i}>
      <summary>
        Bài đã chấm {i + 1}: đạt {grades.filter((g) => g.right && g.sentence?.passed !== false).length}/{grades.length} từ
      </summary>
      <div className="chat-review">
        {grades.map((g) => (
          <section key={g.no}>
            <Graded grade={g} />
          </section>
        ))}
        {structures.length > 0 && (
          <>
            <h2>Cấu trúc cần học</h2>
            <StructureList structures={structures} />
          </>
        )}
      </div>
    </details>
  ))
}

/** Lời chấm một từ: phần gõ từ, rồi phần viết câu như bên Luyện viết câu */
function Graded({ grade: { no, card, askWord, typed, right, revealed, sentence, ungraded } }: { grade: StudyGrade }) {
  const { text } = meaningOf(card)
  const color = sentence ? (right || !sentence.passed ? tone(sentence) : 'is-warn') : right ? 'is-ok' : 'is-bad'
  return (
    <>
      <div className={`chat-score ${color}`}>
        <strong>{sentence ? `${sentence.score.toLocaleString('vi-VN')}/10` : right ? 'Đúng' : 'Sai'}</strong>
        <div>
          <h3>
            Từ {no} – <span lang="en">{card.word}</span>
            <Speak text={card.word} label={`Nghe từ ${card.word}`} />
            <span className="chat-chip">{!right ? 'Chưa nhớ từ' : sentence ? verdict(sentence) : 'Đạt'}</span>
          </h3>
          {sentence?.comment && <p>{sentence.comment}</p>}
        </div>
      </div>
      {askWord && (
        <div className="vlist-word">
          <h4>Từ của bạn</h4>
          {right || revealed ? (
            <NoteList
              className={right ? 'is-good' : 'is-upgrade'}
              notes={[{ text: card.word, why: [right ? 'Gõ đúng' : 'Bạn đã xem đáp án', text].filter(Boolean).join(' · ') }]}
            />
          ) : (
            <ul className="chat-marks">
              <FixItem from={typed} to={card.word} why={text} />
            </ul>
          )}
        </div>
      )}
      {sentence ? (
        <GradedSentence result={sentence} />
      ) : (
        ungraded && (
          <div className="chat-grade">
            <div>
              <h4>Câu của bạn (chưa chấm)</h4>
              <blockquote lang="en">{ungraded}</blockquote>
            </div>
          </div>
        )
      )}
    </>
  )
}

const ENGLISH = { lang: 'en', spellCheck: false, autoComplete: 'off', autoCapitalize: 'off' }

/** Một từ cần làm: đề bên trái, ô viết bên phải, gợi ý mở ra ở hàng dưới */
function TaskCard({
  task,
  session,
  heard,
  onEnter,
}: {
  task: StudyTask
  session: StudySession
  heard: Set<number>
  onEnter: (e: KeyboardEvent<HTMLElement>) => void
}) {
  const { no, card, kind, redo, askWord, askSentence, turn } = task
  const id = useId()
  const wordRef = useRef<HTMLInputElement>(null)
  const sentenceRef = useRef<HTMLTextAreaElement>(null)
  const [showHints, setShowHints] = useState(turn.opened.length > 0)
  const busy = session.grading
  const given = askSentence ? sentenceOf(session, task) : undefined
  const failed = askSentence && session.sentences[card.id] === 'failed'
  const listening = askWord && kind === 'listen'

  const say = (rate?: number) => {
    heard.add(no)
    speak(card.word, rate)
  }
  const hint = (hintId: HintId) => {
    study.hint(no, hintId)
    ;(hintId === 'words' ? sentenceRef : wordRef).current?.focus()
  }
  // Bài nhìn nghĩa viết từ: nghe từ cũng là một gợi ý
  const playWord = () => {
    study.listened(no)
    wordRef.current?.focus()
  }
  // Chỉ hiện đáp án ở phần gợi ý, ô gõ từ vẫn để người học tự viết
  const reveal = () => {
    study.reveal(no)
    wordRef.current?.focus()
  }

  const head = (
    <div className="chat-task-head">
      <h3 id={`${id}-name`}>
        {!redo ? `Từ ${no}` : askWord ? `${askSentence ? 'Làm' : 'Gõ'} lại từ ${no}` : `Viết lại câu của từ ${no}`}
      </h3>
      {!redo && <span className="chat-chip">{kind === 'listen' ? 'Nghe chép từ' : 'Viết từ'}</span>}
    </div>
  )
  if (turn.skipped)
    return (
      <>
        {head}
        <p className="vlist-skipped">
          Đã bỏ qua từ này.
          <button type="button" className="btn small" disabled={busy} onClick={() => study.skip(no, false)}>
            Làm lại
          </button>
        </p>
      </>
    )

  return (
    <>
      {head}
      <div className="chat-task-card is-open vlist-card" role="group" aria-labelledby={`${id}-name`}>
        <div>
          {listening && (
            <div className="vlist-say">
              <button type="button" className="vstudy-play" onClick={() => say()} aria-label={`Nghe từ ${no}`} title="Nghe">
                <Icon name="speak" />
              </button>
              <button type="button" className="btn small" onClick={() => say(SLOW)}>
                Nghe chậm
              </button>
            </div>
          )}
          {askWord && kind === 'vi' && (
            <p className="vlist-meaning">
              <Meaning card={card} />
            </p>
          )}
          {given && <p>{given.vi}</p>}
          {askSentence && !given && !failed && <Waiting>Trợ lý đang soạn câu tiếng Việt…</Waiting>}
          {given && (
            <small>
              Chủ đề: {given.topic}
              {!askWord && (
                <>
                  {' '}
                  · Từ: <b lang="en">{card.word}</b> ({meaningOf(card).text})
                </>
              )}
            </small>
          )}
          <div className="vlist-tools">
            <button type="button" className="btn small" aria-expanded={showHints} onClick={() => setShowHints(!showHints)}>
              {showHints ? 'Ẩn gợi ý' : 'Gợi ý'}
            </button>
            <button type="button" className="btn small" disabled={busy} onClick={() => study.skip(no, true)}>
              Bỏ qua từ này
            </button>
          </div>
        </div>

        <div className="vlist-fields">
          {askWord && (
            <div>
              <label htmlFor={`${id}-word`}>{listening ? 'Từ bạn nghe được' : 'Từ tiếng Anh'}</label>
              <div className="vlist-input">
                <input
                  {...ENGLISH}
                  ref={wordRef}
                  id={`${id}-word`}
                  type="text"
                  maxLength={200}
                  value={turn.text}
                  readOnly={busy}
                  onChange={(e) => study.type(no, e.target.value)}
                  onFocus={() => listening && !heard.has(no) && say()} // tới bài nghe nào thì đọc bài đó một lần
                  onKeyDown={(e) => {
                    if (listening && e.ctrlKey && e.code === 'Space') {
                      e.preventDefault()
                      say()
                    } else onEnter(e)
                  }}
                />
                {!listening && <Speak text={card.word} label={`Nghe từ ${no}`} onPlay={playWord} />}
              </div>
            </div>
          )}
          {askSentence && !failed && (
            <div>
              <label htmlFor={`${id}-sentence`}>
                Câu tiếng Anh <span>(không bắt buộc)</span>
              </label>
              <textarea
                {...ENGLISH}
                ref={sentenceRef}
                id={`${id}-sentence`}
                rows={2}
                maxLength={380}
                value={turn.sentence}
                readOnly={busy}
                onChange={(e) => study.write(no, e.target.value)}
                onKeyDown={onEnter}
              />
            </div>
          )}
        </div>

        {showHints && (
          <div className="vlist-hints">
            {askWord && turn.opened.includes('letters') && !turn.revealed && <Letters card={card} open={turn.shown} />}
            <Hints
              title={askWord ? 'Gợi ý từ' : 'Xem thêm về từ'}
              hints={wordHints(task)}
              opened={turn.opened}
              busy={busy}
              wordsHidden={countParts(card) - turn.shown}
              onOpen={hint}
              onAnswer={askWord && !turn.revealed ? reveal : undefined}
            />
            {askWord && turn.revealed && (
              <div className="vlist-answer" role="status">
                <span>Đáp án</span>
                <strong lang="en">{card.word}</strong>
                {card.phonetic && <span>{card.phonetic}</span>}
                <Speak text={card.word} label={`Nghe từ ${card.word}`} />
                <span>Từ này tính là chưa nhớ</span>
              </div>
            )}
            {given && <Hints title="Gợi ý câu" hints={sentenceHints(given)} opened={turn.opened} busy={busy} onOpen={hint} />}
          </div>
        )}
      </div>
    </>
  )
}

/** Hàng nút gợi ý; bấm nút nào thì nội dung của nút đó hiện bên dưới. Cuối hàng là nút xem đáp án */
function Hints({
  title,
  hints,
  opened,
  busy,
  wordsHidden = 0,
  onOpen,
  onAnswer,
}: {
  title: string
  hints: StudyHint[]
  opened: HintId[]
  busy: boolean
  wordsHidden?: number
  onOpen: (id: HintId) => void
  onAnswer?: () => void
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
            disabled={busy || (id === 'letters' && wordsHidden === 0)}
            onClick={() => onOpen(id)}
          >
            {label}
          </button>
        ))}
        {onAnswer && (
          <button type="button" className="is-answer" disabled={busy} onClick={onAnswer}>
            <Icon name="eye" /> Xem đáp án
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

/** Ô chữ của cụm cần gõ, mở dần từng từ */
function Letters({ card, open }: { card: StudyCard; open: number }) {
  const parts = wordMask(card, open)
  const count = parts.flat().length
  return (
    <p className="vstudy-letters" role="img" aria-label={`${count} chữ cái, đã mở: ${parts.slice(0, open).map((p) => p.join('')).join(' ')}`}>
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

function Speak({ text, label, onPlay }: { text: string; label: string; onPlay?: () => void }) {
  if (!ttsSupported) return null
  return (
    <button
      type="button"
      className="chat-ibtn"
      onClick={() => {
        speak(text)
        onPlay?.()
      }}
      aria-label={label}
      title={label}
    >
      <Icon name="speak" />
    </button>
  )
}

function Meaning({ card }: { card: StudyCard }) {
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
  onLeave,
}: {
  session: StudySession
  onNew: () => void
  onLeave: () => void
}) {
  const { results, total, deckName } = session
  const learned = results.length
  return (
    <section className="vstudy" aria-label="Kết quả lượt học">
      <h2>{learned ? `Bạn đã học ${learned}/${total} từ` : 'Bạn chưa học từ nào ở lượt này'}</h2>
      <p className="vstudy-note">Bộ từ: {deckName}. Kết quả này không làm đổi lịch ôn ở mục Ôn tập.</p>
      <SaveError code={session.saveError} />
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
        <button type="button" className="btn" onClick={onLeave}>
          Về trò chuyện
        </button>
      </div>
      <Rounds rounds={roundsOf(session)} />
    </section>
  )
}
