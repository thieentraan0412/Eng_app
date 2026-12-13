// Mưa từ — màn chọn bộ từ vựng và kiểu chơi.
// Máy tính (khung đủ rộng): 2 cột — cấu hình bên trái, khung "Bắt đầu" dính bên phải.
// Khung hẹp / điện thoại: 1 cột, khung "Bắt đầu" thành thanh dính ở đáy để luôn bấm được.
import { useEffect, useRef, useState } from 'react'
import type { ReactNode } from 'react'
import Icon from '../../components/Icon'
import type { DeckStat, TypingSession } from '../../services/cloud/CloudApiClient'
import { ttsSupported } from '../../services/tts'
import { hintMask } from '../../services/wordRainContent'
import type { PageKey } from '../pages'
import { fmtScore, LIVES_OPTIONS, RAMP_DEFAULT, RAMP_MAX, RAMP_MIN, rampLabel, rampWords, SPEEDS, speedOf, type RainSetupState } from './store'

interface Props {
  setup: RainSetupState
  onChange: (next: RainSetupState) => void
  decks: DeckStat[] | null
  loadError: string | null
  speakOn: boolean
  onSpeak: (on: boolean) => void
  best: number
  recent: TypingSession[] | null
  starting: boolean
  startError: string | null
  onStart: () => void
  onNavigate?: (p: PageKey) => void
}

const MODE_LABEL: Record<string, string> = { word: 'Nhìn chữ', meaning: 'Nhìn nghĩa', listen: 'Nghe' }
const MODE_TITLE: Record<string, string> = { word: 'Nhìn chữ gõ chữ', meaning: 'Nhìn nghĩa gõ từ', listen: 'Nghe gõ từ' }
/** Nhiều bộ hơn số này thì hiện ô lọc theo tên */
const FILTER_FROM = 8

// "Nhìn chữ · Nhanh · 3 mạng" cho một lượt đã lưu (lượt cũ chưa ghi tốc độ / số mạng / tăng tốc =
// Vừa, 5 mạng, tăng tốc mỗi 10 từ). Tăng tốc chỉ ghi thêm khi khác mặc định để dòng không quá dài.
function sessionMeta(r: TypingSession): string {
  const d = (r.data ?? {}) as { speed?: string; lives?: number; ramp?: number }
  const ramp = d.ramp ?? RAMP_DEFAULT
  return `${MODE_LABEL[r.mode] ?? r.mode} · ${speedOf(d.speed).label} · ${d.lives ?? 5} mạng${ramp === RAMP_DEFAULT ? '' : ` · ${rampLabel(ramp)}`}`
}

/**
 * Câu "Sau mỗi [n] từ…" với ô nhập số từ mỗi cấp (gõ từ bàn phím). Số hợp lệ được nhận ngay khi gõ;
 * ô trống / ngoài khoảng chỉ báo lỗi, rời ô (hoặc Enter) thì đưa về số gần nhất trong khoảng / số đang dùng.
 */
function RampLine({ value, onCommit }: { value: number; onCommit: (n: number) => void }) {
  const [draft, setDraft] = useState(String(value))
  useEffect(() => setDraft(String(value)), [value])
  const n = /^\d+$/.test(draft.trim()) ? Number(draft.trim()) : NaN
  const valid = Number.isInteger(n) && n >= RAMP_MIN && n <= RAMP_MAX
  const settle = () => {
    const next = Number.isNaN(n) ? value : Math.min(RAMP_MAX, Math.max(RAMP_MIN, n))
    setDraft(String(next))
    if (next !== value) onCommit(next)
  }
  return (
    <span className="wr-ramp-txt">
      Sau mỗi{' '}
      <input
        className={`wr-num${valid ? '' : ' is-bad'}`}
        type="number"
        inputMode="numeric"
        min={RAMP_MIN}
        max={RAMP_MAX}
        step={1}
        value={draft}
        aria-label="Số từ gõ đúng để tăng tốc một lần"
        aria-invalid={!valid}
        aria-describedby={valid ? undefined : 'wr-ramp-err'}
        onChange={(e) => {
          const raw = e.target.value
          setDraft(raw)
          const v = /^\d+$/.test(raw.trim()) ? Number(raw.trim()) : NaN
          if (Number.isInteger(v) && v >= RAMP_MIN && v <= RAMP_MAX && v !== value) onCommit(v)
        }}
        onBlur={settle}
        onKeyDown={(e) => {
          if (e.key !== 'Enter') return
          // Enter trong ô = chốt số (rời ô -> onBlur chốt), chưa bắt đầu chơi; Enter lần nữa mới bắt đầu
          e.preventDefault()
          e.currentTarget.blur()
        }}
      />{' '}
      từ gõ đúng, từ rơi nhanh hơn và dày hơn.
      {!valid && (
        <span className="wr-ramp-err" id="wr-ramp-err" role="alert">
          Nhập số từ {RAMP_MIN} đến {RAMP_MAX} — rời ô sẽ tự chỉnh về số gần nhất.
        </span>
      )}
    </span>
  )
}

