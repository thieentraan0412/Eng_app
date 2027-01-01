import { useEffect, useState } from 'react'
import { tagPhrase, type WordPos } from './phrasePos'

/** Từ loại từng từ của một cụm. null = đang phân tích (hoặc chưa cần), [] = không phải cụm */
export function usePhraseParts(text: string | null): WordPos[] | null {
  const [done, setDone] = useState<{ text: string; parts: WordPos[] } | null>(null)
  useEffect(() => {
    if (!text) return
    let cancelled = false
    void tagPhrase(text).then((parts) => !cancelled && setDone({ text, parts }))
    return () => {
      cancelled = true
    }
  }, [text])
  return done && done.text === text ? done.parts : null
}
