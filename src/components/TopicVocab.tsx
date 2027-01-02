// Tab "Từ vựng" trong khung Tài liệu của Luyện Task 1 và Luyện Task 2: 694 cụm từ Anh – Việt theo 20 chủ đề.
// Danh sách chủ đề → bấm một chủ đề để xem hai mức A1–A2, B1–B2; ô tìm dò trên cả 20 chủ đề, gõ không dấu vẫn ra.
// Dữ liệu: src/data/topicVocab.ts (sinh từ DATA/voc.html). CSS: tc-voc* trong styles/task2coach.css.
import { useMemo, useState } from 'react'
import Icon from './Icon'
import type { DocTab } from './CoachKit'
import { VOCAB_TOPICS, type VocabPhrase, type VocabTopic } from '../data/topicVocab'
import { foldQuery } from '../services/docSearch'

const LEVELS = [
  { key: 'basic', label: 'Cơ bản · A1–A2' },
  { key: 'mid', label: 'Trung cấp · B1–B2' },
] as const

const TOTAL = VOCAB_TOPICS.reduce((n, t) => n + t.basic.length + t.mid.length, 0)

// Dấu nháy cong trong tài liệu (students’) và nháy thẳng gõ từ bàn phím coi như một
const fold = (s: string) => foldQuery(s).replace(/[‘’]/g, "'")
const INDEX = VOCAB_TOPICS.map((topic) => ({
  topic,
  rows: [...topic.basic, ...topic.mid].map((phrase) => ({ phrase, text: `${fold(phrase[0])}\n${fold(phrase[1])}` })),
}))

/** Chủ đề đang xem và chữ đang tìm nằm ở trang làm bài, nên đóng mở khung Tài liệu không mất chỗ. */
export function useTopicVocab(): DocTab {
  const [query, setQuery] = useState('')
  const [openId, setOpenId] = useState<string | null>(null)
  const open = VOCAB_TOPICS.find((t) => t.id === openId)
  return {
    id: 'vocab',
    label: 'Từ vựng',
    view: openId ?? '',
    body: open ? <TopicView topic={open} onClose={() => setOpenId(null)} /> : <TopicList query={query} onQuery={setQuery} onOpen={setOpenId} />,
  }
}

function TopicList({ query, onQuery, onOpen }: { query: string; onQuery: (q: string) => void; onOpen: (id: string) => void }) {
  const term = fold(query)
  const found = useMemo(
    () =>
      term
        ? INDEX.map(({ topic, rows }) => ({ topic, phrases: rows.filter((r) => r.text.includes(term)).map((r) => r.phrase) })).filter((g) => g.phrases.length > 0)
        : [],
    [term],
  )
  const count = found.reduce((n, g) => n + g.phrases.length, 0)

  return (
    <>
      <div className="tc-vochead">
        <label className="tc-search">
          <Icon name="search" />
          <span className="mt-sr">Tìm cụm từ</span>
          <input
            type="search"
            value={query}
            onChange={(e) => onQuery(e.target.value)}
            onKeyDown={(e) => {
              // Esc khi đang tìm chỉ xóa chữ tìm, không đóng cả khung Tài liệu
              if (e.key !== 'Escape' || !query) return
              e.preventDefault()
              e.stopPropagation()
              onQuery('')
            }}
            placeholder={`Tìm ${TOTAL} cụm từ Anh – Việt`}
            autoComplete="off"
            spellCheck={false}
          />
        </label>
        <p className="mt-hint" role="status">
          {count > 0 && `${count} cụm từ trong ${found.length} chủ đề`}
        </p>
      </div>

      {!term ? (
        <div className="tc-voctopics">
          {VOCAB_TOPICS.map((t) => (
            <button key={t.id} type="button" className="tc-dir tc-voctopic t-m" onClick={() => onOpen(t.id)}>
              <span className="tc-vocno">{t.no}</span>
              <b lang="en">{t.name}</b>
            </button>
          ))}
        </div>
      ) : count === 0 ? (
        <div className="mt-empty tc-noresult">
          <p>Không có cụm từ nào khớp với “{query.trim()}”. Thử từ ngắn hơn, hoặc gõ tiếng Việt không dấu.</p>
          <button type="button" className="mt-mini" onClick={() => onQuery('')}>
            <Icon name="x" />
            Xóa tìm kiếm
          </button>
        </div>
      ) : (
        found.map((g) => (
          <section key={g.topic.id} className="tc-gblock">
            <button type="button" className="mt-link tc-voclink" title="Xem cả chủ đề" onClick={() => onOpen(g.topic.id)}>
              <span lang="en">
                {g.topic.no}. {g.topic.name}
              </span>
              <Icon name="right" />
            </button>
            <PhraseList phrases={g.phrases} />
          </section>
        ))
      )}
    </>
  )
}

/** Một chủ đề, đủ hai mức theo thứ tự trong tài liệu. */
function TopicView({ topic, onClose }: { topic: VocabTopic; onClose: () => void }) {
  return (
    <section className="tc-guide t-m" aria-label={`Từ vựng chủ đề ${topic.name}`}>
      <header className="tc-ghead">
        <span className="tc-gno">{topic.no}</span>
        <span className="tc-gname">
          <b lang="en">{topic.name}</b>
          <small>{topic.basic.length + topic.mid.length} cụm từ</small>
        </span>
        <button type="button" className="mt-mini" onClick={onClose}>
          <Icon name="left" />
          {VOCAB_TOPICS.length} chủ đề
        </button>
      </header>
      {LEVELS.map((lv) => (
        <div key={lv.key} className="tc-gblock">
          <small>{lv.label}</small>
          <PhraseList phrases={topic[lv.key]} />
        </div>
      ))}
    </section>
  )
}

function PhraseList({ phrases }: { phrases: VocabPhrase[] }) {
  return (
    <ul className="tc-voc">
      {phrases.map(([en, vi]) => (
        <li key={en}>
          <span lang="en">{en}</span>
          <span>{vi}</span>
        </li>
      ))}
    </ul>
  )
}