function shortDate(iso: string): string {
  const d = new Date(iso)
  return d.toLocaleDateString('vi-VN', { day: '2-digit', month: '2-digit' }) + ' ' + d.toLocaleTimeString('vi-VN', { hour: '2-digit', minute: '2-digit' })
}

/** Thẻ kiểu chơi: minh hoạ từ đang rơi + mô tả; tuỳ chọn riêng của kiểu nằm trong thẻ khi được chọn. */
function ModeCard(p: { on: boolean; title: string; desc: string; demo: ReactNode; onPick: () => void; disabled?: boolean; children?: ReactNode }) {
  return (
    <div className={`wr-mode${p.on ? ' is-on' : ''}${p.disabled ? ' is-off' : ''}`}>
      <button type="button" className="wr-mode-pick" role="radio" aria-checked={p.on} onClick={p.onPick} disabled={p.disabled} data-wr-pick="">
        <span className="wr-demo" aria-hidden="true">
          {p.demo}
        </span>
        <b>{p.title}</b>
        <span className="wr-mode-desc">{p.desc}</span>
      </button>
      {p.on && p.children && <div className="wr-mode-opts">{p.children}</div>}
    </div>
  )
}

export default function RainSetup(p: Props) {
  const { setup } = p
  const set = (patch: Partial<RainSetupState>) => p.onChange({ ...setup, ...patch })
  const [filter, setFilter] = useState('')
  const decks = (p.decks ?? []).filter((d) => d.total > 0)
  const current = decks.find((d) => d.deck_id === setup.deckId)
  const canStart = !!current
  const showFilter = decks.length > FILTER_FROM
  const q = showFilter ? filter.trim().toLocaleLowerCase('vi') : ''
  const shown = q ? decks.filter((d) => d.name.toLocaleLowerCase('vi').includes(q)) : decks

  // Enter để bắt đầu — khi không có gì đang được focus, hoặc focus đang ở một nút chọn
  // (bấm lại nút chọn không đổi gì nên Enter dành cho Bắt đầu). Ô lọc / nút khác giữ hành vi gốc.
  const startRef = useRef(p.onStart)
  startRef.current = p.onStart
  const ready = canStart && !p.starting
  useEffect(() => {
    if (!ready) return
    const onKey = (e: KeyboardEvent) => {
      if (e.key !== 'Enter' || e.repeat || e.isComposing || e.defaultPrevented || e.ctrlKey || e.altKey || e.metaKey || e.shiftKey) return
      const t = e.target instanceof HTMLElement ? e.target : null
      const free = !t || t === document.body || t.closest('[data-wr-pick]') !== null || (t instanceof HTMLInputElement && t.type === 'checkbox')
      if (!free) return
      e.preventDefault()
      startRef.current()
    }
    window.addEventListener('keydown', onKey)
    return () => window.removeEventListener('keydown', onKey)
  }, [ready])

  const wordDemo = (
    <span className="wr-demo-item">
      <span className="wr-word">
        <span className="wr-typed">ap</span>
        <span className="wr-nextch">p</span>le
      </span>
      {setup.showMeaning && <span className="wr-sub">quả táo</span>}
    </span>
  )
  const meaningDemo = (
    <span className="wr-demo-item is-meaning">
      <span className="wr-mean">quả táo</span>
      <span className="wr-mask">
        {hintMask('apple', 0, setup.firstLetter).map((c, i) => (
          <span key={i} className={i === 0 ? 'wr-nextch' : ''}>
            {c.ch}
          </span>
        ))}
      </span>
    </span>
  )
  const listenDemo = (
    <span className="wr-demo-item is-listen">
      <span className="wr-hear">
        <span className="wr-say">
          <Icon name="speak" />
        </span>
        <span className="wr-mask">
          {hintMask('apple', 0, setup.firstLetter).map((c, i) => (
            <span key={i} className={i === 0 ? 'wr-nextch' : ''}>
              {c.ch}
            </span>
          ))}
        </span>
      </span>
      {setup.listenMeaning && <span className="wr-sub">quả táo</span>}
    </span>
  )

  return (
    <div className="wr-setup">
      <div className="wr-setup-main">
        <section className="wr-card">
          <div className="wr-h-row">
            <h2 className="wr-h">Bộ từ vựng</h2>
            {showFilter && (
              <input
                className="wr-filter"
                type="search"
                placeholder="Lọc theo tên…"
                aria-label="Lọc bộ từ theo tên"
                value={filter}
                onChange={(e) => setFilter(e.target.value)}
              />
            )}
          </div>
          {p.loadError && <div className="alert error">{p.loadError}</div>}
          {p.decks === null ? (
            <p className="muted">Đang tải bộ từ…</p>
          ) : decks.length ? (
            shown.length ? (
              <div className="wr-choices" role="radiogroup" aria-label="Bộ từ vựng">
                {shown.map((d) => (
                  <button
                    key={d.deck_id}
                    type="button"
                    role="radio"
                    aria-checked={setup.deckId === d.deck_id}
                    data-wr-pick=""
                    className={`wr-choice${setup.deckId === d.deck_id ? ' is-on' : ''}`}
                    onClick={() => set({ deckId: d.deck_id })}
                  >
                    <span className="wr-choice-name">{d.name}</span>
                    <span className="wr-choice-meta">{d.total} thẻ</span>
                  </button>
                ))}
              </div>
            ) : (
              <p className="wr-note">Không có bộ nào có tên chứa “{filter.trim()}”.</p>
            )
          ) : (
            !p.loadError && (
              <div className="wr-empty">
                <p>Chưa có bộ thẻ nào có từ. Thêm từ vào một bộ ở trang Từ vựng rồi quay lại chơi.</p>
                {p.onNavigate && (
                  <div className="wr-empty-actions">
                    <button type="button" className="btn small" onClick={() => p.onNavigate?.('vocabulary')}>
                      Mở Từ vựng
                    </button>
                  </div>
                )}
              </div>
            )
          )}
        </section>

        <section className="wr-card">
          <h2 className="wr-h">Kiểu chơi</h2>
          <div className="wr-modes" role="radiogroup" aria-label="Kiểu chơi">
            <ModeCard
              on={setup.mode === 'word'}
              title="Nhìn chữ gõ chữ"
              desc="Từ tiếng Anh rơi xuống — luyện gõ nhanh, đúng chính tả."
              demo={wordDemo}
              onPick={() => set({ mode: 'word' })}
            >
              <label className="wr-opt">
                <input type="checkbox" checked={setup.showMeaning} onChange={(e) => set({ showMeaning: e.target.checked })} />
                <span>Hiện nghĩa tiếng Việt dưới từ</span>
              </label>
            </ModeCard>
            <ModeCard
              on={setup.mode === 'meaning'}
              title="Nhìn nghĩa gõ từ"
              desc="Nghĩa tiếng Việt rơi xuống — nhớ và gõ ra từ tiếng Anh. Chỉ dùng các thẻ có nghĩa."
              demo={meaningDemo}
              onPick={() => set({ mode: 'meaning' })}
            >
              <label className="wr-opt">
                <input type="checkbox" checked={setup.firstLetter} onChange={(e) => set({ firstLetter: e.target.checked })} />
                <span>Gợi ý chữ cái đầu của từ</span>
              </label>
            </ModeCard>
            <ModeCard
              on={setup.mode === 'listen'}
              title="Nghe gõ từ"
              desc={
                ttsSupported
                  ? 'Từ được đọc to khi rơi xuống — nghe và gõ đúng chính tả. Tab hoặc bấm vào thẻ để nghe lại.'
                  : 'Máy hoặc trình duyệt này không có giọng đọc tiếng Anh nên chưa chơi được kiểu này.'
              }
              demo={listenDemo}
              disabled={!ttsSupported}
              onPick={() => set({ mode: 'listen' })}
            >
              <label className="wr-opt">
                <input type="checkbox" checked={setup.firstLetter} onChange={(e) => set({ firstLetter: e.target.checked })} />
                <span>Gợi ý chữ cái đầu của từ</span>
              </label>
              <label className="wr-opt">
                <input type="checkbox" checked={setup.listenMeaning} onChange={(e) => set({ listenMeaning: e.target.checked })} />
                <span>Hiện nghĩa tiếng Việt dưới thẻ</span>
              </label>
            </ModeCard>
          </div>
        </section>

        <section className="wr-card">
          <h2 className="wr-h">Độ khó</h2>
          <div className="wr-diff">
            <div className="wr-diff-col">
              <span className="wr-seg-label" id="wr-speed-label">
                Tốc độ rơi
              </span>
              <div className="tabs wr-seg" role="radiogroup" aria-labelledby="wr-speed-label">
                {SPEEDS.map((sp) => (
                  <button
                    key={sp.id}
                    type="button"
                    role="radio"
                    aria-checked={setup.speed === sp.id}
                    data-wr-pick=""
                    className={`tab${setup.speed === sp.id ? ' active' : ''}`}
                    onClick={() => set({ speed: sp.id })}
                  >
                    {sp.label}
                  </button>
                ))}
              </div>
            </div>
            <div className="wr-diff-col">
              <span className="wr-seg-label" id="wr-lives-label">
                Số mạng
              </span>
              <div className="tabs wr-seg" role="radiogroup" aria-labelledby="wr-lives-label">
                {LIVES_OPTIONS.map((n) => (
                  <button
                    key={n}
                    type="button"
                    role="radio"
                    aria-checked={setup.lives === n}
                    data-wr-pick=""
                    className={`tab${setup.lives === n ? ' active' : ''}`}
                    onClick={() => set({ lives: n })}
                  >
                    {n}
                  </button>
                ))}
              </div>
            </div>
            <div className="wr-diff-col wr-ramp">
              <span className="wr-seg-label" id="wr-ramp-label">
                Tăng tốc dần
              </span>
              <div className="wr-ramp-row">
                <label className="wr-switch">
                  <input
                    type="checkbox"
                    role="switch"
                    checked={setup.ramp}
                    aria-labelledby="wr-ramp-label"
                    onChange={(e) => set({ ramp: e.target.checked })}
                  />
                  <span className="track" aria-hidden="true" />
                </label>
                {setup.ramp ? (
                  <RampLine value={setup.rampEvery} onCommit={(n) => set({ rampEvery: n })} />
                ) : (
                  <span className="wr-ramp-txt is-off">Tắt — từ rơi đều một tốc độ suốt lượt.</span>
                )}
              </div>
            </div>
          </div>
          <p className="wr-note">Mỗi tổ hợp tốc độ, số mạng và cách tăng tốc có kỷ lục riêng.</p>
        </section>

        {p.recent && p.recent.length > 0 && (
          <section className="wr-card">
            <h2 className="wr-h">Lượt chơi gần đây</h2>
            <ul className="wr-recent">
              {p.recent.map((r) => (
                <li key={r.id}>
                  <span className="wr-recent-src">
                    {r.source_label || r.source_key}
                    <small>{sessionMeta(r)}</small>
                  </span>
                  <span className="wr-recent-num">{fmtScore(r.score)} điểm</span>
                  <span className="wr-recent-num">{r.words} từ</span>
                  <span className="wr-recent-num">{r.wpm} WPM</span>
                  <span className="wr-recent-date">{shortDate(r.created_at)}</span>
                </li>
              ))}
            </ul>
          </section>
        )}
      </div>

      <aside className="wr-launch" aria-label="Bắt đầu chơi">
        <div className="wr-launch-sum">
          <b>{current?.name ?? 'Chưa chọn bộ từ'}</b>
          <span>
            {MODE_TITLE[setup.mode]} · {speedOf(setup.speed).label} · {setup.lives} mạng · {rampLabel(rampWords(setup))}
          </span>
        </div>
        <div className="wr-best">
          <Icon name="star" />
          {p.best > 0 ? (
            <span>
              Kỷ lục: <b>{fmtScore(p.best)}</b>
            </span>
          ) : (
            <span>Chưa có kỷ lục</span>
          )}
        </div>
        {p.startError && <div className="alert error wr-launch-err">{p.startError}</div>}
        <button type="button" className="btn primary wr-start-btn" disabled={!canStart || p.starting} onClick={p.onStart}>
          <Icon name="play" /> {p.starting ? 'Đang chuẩn bị…' : 'Bắt đầu'}
        </button>
        {/* Kiểu Nghe luôn đọc to từ khi xuất hiện — không đọc thêm lúc gõ xong / để rơi */}
        {ttsSupported && setup.mode !== 'listen' && (
          <label className="wr-opt wr-launch-speak">
            <input type="checkbox" checked={p.speakOn} onChange={(e) => p.onSpeak(e.target.checked)} />
            <span>
              Đọc to từ<span className="wr-launch-more"> khi gõ xong hoặc để rơi</span>
            </span>
          </label>
        )}
        <p className="wr-launch-keys">
          <span>
            <kbd>Enter</kbd> bắt đầu
          </span>{' '}
          ·{' '}
          <span>
            <kbd>Esc</kbd> tạm dừng{setup.mode === 'listen' ? '' : ' khi chơi'}
          </span>
          {setup.mode === 'listen' && (
            <>
              {' '}
              ·{' '}
              <span>
                <kbd>Tab</kbd> nghe lại
              </span>
            </>
          )}
        </p>
      </aside>
    </div>
  )
}
