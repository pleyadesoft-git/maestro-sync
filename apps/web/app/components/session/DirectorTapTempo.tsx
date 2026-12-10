'use client'

import React, { useCallback, useEffect, useRef, useState } from 'react'
import { Activity } from 'lucide-react'

const MIN_BPM = 30
const MAX_BPM = 260
const TAP_RESET_MS = 2500
const MIN_TAPS_TO_COMMIT = 4
const MAX_TAPS_WINDOW = 6

export interface DirectorTapTempoProps {
  /** Locale activo ('es' | 'en') para fallbacks bilingües */
  locale: string
  /** Tempo actual de la sala */
  currentBpm: number
  /** Deshabilita interacciones (p. ej. si no es Director) */
  disabled?: boolean
  /** Habilita el atajo de teclado 'T' */
  enableShortcut?: boolean
  /** Callback disparado al detectar el BPM promedio de los últimos 4 a 6 taps */
  onTempoDetected: (bpm: number) => void
}

function isEditableElement(target: EventTarget | null): boolean {
  const el = target as HTMLElement | null
  if (!el) return false
  const tag = el.tagName?.toLowerCase()
  return tag === 'input' || tag === 'textarea' || tag === 'select' || el.isContentEditable
}

export default function DirectorTapTempo({
  locale,
  currentBpm,
  disabled = false,
  enableShortcut = true,
  onTempoDetected,
}: DirectorTapTempoProps) {
  const isEn = locale === 'en'
  const tapsRef = useRef<number[]>([])
  const resetTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null)
  const pulseTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null)
  const onTempoDetectedRef = useRef(onTempoDetected)

  const [tapCount, setTapCount] = useState(0)
  const [detectedBpm, setDetectedBpm] = useState<number | null>(null)
  const [isPulsing, setIsPulsing] = useState(false)

  useEffect(() => {
    onTempoDetectedRef.current = onTempoDetected
  }, [onTempoDetected])

  const clearTimers = useCallback(() => {
    if (resetTimerRef.current) {
      clearTimeout(resetTimerRef.current)
      resetTimerRef.current = null
    }
    if (pulseTimerRef.current) {
      clearTimeout(pulseTimerRef.current)
      pulseTimerRef.current = null
    }
  }, [])

  useEffect(() => clearTimers, [clearTimers])

  const handleTap = useCallback(() => {
    if (disabled) return

    const now = performance.now()
    const previousTaps = tapsRef.current
    const lastTap = previousTaps[previousTaps.length - 1]

    // Reinicia la secuencia si han pasado más de 2.5s desde el último pulso
    const baseTaps = lastTap && now - lastTap > TAP_RESET_MS ? [] : previousTaps
    const nextTaps = [...baseTaps, now].slice(-MAX_TAPS_WINDOW)
    tapsRef.current = nextTaps
    setTapCount(nextTaps.length)

    // Feedback visual inmediato en cada pulso
    setIsPulsing(true)
    if (pulseTimerRef.current) clearTimeout(pulseTimerRef.current)
    pulseTimerRef.current = setTimeout(() => {
      setIsPulsing(false)
    }, 160)

    // Programa reinicio automático tras 2.5s de inactividad
    if (resetTimerRef.current) clearTimeout(resetTimerRef.current)
    resetTimerRef.current = setTimeout(() => {
      tapsRef.current = []
      setTapCount(0)
      setDetectedBpm(null)
    }, TAP_RESET_MS)

    if (nextTaps.length >= 2) {
      let intervalSum = 0
      for (let i = 1; i < nextTaps.length; i++) {
        intervalSum += nextTaps[i] - nextTaps[i - 1]
      }
      const avgIntervalMs = intervalSum / (nextTaps.length - 1)
      if (avgIntervalMs > 0) {
        const rawBpm = 60000 / avgIntervalMs
        const clampedBpm = Math.min(MAX_BPM, Math.max(MIN_BPM, Math.round(rawBpm)))
        setDetectedBpm(clampedBpm)

        if (nextTaps.length >= MIN_TAPS_TO_COMMIT) {
          onTempoDetectedRef.current(clampedBpm)
        }
      }
    } else {
      setDetectedBpm(null)
    }
  }, [disabled])

  // Atajo de teclado 'T' para el Director (respetando campos de formulario y modales)
  useEffect(() => {
    if (!enableShortcut || disabled) return

    const handleKeyDown = (e: KeyboardEvent) => {
      if (e.repeat || e.ctrlKey || e.metaKey || e.altKey) return
      if (isEditableElement(e.target)) return
      if (typeof document !== 'undefined' && document.querySelector('dialog[open]')) return

      if (e.key === 't' || e.key === 'T') {
        e.preventDefault()
        handleTap()
      }
    }

    window.addEventListener('keydown', handleKeyDown)
    return () => window.removeEventListener('keydown', handleKeyDown)
  }, [enableShortcut, disabled, handleTap])

  const labelTap = isEn ? 'Tap' : 'Tap'
  const ariaLabel = isEn
    ? `Tap tempo (shortcut T). Current tempo ${currentBpm} BPM`
    : `Tap tempo (atajo T). Tempo actual ${currentBpm} BPM`
  const titleText = isEn
    ? 'Tap 4–6 beats to set live BPM without restarting (Shortcut: T)'
    : 'Pulsa 4–6 tiempos para ajustar el BPM en vivo sin reiniciar (Atajo: T)'

  const progressDots = Math.min(MIN_TAPS_TO_COMMIT, tapCount)

  return (
    <button
      type="button"
      onClick={handleTap}
      disabled={disabled}
      aria-label={ariaLabel}
      title={titleText}
      className={`min-h-12 min-w-12 px-3 rounded-xl border text-xs font-bold flex items-center gap-2 transition-all select-none touch-manipulation active:scale-95 disabled:opacity-40 disabled:cursor-not-allowed ${
        isPulsing
          ? 'bg-amber-400 text-slate-950 border-amber-300 shadow-lg shadow-amber-400/40 scale-[1.03]'
          : tapCount > 0
            ? 'bg-amber-500/20 text-amber-300 border-amber-500/50 hover:bg-amber-500/30'
            : 'bg-slate-800/90 text-slate-200 border-slate-700 hover:bg-slate-700 hover:border-amber-500/40 hover:text-amber-300'
      }`}
    >
      <Activity
        className={`w-4 h-4 shrink-0 transition-transform duration-100 ${
          isPulsing ? 'scale-125 text-slate-950' : 'text-amber-400'
        }`}
        aria-hidden="true"
      />
      <div className="flex flex-col items-start leading-tight">
        <span className="flex items-center gap-1.5">
          <span>{labelTap}</span>
          <kbd
            className={`hidden md:inline-block px-1 py-0.2 rounded text-[10px] font-mono border ${
              isPulsing
                ? 'bg-slate-950/20 border-slate-950/30 text-slate-950'
                : 'bg-slate-950/80 border-slate-700 text-slate-400'
            }`}
          >
            T
          </kbd>
        </span>
        <span className="flex items-center gap-1 mt-0.5" aria-live="polite">
          {tapCount === 0 ? (
            <span className="text-[10px] font-normal text-slate-400">
              {isEn ? 'Live BPM' : 'BPM vivo'}
            </span>
          ) : (
            <>
              <span className="flex items-center gap-0.5" aria-hidden="true">
                {Array.from({ length: MIN_TAPS_TO_COMMIT }).map((_, idx) => (
                  <span
                    key={idx}
                    className={`w-1.5 h-1.5 rounded-full transition-colors ${
                      idx < progressDots
                        ? isPulsing
                          ? 'bg-slate-950'
                          : 'bg-amber-400'
                        : isPulsing
                          ? 'bg-slate-950/30'
                          : 'bg-slate-600'
                    }`}
                  />
                ))}
              </span>
              {detectedBpm !== null && (
                <span
                  className={`font-mono text-[10px] ${
                    isPulsing ? 'text-slate-950' : 'text-amber-300'
                  }`}
                >
                  {detectedBpm}
                </span>
              )}
            </>
          )}
        </span>
      </div>
    </button>
  )
}
