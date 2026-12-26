import Icon from '../Icon'
import '../../styles/chatstudy.css'

/** Nút trông như ô chọn, bấm thì mở danh sách (có id là listId) nằm dưới hàng ô chọn */
export function PickButton({
  label,
  value,
  listId,
  open,
  onToggle,
  disabled,
  autoFocus,
}: {
  label: string
  value: string
  listId: string
  open: boolean
  onToggle: () => void
  disabled?: boolean
  autoFocus?: boolean
}) {
  return (
    <div className="vstudy-pick">
      <span id={`${listId}-name`}>{label}</span>
      <button
        type="button"
        autoFocus={autoFocus}
        id={`${listId}-btn`}
        aria-labelledby={`${listId}-name ${listId}-btn`}
        aria-expanded={open}
        aria-controls={listId}
        disabled={disabled}
        onClick={onToggle}
      >
        <span>{value}</span>
        <Icon name="down" />
      </button>
    </div>
  )
}

/** Danh sách ô tick để chọn một hoặc nhiều */
export function TickList({
  id,
  label,
  items,
}: {
  id: string
  label: string
  items: { id: string; name: string; checked: boolean; disabled?: boolean; onChange: () => void }[]
}) {
  return (
    <ul className="vstudy-list is-short" id={id} aria-label={label}>
      {items.map((x) => (
        <li key={x.id}>
          <label>
            <input type="checkbox" checked={x.checked} disabled={x.disabled} onChange={x.onChange} />
            <span>{x.name}</span>
          </label>
        </li>
      ))}
    </ul>
  )
}

/** Bỏ ra nếu đang có, thêm vào nếu chưa */
export const flip = <T,>(list: T[], x: T): T[] => (list.includes(x) ? list.filter((y) => y !== x) : [...list, x])
