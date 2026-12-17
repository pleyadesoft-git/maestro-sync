'use client'

import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react'
import Link from 'next/link'
import { useParams } from 'next/navigation'
import { useTranslations } from 'next-intl'
import {
  MusicScoreSheet,
  type ScorePageData,
  type ScoreSystemData,
  type MeasureIndicatorStyle,
  type OsmdLoadedScoreInfo,
  type OsmdInstrumentCue,
  type OsmdMeasureTiming,
} from '@music-flow/ui'
import { usePlaybackStore, useSessionStore, type RehearsalMark } from '@music-flow/stores'
import { createBrowserClient } from '@music-flow/supabase'
import { renderPdfToDataUrl } from '@/lib/pdfRenderer'
import {
  saveCachedSessionScore,
  loadCachedSessionScore,
} from '@/lib/offlineScoreCache'
import { useStandConnection } from '@/lib/useStandConnection'
import { getTransposedKeyDisplay } from '@/lib/musicalKey'
import LanguageSwitcher from '../../../components/LanguageSwitcher'
import DirectorTapTempo from '../../../components/session/DirectorTapTempo'
import RehearsalMarksBar from '../../../components/session/RehearsalMarksBar'
import RoomInviteQrModal from '../../../components/session/RoomInviteQrModal'
import {
  Play,
  Pause,
  Square,
  Rewind,
  FastForward,
  Users,
  ChevronLeft,
  Radio,
  AlertTriangle,
  Loader2,
  Smartphone,
  Tablet,
  Monitor,
  Sliders,
  Footprints,
  Music,
  Check,
  X,
  Bell,
  Sparkles,
  Timer,
  HandMetal,
  QrCode as QrCodeIcon,
  WifiOff,
  RefreshCw,
} from 'lucide-react'

type PlaybackStatus = 'waiting' | 'playing' | 'paused' | 'stopped' | 'ended'

type PlaybackPayload = {
  status: PlaybackStatus
  tempoBpm: number
  currentMeasure: number
  playbackStartedAt: string | null
  fermataHold?: boolean
}

type RehearsalMarksPayload = {
  marks: RehearsalMark[]
}

type PresenceInfo = {
  user: string
  userId?: string
  instrument: string
  joined_at: string
}

// Punto de referencia temporal del playback: desde aquí se deriva el compás
// en cada frame sin acumular drift ni depender de eventos por compás.
type PlaybackAnchor = {
  atMs: number
  measure: number
  tempo: number
}

// Catálogo sembrado en public.instruments → Etiqueta amigable de lectura por idioma
const INSTRUMENT_CODE_TO_LABEL_BY_LOCALE: Record<'es' | 'en', Record<string, string>> = {
  es: {
    violin_1: 'Violín I',
    violin_2: 'Violín II',
    viola: 'Viola',
    cello: 'Violonchelo',
    contrabass: 'Contrabajo',
    flute: 'Flauta',
    oboe: 'Oboe',
    clarinet: 'Clarinete',
    bassoon: 'Fagot',
    horn: 'Corno',
    trumpet: 'Trompeta',
    trombone: 'Trombón',
    tuba: 'Tuba',
    percussion: 'Percusión',
    piano: 'Piano',
    soprano: 'Soprano',
    alto: 'Contralto',
    tenor: 'Tenor',
    bass: 'Bajo',
  },
  en: {
    violin_1: 'Violin I',
    violin_2: 'Violin II',
    viola: 'Viola',
    cello: 'Cello',
    contrabass: 'Double Bass',
    flute: 'Flute',
    oboe: 'Oboe',
    clarinet: 'Clarinet',
    bassoon: 'Bassoon',
    horn: 'French Horn',
    trumpet: 'Trumpet',
    trombone: 'Trombone',
    tuba: 'Tuba',
    percussion: 'Percussion',
    piano: 'Piano',
    soprano: 'Soprano',
    alto: 'Alto',
    tenor: 'Tenor',
    bass: 'Bass',
  },
}

function normalizeInstrument(str: string): string {
  return str
    .toLowerCase()
    .normalize('NFD')
    .replace(/[\u0300-\u036f]/g, '')
    .replace(/[^a-z0-9]/g, '')
    .replace(/i{1,3}$/, (m) => String(m.length))
}

function instrumentsMatch(instName: string, selected: string): boolean {
  const normA = normalizeInstrument(instName)
  const normB = normalizeInstrument(selected)
  if (!normA || !normB) return false
  if (normA === normB) return true
  if (normA.includes(normB) || normB.includes(normA)) return true

  if ((normA.includes('cello') || normA.includes('violoncel')) && (normB.includes('cello') || normB.includes('violoncel'))) return true
  if ((normA.includes('flaut') || normA.includes('flute')) && (normB.includes('flaut') || normB.includes('flute'))) return true
  if ((normA.includes('trompet') || normA.includes('trumpet')) && (normB.includes('trompet') || normB.includes('trumpet'))) return true
  if ((normA.includes('piano') || normA.includes('pno')) && (normB.includes('piano') || normB.includes('pno'))) return true
  return false
}

function getDynamicFallbackSystems(
  locale: string,
  totalMeasures: number = 32,
  pageCount: number = 1,
  instrumentName?: string
): ScoreSystemData[] {
  const labels = INSTRUMENT_CODE_TO_LABEL_BY_LOCALE[locale === 'en' ? 'en' : 'es']
  const defaultInst = instrumentName || labels.violin_1
  const systems: ScoreSystemData[] = []
  const measuresPerSystem = 4
  const systemsPerPage = 4
  const totalSystems = Math.max(1, Math.ceil(totalMeasures / measuresPerSystem))
  let curMeasure = 1

  for (let s = 1; s <= totalSystems; s++) {
    const pageNum = Math.min(pageCount, Math.floor((s - 1) / systemsPerPage) + 1)
    const orderInPage = ((s - 1) % systemsPerPage) + 1
    const bboxY = 0.14 + (orderInPage - 1) * 0.20
    const count = Math.min(measuresPerSystem, totalMeasures - curMeasure + 1)
    if (count <= 0) break

    systems.push({
      id: `fallback-sys-${s}`,
      pageNumber: pageNum,
      measureStart: curMeasure,
      measureCount: count,
      bboxX: 0.04,
      bboxY,
      bboxW: 0.92,
      bboxH: 0.16,
      instrument: defaultInst,
    })
    curMeasure += count
  }
  return systems
}

