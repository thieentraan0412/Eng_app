import { useEffect, useRef, useState } from 'react'
import Icon, { type IconName } from '../Icon'
import type { ChatThread } from '../../services/cloud/chatCloud'

const GROUPS = ['Hôm nay', 'Hôm qua', '7 ngày qua', 'Cũ hơn']

/** Số ngày theo lịch từ lúc đó tới hôm nay (0 = hôm nay) */
function daysAgo(iso: string): number {
  const day = (x: Date) => new Date(x.getFullYear(), x.getMonth(), x.getDate()).getTime()
  return Math.max(0, Math.round((day(new Date()) - day(new Date(iso))) / 86_400_000))
}

const groupOf = (iso: string) => {
  const days = daysAgo(iso)
  return days < 2 ? days : days < 7 ? 2 : 3
}

/** Tiêu đề nhóm đã nói ngày, nên hôm nay và hôm qua chỉ cần giờ */
function when(iso: string): string {
  const d = new Date(iso)
  const days = daysAgo(iso)
  if (days < 2) return d.toLocaleTimeString('vi-VN', { hour: '2-digit', minute: '2-digit' })
  if (days < 7) return `${days} ngày trước`
  return d.toLocaleDateString('vi-VN', {
    day: '2-digit', month: '2-digit', ...(d.getFullYear() === new Date().getFullYear() ? {} : { year: 'numeric' }),
  })
}

/**
 * Loại bài, nhận theo tên tự đặt (vocabStudy.ts và newSentenceText trong chatPractice.ts).
 * Đổi sang tên khác thì về icon trò chuyện thường.
 */
function kindOf(title: string): { kind: string; icon: IconName } {
  if (title.startsWith('Học từ vựng · ')) return { kind: 'study', icon: 'stack' }
  if (/^(\d+ câu|Câu) mới · /.test(title)) return { kind: 'write', icon: 'pen' }
  return { kind: 'talk', icon: 'chat' }
}

export default function ThreadList({
  threads,
  error,
  activeId,
  onSelect,
  onRetry,
  onRename,
  onDelete,
}: {
  threads: ChatThread[] | null
  error: string | null
  activeId: string | null
  onSelect: (id: string) => void
  onRetry: () => void
  onRename: (id: string, title: string) => void
  onDelete: (thread: ChatThread) => void
}) {
  const [editing, setEditing] = useState<{ id: string; title: string } | null>(null)
  const inputRef = useRef<HTMLInputElement>(null)
  const editingId = editing?.id
  useEffect(() => {
    if (editingId) inputRef.current?.select()
  }, [editingId])

  const commit = () => {
    if (!editing) return
    const title = editing.title.trim().slice(0, 200)
    const old = threads?.find((t) => t.id === editing.id)?.title
    setEditing(null)
    if (title && title !== old) onRename(editing.id, title)
  }

  return (
    <div className="chat-threads">
      {error && (
        <div className="chat-side-note" role="alert">
          <p>{error}</p>
          <button type="button" className="btn small" onClick={onRetry}>
            Tải lại danh sách
          </button>
        </div>
      )}
      {!threads && !error && (
        <div className="chat-side-skel" aria-label="Đang tải danh sách">
          <i />
          <i />
          <i />
        </div>
      )}
      {threads?.length === 0 && !error && (
        <p className="chat-side-note">Chưa có cuộc trò chuyện nào. Tin nhắn đầu tiên sẽ tạo một cuộc.</p>
      )}
      {threads &&
        GROUPS.map((label, group) => {
          const items = threads.filter((t) => groupOf(t.updated_at) === group)
          if (items.length === 0) return null
          return (
            <section key={label} aria-label={label}>
              <h3>{label}</h3>
              <ul>
                {items.map((t) => {
                  const { kind, icon } = kindOf(t.title)
                  return (
                    <li key={t.id} className={t.id === activeId ? 'is-active' : undefined}>
                      {editing?.id === t.id ? (
                        <input
                          ref={inputRef}
                          value={editing.title}
                          maxLength={200}
                          aria-label="Tên cuộc trò chuyện"
                          onChange={(e) => setEditing({ id: t.id, title: e.target.value })}
                          onBlur={commit}
                          onKeyDown={(e) => {
                            if (e.nativeEvent.isComposing) return
                            if (e.key === 'Enter') commit()
                            if (e.key === 'Escape') {
                              e.stopPropagation()
                              setEditing(null)
                            }
                          }}
                        />
                      ) : (
                        <>
                          <button
                            type="button"
                            className="chat-thread"
                            aria-current={t.id === activeId ? 'true' : undefined}
                            title={t.title}
                            onClick={() => onSelect(t.id)}
                          >
                            <span className={`chat-thread-kind is-${kind}`}>
                              <Icon name={icon} />
                            </span>
                            <span className="chat-thread-name">{t.title}</span>
                            <time dateTime={t.updated_at}>{when(t.updated_at)}</time>
                          </button>
                          <span className="chat-thread-tools">
                            <button
                              type="button"
                              title="Đổi tên"
                              aria-label={`Đổi tên “${t.title}”`}
                              onClick={() => setEditing({ id: t.id, title: t.title })}
                            >
                              <Icon name="pencil" />
                            </button>
                            <button
                              type="button"
                              className="is-danger"
                              title="Xóa"
                              aria-label={`Xóa “${t.title}”`}
                              onClick={() => onDelete(t)}
                            >
                              <Icon name="trash" />
                            </button>
                          </span>
                        </>
                      )}
                    </li>
                  )
                })}
              </ul>
            </section>
          )
        })}
    </div>
  )
}
