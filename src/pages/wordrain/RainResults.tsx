// Mưa từ — màn kết quả: điểm (so với kỷ lục), 3 chỉ số chính, các từ bị lỡ (kèm nghĩa, nghe lại).
// Có từ bị lỡ thì nút chính là "Ôn các từ bị lỡ" (biến lỗi thành lúc học), không thì "Chơi lại".
import Icon from '../../components/Icon'
import type { RainSummary } from '../../services/wordRain'
import { speak, ttsSupported } from '../../services/tts'
import { fmtDuration, fmtScore, rampLabel, speedOf, type RainLaunch } from './store'

interface Props {
  summary: RainSummary
  launch: RainLaunch
  isRecord: boolean
  /** Ghi chú về việc lưu lên cloud (chưa chạy SQL, lỗi mạng…); null = đã lưu / không cần lưu */
  cloudNote: string | null
  onReplay: () => void
  onReviewMissed: () => void
  onChangeSource: () => void
}

const ENDED: Record<RainSummary['ended'], string> = {
  lives: 'Hết mạng',
  done: 'Đã ôn hết danh sách',
  quit: 'Đã dừng giữa chừng',
}

/** Dòng so với kỷ lục dưới điểm (lượt ôn từ bị lỡ không tính kỷ lục -> không hiện). */
function RecordLine({ score, prevBest, isRecord }: { score: number; prevBest: number; isRecord: boolean }) {
  if (isRecord) {
    return (
      <div className="wr-record">
        <Icon name="star" /> Kỷ lục mới!
        {prevBest > 0 && <span className="wr-record-delta">+{fmtScore(score - prevBest)}</span>}
      </div>
    )
  }
  const gap = prevBest - score
  if (prevBest <= 0 || gap < 0) return null
  return (
    <div className="wr-prev">
      Kỷ lục {fmtScore(prevBest)}
      <span className="wr-prev-gap">{gap === 0 ? ' · bằng kỷ lục' : ` · còn ${fmtScore(gap + 1)} điểm nữa là phá`}</span>
    </div>
  )
}

export default function RainResults({ summary: r, launch, isRecord, cloudNote, onReplay, onReviewMissed, onChangeSource }: Props) {
  const main: [string, string][] = [
    ['WPM', String(r.wpm)],
    ['Chính xác', r.accuracy === null ? '—' : `${r.accuracy}%`],
    ['Từ đã gõ', String(r.words)],
  ]
  const hasMissed = r.missed.length > 0
  const reviewBtn = (primary: boolean) => (
    <button type="button" className={`btn${primary ? ' primary' : ''}`} onClick={onReviewMissed} autoFocus={primary}>
      <Icon name="repeat" /> Ôn {r.missed.length} từ bị lỡ
    </button>
  )
  const replayBtn = (primary: boolean) => (
    <button type="button" className={`btn${primary ? ' primary' : ''}`} onClick={onReplay} autoFocus={primary}>
      <Icon name="refresh" /> Chơi lại
    </button>
  )

  return (
    <div className="wr-results">
      <section className="wr-card wr-score-card">
        <div className="wr-ended">
          {ENDED[r.ended]} · {launch.sourceLabel} · {speedOf(launch.speed).label} · {launch.cfg.lives} mạng
          {/* Lượt ôn từ bị lỡ luôn giữ nguyên nhịp nên không ghi cách tăng tốc */}
          {!launch.cfg.finite && ` · ${rampLabel(launch.cfg.wordsPerLevel)}`}
        </div>
        <div className="wr-score">{fmtScore(r.score)}</div>
        <div className="wr-score-label">điểm</div>
        <RecordLine score={r.score} prevBest={launch.prevBest} isRecord={isRecord} />
        <div className="wr-stats">
          {main.map(([k, v]) => (
            <div key={k} className="wr-statbox">
              <b>{v}</b>
              <span>{k}</span>
            </div>
          ))}
        </div>
        <div className="wr-stats-sub">
          <span>
            Combo cao nhất <b>{r.maxCombo}</b>
          </span>
          <span>
            Cấp <b>{r.level}</b>
          </span>
          <span>
            Thời gian <b>{fmtDuration(r.durationMs)}</b>
          </span>
        </div>
        <div className="wr-result-actions">
          {hasMissed ? (
            <>
              {reviewBtn(true)}
              {replayBtn(false)}
            </>
          ) : (
            replayBtn(true)
          )}
          <button type="button" className="btn" onClick={onChangeSource}>
            Đổi bộ từ
          </button>
        </div>
        <p className="wr-result-keys">
          <kbd>Enter</kbd> {hasMissed ? 'ôn từ bị lỡ' : 'chơi lại'}
        </p>
        {cloudNote && <p className="wr-cloud-note">{cloudNote}</p>}
      </section>

      {hasMissed && (
        <section className="wr-card">
          <h2 className="wr-h">Từ bị lỡ ({r.missed.length})</h2>
          <ul className="wr-missed">
            {r.missed.map((m) => (
              <li key={m.key}>
                {ttsSupported && (
                  <button type="button" className="wr-icon-btn" onClick={() => speak(m.text)} title="Nghe" aria-label={`Nghe ${m.text}`}>
                    <Icon name="speak" />
                  </button>
                )}
                <span className="wr-missed-body">
                  <b>{m.text}</b>
                  {m.meaning && <span className="wr-missed-mean">{m.meaning}</span>}
                  {m.alts?.length ? <span className="wr-missed-alts">cũng đúng: {m.alts.join(', ')}</span> : null}
                </span>
              </li>
            ))}
          </ul>
        </section>
      )}
    </div>
  )
}
