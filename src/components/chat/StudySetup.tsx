import { Fragment, useEffect, useMemo, useState } from 'react'
import Icon from '../Icon'
import { PickButton, TickList, flip } from './Picker'
import { CloudApi, type Card, type Deck } from '../../services/cloud/CloudApiClient'
import {
  MAX_PER_LIST, STUDY_KINDS, aiCallsIn, perListOf, canStudy, kindReady, loadStudySetup, saveStudySetup,
  type StudyChoice,
} from '../../services/vocabStudy'
import '../../styles/chatstudy.css'

const plain = (s: string) => s.toLowerCase().normalize('NFD').replace(/\p{Diacritic}/gu, '').replace(/đ/g, 'd')

/** "A", "A và B", "A, B và 3 bộ khác" */
const joinNames = (names: string[]) =>
  names.length > 3
    ? `${names.slice(0, 2).join(', ')} và ${names.length - 2} bộ khác`
    : [names.slice(0, -1).join(', '), names.at(-1)].filter(Boolean).join(' và ')

/** Bảng chọn các bộ từ, kiểu bài, từ muốn học (mặc định mọi từ trong bộ) và số từ mỗi danh sách, nằm ngay trên ô nhắn tin */
export default function StudySetup({
  onStart,
  onClose,
}: {
  onStart: (deckName: string, cards: Card[], choice: StudyChoice) => void
  onClose: () => void
}) {
  const [saved] = useState(loadStudySetup)
  const [decks, setDecks] = useState<Deck[] | null>(null) // null = đang tải
  const [picks, setPicks] = useState<string[] | null>(null) // bộ đang chọn; null = chưa biết có bộ nào
  const [loaded, setLoaded] = useState<Record<string, { cards: Card[]; at: number }>>({}) // từ của từng bộ, tải ở lượt nào
  const [off, setOff] = useState<ReadonlySet<string>>(new Set()) // các từ đã bỏ tick; còn lại học hết, kể cả từ vừa thêm
  const [failed, setFailed] = useState(false)
  const [reload, setReload] = useState(0)
  const [kinds, setKinds] = useState(saved.kinds)
  const [perList, setPerList] = useState(String(saved.perList)) // chữ đang gõ, có thể tạm để trống
  const [open, setOpen] = useState<'decks' | 'kinds' | 'words' | null>(null) // danh sách đang mở
  const [query, setQuery] = useState('')

  // Bộ từ có thể đổi trong lúc bảng đang mở: vừa lưu nhanh một từ khi bôi chữ, hoặc vừa
  // thêm ở điện thoại rồi quay lại cửa sổ này
  useEffect(() => {
    const refresh = () => setReload((n) => n + 1)
    window.addEventListener('cards-changed', refresh)
    window.addEventListener('focus', refresh)
    return () => {
      window.removeEventListener('cards-changed', refresh)
      window.removeEventListener('focus', refresh)
    }
  }, [])

  useEffect(() => {
    let gone = false
    setFailed(false)
    CloudApi.listDecks().then(
      (list) => {
        if (gone) return
        setDecks(list)
        const has = (id: string) => list.some((d) => d.id === id)
        setPicks((ids) => {
          if (ids || !list.length) return ids && ids.filter(has)
          const before = saved.deckIds.filter(has)
          return before.length ? before : [list[0].id]
        })
      },
      () => !gone && setFailed(true),
    )
    return () => {
      gone = true
    }
  }, [reload, saved.deckIds])

  // Chỉ tải bộ vừa chọn thêm; cần làm mới thì tải lại hết
  const need = (picks ?? []).filter((id) => loaded[id]?.at !== reload).join()
  useEffect(() => {
    let gone = false
    setFailed(false)
    if (!need) return
    const load = async (id: string) => {
      const list = await CloudApi.listCards(id)
      return [id, { cards: list.filter((c) => c.word.trim()), at: reload }] as const
    }
    Promise.all(need.split(',').map(load)).then(
      (list) => !gone && setLoaded((old) => ({ ...old, ...Object.fromEntries(list) })),
      () => !gone && setFailed(true),
    )
    return () => {
      gone = true
    }
  }, [need, reload])

  const chosenDecks = useMemo(() => (decks ?? []).filter((d) => picks?.includes(d.id)), [decks, picks])
  // null = còn bộ đang tải
  const cards = useMemo(
    () => (chosenDecks.every((d) => loaded[d.id]) ? chosenDecks.flatMap((d) => loaded[d.id].cards) : null),
    [chosenDecks, loaded],
  )
  // Cập nhật ngầm mà lỗi mạng thì cứ dùng tiếp những gì đã tải
  const broken = failed && (!decks || !cards)

  const shown = useMemo(() => {
    const q = plain(query.trim())
    return (cards ?? []).filter((c) => !q || plain(`${c.word} ${c.meaning ?? ''}`).includes(q))
  }, [cards, query])
  const usable = shown.filter((c) => canStudy(c, kinds))
  const chosen = (cards ?? []).filter((c) => !off.has(c.id) && canStudy(c, kinds))
  const noMeaning = (cards ?? []).filter((c) => !canStudy(c, kinds)).length
  const allPicked = usable.length > 0 && usable.every((c) => !off.has(c.id))
  const aiCalls = aiCallsIn(kinds, chosen.length, perListOf(perList))

  const toggleAll = () => {
    const next = new Set(off)
    usable.forEach((c) => (allPicked ? next.add(c.id) : next.delete(c.id)))
    setOff(next)
  }
  const pickDecks = (ids: string[]) => {
    setPicks(ids)
    setQuery('')
  }
  const allDecks = decks !== null && chosenDecks.length === decks.length
  const pickProps = (name: 'decks' | 'kinds' | 'words') => ({
    listId: `vstudy-${name}`,
    open: open === name,
    onToggle: () => setOpen(open === name ? null : name),
  })

  const status = !decks || (chosenDecks.length > 0 && !cards)
    ? 'Đang tải…'
    : !decks.length
      ? 'Chưa có bộ từ nào. Hãy tạo bộ ở mục Từ vựng.'
      : !chosenDecks.length
        ? 'Hãy chọn ít nhất một bộ từ'
        : !cards?.length
          ? 'Bộ đã chọn chưa có từ nào. Hãy chọn bộ khác.'
          : !kinds.length
            ? 'Hãy chọn ít nhất một kiểu bài'
            : [
                chosen.length ? `${chosen.length} từ sẽ học` : 'Hãy chọn ít nhất một từ',
                noMeaning > 0 && `bỏ qua ${noMeaning} từ chưa có nghĩa`,
                aiCalls > 0 && `khoảng ${aiCalls} lượt AI soạn và chấm câu`,
              ].filter(Boolean).join(' · ')

  return (
    <form
      className="chat-practice vstudy-setup"
      aria-label="Học từ vựng"
      noValidate
      onSubmit={(e) => {
        e.preventDefault()
        if (!chosen.length) return
        const choice = { deckIds: chosenDecks.map((d) => d.id), kinds, perList: perListOf(perList) }
        saveStudySetup(choice)
        onStart(joinNames(chosenDecks.map((d) => d.name)), chosen, choice)
      }}
    >
      <div className="chat-practice-head">
        <b>Học từ vựng</b>
        <button type="button" className="chat-ibtn" onClick={onClose} aria-label="Đóng phần chọn bài">
          <Icon name="x" />
        </button>
      </div>
      <div className="chat-practice-fields">
        <PickButton
          {...pickProps('decks')}
          autoFocus
          label="Bộ từ"
          value={
            !decks
              ? 'Đang tải…'
              : !decks.length
                ? 'Chưa có bộ từ'
                : chosenDecks.length > 1
                  ? `${chosenDecks.length} bộ từ`
                  : (chosenDecks[0]?.name ?? 'Chưa chọn')
          }
          disabled={decks?.length === 0}
        />
        <PickButton
          {...pickProps('kinds')}
          label="Kiểu bài"
          value={kinds.length > 1 ? `Trộn ${kinds.length} kiểu` : (STUDY_KINDS.find((k) => k.id === kinds[0])?.label ?? 'Chưa chọn')}
        />
        <PickButton
          {...pickProps('words')}
          label="Từ muốn học"
          value={!cards?.length || chosen.length === cards.length - noMeaning ? 'Tất cả' : `Đã chọn ${chosen.length}/${cards.length}`}
          disabled={!cards?.length}
        />
        <label>
          <span>Số từ mỗi nhóm</span>
          <input
            type="number"
            inputMode="numeric"
            min={1}
            max={MAX_PER_LIST}
            value={perList}
            onChange={(e) => setPerList(e.target.value)}
            onBlur={() => setPerList(String(perListOf(perList)))}
          />
        </label>
      </div>

      {open === 'decks' && decks && decks.length > 0 && (
        <TickList
          id="vstudy-decks"
          label="Chọn một hoặc nhiều bộ từ"
          items={[
            ...(decks.length > 1
              ? [{ id: '', name: 'Tất cả', checked: allDecks, onChange: () => pickDecks(allDecks ? [] : decks.map((d) => d.id)) }]
              : []),
            ...decks.map(({ id, name }) => ({
              id, name, checked: chosenDecks.some((d) => d.id === id), onChange: () => pickDecks(flip(picks ?? [], id)),
            })),
          ]}
        />
      )}
      {open === 'kinds' && (
        <TickList
          id="vstudy-kinds"
          label="Chọn một hoặc nhiều kiểu bài"
          items={STUDY_KINDS.map(({ id, label }) => ({
            id, name: label, checked: kinds.includes(id), disabled: !kindReady(id), onChange: () => setKinds(flip(kinds, id)),
          }))}
        />
      )}
      {open === 'words' && cards && cards.length > 0 && (
        <div className="vstudy-words" id="vstudy-words">
          <div className="vstudy-tools">
            <input
              type="search"
              aria-label="Tìm từ trong bộ"
              placeholder="Tìm từ hoặc nghĩa"
              value={query}
              onChange={(e) => setQuery(e.target.value)}
              onKeyDown={(e) => e.key === 'Enter' && e.preventDefault()}
            />
            <button type="button" className="btn small" onClick={toggleAll} disabled={!usable.length}>
              {allPicked ? 'Bỏ chọn' : 'Chọn'} {query.trim() ? `${usable.length} từ tìm thấy` : 'tất cả'}
            </button>
          </div>
          {shown.length === 0 ? (
            <p className="vstudy-note">Không có từ nào khớp “{query.trim()}”.</p>
          ) : (
            <ul className="vstudy-list">
              {shown.map((c, i) => {
                const ok = canStudy(c, kinds)
                const deckStart = chosenDecks.length > 1 && c.deck_id !== shown[i - 1]?.deck_id
                return (
                  <Fragment key={c.id}>
                    {deckStart && <li className="vstudy-deck">{chosenDecks.find((d) => d.id === c.deck_id)?.name}</li>}
                    <li>
                      <label>
                        <input type="checkbox" checked={ok && !off.has(c.id)} disabled={!ok} onChange={() => setOff(new Set(flip([...off], c.id)))} />
                        <span>
                          <b lang="en">{c.word}</b>
                          {c.meaning?.trim() || 'Chưa có nghĩa'}
                        </span>
                      </label>
                    </li>
                  </Fragment>
                )
              })}
            </ul>
          )}
        </div>
      )}

      <div className="chat-practice-foot">
        {broken ? (
          <span role="alert">
            Chưa tải được bộ từ. Kiểm tra kết nối mạng.{' '}
            <button type="button" className="btn small" onClick={() => setReload((n) => n + 1)}>
              Tải lại
            </button>
          </span>
        ) : (
          <span role="status">{status}</span>
        )}
        <button type="submit" className="btn small primary" disabled={!chosen.length}>
          Bắt đầu học
        </button>
      </div>
    </form>
  )
}
