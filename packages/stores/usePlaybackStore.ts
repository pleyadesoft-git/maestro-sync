import { create } from 'zustand'

export type PlaybackStatus = 'waiting' | 'playing' | 'paused' | 'stopped' | 'ended'

export interface RehearsalMark {
  id: string
  label: string
  measure: number
}

function sortRehearsalMarks(marks: RehearsalMark[]): RehearsalMark[] {
  return [...marks].sort((a, b) => {
    if (a.measure !== b.measure) return a.measure - b.measure
    return a.label.localeCompare(b.label)
  })
}

/**
 * Convierte una indicación de compás (ej. "4/4", "3/4", "2/4", "6/8") en pulsos equivalentes
 * de negra para el cálculo milimétrico de compases por minuto sin drift acumulado.
 */
export function parseTimeSignatureToBeats(timeSignature?: string | null): number {
  if (!timeSignature) return 4
  const trimmed = timeSignature.trim()
  const match = trimmed.match(/^(\d+)\s*\/\s*(\d+)$/)
  if (!match) {
    const single = parseInt(trimmed, 10)
    return isNaN(single) || single <= 0 ? 4 : single
  }
  const numerator = parseInt(match[1], 10)
  const denominator = parseInt(match[2], 10)
  if (isNaN(numerator) || numerator <= 0) return 4
  if (isNaN(denominator) || denominator <= 0) return numerator
  return numerator * (4 / denominator)
}

interface PlaybackState {
  status: PlaybackStatus
  tempoBpm: number
  currentMeasure: number
  playbackStartedAt: string | null
  timeSignature: string
  timeSignatureBeats: number
  isHoldingFermata: boolean
  rehearsalMarks: RehearsalMark[]
  setPlayback: (data: {
    status: PlaybackStatus
    tempoBpm: number
    currentMeasure: number
    playbackStartedAt: string | null
    fermataHold?: boolean
  }) => void
  setTimeSignature: (timeSignature: string) => void
  setTempo: (tempoBpm: number) => void
  setMeasure: (measure: number) => void
  setStatus: (status: PlaybackStatus) => void
  setHoldingFermata: (isHoldingFermata: boolean) => void
  setRehearsalMarks: (marks: RehearsalMark[]) => void
  addRehearsalMark: (mark: RehearsalMark) => void
  removeRehearsalMark: (id: string) => void
  resetRehearsalMarks: () => void
}

export const usePlaybackStore = create<PlaybackState>((set) => ({
  status: 'waiting',
  tempoBpm: 120,
  currentMeasure: 1,
  playbackStartedAt: null,
  timeSignature: '4/4',
  timeSignatureBeats: 4,
  isHoldingFermata: false,
  rehearsalMarks: [],
  setPlayback: (data) =>
    set({
      status: data.status,
      tempoBpm: data.tempoBpm,
      currentMeasure: data.currentMeasure,
      playbackStartedAt: data.playbackStartedAt,
      isHoldingFermata: Boolean(data.fermataHold),
    }),
  setTimeSignature: (timeSignature) =>
    set({
      timeSignature: timeSignature || '4/4',
      timeSignatureBeats: parseTimeSignatureToBeats(timeSignature),
    }),
  setTempo: (tempoBpm) => set({ tempoBpm }),
  setMeasure: (currentMeasure) => set({ currentMeasure }),
  setStatus: (status) => set({ status }),
  setHoldingFermata: (isHoldingFermata) => set({ isHoldingFermata }),
  setRehearsalMarks: (marks) => set({ rehearsalMarks: sortRehearsalMarks(marks) }),
  addRehearsalMark: (mark) =>
    set((state) => ({
      rehearsalMarks: sortRehearsalMarks([
        ...state.rehearsalMarks.filter((m) => m.measure !== mark.measure),
        mark,
      ]),
    })),
  removeRehearsalMark: (id) =>
    set((state) => ({
      rehearsalMarks: state.rehearsalMarks.filter((m) => m.id !== id),
    })),
  resetRehearsalMarks: () => set({ rehearsalMarks: [] }),
}))
