import { useState } from 'react'
import Icon from '../Icon'
import { PATTERN_GROUPS } from '../../data/task2Patterns'
import { LEVELS, TOPICS, patternsFor, type PracticeSetup } from '../../services/chatPractice'

/** Chọn chủ đề, nhóm pattern và mức độ trước khi ra câu */
export function PracticeSetupForm({
  initial,
  busy,
  onStart,
  onClose,
}: {
  initial: PracticeSetup
  busy: boolean
  onStart: (setup: PracticeSetup) => void
  onClose: () => void
}) {
  const [s, setS] = useState(initial)
  const count = patternsFor(s).length
  return (
    <form
      className="chat-practice"
      aria-label="Luyện viết câu"
      onSubmit={(e) => {
        e.preventDefault()
        if (!busy && count) onStart(s)
      }}
    >
      <div className="chat-practice-head">
        <b>Luyện viết câu theo pattern</b>
        <button type="button" className="chat-ibtn" onClick={onClose} aria-label="Đóng phần chọn bài">
          <Icon name="x" />
        </button>
      </div>
      <div className="chat-practice-fields">
        <label>
          <span>Chủ đề</span>
          <select autoFocus value={s.topic} onChange={(e) => setS({ ...s, topic: e.target.value })}>
            <option value="">Ngẫu nhiên</option>
            {TOPICS.map((t) => (
              <option key={t}>{t}</option>
            ))}
          </select>
        </label>
        <label>
          <span>Nhóm pattern</span>
          <select value={s.group} onChange={(e) => setS({ ...s, group: e.target.value })}>
            <option value="">Tất cả</option>
            {PATTERN_GROUPS.map((g) => (
              <option key={g.id} value={g.id}>
                {g.vi}
              </option>
            ))}
          </select>
        </label>
        <label>
          <span>Mức độ</span>
          <select value={s.level} onChange={(e) => setS({ ...s, level: e.target.value })}>
            <option value="">Tất cả</option>
            {LEVELS.map((l) => (
              <option key={l.id} value={l.id}>
                {l.label}
              </option>
            ))}
          </select>
        </label>
      </div>
      <div className="chat-practice-foot">
        <span role="status">{count ? `${count} pattern phù hợp` : 'Không có pattern nào hợp. Hãy đổi nhóm hoặc mức độ.'}</span>
        <button type="submit" className="btn small primary" disabled={busy || !count}>
          Ra câu mới
        </button>
      </div>
    </form>
  )
}