function SessionContent({ params }: { params?: Promise<{ locale: string; code: string }> }) {
  const routeParams = useParams<{ locale?: string; code?: string }>()
  const code = (routeParams?.code ?? '').toUpperCase()
  const locale = routeParams?.locale ?? 'es'
  const t = useTranslations('sessionPage')
  const tSheet = useTranslations('scoreSheet')
  const INSTRUMENT_CODE_TO_LABEL = INSTRUMENT_CODE_TO_LABEL_BY_LOCALE[locale === 'en' ? 'en' : 'es']
  const FALLBACK_SYSTEMS = useMemo(() => getDynamicFallbackSystems(locale, 32, 1), [locale])

  const supabase = createBrowserClient()

  const {
    status,
    tempoBpm,
    currentMeasure,
    timeSignature,
    timeSignatureBeats,
    isHoldingFermata,
    rehearsalMarks,
    setPlayback,
    setMeasure,
    setTimeSignature,
    setHoldingFermata,
    setRehearsalMarks,
    resetRehearsalMarks,
  } = usePlaybackStore()
  const { setSession, clearSession } = useSessionStore()

  const [phase, setPhase] = useState<'loading' | 'ready' | 'error'>('loading')
  const [loadError, setLoadError] = useState<string | null>(null)
  const [needsAuth, setNeedsAuth] = useState(false)
  const [activeSystemIndex, setActiveSystemIndex] = useState(0)
  const [activePageNumber, setActivePageNumber] = useState(1)
  const [selectedInstrument, setSelectedInst] = useState('Violín I')
  const [scorePages, setScorePages] = useState<ScorePageData[]>([])
  const [scoreSystems, setScoreSystems] = useState<ScoreSystemData[]>(FALLBACK_SYSTEMS)
  const [musicXmlUrl, setMusicXmlUrl] = useState<string | null>(null)
  const [musicXmlText, setMusicXmlText] = useState<string | null>(null)
  const [osmdInstruments, setOsmdInstruments] = useState<string[]>([])
  const [restMapByInstrument, setRestMapByInstrument] = useState<Record<string, boolean[]>>({})
  const [cuesByInstrument, setCuesByInstrument] = useState<Record<string, OsmdInstrumentCue[]>>({})
  const [showCues, setShowCues] = useState(true)
  const [scoreDisplayMode, setScoreDisplayMode] = useState<'part' | 'full_score'>('part')
  const [transposeSemitones, setTransposeSemitones] = useState(0)
  const [detectedKeySignature, setDetectedKeySignature] = useState<string | null>(null)
  const [countInEnabled, setCountInEnabled] = useState(false)
  const [countInState, setCountInState] = useState<{ beat: number; totalBeats: number } | null>(null)
  const [channelStatus, setChannelStatus] = useState<string | null>(null)
  const [totalMeasures, setTotalMeasures] = useState<number | null>(null)
  const [connectedUsers, setConnectedUsers] = useState<PresenceInfo[]>([])
  const [userId, setUserId] = useState<string | null>(null)
  const [sessionInfo, setSessionInfo] = useState<{
    id: string
    workVersionId: string
    directorUserId: string
    title: string
    composer: string
    subtitle: string
    keySignature?: string | null
    timeSignature?: string | null
  } | null>(null)

  // Layout adaptativo y modo de atril
  const [deviceLayout, setDeviceLayout] = useState<'mobile' | 'tablet' | 'desktop'>('tablet')
  const [indicatorStyle, setIndicatorStyle] = useState<MeasureIndicatorStyle | 'none'>('subtle')
  const [scoreViewMode, setScoreViewMode] = useState<'facsimile' | 'digital'>('facsimile')
  const [isTranscribingOmr, setIsTranscribingOmr] = useState(false)
  const [syncMode, setSyncMode] = useState<'metronome' | 'manual'>('metronome')
  const [manualStepMode, setManualStepMode] = useState<'measure' | 'system'>('measure')
  const [showInviteModal, setShowInviteModal] = useState(false)
  const [showStandManager, setShowStandManager] = useState(false)
  const [showSettings, setShowSettings] = useState(false)
  const [notification, setNotification] = useState<string | null>(null)
  const [targetInstrumentForUser, setTargetInstrumentForUser] = useState<Record<string, string>>({})
  const [isReassigning, setIsReassigning] = useState(false)

  const sessionRootRef = useRef<HTMLElement | null>(null)
  const channelRef = useRef<ReturnType<typeof supabase.channel> | null>(null)
  const anchorRef = useRef<PlaybackAnchor | null>(null)
  const rafRef = useRef<number | null>(null)
  const measureRef = useRef(currentMeasure)
  const systemIndexRef = useRef(0)
  const scoreSystemsRef = useRef(scoreSystems)
  const selectedInstRef = useRef(selectedInstrument)
  const sessionIdRef = useRef<string | null>(null)
  const totalMeasuresRef = useRef<number | null>(null)
  const isDirectorRef = useRef(false)
  const isHoldingFermataRef = useRef(isHoldingFermata)
  const rehearsalMarksRef = useRef<RehearsalMark[]>(rehearsalMarks)
  const tempoBpmRef = useRef(tempoBpm)
  const statusRef = useRef(status)
  const manualStepModeRef = useRef(manualStepMode)
  const wasDisconnectedRef = useRef(false)
  const measureTimingsRef = useRef<OsmdMeasureTiming[]>([])
  const countInTimersRef = useRef<Array<ReturnType<typeof setTimeout>>>([])

  const { isOnline, syncState, markSynced } = useStandConnection({ channelStatus })

  useEffect(() => {
    measureRef.current = currentMeasure
  }, [currentMeasure])

  useEffect(() => {
    scoreSystemsRef.current = scoreSystems
  }, [scoreSystems])

  useEffect(() => {
    selectedInstRef.current = selectedInstrument
  }, [selectedInstrument])

  useEffect(() => {
    totalMeasuresRef.current = totalMeasures
  }, [totalMeasures])

  useEffect(() => {
    isHoldingFermataRef.current = isHoldingFermata
  }, [isHoldingFermata])

  useEffect(() => {
    rehearsalMarksRef.current = rehearsalMarks
  }, [rehearsalMarks])

  useEffect(() => {
    tempoBpmRef.current = tempoBpm
  }, [tempoBpm])

  useEffect(() => {
    statusRef.current = status
  }, [status])

  useEffect(() => {
    manualStepModeRef.current = manualStepMode
  }, [manualStepMode])

  const isDirector = Boolean(sessionInfo && userId && sessionInfo.directorUserId === userId)
  useEffect(() => {
    isDirectorRef.current = isDirector
  }, [isDirector])

  const FULL_SCORE_VALUE = '__ALL__'

  // Catálogo dinámico de atriles presentes en la obra actual (prioriza instrumentos reales de OSMD/MusicXML si existen)
  const baseInstruments = useMemo(() => {
    if (osmdInstruments.length > 0) {
      return osmdInstruments
    }
    const unique = Array.from(new Set(scoreSystems.map((s) => s.instrument))).filter(Boolean)
    return unique.length > 0 ? unique : ['Violín I', 'Violín II', 'Viola', 'Violonchelo']
  }, [osmdInstruments, scoreSystems])

  // Si la obra tiene múltiples instrumentos, incluir la opción "Partitura completa (Todos)" al inicio (ideal para el Director)
  const availableInstruments = useMemo(() => {
    if (baseInstruments.length > 1) {
      return [FULL_SCORE_VALUE, ...baseInstruments]
    }
    return baseInstruments
  }, [baseInstruments])

  const getInstrumentOptionLabel = useCallback(
    (inst: string) => (inst === FULL_SCORE_VALUE ? t('fullScoreOption') : inst),
    [t]
  )

  const isChamberAccompanimentInstrument = (instName: string): boolean =>
    /\b(piano|pno|klavier|teclado|keyboard|arpa|harp|[oó]rgano|organ|clavec[ií]n|harpsichord|acorde[oó]n|accordion)\b/i.test(
      instName
    )

  const handleOsmdScoreLoaded = useCallback((info: OsmdLoadedScoreInfo) => {
    if (info.totalMeasures > 0) {
      setTotalMeasures(info.totalMeasures)
      totalMeasuresRef.current = info.totalMeasures
    }
    if (info.keySignature) {
      setDetectedKeySignature(info.keySignature)
    }
    if (info.restMapByInstrument) {
      setRestMapByInstrument(info.restMapByInstrument)
    }
    if (info.cuesByInstrument) {
      setCuesByInstrument(info.cuesByInstrument)
    }
    if (info.measureTimings && info.measureTimings.length > 0) {
      measureTimingsRef.current = info.measureTimings
    }
    if (info.instruments && info.instruments.length > 0) {
      const names = Array.from(
        new Set(info.instruments.map((inst) => inst.name.trim()).filter(Boolean))
      )
      if (names.length > 0) {
        setOsmdInstruments(names)
        const isChamberEnsemble = names.length >= 2 && names.length <= 4
        // Si es el Director y hay múltiples instrumentos, abrir por defecto en Partitura Completa
        if (isDirectorRef.current && names.length > 1) {
          setScoreDisplayMode('full_score')
          if (
            selectedInstRef.current !== FULL_SCORE_VALUE &&
            !names.some((n) => instrumentsMatch(n, selectedInstRef.current))
          ) {
            setSelectedInst(FULL_SCORE_VALUE)
            selectedInstRef.current = FULL_SCORE_VALUE
          }
        } else if (
          selectedInstRef.current !== FULL_SCORE_VALUE &&
          !names.some((n) => instrumentsMatch(n, selectedInstRef.current))
        ) {
          const defaultInst = names[0]
          setSelectedInst(defaultInst)
          selectedInstRef.current = defaultInst
          // Excepción de Música de Cámara: si es Piano/Arpa/Órgano en dúo/trío/cuarteto, activar Partitura General por defecto
          if (isChamberEnsemble && isChamberAccompanimentInstrument(defaultInst)) {
            setScoreDisplayMode('full_score')
          }
        } else if (isChamberEnsemble && isChamberAccompanimentInstrument(selectedInstRef.current)) {
          setScoreDisplayMode('full_score')
        }
      }
    }
  }, [])

  const originalKeyRaw = sessionInfo?.keySignature || detectedKeySignature
  const transposedKeyDisplay = useMemo(
    () =>
      getTransposedKeyDisplay(
        originalKeyRaw,
        transposeSemitones,
        locale === 'en' ? 'en' : 'es'
      ),
    [originalKeyRaw, transposeSemitones, locale]
  )
  const originalKeyLabel = transposedKeyDisplay?.originalLabel || originalKeyRaw || null

  // Calcular aviso de "Próxima entrada" + Guía musical ("Cue") del instrumento líder cuando un músico está en silencio
  const entranceCue = useMemo(() => {
    if (!showCues || !selectedInstrument || selectedInstrument === FULL_SCORE_VALUE) return null
    const matchedKey = Object.keys(restMapByInstrument).find((k) =>
      instrumentsMatch(k, selectedInstrument)
    )
    if (!matchedKey) return null
    const flags = restMapByInstrument[matchedKey]
    if (!flags || flags.length === 0) return null

    const idx = Math.max(0, Math.min(flags.length - 1, currentMeasure - 1))
    if (!flags[idx]) return null // El músico está tocando en este compás

    let nextPlayIdx = -1
    for (let j = idx + 1; j < flags.length; j++) {
      if (!flags[j]) {
        nextPlayIdx = j
        break
      }
    }
    if (nextPlayIdx === -1) {
      return { type: 'tacet' as const, measuresUntil: 0, cue: null as OsmdInstrumentCue | null }
    }
    const entranceMeasure = nextPlayIdx + 1
    const instCues = cuesByInstrument[matchedKey] ?? []
    const matchedCue = instCues.find((c) => c.entranceMeasure === entranceMeasure) ?? null
    return {
      type: 'countdown' as const,
      measuresUntil: nextPlayIdx - idx,
      cue: matchedCue,
    }
  }, [showCues, selectedInstrument, restMapByInstrument, cuesByInstrument, currentMeasure])

  // Localizar el sistema que abarca el compás, respetando prioritariamente el instrumento elegido
  const findSystemIndex = (measure: number, instrument: string, systemsOverride?: ScoreSystemData[]) => {
    const systems = systemsOverride || scoreSystemsRef.current
    if (!systems || systems.length === 0) return -1

    // 1. Coincidencia exacta de compás e instrumento seleccionado (comparación flexible)
    const exactIdx = systems.findIndex(
      (sys) =>
        measure >= sys.measureStart &&
        measure < sys.measureStart + sys.measureCount &&
        instrumentsMatch(sys.instrument, instrument)
    )
    if (exactIdx !== -1) return exactIdx

    // 2. Coincidencia de compás general si no existe arreglo específico para este instrumento
    const generalIdx = systems.findIndex(
      (sys) => measure >= sys.measureStart && measure < sys.measureStart + sys.measureCount
    )
    if (generalIdx !== -1) return generalIdx

    // 3. Resiliencia: si el compás supera los sistemas o está antes, asegurar continuidad sin congelar
    if (measure <= systems[0].measureStart) return 0
    return systems.length - 1
  }

  // Cambio manual de atril / instrumento por el ejecutante
  const handleInstrumentChange = (newInst: string) => {
    setSelectedInst(newInst)
    selectedInstRef.current = newInst
    if (newInst === FULL_SCORE_VALUE) {
      setScoreDisplayMode('full_score')
    } else if (
      baseInstruments.length >= 2 &&
      baseInstruments.length <= 4 &&
      isChamberAccompanimentInstrument(newInst)
    ) {
      // Música de cámara (dúo/trío/cuarteto): el pianista/arpista usa partitura completa para seguir al solista
      setScoreDisplayMode('full_score')
      setNotification(t('chamberFullScoreNotice', { instrument: newInst }))
    }
    const idx = findSystemIndex(measureRef.current, newInst)
    if (idx !== -1) {
      systemIndexRef.current = idx
      setActiveSystemIndex(idx)
      const sys = scoreSystemsRef.current[idx]
      if (sys?.pageNumber) {
        setActivePageNumber(sys.pageNumber)
      }
    }
  }

  // Broadcast del Director para poner a todos los atriles en Partitura General (obras contemporáneas / cámara) o en su Particella
  const handleBroadcastEnsembleDisplayMode = async (nextMode: 'part' | 'full_score') => {
    if (!isDirector || !channelRef.current) return
    setScoreDisplayMode(nextMode)
    await channelRef.current.send({
      type: 'broadcast',
      event: 'ensemble_display_mode',
      payload: { mode: nextMode },
    })
    setNotification(
      nextMode === 'full_score' ? t('ensembleFullScoreSent') : t('ensemblePartModeSent')
    )
  }

  // Conversión OMR con IA de Visión (PDF/imagen → MusicXML 3.1) para abrir en OpenSheetMusicDisplay
  const handleTranscribeToOmr = async () => {
    if (!sessionInfo?.workVersionId || isTranscribingOmr) return
    setIsTranscribingOmr(true)
    setNotification(
      locale === 'en'
        ? 'Transcribing PDF score to Digital OSMD with Vision AI...'
        : 'Transcribiendo partitura PDF a Digital OSMD con IA de Visión...'
    )
    try {
      const { data: sessionData } = await supabase.auth.getSession()
      const token = sessionData.session?.access_token
      if (!token) throw new Error('Sesión no autenticada.')

      const res = await fetch('/api/scores/transcribe-omr', {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          Authorization: `Bearer ${token}`,
        },
        body: JSON.stringify({
          workVersionId: sessionInfo.workVersionId,
          instruments: availableInstruments,
        }),
      })
      const json = await res.json()
      if (!res.ok || !json.ok || !json.musicXmlUrl) {
        throw new Error(json.error || 'No se pudo generar el MusicXML.')
      }

      if (json.musicXml) {
        setMusicXmlText(json.musicXml)
      }
      setMusicXmlUrl(json.musicXmlUrl)
      if (typeof json.measuresExtracted === 'number' && json.measuresExtracted > 0) {
        setTotalMeasures(json.measuresExtracted)
        totalMeasuresRef.current = json.measuresExtracted
      }
      setScoreViewMode('digital')
      setNotification(
        locale === 'en'
          ? `Digital OSMD ready (${json.measuresExtracted} measures via ${json.providerUsed})`
          : `Partitura Digital OSMD lista (${json.measuresExtracted} compases con ${json.providerUsed})`
      )
      setTimeout(() => setNotification(null), 5000)
    } catch (err: any) {
      setNotification(err?.message || 'Error al transcribir partitura con IA.')
      setTimeout(() => setNotification(null), 6000)
    } finally {
      setIsTranscribingOmr(false)
    }
  }

  // Compás resultante de la ancla temporal (soporta cambios dinámicos de compás por compás desde MusicXML sin drift)
  const measureFromAnchor = (): number | null => {
    const anchor = anchorRef.current
    if (!anchor || anchor.tempo <= 0) return null
    const elapsedSec = Math.max(0, (Date.now() - anchor.atMs) / 1000)
    const timings = measureTimingsRef.current
    const maxMeasure = totalMeasuresRef.current ?? (timings.length > 0 ? timings.length : null)

    // Si tenemos mapa de compás por compás desde OSMD/MusicXML, integrar duración exacta de cada compás
    if (timings.length > 0) {
      let accSec = 0
      let m = Math.max(1, anchor.measure)
      const limit = maxMeasure ?? timings.length
      while (m < limit) {
        const entry = timings[m - 1]
        const quarterBeats = entry
          ? entry.beats * (4 / Math.max(1, entry.beatType))
          : timeSignatureBeats
        const measureDurSec = (quarterBeats * 60) / anchor.tempo
        if (elapsedSec < accSec + measureDurSec) {
          break
        }
        accSec += measureDurSec
        m++
      }
      return maxMeasure ? Math.min(m, maxMeasure) : m
    }

    const secondsPerMeasure = (timeSignatureBeats * 60) / anchor.tempo
    const calculated = anchor.measure + Math.floor(elapsedSec / secondsPerMeasure)
    if (maxMeasure && calculated > maxMeasure) {
      return maxMeasure
    }
    return calculated
  }

  const applyPlayback = (next: PlaybackPayload) => {
    const holdingFermata = Boolean(next.fermataHold)
    isHoldingFermataRef.current = holdingFermata
    measureRef.current = next.currentMeasure
    setPlayback({ ...next, fermataHold: holdingFermata })

    if (next.status === 'playing' && next.playbackStartedAt && !holdingFermata) {
      const parsed = Date.parse(next.playbackStartedAt)
      anchorRef.current = {
        atMs: Number.isNaN(parsed) ? Date.now() : parsed,
        measure: next.currentMeasure,
        tempo: next.tempoBpm,
      }
    } else {
      anchorRef.current = null
    }
    const idx = findSystemIndex(next.currentMeasure, selectedInstRef.current)
    if (idx !== -1 && idx !== systemIndexRef.current) {
      systemIndexRef.current = idx
      setActiveSystemIndex(idx)
      const sys = scoreSystemsRef.current[idx]
      if (sys?.pageNumber) {
        setActivePageNumber(sys.pageNumber)
      }
    }
  }

  // Auto-desvanecer notificaciones toast
  useEffect(() => {
    if (!notification) return
    const t = setTimeout(() => setNotification(null), 4000)
    return () => clearTimeout(t)
  }, [notification])

  // Detección automática del dispositivo de lectura (Punto 8)
  useEffect(() => {
    const handleResize = () => {
      if (window.innerWidth < 640) {
        setDeviceLayout('mobile')
      } else if (window.innerWidth < 1024) {
        setDeviceLayout('tablet')
      } else {
        setDeviceLayout('desktop')
      }
    }
    handleResize()
    window.addEventListener('resize', handleResize)
    return () => window.removeEventListener('resize', handleResize)
  }, [])

  // Screen Wake Lock API — Pantalla siempre activa en atriles
  useEffect(() => {
    let wakeLock: any = null
    const requestLock = async () => {
      try {
        if ('wakeLock' in navigator) {
          wakeLock = await (navigator as any).wakeLock.request('screen')
        }
      } catch {
        /* no soportado o bloqueado */
      }
    }
    void requestLock()
    const handleVis = () => {
      if (document.visibilityState === 'visible') void requestLock()
    }
    document.addEventListener('visibilitychange', handleVis)
    return () => {
      document.removeEventListener('visibilitychange', handleVis)
      if (wakeLock) wakeLock.release().catch(() => { })
    }
  }, [])


  // Asignación de atril por el director en tiempo real (Punto 7)
  const handleAssignStand = async (targetUser: PresenceInfo, newInstrument: string) => {
    if (!channelRef.current || !targetUser.userId) return
    setIsReassigning(true)
    try {
      await channelRef.current.send({
        type: 'broadcast',
        event: 'stand_assignment',
        payload: {
          targetUserId: targetUser.userId,
          newInstrument,
        },
      })
      setNotification(
        t('standAssignedSuccess', {
          instrument: newInstrument,
          target: targetUser.user === 'director' ? t('roleDirector') : t('roleMusician'),
        })
      )
    } finally {
      setIsReassigning(false)
    }
  }

  // 1) Unirse a la sala (RPC security definer) + cargar obra, partituras y páginas reales
  useEffect(() => {
    let cancelled = false

    const joinAndLoad = async () => {
      try {
        const { data: authData, error: authError } = await supabase.auth.getUser()
        const user = authData.user
        if (!user) {
          const isOfflineNow = typeof navigator !== 'undefined' && !navigator.onLine
          if (isOfflineNow || authError) {
            throw new Error(authError?.message || 'offline')
          }
          setNeedsAuth(true)
          window.location.replace(
            `/${locale}/login?next=${encodeURIComponent(`/${locale}/session/${code}`)}&reason=auth_required`
          )
          return
        }

        let sessionRow: any = null
        try {
          const { data, error } = await supabase.rpc('join_session', {
            p_room_code: code,
          })
          if (!error && data) {
            sessionRow = data
          }
        } catch {
          /* fallback a endpoint */
        }

        if (!sessionRow) {
          const { data: sessionData } = await supabase.auth.getSession()
          const token = sessionData.session?.access_token
          if (!token) throw new Error(t('authRequiredError'))

          const res = await fetch('/api/sessions/join', {
            method: 'POST',
            headers: {
              'Content-Type': 'application/json',
              Authorization: `Bearer ${token}`,
            },
            body: JSON.stringify({ roomCode: code }),
          })
          const json = await res.json()
          if (!res.ok || !json.ok || !json.session) {
            throw new Error(json.error || t('roomNotFound', { code: code.toUpperCase() }))
          }
          sessionRow = json.session
        }


        if (cancelled) return
        sessionIdRef.current = sessionRow.id
        setUserId(user.id)
        const isDirectorUser = sessionRow.director_user_id === user.id
        setSession({
          sessionId: sessionRow.id,
          roomCode: sessionRow.room_code,
          role: isDirectorUser ? 'director' : 'performer',
          directorUserId: sessionRow.director_user_id,
          workVersionId: sessionRow.work_version_id,
        })

        // Consultas en paralelo: Versión + Obras y todos los Scores (MusicXML y/o Facsímil PDF)
        const [{ data: version }, { data: allScores }] = await Promise.all([
          supabase
            .from('work_versions')
            .select(
              `id, version_name, tempo_bpm_override, total_measures_override,
               works ( id, title, composer, catalog_reference, key_signature, time_signature, default_tempo_bpm, total_measures )`
            )
            .eq('id', sessionRow.work_version_id)
            .maybeSingle(),
          supabase
            .from('scores')
            .select('id, file_path, file_type, page_count')
            .eq('work_version_id', sessionRow.work_version_id)
            .order('created_at', { ascending: false }),
        ])
        if (cancelled) return

        const isXmlRecord = (s: { file_type?: string | null; file_path?: string | null }) =>
          s.file_type === 'musicxml' ||
          s.file_type === 'mxl' ||
          Boolean(s.file_path?.endsWith('.musicxml')) ||
          Boolean(s.file_path?.endsWith('.xml')) ||
          Boolean(s.file_path?.endsWith('.mxl'))

        const xmlScoreRecord = (allScores ?? []).find(isXmlRecord) ?? null
        const facsimileScoreRecord = (allScores ?? []).find((s) => !isXmlRecord(s)) ?? null
        const scoreRecord = facsimileScoreRecord ?? xmlScoreRecord

        const work = version?.works as any
        const effectiveTimeSignature = work?.time_signature || '4/4'
        setTimeSignature(effectiveTimeSignature)

        const maxMeasures = version?.total_measures_override || work?.total_measures || null
        setTotalMeasures(maxMeasures)
        totalMeasuresRef.current = maxMeasures

        const nextSessionInfo = {
          id: sessionRow.id,
          workVersionId: sessionRow.work_version_id,
          directorUserId: sessionRow.director_user_id,
          title: work?.title || t('scoreFallbackTitle'),
          composer: work?.composer || '',
          subtitle: version?.version_name || '',
          keySignature: work?.key_signature || null,
          timeSignature: effectiveTimeSignature,
        }
        setSessionInfo(nextSessionInfo)

        applyPlayback({
          status: sessionRow.status as PlaybackStatus,
          tempoBpm: sessionRow.tempo_bpm,
          currentMeasure: sessionRow.current_measure,
          playbackStartedAt: sessionRow.playback_started_at,
        })

        // Procesar páginas e imágenes reales si existen
        const processedPages: ScorePageData[] = []
        const loadedSystems: ScoreSystemData[] = []
        let resolvedXmlUrl: string | null = null
        let fetchedXmlText: string | null = null

        if (xmlScoreRecord?.file_path) {
          let xmlUrl: string | null = null
          try {
            const { data: signed } = await supabase.storage
              .from('scores')
              .createSignedUrl(xmlScoreRecord.file_path, 7200)
            xmlUrl = signed?.signedUrl ?? null
          } catch {
            /* ignore */
          }
          if (!xmlUrl) {
            try {
              const { data: sessionData } = await supabase.auth.getSession()
              const token = sessionData.session?.access_token
              if (token) {
                const urlRes = await fetch('/api/scores/signed-url', {
                  method: 'POST',
                  headers: {
                    'Content-Type': 'application/json',
                    Authorization: `Bearer ${token}`,
                  },
                  body: JSON.stringify({ filePath: xmlScoreRecord.file_path }),
                })
                const urlJson = await urlRes.json()
                if (urlJson.ok && urlJson.signedUrl) {
                  xmlUrl = urlJson.signedUrl
                }
              }
            } catch {
              /* fallback */
            }
          }
          if (!xmlUrl) {
            const { data: pub } = supabase.storage.from('scores').getPublicUrl(xmlScoreRecord.file_path)
            xmlUrl = pub?.publicUrl ?? null
          }
          if (xmlUrl) {
            resolvedXmlUrl = xmlUrl
            setMusicXmlUrl(xmlUrl)
            setScoreViewMode('digital')
            // Capturar texto MusicXML plano para resiliencia offline en IndexedDB
            const lowerXmlPath = xmlScoreRecord.file_path.toLowerCase()
            if (!lowerXmlPath.endsWith('.mxl')) {
              try {
                const xmlResp = await fetch(xmlUrl)
                if (xmlResp.ok) {
                  const text = await xmlResp.text()
                  if (text.includes('<score-partwise') || text.includes('<?xml')) {
                    fetchedXmlText = text
                    if (!cancelled) setMusicXmlText(text)
                  }
                }
              } catch {
                /* best effort: OSMD aún puede usar musicXmlUrl si hay red */
              }
            }
          }
        }

        if (facsimileScoreRecord) {
          const { data: rawPages } = await supabase
            .from('score_pages')
            .select('id, score_id, page_number, image_path, width_px, height_px')
            .eq('score_id', facsimileScoreRecord.id)
            .order('page_number', { ascending: true })

          if (rawPages && rawPages.length > 0) {
            for (const p of rawPages) {
              let imageUrl: string | null = null
              if (p.image_path) {
                if (
                  p.image_path.startsWith('http://') ||
                  p.image_path.startsWith('https://') ||
                  p.image_path.startsWith('blob:') ||
                  p.image_path.startsWith('data:')
                ) {
                  imageUrl = p.image_path
                } else {
                  // Obtener signed URL del bucket privado 'scores'
                  const { data: signed } = await supabase.storage
                    .from('scores')
                    .createSignedUrl(p.image_path, 7200)
                  imageUrl = signed?.signedUrl ?? null

                  if (!imageUrl) {
                    try {
                      const { data: sessionData } = await supabase.auth.getSession()
                      const token = sessionData.session?.access_token
                      if (token) {
                        const urlRes = await fetch('/api/scores/signed-url', {
                          method: 'POST',
                          headers: {
                            'Content-Type': 'application/json',
                            Authorization: `Bearer ${token}`,
                          },
                          body: JSON.stringify({ filePath: p.image_path }),
                        })
                        const urlJson = await urlRes.json()
                        if (urlJson.ok && urlJson.signedUrl) {
                          imageUrl = urlJson.signedUrl
                        }
                      }
                    } catch {
                      /* fallback */
                    }
                  }

                  if (!imageUrl) {
                    const { data: pub } = supabase.storage.from('scores').getPublicUrl(p.image_path)
                    imageUrl = pub?.publicUrl ?? null
                  }

                }
              }

              // Solo rasterizar con PDF.js si la ruta de la página apunta realmente a un PDF (no a una imagen PNG/JPG ya rasterizada)
              const lowerPath = (p.image_path || '').toLowerCase().split('?')[0]
              const isAlreadyImage =
                lowerPath.endsWith('.png') ||
                lowerPath.endsWith('.jpg') ||
                lowerPath.endsWith('.jpeg') ||
                lowerPath.endsWith('.webp') ||
                lowerPath.startsWith('data:image/')
              const isPdf =
                !isAlreadyImage &&
                (lowerPath.endsWith('.pdf') || scoreRecord?.file_type === 'pdf')

              if (isPdf && imageUrl) {
                try {
                  const rendered = await renderPdfToDataUrl(imageUrl, p.page_number || 1)
                  if (rendered?.dataUrl) {
                    imageUrl = rendered.dataUrl
                    p.width_px = rendered.width
                    p.height_px = rendered.height
                  }
                } catch (pdfErr) {
                  console.warn('[Session] Error rasterizando página PDF:', pdfErr)
                }
              }

              processedPages.push({
                id: p.id,
                pageNumber: p.page_number,
                imageUrl,
                widthPx: p.width_px,
                heightPx: p.height_px,
              })
            }

            const pageIds = rawPages.map((p) => p.id)
            const { data: pageSystems } = await (supabase as any)
              .from('score_systems')
              .select(
                `id, score_page_id, system_order, measure_start, measure_count, bbox_x, bbox_y, bbox_w, bbox_h,
                 instruments ( code ),
                 score_measures ( measure_number, x_start, x_end )`
              )
              .in('score_page_id', pageIds)
              .order('system_order', { ascending: true })

            const pageNumberById = new Map<string, number>()
            for (const p of rawPages) pageNumberById.set(p.id, p.page_number)

            for (const sys of ((pageSystems ?? []) as any[])) {
              const instCode = sys.instruments?.code
              const instLabel = instCode
                ? INSTRUMENT_CODE_TO_LABEL[instCode] || instCode
                : 'Piano'
              const sysMeasures = Array.isArray(sys.score_measures)
                ? sys.score_measures
                  .map((m: any) => ({
                    measureNumber: Number(m.measure_number),
                    xStart: Number(m.x_start),
                    xEnd: Number(m.x_end),
                  }))
                  .filter((m: any) => Number.isFinite(m.measureNumber) && m.xEnd > m.xStart)
                  .sort((a: any, b: any) => a.measureNumber - b.measureNumber)
                : undefined
              loadedSystems.push({
                id: sys.id,
                scorePageId: sys.score_page_id,
                pageNumber: pageNumberById.get(sys.score_page_id) ?? 1,
                measureStart: sys.measure_start,
                measureCount: sys.measure_count,
                bboxX: Number(sys.bbox_x ?? 0.04),
                bboxY: Number(sys.bbox_y ?? 0.14),
                bboxW: Number(sys.bbox_w ?? 0.92),
                bboxH: Number(sys.bbox_h ?? 0.16),
                instrument: instLabel,
                measures: sysMeasures && sysMeasures.length > 0 ? sysMeasures : undefined,
              })
            }
          }
        }

        // Si no vinieron sistemas por score_pages, verificar si hay score_systems directos
        if (loadedSystems.length === 0) {
          const { data: directSystems } = await (supabase as any)
            .from('score_systems')
            .select(
              `id, score_page_id, measure_start, measure_count, bbox_x, bbox_y, bbox_w, bbox_h,
               score_pages!inner ( page_number, scores!inner ( work_version_id ) ),
               instruments ( code )`
            )
            .eq('score_pages.scores.work_version_id', sessionRow.work_version_id)
            .order('measure_start', { ascending: true })

          if (directSystems && directSystems.length > 0) {
            for (const s of directSystems as any[]) {
              const instCode = s.instruments?.code
              loadedSystems.push({
                id: s.id,
                scorePageId: s.score_page_id,
                pageNumber: s.score_pages?.page_number ?? 1,
                measureStart: s.measure_start,
                measureCount: s.measure_count,
                bboxX: Number(s.bbox_x ?? 0.04),
                bboxY: Number(s.bbox_y ?? 0.14),
                bboxW: Number(s.bbox_w ?? 0.92),
                bboxH: Number(s.bbox_h ?? 0.16),
                instrument: instCode ? INSTRUMENT_CODE_TO_LABEL[instCode] || instCode : 'Piano',
              })
            }
          }
        }

        if (cancelled) return

        if (processedPages.length > 0) {
          setScorePages(processedPages)
        }

        // Ordenar sistemas estrictamente por página y coordenada vertical
        loadedSystems.sort((a, b) => {
          if ((a.pageNumber ?? 1) !== (b.pageNumber ?? 1)) return (a.pageNumber ?? 1) - (b.pageNumber ?? 1)
          if (a.measureStart !== b.measureStart) return a.measureStart - b.measureStart
          return a.bboxY - b.bboxY
        })

        const effectiveTotalMeasures = maxMeasures || 32
        const maxLoadedMeasure = loadedSystems.length > 0
          ? Math.max(...loadedSystems.map((s) => s.measureStart + s.measureCount - 1))
          : 0

        let finalSystems = loadedSystems
        // Solo usar cuadrícula de respaldo si no hay sistemas guardados en BD o si solo quedó un único pentagrama anómalo (> 0.40).
        // Nunca descartar las coordenadas reales de score_systems solo porque total_measures difiera del conteo detectado.
        if (
          finalSystems.length === 0 ||
          (finalSystems.length === 1 && finalSystems[0].bboxY > 0.40)
        ) {
          const pagesCount = Math.max(1, processedPages.length || scoreRecord?.page_count || 1)
          const fallbackInst = finalSystems[0]?.instrument || selectedInstRef.current || 'Piano'
          finalSystems = getDynamicFallbackSystems(locale, effectiveTotalMeasures, pagesCount, fallbackInst)
        }

        if (finalSystems.length > 0) {
          setScoreSystems(finalSystems)
          scoreSystemsRef.current = finalSystems

          // Seleccionar primer instrumento disponible si el default no existe en la obra
          const available = Array.from(new Set(finalSystems.map((s) => s.instrument))).filter(Boolean)
          const chosenInst = available.includes(selectedInstRef.current)
            ? selectedInstRef.current
            : (available[0] || 'Piano')
          setSelectedInst(chosenInst)
          selectedInstRef.current = chosenInst

          // Re-calcular el sistema activo y la página para el compás de inicio de la sesión
          const startMeasure = sessionRow.current_measure || 1
          const activeIdx = findSystemIndex(startMeasure, chosenInst, finalSystems)
          if (activeIdx !== -1) {
            systemIndexRef.current = activeIdx
            setActiveSystemIndex(activeIdx)
            const sys = finalSystems[activeIdx]
            if (sys?.pageNumber) {
              setActivePageNumber(sys.pageNumber)
            }
          }
        }

        // Persistir partitura en caché local IndexedDB para resiliencia offline en escenario
        void saveCachedSessionScore(code, {
          sessionInfo: nextSessionInfo,
          scorePages: processedPages,
          scoreSystems: finalSystems,
          musicXmlUrl: resolvedXmlUrl,
          musicXml: fetchedXmlText,
          totalMeasures: maxMeasures,
          timeSignature: effectiveTimeSignature,
          tempoBpm: sessionRow.tempo_bpm || 120,
          cachedAt: Date.now(),
        })

        markSynced()
        setPhase('ready')
      } catch (e: any) {
        if (cancelled) return
        // Si falla la red, intentar recuperar la partitura desde IndexedDB sin bloquear al músico
        const cached = await loadCachedSessionScore(code)
        if (!cancelled && cached) {
          sessionIdRef.current = cached.sessionInfo.id
          setSessionInfo(cached.sessionInfo)
          setTimeSignature(cached.timeSignature || '4/4')
          setTotalMeasures(cached.totalMeasures)
          totalMeasuresRef.current = cached.totalMeasures
          if (cached.scorePages.length > 0) {
            setScorePages(cached.scorePages)
          }
          if (cached.scoreSystems.length > 0) {
            setScoreSystems(cached.scoreSystems)
            scoreSystemsRef.current = cached.scoreSystems
            const available = Array.from(new Set(cached.scoreSystems.map((s) => s.instrument))).filter(Boolean)
            const chosenInst = available.includes(selectedInstRef.current)
              ? selectedInstRef.current
              : (available[0] || 'Piano')
            setSelectedInst(chosenInst)
            selectedInstRef.current = chosenInst
          }
          if (cached.musicXml) {
            setMusicXmlText(cached.musicXml)
            setScoreViewMode('digital')
          } else if (cached.musicXmlUrl) {
            setMusicXmlUrl(cached.musicXmlUrl)
            setScoreViewMode('digital')
          }
          applyPlayback({
            status: 'paused',
            tempoBpm: cached.tempoBpm || 120,
            currentMeasure: 1,
            playbackStartedAt: null,
          })
          setPhase('ready')
          return
        }
        if (!cancelled) {
          setLoadError(e?.message || t('unexpectedJoinError'))
          setPhase('error')
        }
      }
    }

    joinAndLoad()

    return () => {
      cancelled = true
      const sessionId = sessionIdRef.current
      if (sessionId) {
        void supabase.rpc('leave_session', { p_session_id: sessionId })
        clearSession()
      }
      setHoldingFermata(false)
      resetRehearsalMarks()
      sessionIdRef.current = null
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [code])

  // 2) Canal Realtime: broadcast de playback + marcadores + presencia de la orquesta
  useEffect(() => {
    if (phase !== 'ready') return

    const channel = supabase.channel(`session:${code}`)
    channelRef.current = channel

    const sanitizeMarks = (raw: unknown): RehearsalMark[] => {
      if (!Array.isArray(raw)) return []
      return raw
        .filter(
          (item): item is RehearsalMark =>
            Boolean(item) &&
            typeof item === 'object' &&
            typeof (item as RehearsalMark).id === 'string' &&
            typeof (item as RehearsalMark).label === 'string' &&
            typeof (item as RehearsalMark).measure === 'number' &&
            Number.isFinite((item as RehearsalMark).measure) &&
            (item as RehearsalMark).measure >= 1
        )
        .map((item) => ({
          id: item.id,
          label: item.label.trim().slice(0, 24),
          measure: Math.floor(item.measure),
        }))
    }

    const syncDirectorStateToLateJoiners = () => {
      if (!isDirectorRef.current) return
      if (rehearsalMarksRef.current.length > 0) {
        void channel.send({
          type: 'broadcast',
          event: 'rehearsal_marks_sync',
          payload: { marks: rehearsalMarksRef.current } satisfies RehearsalMarksPayload,
        })
      }
      if (isHoldingFermataRef.current) {
        void channel.send({
          type: 'broadcast',
          event: 'playback_sync',
          payload: {
            status: statusRef.current,
            tempoBpm: tempoBpmRef.current,
            currentMeasure: measureRef.current,
            playbackStartedAt: null,
            fermataHold: true,
          } satisfies PlaybackPayload,
        })
      }
    }

    channel
      .on('broadcast', { event: 'playback_sync' }, ({ payload }) => {
        markSynced()
        setCountInState(null)
        applyPlayback(payload as PlaybackPayload)
      })
      .on('broadcast', { event: 'count_in_sync' }, ({ payload }: any) => {
        markSynced()
        if (payload && typeof payload.beat === 'number' && typeof payload.totalBeats === 'number') {
          setCountInState({ beat: payload.beat, totalBeats: payload.totalBeats })
        } else {
          setCountInState(null)
        }
      })
      .on('broadcast', { event: 'rehearsal_marks_sync' }, ({ payload }) => {
        markSynced()
        const parsed = sanitizeMarks((payload as RehearsalMarksPayload | undefined)?.marks)
        rehearsalMarksRef.current = parsed
        setRehearsalMarks(parsed)
      })
      .on('broadcast', { event: 'rehearsal_marks_request' }, () => {
        syncDirectorStateToLateJoiners()
      })
      .on('broadcast', { event: 'stand_assignment' }, ({ payload }: any) => {
        markSynced()
        if (payload?.targetUserId && payload.targetUserId === userId) {
          handleInstrumentChange(payload.newInstrument)
          setNotification(t('standAssignedByDirector', { instrument: payload.newInstrument }))
        }
      })
      .on('broadcast', { event: 'ensemble_display_mode' }, ({ payload }: any) => {
        markSynced()
        if (payload?.mode === 'full_score' || payload?.mode === 'part') {
          setScoreDisplayMode(payload.mode)
          setNotification(
            payload.mode === 'full_score'
              ? t('ensembleFullScoreApplied')
              : t('ensemblePartModeApplied')
          )
        }
      })
      .on('presence', { event: 'sync' }, () => {
        markSynced()
        const state = channel.presenceState() as Record<string, PresenceInfo[]>
        setConnectedUsers(Object.values(state).flat())
      })
      .on('presence', { event: 'join' }, () => {
        syncDirectorStateToLateJoiners()
      })
      .subscribe(async (subStatus) => {
        setChannelStatus(subStatus)
        if (subStatus === 'SUBSCRIBED') {
          markSynced()
          const isDir = userId === sessionInfo?.directorUserId
          await channel.track({
            user: isDir ? 'director' : 'performer',
            userId: userId || undefined,
            instrument: selectedInstrument,
            joined_at: new Date().toISOString(),
          })
          if (!isDir) {
            await channel.send({
              type: 'broadcast',
              event: 'rehearsal_marks_request',
              payload: { requesterId: userId || null },
            })
          }
        }
      })

    return () => {
      channelRef.current = null
      setChannelStatus(null)
      supabase.removeChannel(channel)
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [phase, code, userId])

  // 2b) Auto re-sincronización silenciosa al recuperar red/canal tras corte en escenario
  useEffect(() => {
    if (syncState !== 'synced') {
      wasDisconnectedRef.current = true
      return
    }
    if (phase !== 'ready' || !isOnline || channelStatus !== 'SUBSCRIBED' || !wasDisconnectedRef.current) {
      return
    }
    wasDisconnectedRef.current = false
    let active = true
    const resyncFromDatabase = async () => {
      try {
        const { data } = await supabase
          .from('sessions')
          .select('status, tempo_bpm, current_measure, playback_started_at')
          .eq('room_code', code)
          .maybeSingle()
        if (!active || !data) return
        applyPlayback({
          status: data.status as PlaybackStatus,
          tempoBpm: data.tempo_bpm,
          currentMeasure: data.current_measure,
          playbackStartedAt: data.playback_started_at,
        })
        markSynced()
      } catch {
        /* fallback silencioso: el atril mantiene lectura local sin interrupciones */
      }
    }
    void resyncFromDatabase()
    return () => {
      active = false
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [syncState, isOnline, channelStatus, phase, code])

  // Re-track al cambiar de instrumento (sin re-suscribir el canal)
  useEffect(() => {
    if (phase !== 'ready' || !channelRef.current) return
    void channelRef.current.track({
      user: userId === sessionInfo?.directorUserId ? 'director' : 'performer',
      userId: userId || undefined,
      instrument: selectedInstrument,
      joined_at: new Date().toISOString(),
    })
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [selectedInstrument, phase, userId])

  // 3) Emisión del director: broadcast al canal suscrito + persistencia en BD
  const broadcastPlayback = useCallback(
    async (next: PlaybackPayload) => {
      applyPlayback(next)
      await channelRef.current?.send({
        type: 'broadcast',
        event: 'playback_sync',
        payload: next,
      })
      if (sessionInfo) {
        await supabase
          .from('sessions')
          .update({
            status: next.status,
            tempo_bpm: next.tempoBpm,
            current_measure: next.currentMeasure,
            playback_started_at: next.playbackStartedAt,
          })
          .eq('id', sessionInfo.id)
      }
    },
    // eslint-disable-next-line react-hooks/exhaustive-deps
    [sessionInfo, supabase]
  )

  // 4) Loop de render: deriva el compás desde la ancla temporal sin acumular drift
  useEffect(() => {
    if (phase !== 'ready') return

    const tick = () => {
      const computed = measureFromAnchor()
      if (computed !== null && computed !== measureRef.current) {
        measureRef.current = computed
        setMeasure(computed)
        const idx = findSystemIndex(computed, selectedInstRef.current)
        if (idx !== -1 && idx !== systemIndexRef.current) {
          systemIndexRef.current = idx
          setActiveSystemIndex(idx)
          const sys = scoreSystemsRef.current[idx]
          if (sys?.pageNumber) {
            setActivePageNumber(sys.pageNumber)
          }
        }
        // Fin de la obra alcanzado por el director
        if (
          totalMeasuresRef.current &&
          computed >= totalMeasuresRef.current &&
          isDirectorRef.current
        ) {
          void broadcastPlayback({
            status: 'ended',
            tempoBpm,
            currentMeasure: totalMeasuresRef.current,
            playbackStartedAt: null,
          })
        }
      }
      rafRef.current = requestAnimationFrame(tick)
    }

    rafRef.current = requestAnimationFrame(tick)
    return () => {
      if (rafRef.current) cancelAnimationFrame(rafRef.current)
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [phase, timeSignatureBeats, tempoBpm, broadcastPlayback])

  const handleUpdateRehearsalMarks = useCallback(
    (nextMarks: RehearsalMark[]) => {
      if (!isDirectorRef.current) return
      rehearsalMarksRef.current = nextMarks
      setRehearsalMarks(nextMarks)
      void channelRef.current?.send({
        type: 'broadcast',
        event: 'rehearsal_marks_sync',
        payload: { marks: nextMarks } satisfies RehearsalMarksPayload,
      })
    },
    [setRehearsalMarks]
  )

  const isPlayingFocusMode = status === 'playing' && !isHoldingFermata

  // Al salir del modo reproducción (Pausa / Stop / Fin / Calderón), salir automáticamente de pantalla completa
  useEffect(() => {
    if (isPlayingFocusMode) return
    if (typeof document !== 'undefined' && document.fullscreenElement) {
      document.exitFullscreen().catch(() => {
        /* ignore */
      })
    }
  }, [isPlayingFocusMode])

  const clearCountInTimers = useCallback(() => {
    for (const timer of countInTimersRef.current) {
      clearTimeout(timer)
    }
    countInTimersRef.current = []
    setCountInState(null)
  }, [])

  useEffect(() => {
    return () => clearCountInTimers()
  }, [clearCountInTimers])

  const startPlaybackNow = (targetMeasure: number) => {
    // Maximizar ventana/viewport con Fullscreen API (si el navegador lo permite)
    try {
      const targetEl = sessionRootRef.current || document.documentElement
      if (targetEl && !document.fullscreenElement && typeof targetEl.requestFullscreen === 'function') {
        void targetEl.requestFullscreen().catch(() => {
          /* fallback: la UI igualmente ocupa 100dvh x 100vw sin controles */
        })
      }
    } catch {
      /* ignore */
    }
    void broadcastPlayback({
      status: 'playing',
      tempoBpm: tempoBpmRef.current,
      currentMeasure: targetMeasure,
      playbackStartedAt: new Date().toISOString(),
      fermataHold: false,
    })
  }

  const handlePlay = () => {
    if (!isDirector) return
    clearCountInTimers()
    const currentM = measureFromAnchor() ?? measureRef.current ?? currentMeasure
    const maxM = totalMeasuresRef.current
    const targetMeasure =
      status === 'ended' && maxM && currentM >= maxM
        ? 1
        : Math.max(1, currentM)

    if (!countInEnabled) {
      startPlaybackNow(targetMeasure)
      return
    }

    // Conteo inicial visual sincronizado (1 compás de preparación antes de arrancar en tiempo 1)
    const activeTiming = measureTimingsRef.current[targetMeasure - 1]
    const totalBeats = Math.max(2, Math.min(12, activeTiming?.beats ?? timeSignatureBeats ?? 4))
    const beatMs = Math.round((60 / Math.max(30, tempoBpmRef.current)) * 1000)

    const emitBeat = (beat: number) => {
      setCountInState({ beat, totalBeats })
      void channelRef.current?.send({
        type: 'broadcast',
        event: 'count_in_sync',
        payload: { beat, totalBeats },
      })
    }

    emitBeat(1)
    for (let b = 2; b <= totalBeats; b++) {
      const tId = setTimeout(() => emitBeat(b), (b - 1) * beatMs)
      countInTimersRef.current.push(tId)
    }
    const startTimer = setTimeout(() => {
      clearCountInTimers()
      void channelRef.current?.send({
        type: 'broadcast',
        event: 'count_in_sync',
        payload: null,
      })
      startPlaybackNow(targetMeasure)
    }, totalBeats * beatMs)
    countInTimersRef.current.push(startTimer)
  }

  const handlePause = () => {
    if (!isDirector) return
    clearCountInTimers()
    void channelRef.current?.send({
      type: 'broadcast',
      event: 'count_in_sync',
      payload: null,
    })
    if (typeof document !== 'undefined' && document.fullscreenElement) {
      document.exitFullscreen().catch(() => {
        /* ignore */
      })
    }
    void broadcastPlayback({
      status: 'paused',
      tempoBpm,
      currentMeasure: measureFromAnchor() ?? currentMeasure,
      playbackStartedAt: null,
      fermataHold: false,
    })
  }

  const handleStop = () => {
    if (!isDirector) return
    anchorRef.current = null
    systemIndexRef.current = 0
    setActiveSystemIndex(0)
    setMeasure(1)
    measureRef.current = 1
    const firstSys = scoreSystemsRef.current[0]
    if (firstSys?.pageNumber) {
      setActivePageNumber(firstSys.pageNumber)
    }
    void broadcastPlayback({
      status: 'stopped',
      tempoBpm,
      currentMeasure: 1,
      playbackStartedAt: null,
      fermataHold: false,
    })
  }

  const handleToggleFermata = () => {
    if (!isDirectorRef.current) return
    if (!isHoldingFermataRef.current) {
      // Activa Calderón / Hold: congela en el compás actual sin ocultar el highlight
      const frozenMeasure = measureFromAnchor() ?? measureRef.current
      anchorRef.current = null
      const holdStatus: PlaybackStatus =
        statusRef.current === 'stopped' || statusRef.current === 'ended'
          ? 'paused'
          : statusRef.current
      void broadcastPlayback({
        status: holdStatus,
        tempoBpm: tempoBpmRef.current,
        currentMeasure: frozenMeasure,
        playbackStartedAt: null,
        fermataHold: true,
      })
    } else {
      // Libera Calderón / Hold: reanuda exactamente desde ese compás sin drift
      const resumeMeasure = measureRef.current
      void broadcastPlayback({
        status: 'playing',
        tempoBpm: tempoBpmRef.current,
        currentMeasure: resumeMeasure,
        playbackStartedAt: new Date().toISOString(),
        fermataHold: false,
      })
    }
  }

  const handleSeek = (targetMeasure: number) => {
    if (!isDirectorRef.current) return
    const maxM = totalMeasuresRef.current
    const bounded = Math.max(1, maxM ? Math.min(targetMeasure, maxM) : targetMeasure)
    measureRef.current = bounded
    setMeasure(bounded)
    const idx = findSystemIndex(bounded, selectedInstRef.current)
    if (idx !== -1) {
      systemIndexRef.current = idx
      setActiveSystemIndex(idx)
      const sys = scoreSystemsRef.current[idx]
      if (sys?.pageNumber) {
        setActivePageNumber(sys.pageNumber)
      }
    }
    const holding = isHoldingFermataRef.current
    const currentStatus = statusRef.current
    // Si estaba detenido o terminado, pasar a 'paused' en el compás elegido para que al pulsar Play arranque desde ahí
    const nextStatus =
      currentStatus === 'stopped' || currentStatus === 'ended' ? 'paused' : currentStatus
    if (nextStatus !== 'playing') {
      anchorRef.current = null
    }
    void broadcastPlayback({
      status: nextStatus,
      tempoBpm: tempoBpmRef.current,
      currentMeasure: bounded,
      playbackStartedAt: nextStatus === 'playing' && !holding ? new Date().toISOString() : null,
      fermataHold: holding,
    })
  }

  const handlePageChange = (newPageNumber: number) => {
    const maxPage = scorePages.length > 0 ? scorePages.length : 1
    const boundedPage = Math.max(1, Math.min(maxPage, newPageNumber))
    setActivePageNumber(boundedPage)

    const targetPageObj = scorePages.find((p) => p.pageNumber === boundedPage)
    const allSystems = scoreSystemsRef.current
    const pageSystems = allSystems.filter(
      (s) =>
        s.pageNumber === boundedPage ||
        (Boolean(targetPageObj?.id) && s.scorePageId === targetPageObj?.id)
    )
    if (pageSystems.length === 0) return

    const matchingInst = pageSystems.filter((s) =>
      instrumentsMatch(s.instrument, selectedInstRef.current)
    )
    const candidates = matchingInst.length > 0 ? matchingInst : pageSystems
    const firstSys = [...candidates].sort((a, b) => a.measureStart - b.measureStart)[0]
    if (!firstSys) return

    if (isDirectorRef.current) {
      handleSeek(firstSys.measureStart)
    } else if (statusRef.current !== 'playing') {
      const idx = allSystems.indexOf(firstSys)
      if (idx !== -1) {
        systemIndexRef.current = idx
        setActiveSystemIndex(idx)
      }
      measureRef.current = firstSys.measureStart
      setMeasure(firstSys.measureStart)
    }
  }

  const handleManualStep = (direction: 1 | -1) => {
    if (!isDirectorRef.current) return
    const currentM = measureFromAnchor() ?? measureRef.current

    if (manualStepModeRef.current === 'measure') {
      handleSeek(Math.max(1, currentM + direction))
      return
    }

    // Avance o retroceso por sistema completo del instrumento activo
    const allSystems = scoreSystemsRef.current
    const instSystems = allSystems.filter((s) =>
      instrumentsMatch(s.instrument, selectedInstRef.current)
    )
    const source = instSystems.length > 0 ? instSystems : allSystems
    const byMeasureStart = new Map<number, ScoreSystemData>()
    for (const sys of source) {
      if (!byMeasureStart.has(sys.measureStart)) {
        byMeasureStart.set(sys.measureStart, sys)
      }
    }
    const ordered = Array.from(byMeasureStart.values()).sort(
      (a, b) => a.measureStart - b.measureStart
    )

    if (ordered.length === 0) {
      handleSeek(Math.max(1, currentM + direction))
      return
    }

    let curSysIdx = ordered.findIndex(
      (s) => currentM >= s.measureStart && currentM < s.measureStart + s.measureCount
    )
    if (curSysIdx === -1) {
      curSysIdx = ordered.reduce((acc, s, idx) => (s.measureStart <= currentM ? idx : acc), 0)
    }

    if (direction > 0) {
      const nextIdx = Math.min(ordered.length - 1, curSysIdx + 1)
      const target = nextIdx === curSysIdx ? currentM : ordered[nextIdx].measureStart
      handleSeek(target)
    } else {
      const prevIdx = Math.max(0, curSysIdx - 1)
      handleSeek(ordered[prevIdx].measureStart)
    }
  }

  const handleTempoChange = (newTempo: number) => {
    if (!isDirectorRef.current) return
    const clampedTempo = Math.min(260, Math.max(30, Math.round(newTempo)))
    const holding = isHoldingFermataRef.current
    const currentStatus = statusRef.current
    // Re-anclaje desde el compás actual: no reinicia la obra ni acumula drift
    void broadcastPlayback({
      status: currentStatus,
      tempoBpm: clampedTempo,
      currentMeasure: measureFromAnchor() ?? measureRef.current,
      playbackStartedAt: currentStatus === 'playing' && !holding ? new Date().toISOString() : null,
      fermataHold: holding,
    })
  }

  // Soporte para pedales Bluetooth (PageFlip / AirTurn) y atajos de teclado (PageDown / PageUp / Espacio / H)
  useEffect(() => {
    const handleKeyDown = (e: KeyboardEvent) => {
      const target = e.target as HTMLElement | null
      const tag = target?.tagName?.toLowerCase()
      if (tag === 'input' || tag === 'textarea' || tag === 'select' || target?.isContentEditable) {
        return
      }
      if (showInviteModal || showStandManager) return
      if (typeof document !== 'undefined' && document.querySelector('dialog[open]')) return

      if (e.key === 'PageDown' || e.key === 'ArrowRight') {
        e.preventDefault()
        if (isDirectorRef.current && syncMode === 'manual') {
          handleManualStep(1)
        } else {
          handlePageChange(activePageNumber + 1)
        }
      } else if (e.key === 'PageUp' || e.key === 'ArrowLeft') {
        e.preventDefault()
        if (isDirectorRef.current && syncMode === 'manual') {
          handleManualStep(-1)
        } else {
          handlePageChange(activePageNumber - 1)
        }
      } else if (e.key === ' ' || e.code === 'Space') {
        e.preventDefault()
        if (isDirectorRef.current) {
          if (syncMode === 'manual') {
            handleManualStep(1)
          } else if (isHoldingFermataRef.current) {
            handleToggleFermata()
          } else {
            if (status === 'playing') handlePause()
            else handlePlay()
          }
        }
      } else if ((e.key === 'h' || e.key === 'H') && !e.repeat && !e.ctrlKey && !e.metaKey && !e.altKey) {
        if (isDirectorRef.current) {
          e.preventDefault()
          handleToggleFermata()
        }
      }
    }

    window.addEventListener('keydown', handleKeyDown)
    return () => window.removeEventListener('keydown', handleKeyDown)
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [syncMode, manualStepMode, scorePages.length, activePageNumber, status, showInviteModal, showStandManager])

  if (phase === 'loading') {
    return (
      <main className="h-dvh bg-slate-950 flex flex-col items-center justify-center gap-4 text-slate-300">
        <Loader2 className="w-8 h-8 text-amber-400 animate-spin" />
        <p className="text-sm">{t('connectingRoom', { code: code.toUpperCase() })}</p>
      </main>
    )
  }

  if (phase === 'error') {
    return (
      <main className="h-dvh bg-slate-950 flex flex-col items-center justify-center gap-5 px-6 text-center">
        <div className="w-14 h-14 rounded-2xl bg-red-500/10 border border-red-500/30 flex items-center justify-center">
          <AlertTriangle className="w-7 h-7 text-red-400" />
        </div>
        <div className="space-y-2">
          <h1 className="text-xl font-bold text-slate-100">{t('openErrorTitle')}</h1>
          <p className="text-sm text-slate-400 max-w-md">{loadError}</p>
        </div>
        <div className="flex items-center gap-3">
          {needsAuth && (
            <Link
              href={`/${locale}/login`}
              className="px-5 h-12 rounded-xl bg-amber-500 text-slate-950 font-semibold flex items-center justify-center hover:bg-amber-400 transition-colors"
            >
              {t('signIn')}
            </Link>
          )}
          <Link
            href={`/${locale}/library`}
            className="px-5 h-12 rounded-xl border border-slate-700 text-slate-300 font-semibold flex items-center justify-center hover:bg-slate-800 transition-colors"
          >
            {t('backToLibrary')}
          </Link>
        </div>
      </main>
    )
  }

  const activeSystem = scoreSystems[activeSystemIndex]

  return (
    <main
      ref={sessionRootRef}
      className="h-dvh min-h-0 bg-slate-950 flex flex-col text-slate-100 select-none overflow-hidden"
    >
      {/* Top Stand Navbar — oculto durante la reproducción para maximizar viewport */}
      {!isPlayingFocusMode && (
        <header className="shrink-0 border-b border-slate-800 bg-slate-900/95 backdrop-blur-md px-3 sm:px-5 py-2 flex flex-col gap-2 z-20">
          {/* Notification Toast */}
          {notification && (
            <div className="fixed top-16 left-1/2 -translate-x-1/2 z-50 bg-amber-500 text-slate-950 font-bold px-4 py-2 rounded-xl shadow-2xl flex items-center gap-2 border border-amber-300 text-xs animate-in fade-in slide-in-from-top-2 duration-200">
              <Sparkles className="w-4 h-4 text-slate-950 shrink-0" />
              <span>{notification}</span>
            </div>
          )}

          {/* Fila 1: Identidad de la obra/sala + estado y controles principales */}
          <div className="flex flex-wrap items-center justify-between gap-x-3 gap-y-2 min-w-0">
            <div className="flex items-center gap-2.5 sm:gap-3 min-w-0 flex-1 basis-[240px]">
              <Link
                href={`/${locale}/library`}
                className="p-2 rounded-xl text-slate-400 hover:text-amber-400 hover:bg-slate-800 transition-colors shrink-0"
              >
                <ChevronLeft className="w-5 h-5" />
              </Link>
              <div className="min-w-0 flex-1">
                <div className="flex items-center gap-1.5 sm:gap-2 min-w-0 flex-wrap sm:flex-nowrap">
                  <span className="font-bold text-slate-100 text-base sm:text-lg tracking-tight truncate min-w-0">
                    {sessionInfo?.title || t('scoreFallbackTitle')}
                  </span>
                  <span className="shrink-0 whitespace-nowrap px-2 py-0.5 rounded-full bg-amber-500/20 text-amber-400 text-xs font-mono font-bold border border-amber-500/30">
                    {t('roomBadge', { code: code.toUpperCase() })}
                  </span>
                  <button
                    type="button"
                    onClick={() => setShowInviteModal(true)}
                    aria-label={t('inviteQrAria')}
                    title={t('inviteQrTitle')}
                    className="shrink-0 whitespace-nowrap h-7 sm:h-8 px-2.5 rounded-full bg-slate-800 hover:bg-slate-700 border border-slate-700 hover:border-amber-500/50 text-amber-300 text-xs font-semibold flex items-center gap-1.5 transition-colors cursor-pointer touch-manipulation"
                  >
                    <QrCodeIcon className="w-3.5 h-3.5 text-amber-400 shrink-0" aria-hidden="true" />
                    <span className="hidden sm:inline">{t('inviteQrBtn')}</span>
                  </button>
                  {isDirector && (
                    <span className="hidden sm:inline-flex shrink-0 whitespace-nowrap px-2 py-0.5 rounded-full bg-slate-800 text-slate-300 text-xs font-semibold border border-slate-700">
                      {t('directorBadge')}
                    </span>
                  )}
                </div>
                <p className="text-[11px] sm:text-xs text-slate-400 truncate mt-0.5">
                  {[
                    sessionInfo?.composer,
                    sessionInfo?.subtitle,
                    sessionInfo?.keySignature,
                    timeSignature,
                  ]
                    .filter(Boolean)
                    .join(' • ') || t('syncSessionFallback')}
                </p>
              </div>
            </div>

            {/* Acciones principales de sala, estado, idioma e instrumento */}
            <div className="flex flex-wrap items-center justify-end gap-1.5 sm:gap-2 shrink-0">
              {/* Botón IA OMR para convertir PDF a MusicXML / OSMD en un clic */}
              {isDirector && !musicXmlUrl && scorePages.length > 0 && (
                <button
                  type="button"
                  onClick={handleTranscribeToOmr}
                  disabled={isTranscribingOmr}
                  className="h-8 sm:h-9 px-2.5 sm:px-3 rounded-xl bg-amber-500/15 hover:bg-amber-500/25 border border-amber-500/40 text-xs text-amber-300 font-semibold flex items-center gap-1.5 transition-colors shadow-sm disabled:opacity-60 disabled:cursor-wait whitespace-nowrap shrink-0 cursor-pointer"
                >
                  {isTranscribingOmr ? (
                    <Loader2 className="w-3.5 h-3.5 text-amber-400 animate-spin shrink-0" />
                  ) : (
                    <Sparkles className="w-3.5 h-3.5 text-amber-400 shrink-0" />
                  )}
                  <span className="hidden sm:inline">
                    {isTranscribingOmr
                      ? locale === 'en'
                        ? 'Transcribing...'
                        : 'Transcribiendo...'
                      : locale === 'en'
                        ? 'Convert to OSMD (AI)'
                        : 'Digitalizar OSMD (IA)'}
                  </span>
                </button>
              )}

              {/* Director Stand Manager Button (Punto 7) */}
              {isDirector && (
                <button
                  type="button"
                  onClick={() => setShowStandManager(true)}
                  className="h-8 sm:h-9 px-2.5 sm:px-3 rounded-xl bg-slate-800 hover:bg-slate-700 border border-slate-700 text-xs text-amber-400 font-semibold flex items-center gap-1.5 transition-colors shadow-sm whitespace-nowrap shrink-0 cursor-pointer"
                >
                  <Users className="w-3.5 h-3.5 text-amber-400 shrink-0" />
                  <span className="hidden lg:inline">{t('orchestraStands')}</span>
                  <span className="px-1.5 py-0.5 rounded-full bg-amber-500/20 text-amber-300 font-mono text-[10px] leading-none">
                    {connectedUsers.length}
                  </span>
                </button>
              )}

              {syncState !== 'synced' && (
                <div
                  role="status"
                  aria-live="polite"
                  title={
                    syncState === 'offline_local'
                      ? t('offlineLocalTooltip')
                      : t('reconnectingTooltip')
                  }
                  className={`flex items-center gap-1.5 h-8 sm:h-9 px-2.5 rounded-xl border text-xs font-semibold shrink-0 ${syncState === 'offline_local'
                    ? 'bg-rose-950/60 border-rose-500/40 text-rose-200'
                    : 'bg-amber-950/50 border-amber-500/40 text-amber-300'
                    }`}
                >
                  {syncState === 'offline_local' ? (
                    <WifiOff className="w-3.5 h-3.5 text-rose-400 shrink-0" aria-hidden="true" />
                  ) : (
                    <RefreshCw className="w-3.5 h-3.5 text-amber-400 animate-spin shrink-0" aria-hidden="true" />
                  )}
                  <span className="hidden md:inline whitespace-nowrap">
                    {syncState === 'offline_local'
                      ? t('offlineLocalBadge')
                      : t('reconnectingBadge')}
                  </span>
                </div>
              )}

              <div
                className={`flex items-center gap-1.5 h-8 sm:h-9 px-2.5 rounded-xl border text-xs transition-colors whitespace-nowrap shrink-0 ${isHoldingFermata
                  ? 'bg-amber-500/20 border-amber-400/60 text-amber-300'
                  : 'bg-slate-950 border-slate-800'
                  }`}
              >
                {isHoldingFermata ? (
                  <span className="text-sm leading-none text-amber-300 animate-pulse" aria-hidden="true">
                    𝄐
                  </span>
                ) : (
                  <Radio
                    className={`w-3.5 h-3.5 shrink-0 ${status === 'playing' ? 'text-amber-400 animate-pulse' : 'text-slate-500'}`}
                    aria-hidden="true"
                  />
                )}
                <span
                  className={`font-semibold hidden sm:inline ${isHoldingFermata ? 'text-amber-200' : 'text-slate-300'
                    }`}
                >
                  {isHoldingFermata ? t('fermataShort') : t(`status.${status}`)}
                </span>
              </div>

              <select
                value={selectedInstrument}
                onChange={(e) => handleInstrumentChange(e.target.value)}
                aria-label={t('selectInstrumentAria')}
                className="h-8 sm:h-9 max-w-[140px] sm:max-w-[180px] px-2.5 rounded-xl bg-slate-800 border border-slate-700 text-xs text-slate-200 focus:outline-none focus:border-amber-500 cursor-pointer shrink-0"
              >
                {availableInstruments.map((inst) => (
                  <option key={inst} value={inst} className="bg-slate-900 text-slate-200">
                    {getInstrumentOptionLabel(inst)}
                  </option>
                ))}
              </select>

              <LanguageSwitcher compact />
            </div>
          </div>

          {/* Fila 2: Herramientas de atril (Transposición, Particella/Cues, Indicador y Vista de dispositivo) */}
          <div className="flex flex-wrap items-center justify-between gap-2 pt-2 border-t border-slate-800/70">
            <div className="flex flex-wrap items-center gap-1.5 sm:gap-2 min-w-0">
              {/* Controles nativos de OSMD: Transposición por atril (±12 st) y Guías/Cues */}
              {Boolean(musicXmlUrl || musicXmlText) && (scoreViewMode === 'digital' || scorePages.length === 0) && (
                <>
                  <div
                    className="flex flex-wrap items-center gap-1 bg-slate-950 px-1.5 py-1 rounded-xl border border-slate-800 text-xs"
                    title={t('transposeTooltip')}
                  >
                    <span className="text-[10px] text-slate-400 px-1 whitespace-nowrap">
                      {t('transposeLabel')}
                    </span>
                    <button
                      type="button"
                      onClick={() => setTransposeSemitones((s) => Math.max(-12, s - 1))}
                      aria-label={t('transposeDownAria')}
                      className="w-6 h-6 rounded-md text-slate-400 hover:text-amber-400 hover:bg-slate-800 font-bold transition-colors cursor-pointer"
                    >
                      -
                    </button>
                    <button
                      type="button"
                      onClick={() => setTransposeSemitones(0)}
                      title={
                        originalKeyLabel
                          ? t('transposeResetToOriginalTitle', { key: originalKeyLabel })
                          : t('transposeResetTitle')
                      }
                      className={`min-w-8 px-1.5 py-0.5 text-center font-mono text-[11px] font-bold rounded cursor-pointer transition-colors whitespace-nowrap ${transposeSemitones !== 0
                        ? 'text-amber-300 bg-amber-500/10'
                        : 'text-slate-300 hover:text-slate-100'
                        }`}
                    >
                      <span>
                        {transposeSemitones > 0 ? `+${transposeSemitones}` : transposeSemitones}
                      </span>
                      {transposeSemitones !== 0 && transposedKeyDisplay && (
                        <span className="ml-1 font-sans font-semibold text-amber-200">
                          · {transposedKeyDisplay.transposedLabel}
                        </span>
                      )}
                    </button>
                    <button
                      type="button"
                      onClick={() => setTransposeSemitones((s) => Math.min(12, s + 1))}
                      aria-label={t('transposeUpAria')}
                      className="w-6 h-6 rounded-md text-slate-400 hover:text-amber-400 hover:bg-slate-800 font-bold transition-colors cursor-pointer"
                    >
                      +
                    </button>

                    {/* Referencia siempre visible de la tonalidad original (y botón de regreso rápido cuando se transpuso) */}
                    {originalKeyLabel ? (
                      transposeSemitones !== 0 ? (
                        <button
                          type="button"
                          onClick={() => setTransposeSemitones(0)}
                          title={t('transposeResetToOriginalTitle', { key: originalKeyLabel })}
                          className="ml-0.5 px-2 py-0.5 rounded-lg bg-amber-500/15 hover:bg-amber-500/25 border border-amber-500/40 text-[10px] font-semibold text-amber-300 inline-flex items-center gap-1 transition-colors cursor-pointer whitespace-nowrap"
                        >
                          <span className="text-amber-400/80">{t('transposeOriginalPrefix')}</span>
                          <span>{originalKeyLabel}</span>
                          <span aria-hidden="true">↺</span>
                        </button>
                      ) : (
                        <span
                          title={t('transposeOriginalKeyBadgeTitle', { key: originalKeyLabel })}
                          className="ml-0.5 pl-2 pr-1 border-l border-slate-800 text-[10px] font-medium text-slate-400 whitespace-nowrap"
                        >
                          {t('transposeOriginalPrefix')}{' '}
                          <span className="text-slate-200 font-semibold">{originalKeyLabel}</span>
                        </span>
                      )
                    ) : transposeSemitones !== 0 ? (
                      <button
                        type="button"
                        onClick={() => setTransposeSemitones(0)}
                        title={t('transposeResetTitle')}
                        className="ml-0.5 px-2 py-0.5 rounded-lg bg-amber-500/15 hover:bg-amber-500/25 border border-amber-500/40 text-[10px] font-semibold text-amber-300 inline-flex items-center gap-1 transition-colors cursor-pointer whitespace-nowrap"
                      >
                        <span>{t('transposeOriginalPrefix')} 0</span>
                        <span aria-hidden="true">↺</span>
                      </button>
                    ) : null}
                  </div>

                  {baseInstruments.length > 1 && (
                    <>
                      {/* Selector Particella vs Partitura General (Música de Cámara / Obras Contemporáneas) */}
                      <div
                        role="group"
                        aria-label={t('displayModeGroupAria')}
                        title={t('displayModeTooltip')}
                        className="flex items-center gap-0.5 bg-slate-950 p-0.5 rounded-xl border border-slate-800 text-[11px] shrink-0"
                      >
                        <button
                          type="button"
                          onClick={() => {
                            setScoreDisplayMode('part')
                            if (selectedInstrument === FULL_SCORE_VALUE && baseInstruments[0]) {
                              setSelectedInst(baseInstruments[0])
                              selectedInstRef.current = baseInstruments[0]
                            }
                          }}
                          aria-pressed={scoreDisplayMode === 'part' && selectedInstrument !== FULL_SCORE_VALUE}
                          className={`h-7 px-2 rounded-lg font-semibold transition-colors cursor-pointer whitespace-nowrap ${scoreDisplayMode === 'part' && selectedInstrument !== FULL_SCORE_VALUE
                            ? 'bg-amber-500 text-slate-950 font-bold'
                            : 'text-slate-400 hover:text-slate-200'
                            }`}
                        >
                          {t('displayModePart')}
                        </button>
                        <button
                          type="button"
                          onClick={() => setScoreDisplayMode('full_score')}
                          aria-pressed={scoreDisplayMode === 'full_score' || selectedInstrument === FULL_SCORE_VALUE}
                          className={`h-7 px-2 rounded-lg font-semibold transition-colors cursor-pointer whitespace-nowrap ${scoreDisplayMode === 'full_score' || selectedInstrument === FULL_SCORE_VALUE
                            ? 'bg-amber-500 text-slate-950 font-bold'
                            : 'text-slate-400 hover:text-slate-200'
                            }`}
                        >
                          {t('displayModeFullScore')}
                        </button>
                      </div>

                      <button
                        type="button"
                        onClick={() => setShowCues((v) => !v)}
                        aria-pressed={showCues}
                        title={t('cuesToggleTooltip')}
                        className={`h-8 px-2.5 rounded-xl border text-[11px] font-semibold transition-colors cursor-pointer whitespace-nowrap shrink-0 ${showCues
                          ? 'bg-amber-500/15 border-amber-500/40 text-amber-300'
                          : 'bg-slate-950 border-slate-800 text-slate-400 hover:text-slate-200'
                          }`}
                      >
                        {t('cuesToggleLabel')}
                      </button>
                    </>
                  )}
                </>
              )}

              {/* Discrete Measure Indicator Selector (solo en modo Facsímil; OSMD usa su cursor nativo) */}
              {!(Boolean(musicXmlUrl || musicXmlText) && (scoreViewMode === 'digital' || scorePages.length === 0)) && (
                <div className="flex items-center gap-1 bg-slate-950 px-2 py-1 rounded-xl border border-slate-800 text-xs shrink-0">
                  <span className="text-[10px] text-slate-400 whitespace-nowrap">{t('indicatorLabel')}</span>
                  <select
                    value={indicatorStyle}
                    onChange={(e) => setIndicatorStyle(e.target.value as any)}
                    aria-label={t('indicatorAria')}
                    className="bg-transparent text-amber-400 text-xs font-semibold focus:outline-none cursor-pointer"
                  >
                    <option value="subtle" className="bg-slate-900 text-slate-200">
                      {t('indicatorSubtle')}
                    </option>
                    <option value="bar" className="bg-slate-900 text-slate-200">
                      {t('indicatorBar')}
                    </option>
                    <option value="minimal" className="bg-slate-900 text-slate-200">
                      {t('indicatorMinimal')}
                    </option>
                    <option value="none" className="bg-slate-900 text-slate-200">
                      {t('indicatorNone')}
                    </option>
                  </select>
                </div>
              )}
            </div>

            {/* Device Layout Selector (Punto 8) */}
            <div className="hidden sm:flex items-center gap-0.5 bg-slate-950 p-1 rounded-xl border border-slate-800 text-xs shrink-0 ml-auto">
              <button
                type="button"
                onClick={() => setDeviceLayout('mobile')}
                title={t('mobileModeTitle')}
                className={`px-2 py-1 rounded-lg transition-colors flex items-center gap-1 cursor-pointer whitespace-nowrap ${deviceLayout === 'mobile'
                  ? 'bg-amber-500 text-slate-950 font-bold'
                  : 'text-slate-400 hover:text-slate-200'
                  }`}
              >
                <Smartphone className="w-3.5 h-3.5 shrink-0" />
                <span className="text-[11px]">{t('mobileModeLabel')}</span>
              </button>
              <button
                type="button"
                onClick={() => setDeviceLayout('tablet')}
                title={t('tabletModeTitle')}
                className={`px-2 py-1 rounded-lg transition-colors flex items-center gap-1 cursor-pointer whitespace-nowrap ${deviceLayout === 'tablet'
                  ? 'bg-amber-500 text-slate-950 font-bold'
                  : 'text-slate-400 hover:text-slate-200'
                  }`}
              >
                <Tablet className="w-3.5 h-3.5 shrink-0" />
                <span className="text-[11px]">{t('tabletModeLabel')}</span>
              </button>
              <button
                type="button"
                onClick={() => setDeviceLayout('desktop')}
                title={t('desktopModeTitle')}
                className={`px-2 py-1 rounded-lg transition-colors flex items-center gap-1 cursor-pointer whitespace-nowrap ${deviceLayout === 'desktop'
                  ? 'bg-amber-500 text-slate-950 font-bold'
                  : 'text-slate-400 hover:text-slate-200'
                  }`}
              >
                <Monitor className="w-3.5 h-3.5 shrink-0" />
                <span className="text-[11px]">{t('desktopModeLabel')}</span>
              </button>
            </div>
          </div>
        </header>
      )}

      {/* Rehearsal Marks Navigation & Sync Bar — oculto durante la reproducción */}
      {!isPlayingFocusMode && (
        <RehearsalMarksBar
          marks={rehearsalMarks}
          currentMeasure={currentMeasure}
          totalMeasures={totalMeasures}
          isDirector={isDirector}
          locale={locale}
          onJumpToMeasure={handleSeek}
          onUpdateMarks={handleUpdateRehearsalMarks}
        />
      )}

      {/* Main Music Sheet Stand View — maximizado a 100% del viewport durante Play */}
      <div
        className={`flex-1 relative min-h-0 bg-slate-950 flex items-center justify-center overflow-hidden ${isPlayingFocusMode ? 'p-0' : 'p-2 sm:p-4'
          }`}
      >
        <div
          className={`w-full h-full relative flex flex-col overflow-hidden ${isPlayingFocusMode
            ? 'max-w-none bg-slate-950 border-0 rounded-none p-0 sm:p-1 shadow-none'
            : 'max-w-4xl bg-slate-900/90 border border-slate-800 rounded-2xl p-2 sm:p-4 shadow-2xl'
            }`}
        >
          {/* Indicador escénico de Calderón / Fermata (visible en todos los atriles sin ocultar el highlight) */}
          {isHoldingFermata && (
            <div
              role="status"
              aria-live="polite"
              className="pointer-events-none absolute top-3 left-1/2 -translate-x-1/2 z-20 flex items-center gap-2.5 rounded-full border border-amber-400/70 bg-slate-950/90 px-4 py-1.5 shadow-2xl shadow-amber-500/20 backdrop-blur-md"
            >
              <span className="text-lg leading-none text-amber-400 animate-pulse" aria-hidden="true">
                𝄐
              </span>
              <span className="text-xs sm:text-sm font-bold tracking-wide text-amber-300 whitespace-nowrap">
                {t('fermataBanner')}
              </span>
              <span className="rounded-md bg-amber-500/20 px-1.5 py-0.5 font-mono text-[11px] font-bold text-amber-200 border border-amber-400/30">
                {`${tSheet('measurePrefix')}${currentMeasure}`}
              </span>
            </div>
          )}
          {/* Overlay de Conteo Inicial Visual (Count-in 1 · 2 · 3 · 4 sincronizado en todos los atriles) */}
          {countInState && (
            <div
              role="status"
              aria-live="assertive"
              className="pointer-events-none absolute inset-0 z-30 flex flex-col items-center justify-center bg-slate-950/60 backdrop-blur-[2px]"
            >
              <div className="rounded-3xl border-2 border-amber-400/70 bg-slate-950/90 px-10 py-6 shadow-2xl shadow-amber-500/25 text-center space-y-2">
                <span className="block text-xs font-bold uppercase tracking-widest text-amber-300">
                  {t('countInBanner')}
                </span>
                <span className="block font-mono text-7xl sm:text-8xl font-black text-amber-400 leading-none">
                  {countInState.beat}
                </span>
                <div className="flex items-center justify-center gap-2 pt-2">
                  {Array.from({ length: countInState.totalBeats }, (_, i) => (
                    <span
                      key={i}
                      className={`w-3 h-3 rounded-full transition-all ${i + 1 === countInState.beat
                        ? 'bg-amber-400 scale-125 shadow-md shadow-amber-400/50'
                        : i + 1 < countInState.beat
                          ? 'bg-amber-500/40'
                          : 'bg-slate-700'
                        }`}
                    />
                  ))}
                </div>
              </div>
            </div>
          )}

          {/* Indicador pasivo de próxima entrada + Guía musical ("Cue") durante compases de silencio en particella */}
          {!isHoldingFermata && !countInState && entranceCue && (
            <div
              role="status"
              aria-live="polite"
              className={`pointer-events-none absolute top-3 left-1/2 -translate-x-1/2 z-20 flex flex-col items-center gap-1 rounded-2xl border px-4 py-1.5 shadow-xl backdrop-blur-md text-xs transition-colors max-w-[92%] ${entranceCue.type === 'countdown' && entranceCue.measuresUntil <= 2
                ? 'border-amber-400/85 bg-amber-500/20 text-amber-100 shadow-amber-500/25'
                : 'border-slate-700/80 bg-slate-950/88 text-slate-300'
                }`}
            >
              <div className="flex items-center gap-2 font-bold">
                <Music
                  className={`w-3.5 h-3.5 shrink-0 ${entranceCue.type === 'countdown' && entranceCue.measuresUntil <= 2
                    ? 'text-amber-400 animate-pulse'
                    : 'text-slate-400'
                    }`}
                  aria-hidden="true"
                />
                <span className="whitespace-nowrap">
                  {entranceCue.type === 'tacet'
                    ? t('entranceTacet')
                    : entranceCue.measuresUntil === 1
                      ? t('entranceNextMeasure')
                      : t('entranceInMeasures', { count: entranceCue.measuresUntil })}
                </span>
              </div>

              {entranceCue.type === 'countdown' && entranceCue.cue && (
                <div className="flex flex-wrap items-center justify-center gap-1.5 text-[11px] font-medium">
                  <span className="px-1.5 py-0.5 rounded bg-slate-900/90 border border-amber-500/35 text-amber-300 font-semibold">
                    {t('cueLeadLabel', { instrument: entranceCue.cue.cueInstrument })}
                  </span>
                  {entranceCue.measuresUntil <= 2 && entranceCue.cue.cueNotes.length > 0 ? (
                    <span className="font-mono text-amber-200 tracking-wide">
                      {entranceCue.cue.cueNotes.join(' · ')}
                    </span>
                  ) : (
                    <span className="text-slate-400">
                      {t('cueStartsAtMeasure', { measure: entranceCue.cue.cueStartMeasure })}
                    </span>
                  )}
                </div>
              )}
            </div>
          )}

          <MusicScoreSheet
            title={sessionInfo?.title || t('scoreFallbackTitle')}
            composer={sessionInfo?.composer || ''}
            subtitle={sessionInfo?.subtitle || ''}
            timeSignature={timeSignature || '4/4'}
            keySignature={sessionInfo?.keySignature}
            tempoBpm={tempoBpm}
            totalMeasures={totalMeasures}
            activeSystemIndex={activeSystemIndex}
            activeMeasure={currentMeasure}
            selectedInstrument={
              selectedInstrument === FULL_SCORE_VALUE ? 'Todos' : selectedInstrument
            }
            scoreDisplayMode={
              selectedInstrument === FULL_SCORE_VALUE ? 'full_score' : scoreDisplayMode
            }
            pages={scorePages}
            systems={scoreSystems}
            activePageNumber={activePageNumber}
            onPageChange={handlePageChange}
            onMeasureSelect={isDirector ? handleSeek : undefined}
            viewMode={scoreViewMode}
            onViewModeChange={setScoreViewMode}
            onScoreLoaded={handleOsmdScoreLoaded}
            transposeSemitones={transposeSemitones}
            focusMode={isPlayingFocusMode}
            deviceLayout={deviceLayout}
            measureIndicatorStyle={indicatorStyle}
            musicXml={musicXmlText}
            musicXmlUrl={musicXmlUrl}
            labels={{
              facsimile: tSheet('facsimile'),
              digitalSvg: tSheet('digitalSvg'),
              activePart: tSheet('activePart'),
              loadingScore: tSheet('loadingScore'),
              prevPageAria: tSheet('prevPageAria'),
              nextPageAria: tSheet('nextPageAria'),
              pageShort: tSheet('pageShort'),
              showingSvg: tSheet('showingSvg'),
              measureWord: tSheet('measureWord'),
              measurePrefix: tSheet('measurePrefix'),
              pageWord: locale === 'en' ? 'Page' : 'Página',
              requiresMusicXml:
                locale === 'en'
                  ? 'Requires a MusicXML (.musicxml / .mxl) file'
                  : 'Requiere un archivo MusicXML (.musicxml / .mxl)',
            }}
            highlightLabel={
              activeSystem
                ? t('highlightMeasure', {
                  instrument: getInstrumentOptionLabel(selectedInstrument),
                  measure: currentMeasure,
                })
                : undefined
            }
          />

          {/* Measure Progress Footer Badge — oculto durante Play */}
          {!isPlayingFocusMode && (
            <div className="absolute bottom-3 right-3 sm:bottom-4 sm:right-6 z-10 bg-slate-950/80 backdrop-blur-md px-3 sm:px-4 py-1.5 sm:py-2 rounded-xl border border-slate-800 flex items-center gap-2 sm:gap-3 shadow-xl">
              <span className="text-[10px] sm:text-xs text-slate-400 uppercase tracking-wider font-semibold">
                {t('measureLabel')}
              </span>
              <span className="font-mono text-lg sm:text-xl font-bold text-amber-400">
                {currentMeasure}
                {totalMeasures ? (
                  <span className="text-xs font-normal text-slate-500"> / {totalMeasures}</span>
                ) : null}
              </span>
            </div>
          )}
        </div>

        {/* Botón flotante único de Pausa durante el modo reproducción maximizado */}
        {isPlayingFocusMode && isDirector && (
          <button
            type="button"
            onClick={handlePause}
            aria-label={t('pauseAria')}
            title={t('pauseAria')}
            className="fixed bottom-5 right-5 z-40 w-14 h-14 rounded-full bg-amber-500/95 hover:bg-amber-400 active:scale-95 text-slate-950 flex items-center justify-center shadow-2xl shadow-amber-500/35 ring-2 ring-amber-300/60 backdrop-blur-md transition-all cursor-pointer touch-manipulation"
          >
            <Pause className="w-7 h-7 fill-current" />
          </button>
        )}
      </div>

      {/* Bottom Control Toolbar — oculto durante la reproducción */}
      {!isPlayingFocusMode && (
        <footer className="min-h-16 sm:min-h-20 shrink-0 border-t border-slate-800 bg-slate-900/95 backdrop-blur-md px-3 sm:px-6 py-2 flex flex-wrap items-center justify-between gap-2 sm:gap-3 z-20">
          {/* Sync Mode Toggle for Director */}
          <div className="flex items-center gap-2">
            {isDirector ? (
              <div className="flex items-center gap-1 bg-slate-950 p-1 rounded-xl border border-slate-800 text-xs">
                <button
                  type="button"
                  onClick={() => setSyncMode('metronome')}
                  className={`min-h-10 px-2.5 py-1 rounded-lg transition-colors flex items-center gap-1 font-semibold cursor-pointer touch-manipulation ${syncMode === 'metronome'
                    ? 'bg-amber-500 text-slate-950 font-bold'
                    : 'text-slate-400 hover:text-slate-200'
                    }`}
                >
                  <Timer className="w-3.5 h-3.5" />
                  <span className="hidden sm:inline">{t('metronomeMode')}</span>
                </button>
                <button
                  type="button"
                  onClick={() => {
                    setSyncMode('manual')
                    if (status === 'playing' && !isHoldingFermata) handlePause()
                  }}
                  className={`min-h-10 px-2.5 py-1 rounded-lg transition-colors flex items-center gap-1 font-semibold cursor-pointer touch-manipulation ${syncMode === 'manual'
                    ? 'bg-amber-500 text-slate-950 font-bold'
                    : 'text-slate-400 hover:text-slate-200'
                    }`}
                >
                  <HandMetal className="w-3.5 h-3.5" />
                  <span className="hidden sm:inline">{t('manualMode')}</span>
                </button>
              </div>
            ) : (
              <div className="flex items-center gap-2 text-slate-400 text-xs">
                <Users className="w-4 h-4 text-amber-400" />
                <span>{t('inRoomCount', { count: connectedUsers.length })}</span>
              </div>
            )}
          </div>

          {/* Playback Controls (Metronome vs Manual Mode) */}
          {syncMode === 'manual' && isDirector ? (
            <div className="flex flex-wrap items-center gap-2 sm:gap-2.5">
              {/* Selector de unidad de paso para pedales Bluetooth (Compás vs Sistema) */}
              <div
                role="group"
                aria-label={t('pedalStepGroupAria')}
                className="flex items-center gap-0.5 bg-slate-950 p-1 rounded-xl border border-slate-800 text-xs"
              >
                <Footprints className="w-3.5 h-3.5 text-amber-400 mx-1.5 shrink-0" aria-hidden="true" />
                <button
                  type="button"
                  onClick={() => setManualStepMode('measure')}
                  aria-pressed={manualStepMode === 'measure'}
                  className={`min-h-9 px-2.5 rounded-lg font-semibold transition-colors cursor-pointer touch-manipulation ${manualStepMode === 'measure'
                    ? 'bg-amber-500 text-slate-950 font-bold'
                    : 'text-slate-400 hover:text-slate-200'
                    }`}
                >
                  {t('pedalStepMeasure')}
                </button>
                <button
                  type="button"
                  onClick={() => setManualStepMode('system')}
                  aria-pressed={manualStepMode === 'system'}
                  className={`min-h-9 px-2.5 rounded-lg font-semibold transition-colors cursor-pointer touch-manipulation ${manualStepMode === 'system'
                    ? 'bg-amber-500 text-slate-950 font-bold'
                    : 'text-slate-400 hover:text-slate-200'
                    }`}
                >
                  {t('pedalStepSystem')}
                </button>
              </div>

              <button
                type="button"
                onClick={() => handleManualStep(-1)}
                aria-label={
                  manualStepMode === 'system' ? t('prevSystemAria') : t('prevMeasureAria')
                }
                className="min-h-12 px-3 rounded-xl bg-slate-800 hover:bg-slate-700 text-slate-200 font-semibold text-xs border border-slate-700 transition-colors flex items-center gap-1 cursor-pointer touch-manipulation"
              >
                <ChevronLeft className="w-4 h-4" />
                <span>
                  {manualStepMode === 'system' ? t('prevSystemBtn') : t('prevMeasureBtn')}
                </span>
              </button>

              <div className="min-h-12 px-3 py-1 bg-amber-500/20 border border-amber-500/40 rounded-xl text-center flex flex-col justify-center">
                <span className="text-[10px] text-amber-300 block uppercase font-mono">
                  {t('manualModeBadge')}
                </span>
                <span className="text-sm font-bold text-amber-400 font-mono">
                  {t('currentMeasureBadge', { measure: currentMeasure })}
                </span>
              </div>

              <button
                type="button"
                onClick={() => handleManualStep(1)}
                aria-label={
                  manualStepMode === 'system' ? t('nextSystemAria') : t('nextMeasureAria')
                }
                className="min-h-12 px-4 rounded-xl bg-amber-500 hover:bg-amber-400 text-slate-950 font-bold text-xs shadow-lg shadow-amber-500/25 transition-all flex items-center gap-1 cursor-pointer touch-manipulation"
              >
                <span>
                  {manualStepMode === 'system' ? t('nextSystemBtn') : t('nextMeasureBtn')}
                </span>
                <ChevronLeft className="w-4 h-4 rotate-180" />
              </button>

              {/* Botón Calderón / Hold en modo manual */}
              <button
                type="button"
                onClick={handleToggleFermata}
                aria-pressed={isHoldingFermata}
                aria-label={
                  isHoldingFermata ? t('fermataReleaseAria') : t('fermataHoldAria')
                }
                title={t('fermataTooltip')}
                className={`min-h-12 px-3 rounded-xl border text-xs font-bold flex items-center gap-1.5 transition-all cursor-pointer touch-manipulation ${isHoldingFermata
                  ? 'bg-amber-500 text-slate-950 border-amber-300 ring-2 ring-amber-300/60 shadow-lg shadow-amber-500/30'
                  : 'bg-slate-800 hover:bg-slate-700 text-amber-300 border-slate-700 hover:border-amber-500/50'
                  }`}
              >
                <span className="text-base leading-none" aria-hidden="true">
                  𝄐
                </span>
                <span className="hidden lg:inline">
                  {isHoldingFermata ? t('fermataResumeBtn') : t('fermataHoldBtn')}
                </span>
                <kbd
                  className={`hidden xl:inline-block px-1 py-0.2 rounded text-[10px] font-mono border ${isHoldingFermata
                    ? 'bg-slate-950/20 border-slate-950/30 text-slate-950'
                    : 'bg-slate-950/80 border-slate-700 text-slate-400'
                    }`}
                >
                  H
                </kbd>
              </button>
            </div>
          ) : (
            <div className="flex items-center gap-2 sm:gap-3">
              <button
                type="button"
                onClick={() => handleSeek((measureFromAnchor() ?? currentMeasure) - 4)}
                disabled={!isDirector}
                aria-label={t('rewind4Aria')}
                className="min-h-12 min-w-12 rounded-xl text-slate-400 hover:text-slate-100 hover:bg-slate-800 transition-colors flex items-center justify-center disabled:opacity-40 disabled:cursor-not-allowed cursor-pointer touch-manipulation"
              >
                <Rewind className="w-5 h-5" />
              </button>

              {status === 'playing' && !isHoldingFermata ? (
                <button
                  type="button"
                  onClick={handlePause}
                  disabled={!isDirector}
                  aria-label={t('pauseAria')}
                  className="w-12 h-12 rounded-full bg-amber-500 text-slate-950 flex items-center justify-center shadow-lg shadow-amber-500/25 hover:bg-amber-400 transition-all disabled:opacity-50 cursor-pointer touch-manipulation"
                >
                  <Pause className="w-6 h-6 fill-current" />
                </button>
              ) : (
                <button
                  type="button"
                  onClick={handlePlay}
                  disabled={!isDirector}
                  aria-label={t('playAria')}
                  className="w-12 h-12 rounded-full bg-amber-500 text-slate-950 flex items-center justify-center shadow-lg shadow-amber-500/25 hover:bg-amber-400 transition-all disabled:opacity-50 cursor-pointer touch-manipulation"
                >
                  <Play className="w-6 h-6 fill-current ml-0.5" />
                </button>
              )}

              {/* Toggle Conteo Inicial (Count-in de 1 compás antes de arrancar) */}
              {isDirector && (
                <button
                  type="button"
                  onClick={() => setCountInEnabled((v) => !v)}
                  aria-pressed={countInEnabled}
                  title={t('countInTooltip')}
                  className={`min-h-12 px-3 rounded-xl border text-xs font-bold flex items-center gap-1.5 transition-all cursor-pointer touch-manipulation ${countInEnabled
                    ? 'bg-amber-500/20 text-amber-300 border-amber-400/60'
                    : 'bg-slate-800/90 hover:bg-slate-700 text-slate-400 hover:text-slate-200 border-slate-700'
                    }`}
                >
                  <span className="font-mono text-[11px]">1·2·3·4</span>
                  <span className="hidden lg:inline">{t('countInBtn')}</span>
                </button>
              )}

              {/* Botón Calderón / Hold táctil (>= 48px) con atajo H para el Director */}
              {isDirector && (
                <button
                  type="button"
                  onClick={handleToggleFermata}
                  aria-pressed={isHoldingFermata}
                  aria-label={
                    isHoldingFermata ? t('fermataReleaseAria') : t('fermataHoldAria')
                  }
                  title={t('fermataTooltip')}
                  className={`min-h-12 px-3.5 rounded-xl border text-xs font-bold flex items-center gap-1.5 transition-all cursor-pointer touch-manipulation active:scale-95 ${isHoldingFermata
                    ? 'bg-amber-500 text-slate-950 border-amber-300 ring-2 ring-amber-300/60 shadow-lg shadow-amber-500/35'
                    : 'bg-slate-800/90 hover:bg-slate-700 text-amber-300 border-slate-700 hover:border-amber-500/50'
                    }`}
                >
                  <span className="text-base leading-none" aria-hidden="true">
                    𝄐
                  </span>
                  <span>
                    {isHoldingFermata ? t('fermataResumeBtn') : t('fermataHoldBtn')}
                  </span>
                  <kbd
                    className={`hidden md:inline-block px-1 py-0.2 rounded text-[10px] font-mono border ${isHoldingFermata
                      ? 'bg-slate-950/20 border-slate-950/30 text-slate-950'
                      : 'bg-slate-950/80 border-slate-700 text-slate-400'
                      }`}
                  >
                    H
                  </kbd>
                </button>
              )}

              <button
                type="button"
                onClick={handleStop}
                disabled={!isDirector}
                aria-label={t('stopAria')}
                className="min-h-12 min-w-12 rounded-xl text-slate-400 hover:text-red-400 hover:bg-slate-800 transition-colors flex items-center justify-center disabled:opacity-40 disabled:cursor-not-allowed cursor-pointer touch-manipulation"
              >
                <Square className="w-5 h-5" />
              </button>

              <button
                type="button"
                onClick={() => handleSeek((measureFromAnchor() ?? currentMeasure) + 4)}
                disabled={!isDirector}
                aria-label={t('forward4Aria')}
                className="min-h-12 min-w-12 rounded-xl text-slate-400 hover:text-slate-100 hover:bg-slate-800 transition-colors flex items-center justify-center disabled:opacity-40 disabled:cursor-not-allowed cursor-pointer touch-manipulation"
              >
                <FastForward className="w-5 h-5" />
              </button>
            </div>
          )}

          {/* Live Tempo Controls + Director Tap Tempo */}
          <div className="flex items-center gap-2">
            {isDirector && (
              <DirectorTapTempo
                locale={locale}
                currentBpm={tempoBpm}
                disabled={!isDirector}
                enableShortcut={!showInviteModal && !showStandManager}
                onTempoDetected={handleTempoChange}
              />
            )}
            <span className="hidden xl:inline text-xs font-semibold text-slate-400 uppercase tracking-wider">
              {t('tempoLabel')}
            </span>
            <div className="flex items-center gap-1 bg-slate-950 border border-slate-800 rounded-xl p-1 min-h-12">
              <button
                type="button"
                onClick={() => handleTempoChange(Math.max(30, tempoBpm - 5))}
                disabled={!isDirector}
                aria-label={t('decreaseTempoAria')}
                className="w-9 h-9 rounded-lg text-slate-400 hover:text-amber-400 hover:bg-slate-900 transition-colors font-bold disabled:opacity-50 cursor-pointer touch-manipulation"
              >
                -
              </button>
              <span className="w-10 sm:w-12 text-center font-mono text-xs sm:text-sm font-bold text-amber-400">
                {tempoBpm}
              </span>
              <button
                type="button"
                onClick={() => handleTempoChange(Math.min(260, tempoBpm + 5))}
                disabled={!isDirector}
                aria-label={t('increaseTempoAria')}
                className="w-9 h-9 rounded-lg text-slate-400 hover:text-amber-400 hover:bg-slate-900 transition-colors font-bold disabled:opacity-50 cursor-pointer touch-manipulation"
              >
                +
              </button>
            </div>
            <span className="text-[10px] sm:text-xs text-slate-500">BPM</span>
          </div>
        </footer>
      )}

      {/* Room Invite QR Modal */}
      <RoomInviteQrModal
        open={showInviteModal}
        onClose={() => setShowInviteModal(false)}
        roomCode={code}
        locale={locale}
        connectedCount={connectedUsers.length}
        workTitle={sessionInfo?.title}
      />

      {/* Stand Manager Modal (Punto 7) */}
      {showStandManager && (
        <div className="fixed inset-0 z-50 bg-slate-950/80 backdrop-blur-sm flex items-center justify-center p-4">
          <div className="bg-slate-900 border border-slate-800 rounded-2xl max-w-lg w-full max-h-[85vh] flex flex-col shadow-2xl overflow-hidden animate-in fade-in zoom-in-95 duration-150">
            {/* Modal Header */}
            <div className="p-5 border-b border-slate-800 flex items-center justify-between">
              <div>
                <h3 className="font-bold text-slate-100 text-lg flex items-center gap-2">
                  <Users className="w-5 h-5 text-amber-400" />
                  {t('standManagerTitle')}
                </h3>
                <p className="text-xs text-slate-400 mt-1">
                  {t('standManagerDesc')}
                </p>
              </div>
              <button
                type="button"
                onClick={() => setShowStandManager(false)}
                className="p-2 rounded-xl text-slate-400 hover:text-slate-100 hover:bg-slate-800 transition-colors"
              >
                <X className="w-5 h-5" />
              </button>
            </div>

            {/* Musicians List */}
            <div className="p-5 flex-1 overflow-y-auto space-y-3">
              {connectedUsers.length === 0 ? (
                <p className="text-center text-xs text-slate-500 py-8">
                  {t('waitingMusicians')}
                </p>
              ) : (
                connectedUsers.map((u, idx) => {
                  const targetInst = targetInstrumentForUser[u.userId || String(idx)] || u.instrument
                  return (
                    <div
                      key={u.userId || idx}
                      className="p-3 rounded-xl bg-slate-950/60 border border-slate-800 flex items-center justify-between gap-3"
                    >
                      <div className="min-w-0 flex-1">
                        <div className="flex items-center gap-2">
                          <span className="font-mono text-xs text-slate-200 font-semibold truncate">
                            {u.user === 'director' ? t('conductorLabel') : t('musicianShort', { id: (u.userId || '').slice(0, 8) })}
                          </span>
                          <span
                            className={`px-2 py-0.5 rounded-full text-[10px] font-bold ${u.user === 'director'
                              ? 'bg-amber-500/20 text-amber-400 border border-amber-500/30'
                              : 'bg-slate-800 text-slate-400'
                              }`}
                          >
                            {u.user === 'director' ? t('roleDirector') : t('roleMusician')}
                          </span>
                        </div>
                        <p className="text-[11px] text-slate-400 mt-0.5">
                          {t('currentStand')} <strong className="text-slate-200">{u.instrument}</strong>
                        </p>
                      </div>

                      {/* Reassign select & button */}
                      <div className="flex items-center gap-2 shrink-0">
                        <select
                          value={targetInst}
                          onChange={(e) =>
                            setTargetInstrumentForUser((prev) => ({
                              ...prev,
                              [u.userId || String(idx)]: e.target.value,
                            }))
                          }
                          className="h-8 px-2 rounded-lg bg-slate-800 border border-slate-700 text-xs text-slate-200 focus:outline-none"
                        >
                          {availableInstruments.map((inst) => (
                            <option key={inst} value={inst}>
                              {getInstrumentOptionLabel(inst)}
                            </option>
                          ))}
                        </select>
                        <button
                          type="button"
                          onClick={() => handleAssignStand(u, targetInst)}
                          disabled={isReassigning || targetInst === u.instrument}
                          className="h-8 px-2.5 rounded-lg bg-amber-500 hover:bg-amber-400 disabled:opacity-40 disabled:cursor-not-allowed text-slate-950 font-bold text-xs transition-colors flex items-center gap-1 shadow"
                        >
                          <Check className="w-3.5 h-3.5" />
                          <span>{t('assignBtn')}</span>
                        </button>
                      </div>
                    </div>
                  )
                })
              )}
            </div>

            {/* Modal Footer */}
            <div className="p-4 border-t border-slate-800 bg-slate-950/50 flex flex-wrap items-center justify-between gap-2">
              {baseInstruments.length > 1 && (
                <div className="flex flex-wrap items-center gap-1.5">
                  <button
                    type="button"
                    onClick={() => void handleBroadcastEnsembleDisplayMode('full_score')}
                    className="px-3 py-2 rounded-xl bg-amber-500/15 hover:bg-amber-500/25 border border-amber-500/40 text-amber-300 font-semibold text-xs transition-colors cursor-pointer"
                  >
                    {t('ensembleAllFullScoreBtn')}
                  </button>
                  <button
                    type="button"
                    onClick={() => void handleBroadcastEnsembleDisplayMode('part')}
                    className="px-3 py-2 rounded-xl bg-slate-800 hover:bg-slate-700 border border-slate-700 text-slate-200 font-semibold text-xs transition-colors cursor-pointer"
                  >
                    {t('ensembleAllPartBtn')}
                  </button>
                </div>
              )}
              <button
                type="button"
                onClick={() => setShowStandManager(false)}
                className="px-4 py-2 rounded-xl bg-slate-800 hover:bg-slate-700 text-slate-200 font-semibold text-xs transition-colors ml-auto"
              >
                {t('closeBtn')}
              </button>
            </div>
          </div>
        </div>
      )}
    </main>
  )
}

function SessionLoading() {
  const t = useTranslations('sessionPage')
  return (
    <main className="h-dvh bg-slate-950 flex flex-col items-center justify-center gap-4 text-slate-300">
      <Loader2 className="w-8 h-8 text-amber-400 animate-spin" />
      <p className="text-sm">{t('loadingRoom')}</p>
    </main>
  )
}

export default function SessionPage(props: {
  params?: Promise<{ locale: string; code: string }>
}) {
  return (
    <React.Suspense fallback={<SessionLoading />}>
      <SessionContent {...props} />
    </React.Suspense>
  )
}
