import { useEffect, useRef, useState } from 'react'
import Icon from '../Icon'
import type { ChatThread } from '../../services/cloud/chatCloud'

function when(iso: string): string {
  const d = new Date(iso)
  const now = new Date()
  const day = (x: Date) => new Date(x.getFullYear(), x.getMonth(), x.getDate()).getTime()
  const days = Math.round((day(now) - day(d)) / 86_400_000)
  if (days <= 0) return d.toLocaleTimeString('vi-VN', { hour: '2-digit', minute: '2-digit' })
  if (days === 1) return 'Hôm qua'
  if (days < 7) return `${days} ngày trước`
  return d.toLocaleDateString('vi-VN', {
    day: '2-digit', month: '2-digit', ...(d.getFullYear() === now.getFullYear() ? {} : { year: 'numeric' }),
  })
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
      {threads && threads.length > 0 && (
        <ul>
          {threads.map((t) => (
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
                    <span>{t.title}</span>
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
          ))}
        </ul>
      )}
    </div>
  )
}
