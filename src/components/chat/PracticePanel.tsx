import { useState } from 'react'
import Icon from '../Icon'
import { COUNTS, LEVELS, fitSetup, patternsFor, type PracticeSetup } from '../../services/chatPractice'
import type { Library } from '../../services/practiceLibrary'
import { PickButton, TickList, flip } from './Picker'

/** Chọn chủ đề, nhóm pattern, mức độ và số câu trước khi ra câu */
export function PracticeSetupForm({
  lib,
  initial,
  busy,
  onStart,
  onManage,
  onClose,
}: {
  lib: Library
  initial: PracticeSetup
  busy: boolean
  onStart: (setup: PracticeSetup) => void
  /** Mở màn Quản lý để thêm, sửa, ẩn chủ đề và pattern; kèm lựa chọn hiện tại để quay lại còn nguyên */
  onManage: (setup: PracticeSetup) => void
  onClose: () => void
}) {
  const [choice, setS] = useState(initial)
  const [open, setOpen] = useState<string | null>(null) // danh sách đang mở
  const s = fitSetup(lib, choice)
  const count = lib.topics.length ? patternsFor(lib, s).length : 0
  // Các ô chọn được một hoặc nhiều; không tick gì là lấy tất cả
  const lists = [
    { key: 'topics', label: 'Chủ đề', any: 'Ngẫu nhiên', unit: 'chủ đề', options: lib.topics },
    { key: 'groups', label: 'Nhóm pattern', any: 'Tất cả', unit: 'nhóm', options: lib.groups },
    { key: 'levels', label: 'Mức độ', any: 'Tất cả', unit: 'mức độ', options: LEVELS.map((l) => ({ id: l.id, name: l.label })) },
  ] as const
  const shown = lists.find((l) => l.key === open)
  return (
    <form
      className="chat-practice vstudy-setup"
      aria-label="Luyện viết câu"
      onSubmit={(e) => {
        e.preventDefault()
        if (!busy && count) onStart(s)
      }}
    >
      <div className="chat-practice-head">
        <b>Luyện viết câu theo pattern</b>
        <button type="button" className="btn small" onClick={() => onManage(s)} title="Thêm, sửa, ẩn chủ đề và pattern của Trợ lý">
          Quản lý
        </button>
        <button type="button" className="chat-ibtn" onClick={onClose} aria-label="Đóng phần chọn bài">
          <Icon name="x" />
        </button>
      </div>
      <div className="chat-practice-fields">
        {lists.map(({ key, label, any, unit, options }) => (
          <PickButton
            key={key}
            autoFocus={key === 'topics'}
            label={label}
            value={s[key].length > 1 ? `${s[key].length} ${unit}` : (options.find((o) => o.id === s[key][0])?.name ?? any)}
            listId={`practice-${key}`}
            open={open === key}
            onToggle={() => setOpen(open === key ? null : key)}
            disabled={!options.length}
          />
        ))}
        <label>
          <span>Số câu mỗi lượt</span>
          <select value={s.count} onChange={(e) => setS({ ...s, count: Number(e.target.value) })}>
            {COUNTS.map((n) => (
              <option key={n} value={n}>
                {n} câu
              </option>
            ))}
          </select>
        </label>
      </div>
      {shown && shown.options.length > 0 && (
        <TickList
          id={`practice-${shown.key}`}
          label={`Chọn một hoặc nhiều ${shown.unit}`}
          items={[
            { id: '', name: shown.any, checked: !s[shown.key].length, onChange: () => setS({ ...s, [shown.key]: [] }) },
            ...shown.options.map(({ id, name }) => ({
              id, name, checked: s[shown.key].includes(id), onChange: () => setS({ ...s, [shown.key]: flip(s[shown.key], id) }),
            })),
          ]}
        />
      )}
      <div className="chat-practice-foot">
        <span role="status">
          {count
            ? `${count} pattern phù hợp`
            : lib.topics.length
              ? 'Không có pattern nào hợp. Hãy đổi nhóm hoặc mức độ.'
              : 'Chưa có chủ đề nào. Bấm Quản lý để thêm.'}
        </span>
        <button type="submit" className="btn small primary" disabled={busy || !count}>
          {s.count > 1 ? `Ra ${s.count} câu mới` : 'Ra câu mới'}
        </button>
      </div>
    </form>
  )
}
