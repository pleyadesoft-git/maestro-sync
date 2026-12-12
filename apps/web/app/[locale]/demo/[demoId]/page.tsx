'use client'

import React, { Suspense, useCallback, useEffect, useId, useMemo, useRef, useState, useSyncExternalStore } from 'react'
import Link from 'next/link'
import { useRouter, useSearchParams } from 'next/navigation'
import {
  Button,
  HighlightOverlay,
  MusicScoreSheet,
  QrCode,
  type ScoreSystemData,
} from '@music-flow/ui'
import { createBrowserClient } from '@music-flow/supabase'
import LanguageSwitcher from '../../../components/LanguageSwitcher'
import {
  Play,
  Pause,
  Square,
  SkipBack,
  ChevronLeft,
  ChevronRight,
  QrCode as QrCodeIcon,
  Copy,
  Check,
  ExternalLink,
  Users,
  Radio,
  Sparkles,
  Music,
  Layers,
  X,
  ArrowRight,
  Sliders,
  Loader2,
  PanelRightOpen,
  PanelRightClose,
  Timer,
  Home,
} from 'lucide-react'

type DemoPlaybackStatus = 'waiting' | 'playing' | 'paused' | 'stopped' | 'ended'

type DemoPlaybackPayload = {
  status: DemoPlaybackStatus
  tempoBpm: number
  currentMeasure: number
  playbackStartedAt: string | null
  serverTime: string
  demoStartedAt?: string | null
}

type DemoPresenceUser = {
  clientId: string
  role: 'director' | 'performer'
  instrument: string
  joinedAt: string
}

type PlaybackAnchor = {
  atMs: number
  measure: number
  tempo: number
}

type DemoInstrumentId = 'violin_1' | 'violin_2' | 'viola' | 'cello'

const DEMO_TOTAL_MEASURES = 16
const DEMO_BEATS_PER_MEASURE = 2 // 2/4
const DEMO_DEFAULT_TEMPO = 108
const DEMO_MIN_TEMPO = 60
const DEMO_MAX_TEMPO = 180
const DEMO_DURATION_MS = 60_000 // 1 minuto desde el primer Play del Director
const DEMO_HOME_REDIRECT_SEC = 15 // Segundos antes de regresar automáticamente a Home

function formatCountdown(totalSeconds: number): string {
  const clamped = Math.max(0, Math.floor(totalSeconds))
  const mins = Math.floor(clamped / 60)
  const secs = clamped % 60
  return `${mins}:${secs.toString().padStart(2, '0')}`
}

const DEMO_INSTRUMENTS: ReadonlyArray<{
  id: DemoInstrumentId
  xmlName: string
  labelEs: string
  labelEn: string
  shortEs: string
  shortEn: string
  clefSymbol: string
}> = [
  {
    id: 'violin_1',
    xmlName: 'Violín I',
    labelEs: 'Violín I',
    labelEn: 'Violin I',
    shortEs: 'Vln. I',
    shortEn: 'Vln. I',
    clefSymbol: '𝄞',
  },
  {
    id: 'violin_2',
    xmlName: 'Violín II',
    labelEs: 'Violín II',
    labelEn: 'Violin II',
    shortEs: 'Vln. II',
    shortEn: 'Vln. II',
    clefSymbol: '𝄞',
  },
  {
    id: 'viola',
    xmlName: 'Viola',
    labelEs: 'Viola',
    labelEn: 'Viola',
    shortEs: 'Vla.',
    shortEn: 'Vla.',
    clefSymbol: '𝄡',
  },
  {
    id: 'cello',
    xmlName: 'Violonchelo',
    labelEs: 'Violonchelo',
    labelEn: 'Cello',
    shortEs: 'Vc.',
    shortEn: 'Vc.',
    clefSymbol: '𝄢',
  },
]

// ---------------------------------------------------------------------------
// Valid 16-measure MusicXML 3.1 (Beethoven Symphony No. 5, Op. 67 - I. Allegro con brio)
// 4 string parts (Violín I, Violín II, Viola, Violonchelo), 2/4, C minor, 108 BPM
// Every measure sums to exactly 4 divisions (divisions=2 -> 4 eighth notes = 2/4).
// ---------------------------------------------------------------------------
function xmlNote(
  step: string,
  octave: number,
  duration: number,
  type: 'eighth' | 'quarter' | 'half',
  opts?: { alter?: number; beam?: 'begin' | 'continue' | 'end'; fermata?: boolean }
): string {
  const alterXml = opts?.alter ? `        <alter>${opts.alter}</alter>\n` : ''
  const beamXml = opts?.beam ? `      <beam number="1">${opts.beam}</beam>\n` : ''
  const fermataXml = opts?.fermata
    ? '      <notations><fermata type="upright"/></notations>\n'
    : ''
  return (
    '      <note>\n' +
    '        <pitch>\n' +
    `          <step>${step}</step>\n` +
    alterXml +
    `          <octave>${octave}</octave>\n` +
    '        </pitch>\n' +
    `        <duration>${duration}</duration>\n` +
    '        <voice>1</voice>\n' +
    `        <type>${type}</type>\n` +
    beamXml +
    fermataXml +
    '      </note>\n'
  )
}

function xmlRest(duration: number, type: 'eighth' | 'quarter' | 'half'): string {
  return (
    '      <note>\n' +
    '        <rest/>\n' +
    `        <duration>${duration}</duration>\n` +
    '        <voice>1</voice>\n' +
    `        <type>${type}</type>\n` +
    '      </note>\n'
  )
}

function motifMeasure(step: string, octave: number, alter?: number): string {
  return (
    xmlRest(1, 'eighth') +
    xmlNote(step, octave, 1, 'eighth', { alter, beam: 'begin' }) +
    xmlNote(step, octave, 1, 'eighth', { alter, beam: 'continue' }) +
    xmlNote(step, octave, 1, 'eighth', { alter, beam: 'end' })
  )
}

function holdMeasure(step: string, octave: number, alter?: number, fermata?: boolean): string {
  return xmlNote(step, octave, 4, 'half', { alter, fermata })
}

function twoQuarterMeasure(
  n1: [string, number, number?],
  n2: [string, number, number?]
): string {
  return (
    xmlNote(n1[0], n1[1], 2, 'quarter', { alter: n1[2] }) +
    xmlNote(n2[0], n2[1], 2, 'quarter', { alter: n2[2] })
  )
}

function restMeasure(): string {
  return xmlRest(4, 'half')
}

function buildDemoBeethoven5MusicXml(): string {
  const partMeasures: Record<DemoInstrumentId, string[]> = {
    violin_1: [
      motifMeasure('G', 4),
      holdMeasure('E', 4, -1, true),
      motifMeasure('F', 4),
      holdMeasure('D', 4, undefined, true),
      restMeasure(),
      restMeasure(),
      motifMeasure('E', 5, -1),
      holdMeasure('C', 5),
      motifMeasure('G', 5),
      twoQuarterMeasure(['E', 5, -1], ['C', 5]),
      motifMeasure('A', 5, -1),
      twoQuarterMeasure(['F', 5], ['D', 5]),
      motifMeasure('G', 5),
      holdMeasure('E', 5, -1),
      motifMeasure('F', 5),
      holdMeasure('D', 5, undefined, true),
    ],
    violin_2: [
      motifMeasure('G', 4),
      holdMeasure('E', 4, -1, true),
      motifMeasure('F', 4),
      holdMeasure('D', 4, undefined, true),
      motifMeasure('G', 4),
      holdMeasure('E', 4, -1),
      twoQuarterMeasure(['E', 4, -1], ['C', 4]),
      motifMeasure('G', 4),
      holdMeasure('E', 4, -1),
      motifMeasure('A', 4, -1),
      twoQuarterMeasure(['F', 4], ['D', 4]),
      motifMeasure('G', 4),
      twoQuarterMeasure(['E', 4, -1], ['G', 4]),
      holdMeasure('C', 5),
      motifMeasure('D', 5),
      holdMeasure('B', 4, undefined, true),
    ],
    viola: [
      motifMeasure('G', 3),
      holdMeasure('E', 3, -1, true),
      motifMeasure('F', 3),
      holdMeasure('D', 3, undefined, true),
      restMeasure(),
      motifMeasure('G', 3),
      holdMeasure('E', 3, -1),
      twoQuarterMeasure(['C', 4], ['G', 3]),
      motifMeasure('B', 3, -1),
      holdMeasure('G', 3),
      motifMeasure('F', 3),
      holdMeasure('A', 3, -1),
      twoQuarterMeasure(['G', 3], ['C', 4]),
      holdMeasure('G', 3),
      motifMeasure('A', 3, -1),
      holdMeasure('G', 3, undefined, true),
    ],
    cello: [
      motifMeasure('G', 2),
      holdMeasure('E', 2, -1, true),
      motifMeasure('F', 2),
      holdMeasure('D', 2, undefined, true),
      restMeasure(),
      restMeasure(),
      restMeasure(),
      motifMeasure('C', 3),
      holdMeasure('G', 2),
      twoQuarterMeasure(['C', 3], ['E', 3, -1]),
      holdMeasure('F', 2),
      twoQuarterMeasure(['D', 2], ['G', 2]),
      motifMeasure('C', 3),
      holdMeasure('C', 2),
      motifMeasure('F', 2),
      holdMeasure('G', 2, undefined, true),
    ],
  }

  const partsMeta: Array<{
    id: DemoInstrumentId
    partId: string
    name: string
    abbr: string
    clefSign: 'G' | 'C' | 'F'
    clefLine: number
  }> = [
    { id: 'violin_1', partId: 'P1', name: 'Violín I', abbr: 'Vln. I', clefSign: 'G', clefLine: 2 },
    { id: 'violin_2', partId: 'P2', name: 'Violín II', abbr: 'Vln. II', clefSign: 'G', clefLine: 2 },
    { id: 'viola', partId: 'P3', name: 'Viola', abbr: 'Vla.', clefSign: 'C', clefLine: 3 },
    { id: 'cello', partId: 'P4', name: 'Violonchelo', abbr: 'Vc.', clefSign: 'F', clefLine: 4 },
  ]

  let xml = '<?xml version="1.0" encoding="UTF-8"?>\n'
  xml +=
    '<!DOCTYPE score-partwise PUBLIC "-//Recordare//DTD MusicXML 3.1 Partwise//EN" "http://www.musicxml.org/dtds/partwise.dtd">\n'
  xml += '<score-partwise version="3.1">\n'
  xml += '  <work><work-title>Sinfonía No. 5 en Do menor</work-title></work>\n'
  xml += '  <identification>\n'
  xml += '    <creator type="composer">Ludwig van Beethoven, Op. 67</creator>\n'
  xml += '  </identification>\n'
  xml += '  <part-list>\n'

  for (const p of partsMeta) {
    xml += `    <score-part id="${p.partId}">\n`
    xml += `      <part-name>${p.name}</part-name>\n`
    xml += `      <part-abbreviation>${p.abbr}</part-abbreviation>\n`
    xml += `      <score-instrument id="${p.partId}-I1"><instrument-name>${p.name}</instrument-name></score-instrument>\n`
    xml += '    </score-part>\n'
  }
  xml += '  </part-list>\n'

  for (const p of partsMeta) {
    xml += `  <part id="${p.partId}">\n`
    const measures = partMeasures[p.id]
    measures.forEach((body, idx) => {
      const mNum = idx + 1
      xml += `    <measure number="${mNum}">\n`
      if (mNum === 1) {
        xml += '      <attributes>\n'
        xml += '        <divisions>2</divisions>\n'
        xml += '        <key><fifths>-3</fifths><mode>minor</mode></key>\n'
        xml += '        <time><beats>2</beats><beat-type>4</beat-type></time>\n'
        xml += `        <clef><sign>${p.clefSign}</sign><line>${p.clefLine}</line></clef>\n`
        xml += '      </attributes>\n'
        if (p.partId === 'P1') {
          xml += '      <direction placement="above">\n'
          xml +=
            '        <direction-type><metronome><beat-unit>quarter</beat-unit><per-minute>108</per-minute></metronome></direction-type>\n'
          xml += '        <sound tempo="108"/>\n'
          xml += '      </direction>\n'
        }
        xml += '      <direction placement="below"><direction-type><dynamics><ff/></dynamics></direction-type></direction>\n'
      } else if (mNum === 5 || mNum === 9 || mNum === 13) {
        xml += '      <print new-system="yes"/>\n'
      }
      xml += body
      xml += '    </measure>\n'
    })
    xml += '  </part>\n'
  }

  xml += '</score-partwise>\n'
  return xml
}

const DEMO_BEETHOVEN_MUSICXML = buildDemoBeethoven5MusicXml()

// Normalized 0..1 systems for Staff Highlight view (4 systems x 4 instruments = 16 measures)
const DEMO_SYSTEM_BANDS = [
  { systemIndex: 0, measureStart: 1, measureCount: 4, rehearsalMark: 'A' },
  { systemIndex: 1, measureStart: 5, measureCount: 4, rehearsalMark: 'B' },
  { systemIndex: 2, measureStart: 9, measureCount: 4, rehearsalMark: 'C' },
  { systemIndex: 3, measureStart: 13, measureCount: 4, rehearsalMark: 'D' },
] as const

const DEMO_SCORE_SYSTEMS: ScoreSystemData[] = DEMO_SYSTEM_BANDS.flatMap((band) => {
  const sysTop = band.systemIndex * 0.25
  return DEMO_INSTRUMENTS.map((inst, instIdx) => ({
    id: `demo-sys-${band.systemIndex + 1}-${inst.id}`,
    pageNumber: 1,
    measureStart: band.measureStart,
    measureCount: band.measureCount,
    bboxX: 0.02,
    bboxY: Number((sysTop + 0.048 + instIdx * 0.049).toFixed(4)),
    bboxW: 0.96,
    bboxH: 0.045,
    instrument: inst.xmlName,
  }))
})

const emptySubscribe = () => () => {}
const getOriginSnapshot = () => window.location.origin
const getEmptySnapshot = () => ''

function createClientId(): string {
  if (typeof window !== 'undefined' && window.crypto?.randomUUID) {
    return window.crypto.randomUUID()
  }
  return `demo-client-${Math.random().toString(36).slice(2, 10)}`
}

interface DemoRoomInnerProps {
  locale: string
  demoId: string
}

function DemoRoomInner({ locale, demoId }: DemoRoomInnerProps) {
  const isEn = locale === 'en'
  const router = useRouter()
  const searchParams = useSearchParams()
  const isPerformer = searchParams.get('role') === 'performer'
  const role: 'director' | 'performer' = isPerformer ? 'performer' : 'director'

  const roomId = useMemo(() => {
    const cleaned = decodeURIComponent(demoId || '')
      .toUpperCase()
      .replace(/[^A-Z0-9-]/g, '')
      .slice(0, 16)
    return cleaned || 'DEMO-LIVE'
  }, [demoId])

  const supabase = useMemo(() => {
    try {
      return createBrowserClient()
    } catch {
      return null
    }
  }, [])

  // Playback state (zero-drift anchored)
  const [status, setStatus] = useState<DemoPlaybackStatus>('waiting')
  const [tempoBpm, setTempoBpm] = useState<number>(DEMO_DEFAULT_TEMPO)
  const [currentMeasure, setCurrentMeasure] = useState<number>(1)

  // Instrument & view state
  // Performers isolate Violín I by default; Directors can view full score ('Todos') or any part
  const [selectedInstrument, setSelectedInstrument] = useState<string>(
    isPerformer ? 'Violín I' : 'Todos'
  )
  const [scoreView, setScoreView] = useState<'osmd' | 'systems'>('osmd')
  const [deviceLayout, setDeviceLayout] = useState<'mobile' | 'tablet' | 'desktop'>('tablet')

  // Realtime Presence & Connection
  const [connectionState, setConnectionState] = useState<'connecting' | 'live' | 'local'>(() =>
    supabase ? 'connecting' : 'local'
  )
  const [connectedUsers, setConnectedUsers] = useState<DemoPresenceUser[]>([])

  // QR Panel / Native Modal Dialog
  const origin = useSyncExternalStore(
    emptySubscribe,
    getOriginSnapshot,
    getEmptySnapshot
  )
  const [copied, setCopied] = useState(false)
  const [showDesktopQrPanel, setShowDesktopQrPanel] = useState(true)
  const demoRootRef = useRef<HTMLElement | null>(null)
  const qrDialogRef = useRef<HTMLDialogElement | null>(null)
  const qrDialogTitleId = useId()
  const expiredDialogRef = useRef<HTMLDialogElement | null>(null)
  const expiredDialogTitleId = useId()
  const systemRowRefs = useRef<Array<HTMLDivElement | null>>([])

  // 1-minute synchronized demo timer state (starts on Director's first Play)
  const [remainingDemoSec, setRemainingDemoSec] = useState<number | null>(null)
  const [demoExpired, setDemoExpired] = useState(false)
  const [redirectCountdownSec, setRedirectCountdownSec] = useState<number>(DEMO_HOME_REDIRECT_SEC)

  // Refs for rAF anti-drift loop and Realtime callbacks
  const clientIdRef = useRef<string>('')
  const channelRef = useRef<ReturnType<NonNullable<typeof supabase>['channel']> | null>(null)
  const anchorRef = useRef<PlaybackAnchor | null>(null)
  const rafRef = useRef<number | null>(null)
  const measureRef = useRef<number>(1)
  const statusRef = useRef<DemoPlaybackStatus>('waiting')
  const tempoRef = useRef<number>(DEMO_DEFAULT_TEMPO)
  const selectedInstRef = useRef<string>(selectedInstrument)
  const demoStartedAtRef = useRef<string | null>(null)
  const demoDeadlineMsRef = useRef<number | null>(null)
  const demoExpiredRef = useRef<boolean>(false)
  const navigatingAwayRef = useRef<boolean>(false)

  useEffect(() => {
    clientIdRef.current = createClientId()
  }, [])

  useEffect(() => {
    measureRef.current = currentMeasure
  }, [currentMeasure])

  useEffect(() => {
    statusRef.current = status
  }, [status])

  useEffect(() => {
    tempoRef.current = tempoBpm
  }, [tempoBpm])

  useEffect(() => {
    selectedInstRef.current = selectedInstrument
  }, [selectedInstrument])

  // Responsive layout detection for OSMD zoom
  useEffect(() => {
    const handleResize = () => {
      if (window.innerWidth < 640) setDeviceLayout('mobile')
      else if (window.innerWidth < 1024) setDeviceLayout('tablet')
      else setDeviceLayout('desktop')
    }
    handleResize()
    window.addEventListener('resize', handleResize)
    return () => window.removeEventListener('resize', handleResize)
  }, [])

  // Screen Wake Lock API so tablets/phones stay awake on stands
  useEffect(() => {
    let wakeLock: { release: () => Promise<void> } | null = null
    const requestLock = async () => {
      try {
        if ('wakeLock' in navigator) {
          wakeLock = await (navigator as unknown as {
            wakeLock: { request: (type: 'screen') => Promise<{ release: () => Promise<void> }> }
          }).wakeLock.request('screen')
        }
      } catch {
        // Unsupported or blocked by browser policy
      }
    }
    void requestLock()
    const onVisibility = () => {
      if (document.visibilityState === 'visible') void requestLock()
    }
    document.addEventListener('visibilitychange', onVisibility)
    return () => {
      document.removeEventListener('visibilitychange', onVisibility)
      if (wakeLock) void wakeLock.release().catch(() => {})
    }
  }, [])

  // Safari fallback for declarative <dialog closedby="any"> light-dismiss
  useEffect(() => {
    const dialog = qrDialogRef.current
    if (!dialog || typeof HTMLDialogElement === 'undefined') return
    if ('closedBy' in HTMLDialogElement.prototype) return

    let pressedOutside = false
    const isOutside = (e: PointerEvent) => {
      const r = dialog.getBoundingClientRect()
      return e.clientX < r.left || e.clientX > r.right || e.clientY < r.top || e.clientY > r.bottom
    }
    const onPointerDown = (e: PointerEvent) => {
      pressedOutside = isOutside(e)
    }
    const onPointerUp = (e: PointerEvent) => {
      if (pressedOutside && isOutside(e)) {
        dialog.close()
      }
      pressedOutside = false
    }

    dialog.addEventListener('pointerdown', onPointerDown)
    dialog.addEventListener('pointerup', onPointerUp)
    return () => {
      dialog.removeEventListener('pointerdown', onPointerDown)
      dialog.removeEventListener('pointerup', onPointerUp)
    }
  }, [])

  // Anti-drift measure computation from playback anchor
  const measureFromAnchor = useCallback((): number | null => {
    const anchor = anchorRef.current
    if (!anchor || anchor.tempo <= 0) return null
    const elapsedSec = Math.max(0, (Date.now() - anchor.atMs) / 1000)
    const secondsPerMeasure = (DEMO_BEATS_PER_MEASURE * 60) / anchor.tempo
    const measuresAdvanced = Math.floor(elapsedSec / secondsPerMeasure)
    return ((anchor.measure - 1 + measuresAdvanced) % DEMO_TOTAL_MEASURES) + 1
  }, [])

  // Finalizar la sesión demo (al cumplirse 1 minuto desde el primer Play)
  const triggerDemoExpired = useCallback(() => {
    if (demoExpiredRef.current) return
    demoExpiredRef.current = true
    setDemoExpired(true)
    setRemainingDemoSec(0)
    setRedirectCountdownSec(DEMO_HOME_REDIRECT_SEC)

    // Detener reproducción local y liberar ancla
    anchorRef.current = null
    statusRef.current = 'ended'
    setStatus('ended')

    if (qrDialogRef.current?.open) {
      qrDialogRef.current.close()
    }
    if (typeof document !== 'undefined' && document.fullscreenElement) {
      document.exitFullscreen().catch(() => {
        /* ignore */
      })
    }
  }, [])

  // Apply incoming or local playback state with clock-skew compensation via serverTime
  const applyPlayback = useCallback(
    (payload: DemoPlaybackPayload) => {
      if (demoExpiredRef.current) return

      // Sincronizar reloj de 1 minuto desde el primer Play del Director (compensando clock skew)
      if (payload.demoStartedAt) {
        demoStartedAtRef.current = payload.demoStartedAt
        const demoStartMs = Date.parse(payload.demoStartedAt)
        const serverMs = Date.parse(payload.serverTime)
        const elapsedDemoMs =
          !Number.isNaN(demoStartMs) && !Number.isNaN(serverMs)
            ? Math.max(0, serverMs - demoStartMs)
            : 0
        const remainingMs = Math.max(0, DEMO_DURATION_MS - elapsedDemoMs)
        demoDeadlineMsRef.current = Date.now() + remainingMs
        setRemainingDemoSec(Math.ceil(remainingMs / 1000))
        if (remainingMs <= 0) {
          triggerDemoExpired()
          return
        }
      }

      setStatus(payload.status)
      statusRef.current = payload.status
      setTempoBpm(payload.tempoBpm)
      tempoRef.current = payload.tempoBpm

      if (payload.status === 'playing' && payload.playbackStartedAt) {
        const startedMs = Date.parse(payload.playbackStartedAt)
        const serverMs = Date.parse(payload.serverTime)
        const alreadyElapsedMs =
          !Number.isNaN(startedMs) && !Number.isNaN(serverMs)
            ? Math.max(0, serverMs - startedMs)
            : 0

        const localAnchorMs = Date.now() - alreadyElapsedMs
        anchorRef.current = {
          atMs: localAnchorMs,
          measure: payload.currentMeasure,
          tempo: payload.tempoBpm,
        }

        const secondsPerMeasure = (DEMO_BEATS_PER_MEASURE * 60) / Math.max(1, payload.tempoBpm)
        const advanced = Math.floor(alreadyElapsedMs / 1000 / secondsPerMeasure)
        const liveMeasure = ((payload.currentMeasure - 1 + advanced) % DEMO_TOTAL_MEASURES) + 1
        measureRef.current = liveMeasure
        setCurrentMeasure(liveMeasure)
      } else {
        anchorRef.current = null
        measureRef.current = payload.currentMeasure
        setCurrentMeasure(payload.currentMeasure)
      }
    },
    [triggerDemoExpired]
  )

  // Broadcast helper (Director -> demo:{demoId})
  const broadcastPlayback = useCallback(
    async (next: DemoPlaybackPayload) => {
      applyPlayback(next)
      if (!channelRef.current) return
      try {
        await channelRef.current.send({
          type: 'broadcast',
          event: 'playback_sync',
          payload: next,
        })
      } catch {
        // Ignore transient network drops; local playback continues smoothly
      }
    },
    [applyPlayback]
  )

  // Snapshot current director state for late-joining QR performers
  const buildCurrentDirectorPayload = useCallback((): DemoPlaybackPayload => {
    const nowIso = new Date().toISOString()
    const liveMeasure = measureFromAnchor() ?? measureRef.current
    return {
      status: statusRef.current,
      tempoBpm: tempoRef.current,
      currentMeasure: liveMeasure,
      playbackStartedAt: statusRef.current === 'playing' ? nowIso : null,
      serverTime: nowIso,
      demoStartedAt: demoStartedAtRef.current,
    }
  }, [measureFromAnchor])

  // Ephemeral Supabase Realtime channel: demo:{roomId} (Broadcast + Presence ONLY, zero DB calls)
  useEffect(() => {
    if (!supabase) return

    const clientId = clientIdRef.current || createClientId()
    clientIdRef.current = clientId

    const channel = supabase.channel(`demo:${roomId}`, {
      config: {
        presence: { key: clientId },
        broadcast: { self: false },
      },
    })
    channelRef.current = channel

    channel
      .on('broadcast', { event: 'playback_sync' }, ({ payload }) => {
        if (!payload) return
        applyPlayback(payload as DemoPlaybackPayload)
      })
      .on('broadcast', { event: 'sync_request' }, () => {
        if (role !== 'director') return
        const snapshot = buildCurrentDirectorPayload()
        void channel.send({
          type: 'broadcast',
          event: 'playback_sync',
          payload: snapshot,
        })
      })
      .on('presence', { event: 'sync' }, () => {
        const state = channel.presenceState() as Record<string, DemoPresenceUser[]>
        const flat = Object.values(state).flat()
        setConnectedUsers(flat)
      })
      .on('presence', { event: 'join' }, () => {
        if (role !== 'director') return
        if (statusRef.current === 'playing' || measureRef.current > 1 || Boolean(demoStartedAtRef.current)) {
          const snapshot = buildCurrentDirectorPayload()
          void channel.send({
            type: 'broadcast',
            event: 'playback_sync',
            payload: snapshot,
          })
        }
      })
      .subscribe(async (subStatus) => {
        if (subStatus === 'SUBSCRIBED') {
          setConnectionState('live')
          await channel.track({
            clientId,
            role,
            instrument: selectedInstRef.current,
            joinedAt: new Date().toISOString(),
          } satisfies DemoPresenceUser)

          if (role === 'performer') {
            await channel.send({
              type: 'broadcast',
              event: 'sync_request',
              payload: { requesterId: clientId },
            })
          }
        } else if (subStatus === 'CHANNEL_ERROR' || subStatus === 'TIMED_OUT') {
          setConnectionState('local')
        }
      })

    return () => {
      channelRef.current = null
      void supabase.removeChannel(channel)
    }
  }, [supabase, roomId, role, applyPlayback, buildCurrentDirectorPayload])

  // Re-track Presence when user switches instrument (without re-subscribing channel)
  useEffect(() => {
    if (connectionState !== 'live' || !channelRef.current) return
    void channelRef.current.track({
      clientId: clientIdRef.current,
      role,
      instrument: selectedInstrument,
      joinedAt: new Date().toISOString(),
    } satisfies DemoPresenceUser)
  }, [selectedInstrument, connectionState, role])

  // requestAnimationFrame loop: derives active measure from anchor with zero drift
  useEffect(() => {
    const tick = () => {
      const computed = measureFromAnchor()
      if (computed !== null && computed !== measureRef.current) {
        measureRef.current = computed
        setCurrentMeasure(computed)
      }
      rafRef.current = requestAnimationFrame(tick)
    }

    rafRef.current = requestAnimationFrame(tick)
    return () => {
      if (rafRef.current !== null) cancelAnimationFrame(rafRef.current)
    }
  }, [measureFromAnchor])

  // Active system index (0..3) and auto-scroll in Staff Highlight view
  const activeSystemBandIndex = Math.min(
    DEMO_SYSTEM_BANDS.length - 1,
    Math.max(0, Math.floor((currentMeasure - 1) / 4))
  )

  useEffect(() => {
    if (scoreView !== 'systems') return
    const targetRow = systemRowRefs.current[activeSystemBandIndex]
    if (targetRow) {
      targetRow.scrollIntoView({ behavior: 'smooth', block: 'center' })
    }
  }, [activeSystemBandIndex, scoreView])

  const isPlayingFocusMode = status === 'playing'

  // Al salir del modo reproducción (Pausa / Stop / Fin), salir automáticamente de pantalla completa
  useEffect(() => {
    if (isPlayingFocusMode) return
    if (typeof document !== 'undefined' && document.fullscreenElement) {
      document.exitFullscreen().catch(() => {
        /* ignore */
      })
    }
  }, [isPlayingFocusMode])

  // Cuenta regresiva sincronizada de 1 minuto (corre continua desde el primer Play)
  useEffect(() => {
    if (remainingDemoSec === null || demoExpired) return

    const timerId = window.setInterval(() => {
      const deadline = demoDeadlineMsRef.current
      if (!deadline) return
      const msLeft = deadline - Date.now()
      if (msLeft <= 0) {
        window.clearInterval(timerId)
        triggerDemoExpired()
        return
      }
      const nextSec = Math.ceil(msLeft / 1000)
      setRemainingDemoSec((prev) => (prev === nextSec ? prev : nextSec))
    }, 250)

    return () => window.clearInterval(timerId)
  }, [remainingDemoSec !== null, demoExpired, triggerDemoExpired])

  // Abrir modal nativo de agradecimiento y cuenta regresiva automática hacia Home al terminar el minuto
  useEffect(() => {
    if (!demoExpired) return
    const dialog = expiredDialogRef.current
    if (dialog && !dialog.open) {
      try {
        dialog.showModal()
      } catch {
        /* ignore */
      }
    }

    const countdownId = window.setInterval(() => {
      setRedirectCountdownSec((prev) => {
        if (prev <= 1) {
          window.clearInterval(countdownId)
          if (!navigatingAwayRef.current) {
            navigatingAwayRef.current = true
            router.push(`/${locale}`)
          }
          return 0
        }
        return prev - 1
      })
    }, 1000)

    return () => window.clearInterval(countdownId)
  }, [demoExpired, locale, router])

  // Director playback actions
  const handlePlay = useCallback(() => {
    if (role !== 'director' || demoExpiredRef.current) return
    if (qrDialogRef.current?.open) {
      qrDialogRef.current.close()
    }
    // Maximizar ventana/viewport con Fullscreen API (si el navegador lo permite)
    try {
      const targetEl = demoRootRef.current || document.documentElement
      if (targetEl && !document.fullscreenElement && typeof targetEl.requestFullscreen === 'function') {
        void targetEl.requestFullscreen().catch(() => {
          /* fallback: la UI igualmente ocupa 100dvh x 100vw sin controles */
        })
      }
    } catch {
      /* ignore */
    }
    const nowIso = new Date().toISOString()
    if (!demoStartedAtRef.current) {
      demoStartedAtRef.current = nowIso
      demoDeadlineMsRef.current = Date.now() + DEMO_DURATION_MS
      setRemainingDemoSec(Math.ceil(DEMO_DURATION_MS / 1000))
    }
    const startMeasure =
      statusRef.current === 'stopped' || statusRef.current === 'ended'
        ? 1
        : (measureFromAnchor() ?? measureRef.current)
    void broadcastPlayback({
      status: 'playing',
      tempoBpm: tempoRef.current,
      currentMeasure: startMeasure,
      playbackStartedAt: nowIso,
      serverTime: nowIso,
      demoStartedAt: demoStartedAtRef.current,
    })
  }, [role, measureFromAnchor, broadcastPlayback])

  const handlePause = useCallback(() => {
    if (role !== 'director' || demoExpiredRef.current) return
    if (typeof document !== 'undefined' && document.fullscreenElement) {
      document.exitFullscreen().catch(() => {
        /* ignore */
      })
    }
    const nowIso = new Date().toISOString()
    void broadcastPlayback({
      status: 'paused',
      tempoBpm: tempoRef.current,
      currentMeasure: measureFromAnchor() ?? measureRef.current,
      playbackStartedAt: null,
      serverTime: nowIso,
      demoStartedAt: demoStartedAtRef.current,
    })
  }, [role, measureFromAnchor, broadcastPlayback])

  const handleStop = useCallback(() => {
    if (role !== 'director' || demoExpiredRef.current) return
    const nowIso = new Date().toISOString()
    void broadcastPlayback({
      status: 'stopped',
      tempoBpm: tempoRef.current,
      currentMeasure: 1,
      playbackStartedAt: null,
      serverTime: nowIso,
      demoStartedAt: demoStartedAtRef.current,
    })
  }, [role, broadcastPlayback])

  const handleSeek = useCallback(
    (targetMeasure: number) => {
      if (role !== 'director' || demoExpiredRef.current) return
      const bounded = Math.max(1, Math.min(DEMO_TOTAL_MEASURES, targetMeasure))
      const nowIso = new Date().toISOString()
      const isPlaying = statusRef.current === 'playing'
      // Si estaba detenido o terminado, pasar a 'paused' en el compás elegido para que al pulsar Play arranque desde ahí
      const nextStatus: DemoPlaybackStatus = isPlaying
        ? 'playing'
        : statusRef.current === 'stopped' || statusRef.current === 'ended'
          ? 'paused'
          : statusRef.current
      void broadcastPlayback({
        status: nextStatus,
        tempoBpm: tempoRef.current,
        currentMeasure: bounded,
        playbackStartedAt: isPlaying ? nowIso : null,
        serverTime: nowIso,
        demoStartedAt: demoStartedAtRef.current,
      })
    },
    [role, broadcastPlayback]
  )

  const handleTempoChange = useCallback(
    (nextTempo: number) => {
      if (role !== 'director' || demoExpiredRef.current) return
      const clamped = Math.max(DEMO_MIN_TEMPO, Math.min(DEMO_MAX_TEMPO, nextTempo))
      const nowIso = new Date().toISOString()
      const isPlaying = statusRef.current === 'playing'
      void broadcastPlayback({
        status: statusRef.current,
        tempoBpm: clamped,
        currentMeasure: measureFromAnchor() ?? measureRef.current,
        playbackStartedAt: isPlaying ? nowIso : null,
        serverTime: nowIso,
        demoStartedAt: demoStartedAtRef.current,
      })
    },
    [role, measureFromAnchor, broadcastPlayback]
  )

  const handleGoToSignup = useCallback(() => {
    navigatingAwayRef.current = true
    if (expiredDialogRef.current?.open) {
      expiredDialogRef.current.close()
    }
    router.push(`/${locale}/login?mode=register`)
  }, [locale, router])

  const handleGoHome = useCallback(() => {
    navigatingAwayRef.current = true
    if (expiredDialogRef.current?.open) {
      expiredDialogRef.current.close()
    }
    router.push(`/${locale}`)
  }, [locale, router])

  // Keyboard shortcuts for Director (Space, ArrowLeft, ArrowRight)
  useEffect(() => {
    if (role !== 'director') return
    const onKeyDown = (e: KeyboardEvent) => {
      const tag = (e.target as HTMLElement)?.tagName?.toLowerCase()
      if (tag === 'input' || tag === 'textarea' || tag === 'select') return

      if (e.code === 'Space' || e.key === ' ') {
        e.preventDefault()
        if (statusRef.current === 'playing') handlePause()
        else handlePlay()
      } else if (e.key === 'ArrowRight') {
        e.preventDefault()
        handleSeek((measureFromAnchor() ?? measureRef.current) + 1)
      } else if (e.key === 'ArrowLeft') {
        e.preventDefault()
        handleSeek((measureFromAnchor() ?? measureRef.current) - 1)
      }
    }
    window.addEventListener('keydown', onKeyDown)
    return () => window.removeEventListener('keydown', onKeyDown)
  }, [role, handlePlay, handlePause, handleSeek, measureFromAnchor])

  const performerUrl = useMemo(() => {
    const path = `/${locale}/demo/${roomId}?role=performer`
    return origin ? `${origin}${path}` : path
  }, [origin, locale, roomId])

  const handleCopyLink = async () => {
    try {
      if (navigator.clipboard?.writeText) {
        await navigator.clipboard.writeText(performerUrl)
      } else {
        const input = document.createElement('input')
        input.value = performerUrl
        document.body.appendChild(input)
        input.select()
        document.execCommand('copy')
        document.body.removeChild(input)
      }
      setCopied(true)
      setTimeout(() => setCopied(false), 2400)
    } catch {
      setCopied(false)
    }
  }

  const openQrModal = () => {
    const dialog = qrDialogRef.current
    if (dialog && !dialog.open) {
      dialog.showModal()
    }
  }

  const closeQrModal = () => {
    const dialog = qrDialogRef.current
    if (dialog?.open) {
      dialog.close()
    }
  }

  const localizedInstrumentLabel = useCallback(
    (xmlName: string) => {
      if (xmlName === 'Todos' || xmlName === 'All') {
        return isEn ? 'Full Score (All)' : 'Partitura Completa'
      }
      const found = DEMO_INSTRUMENTS.find((i) => i.xmlName === xmlName)
      if (!found) return xmlName
      return isEn ? found.labelEn : found.labelEs
    },
    [isEn]
  )

  // HighlightOverlay normalized coordinates for Staff Highlight view
  const activeOverlayBox = useMemo(() => {
    const sysTop = activeSystemBandIndex * 0.25
    const instIdx = DEMO_INSTRUMENTS.findIndex((i) => i.xmlName === selectedInstrument)
    if (instIdx === -1) {
      // Full score (Director 'Todos')
      return {
        bboxX: 0.02,
        bboxY: sysTop + 0.044,
        bboxW: 0.96,
        bboxH: 0.198,
      }
    }
    return {
      bboxX: 0.02,
      bboxY: sysTop + 0.048 + instIdx * 0.049,
      bboxW: 0.96,
      bboxH: 0.045,
    }
  }, [activeSystemBandIndex, selectedInstrument])

  const performerCount = connectedUsers.filter((u) => u.role === 'performer').length
  const totalConnectedCount = Math.max(1, connectedUsers.length)

  const copy = useMemo(
    () =>
      isEn
        ? {
            backHome: 'Back',
            directorBadge: 'Demo Director',
            performerBadge: 'Performer Stand',
            demoRoomLabel: 'Demo',
            workTitle: 'Symphony No. 5 in C minor',
            workSubtitle: 'I. Allegro con brio (Live Sync Demo)',
            workComposer: 'Ludwig van Beethoven, Op. 67',
            statusLive: 'Live Sync',
            statusConnecting: 'Connecting...',
            statusLocal: 'Local Mode',
            playbackLabels: {
              waiting: 'Ready',
              playing: 'Playing',
              paused: 'Paused',
              stopped: 'Stopped',
              ended: 'Ended',
            } as Record<DemoPlaybackStatus, string>,
            connectedStands: `${totalConnectedCount} stand${totalConnectedCount === 1 ? '' : 's'}`,
            performersConnected: `${performerCount} performer${performerCount === 1 ? '' : 's'}`,
            qrButton: 'QR & 2nd Screen',
            hidePanel: 'Hide QR panel',
            showPanel: 'Show QR panel',
            viewOsmd: 'OSMD Notation',
            viewSystems: 'Staff Highlight',
            trialCtaShort: 'Try free 7 days',
            trialCtaFull: 'Try free 7 days with your own scores',
            performerHint: 'Select your stand instrument — your part highlights automatically in real time.',
            performerWaiting: 'Waiting for Director to press Play...',
            performerPlaying: 'Synced live with Director',
            qrPanelTitle: 'Connect another screen',
            qrPanelDesc:
              'Scan this QR with any phone or tablet (iPad / Android) or open a 2nd browser tab to test real-time sync.',
            copyLink: 'Copy performer link',
            linkCopied: 'Link copied!',
            openSecondTab: 'Open 2nd screen in new tab',
            connectedRosterTitle: 'Connected stands in this room',
            noPerformersYet: 'Scan the QR or open a 2nd tab to see live performer stands appear here.',
            roleDirector: 'Director',
            rolePerformer: 'Performer',
            closeModal: 'Close QR panel',
            playAria: 'Play synchronized demo',
            pauseAria: 'Pause synchronized demo',
            stopAria: 'Stop and reset to measure 1',
            restartAria: 'Jump to measure 1',
            prevMeasureAria: 'Previous measure',
            nextMeasureAria: 'Next measure',
            tempoLabel: 'Live Tempo',
            measureLabel: 'Measure',
            jumpToMeasureLabel: 'Go to m.',
            jumpToMeasureAria: 'Jump to specific measure',
            loopNote: 'Auto-loop',
            directorPartLabel: 'View part:',
            systemLabel: 'System',
            measuresShort: 'mm.',
            switchToDirector: 'Open Director controls',
            demoTimeLeftAria: 'Demo time remaining',
            expiredBadge: '1-minute live demo complete',
            expiredTitle: 'Thank you for trying MaestroSync!',
            expiredBodyDirector:
              'You just experienced zero-drift live conducting across connected stands. Create your free account (7-day trial) to upload your own PDF & MusicXML scores and lead your ensemble.',
            expiredBodyPerformer:
              'You just experienced real-time staff highlighting synced to the conductor. Create your free account to join live rehearsals and save your favorite instrument.',
            expiredPrimaryCta: 'Create free account (7-day trial)',
            expiredSecondaryCta: 'Back to Home',
            expiredRedirectNote: `Returning to home in ${redirectCountdownSec}s...`,
          }
        : {
            backHome: 'Inicio',
            directorBadge: 'Director del Demo',
            performerBadge: 'Atril Ejecutante',
            demoRoomLabel: 'Demo',
            workTitle: 'Sinfonía No. 5 en Do menor',
            workSubtitle: 'I. Allegro con brio (Demo Sincronizado)',
            workComposer: 'Ludwig van Beethoven, Op. 67',
            statusLive: 'En vivo',
            statusConnecting: 'Conectando...',
            statusLocal: 'Modo local',
            playbackLabels: {
              waiting: 'Listo',
              playing: 'Reproduciendo',
              paused: 'En pausa',
              stopped: 'Detenido',
              ended: 'Finalizado',
            } as Record<DemoPlaybackStatus, string>,
            connectedStands: `${totalConnectedCount} ${totalConnectedCount === 1 ? 'atril' : 'atriles'}`,
            performersConnected: `${performerCount} ${performerCount === 1 ? 'músico' : 'músicos'}`,
            qrButton: 'QR y 2da Pantalla',
            hidePanel: 'Ocultar panel QR',
            showPanel: 'Mostrar panel QR',
            viewOsmd: 'Notación OSMD',
            viewSystems: 'Vista Pentagramas',
            trialCtaShort: 'Probar gratis 7 días',
            trialCtaFull: 'Probar gratis 7 días con tus propias partituras',
            performerHint:
              'Selecciona tu instrumento — tu pentagrama se resalta automáticamente en tiempo real.',
            performerWaiting: 'Esperando a que el Director presione Play...',
            performerPlaying: 'Sincronizado en vivo con el Director',
            qrPanelTitle: 'Conecta otra pantalla',
            qrPanelDesc:
              'Escanea este QR con tu teléfono o tablet (iPad / Android) o abre una 2da pestaña para probar la sincronización al instante.',
            copyLink: 'Copiar enlace',
            linkCopied: '¡Enlace copiado!',
            openSecondTab: 'Abrir 2da pantalla en nueva pestaña',
            connectedRosterTitle: 'Atriles conectados en esta sala',
            noPerformersYet:
              'Escanea el QR o abre una 2da pestaña para ver aparecer aquí a los ejecutantes en vivo.',
            roleDirector: 'Director',
            rolePerformer: 'Ejecutante',
            closeModal: 'Cerrar panel QR',
            playAria: 'Reproducir demo sincronizado',
            pauseAria: 'Pausar demo sincronizado',
            stopAria: 'Detener y volver al compás 1',
            restartAria: 'Ir al inicio (compás 1)',
            prevMeasureAria: 'Compás anterior',
            nextMeasureAria: 'Compás siguiente',
            tempoLabel: 'Tempo en vivo',
            measureLabel: 'Compás',
            jumpToMeasureLabel: 'Ir al c.',
            jumpToMeasureAria: 'Ir a un compás específico',
            loopNote: 'Bucle continuo',
            directorPartLabel: 'Ver parte:',
            systemLabel: 'Sistema',
            measuresShort: 'cc.',
            switchToDirector: 'Abrir controles de Director',
            demoTimeLeftAria: 'Tiempo restante del demo',
            expiredBadge: 'Demo de 1 minuto completado',
            expiredTitle: '¡Gracias por probar MaestroSync!',
            expiredBodyDirector:
              'Acabas de probar la dirección sincronizada sin drift en tiempo real. Crea tu cuenta gratis (7 días de prueba) para subir tus propias partituras PDF o MusicXML y dirigir a tu ensamble.',
            expiredBodyPerformer:
              'Acabas de probar el resaltado de pentagrama sincronizado en vivo con el director. Crea tu cuenta gratis para unirte a ensayos en tiempo real y guardar tu instrumento favorito.',
            expiredPrimaryCta: 'Crear cuenta gratis (7 días)',
            expiredSecondaryCta: 'Volver al inicio',
            expiredRedirectNote: `Regresando al inicio en ${redirectCountdownSec}s...`,
          },
    [isEn, totalConnectedCount, performerCount, redirectCountdownSec]
  )

  const qrPanelContent = (
    <div className="flex flex-col gap-4">
      {/* Live stands counter */}
      <div className="flex items-center justify-between gap-2 rounded-xl bg-slate-950/90 border border-slate-800 px-3.5 py-2.5">
        <div className="flex items-center gap-2 text-xs font-semibold text-slate-200">
          <Users className="w-4 h-4 text-amber-400" aria-hidden="true" />
          <span>{copy.connectedStands}</span>
        </div>
        <span className="inline-flex items-center gap-1.5 px-2.5 py-0.5 rounded-full bg-amber-500/15 border border-amber-500/30 text-[11px] font-mono font-bold text-amber-300">
          <span
            className={`w-1.5 h-1.5 rounded-full ${
              connectionState === 'live' ? 'bg-emerald-400 animate-pulse' : 'bg-amber-400'
            }`}
          />
          {copy.performersConnected}
        </span>
      </div>

      {/* QR Code */}
      <div className="flex flex-col items-center justify-center rounded-2xl bg-slate-950 border border-slate-800 p-4 text-center space-y-3">
        <div className="bg-white p-3 rounded-2xl shadow-xl shadow-black/40">
          <QrCode
            value={performerUrl}
            size={200}
            label={`${copy.qrPanelTitle} (${roomId})`}
          />
        </div>
        <div className="space-y-1">
          <span className="inline-block px-2.5 py-0.5 rounded-full bg-amber-500/15 border border-amber-500/30 text-xs font-mono font-bold text-amber-300">
            {roomId}
          </span>
          <p className="text-xs text-slate-400 leading-relaxed">{copy.qrPanelDesc}</p>
        </div>
      </div>

      {/* Copy Link + Open 2nd Screen buttons (>= 48px) */}
      <div className="space-y-2.5">
        <button
          type="button"
          onClick={() => void handleCopyLink()}
          className="w-full min-h-12 px-4 rounded-xl bg-slate-800 hover:bg-slate-700 border border-slate-700 text-slate-100 font-semibold text-sm flex items-center justify-center gap-2 transition-colors cursor-pointer"
        >
          {copied ? (
            <>
              <Check className="w-4 h-4 text-emerald-400" aria-hidden="true" />
              <span className="text-emerald-300">{copy.linkCopied}</span>
            </>
          ) : (
            <>
              <Copy className="w-4 h-4 text-amber-400" aria-hidden="true" />
              <span>{copy.copyLink}</span>
            </>
          )}
        </button>

        <a
          href={performerUrl}
          target="_blank"
          rel="noopener noreferrer"
          className="w-full min-h-12 px-4 rounded-xl bg-amber-500/15 hover:bg-amber-500/25 border border-amber-500/40 text-amber-300 font-semibold text-sm flex items-center justify-center gap-2 transition-colors"
        >
          <ExternalLink className="w-4 h-4 shrink-0" aria-hidden="true" />
          <span className="truncate">{copy.openSecondTab}</span>
        </a>
      </div>

      {/* Live Connected Stands Roster */}
      <div className="rounded-xl bg-slate-950/70 border border-slate-800 p-3.5 space-y-2.5">
        <p className="text-[11px] font-semibold uppercase tracking-wider text-slate-400">
          {copy.connectedRosterTitle}
        </p>
        {connectedUsers.length <= 1 && performerCount === 0 ? (
          <p className="text-xs text-slate-500 leading-relaxed">{copy.noPerformersYet}</p>
        ) : (
          <ul className="space-y-1.5 max-h-36 overflow-y-auto pr-1">
            {connectedUsers.map((u, idx) => (
              <li
                key={`${u.clientId}-${idx}`}
                className="flex items-center justify-between gap-2 text-xs rounded-lg bg-slate-900/90 border border-slate-800/80 px-2.5 py-1.5"
              >
                <span className="inline-flex items-center gap-1.5 text-slate-200 font-medium truncate">
                  <span
                    className={`w-2 h-2 rounded-full shrink-0 ${
                      u.role === 'director' ? 'bg-amber-400' : 'bg-emerald-400'
                    }`}
                  />
                  {u.role === 'director' ? copy.roleDirector : copy.rolePerformer}
                </span>
                <span className="font-mono text-[11px] text-amber-300 truncate">
                  {localizedInstrumentLabel(u.instrument)}
                </span>
              </li>
            ))}
          </ul>
        )}
      </div>

      {/* Conversion CTA */}
      <div className="pt-1">
        <Button asChild variant="primary" className="w-full min-h-12 font-bold text-xs sm:text-sm">
          <Link href={`/${locale}/login?mode=register`}>
            <Sparkles className="w-4 h-4 shrink-0" aria-hidden="true" />
            <span className="truncate">{copy.trialCtaFull}</span>
          </Link>
        </Button>
      </div>
    </div>
  )

  return (
    <main
      ref={demoRootRef}
      className="h-dvh min-h-0 bg-[#0b0f17] flex flex-col text-slate-100 select-none overflow-hidden"
    >
      {/* Top Stand-Ready Header — oculto durante la reproducción para maximizar viewport */}
      {!isPlayingFocusMode && (
      <header className="min-h-14 sm:min-h-16 shrink-0 border-b border-slate-800 bg-[#0f172a]/95 backdrop-blur-md px-3 sm:px-5 py-2 flex flex-wrap items-center justify-between gap-2 z-20">
        {/* Left: Back + Title + Room Badge */}
        <div className="flex items-center gap-2.5 sm:gap-3 min-w-0">
          <Link
            href={`/${locale}`}
            aria-label={copy.backHome}
            className="min-h-11 min-w-11 sm:min-h-12 sm:min-w-12 rounded-xl text-slate-400 hover:text-amber-400 hover:bg-slate-800 flex items-center justify-center transition-colors shrink-0"
          >
            <ChevronLeft className="w-5 h-5" aria-hidden="true" />
          </Link>

          <div className="min-w-0">
            <div className="flex flex-wrap items-center gap-1.5 sm:gap-2">
              <h1 className="font-bold text-slate-100 text-sm sm:text-base tracking-tight truncate max-w-[42vw] sm:max-w-[260px]">
                {copy.workTitle}
              </h1>
              <span className="px-2 py-0.5 rounded-full bg-amber-500/20 text-amber-300 text-[11px] font-mono font-bold border border-amber-500/35">
                {roomId}
              </span>
              <span
                className={`px-2 py-0.5 rounded-full text-[11px] font-semibold border ${
                  role === 'director'
                    ? 'bg-slate-800 text-slate-200 border-slate-700'
                    : 'bg-emerald-500/15 text-emerald-300 border-emerald-500/30'
                }`}
              >
                {role === 'director' ? copy.directorBadge : copy.performerBadge}
              </span>
            </div>
            <p className="text-[11px] text-slate-400 truncate hidden sm:block">
              {copy.workComposer} • 2/4 • {tempoBpm} BPM
            </p>
          </div>
        </div>

        {/* Right: Sync indicator, View toggle, QR trigger, Trial CTA, Language */}
        <div className="flex items-center gap-2 flex-wrap">
          {/* Live Realtime indicator */}
          <div className="inline-flex items-center gap-1.5 px-2.5 h-10 rounded-xl bg-slate-950 border border-slate-800 text-xs">
            <Radio
              className={`w-3.5 h-3.5 ${
                connectionState === 'live' ? 'text-emerald-400' : 'text-slate-500'
              }`}
              aria-hidden="true"
            />
            <span className="font-semibold text-slate-200 hidden md:inline">
              {connectionState === 'live'
                ? copy.statusLive
                : connectionState === 'connecting'
                  ? copy.statusConnecting
                  : copy.statusLocal}
            </span>
            <span className="text-[11px] font-mono text-amber-300 border-l border-slate-800 pl-1.5">
              {copy.connectedStands}
            </span>
          </div>

          {/* 1-Minute Synchronized Demo Countdown Pill */}
          {remainingDemoSec !== null && !demoExpired && (
            <div
              aria-label={copy.demoTimeLeftAria}
              className={`flex items-center gap-1.5 px-2.5 h-9 rounded-xl border text-xs font-mono font-bold transition-colors ${
                remainingDemoSec <= 10
                  ? 'bg-amber-500/20 border-amber-400/70 text-amber-300 animate-pulse'
                  : 'bg-slate-950 border-slate-800 text-slate-200'
              }`}
            >
              <Timer className="w-3.5 h-3.5 text-amber-400" aria-hidden="true" />
              <span>{formatCountdown(remainingDemoSec)}</span>
            </div>
          )}

          {/* Score View Mode Toggle (OSMD Notation vs Staff Highlight with HighlightOverlay) */}
          <div
            role="group"
            aria-label={isEn ? 'Score display mode' : 'Modo de vista de partitura'}
            className="hidden sm:flex items-center gap-0.5 bg-slate-950 p-1 rounded-xl border border-slate-800 text-xs"
          >
            <button
              type="button"
              onClick={() => setScoreView('osmd')}
              aria-pressed={scoreView === 'osmd'}
              className={`px-2.5 h-8 rounded-lg flex items-center gap-1.5 font-semibold transition-colors cursor-pointer ${
                scoreView === 'osmd'
                  ? 'bg-amber-500 text-slate-950'
                  : 'text-slate-400 hover:text-slate-200'
              }`}
            >
              <Music className="w-3.5 h-3.5" aria-hidden="true" />
              <span>{copy.viewOsmd}</span>
            </button>
            <button
              type="button"
              onClick={() => setScoreView('systems')}
              aria-pressed={scoreView === 'systems'}
              className={`px-2.5 h-8 rounded-lg flex items-center gap-1.5 font-semibold transition-colors cursor-pointer ${
                scoreView === 'systems'
                  ? 'bg-amber-500 text-slate-950'
                  : 'text-slate-400 hover:text-slate-200'
              }`}
            >
              <Layers className="w-3.5 h-3.5" aria-hidden="true" />
              <span>{copy.viewSystems}</span>
            </button>
          </div>

          {/* Director QR Drawer / Side Panel Controls */}
          {role === 'director' && (
            <>
              <button
                type="button"
                onClick={openQrModal}
                className="xl:hidden min-h-11 px-3 rounded-xl bg-amber-500/15 hover:bg-amber-500/25 border border-amber-500/40 text-amber-300 text-xs font-bold flex items-center gap-1.5 transition-colors cursor-pointer"
              >
                <QrCodeIcon className="w-4 h-4" aria-hidden="true" />
                <span>{copy.qrButton}</span>
              </button>

              <button
                type="button"
                onClick={() => setShowDesktopQrPanel((prev) => !prev)}
                aria-label={showDesktopQrPanel ? copy.hidePanel : copy.showPanel}
                className="hidden xl:inline-flex min-h-11 px-3 rounded-xl bg-slate-800 hover:bg-slate-700 border border-slate-700 text-amber-300 text-xs font-semibold items-center gap-1.5 transition-colors cursor-pointer"
              >
                {showDesktopQrPanel ? (
                  <PanelRightClose className="w-4 h-4" aria-hidden="true" />
                ) : (
                  <PanelRightOpen className="w-4 h-4" aria-hidden="true" />
                )}
                <span>{copy.qrButton}</span>
              </button>
            </>
          )}

          {/* Conversion CTA visible in header */}
          <Link
            href={`/${locale}/login?mode=register`}
            className="hidden lg:inline-flex min-h-11 px-3.5 rounded-xl bg-gradient-to-r from-amber-500 to-amber-600 hover:from-amber-400 hover:to-amber-500 text-slate-950 font-bold text-xs items-center gap-1.5 shadow-md shadow-amber-500/15 transition-all"
          >
            <Sparkles className="w-3.5 h-3.5" aria-hidden="true" />
            <span>{copy.trialCtaShort}</span>
            <ArrowRight className="w-3.5 h-3.5" aria-hidden="true" />
          </Link>

          <LanguageSwitcher compact />
        </div>
      </header>
      )}

      {/* Performer Instrument Selector Bar (Tactile >= 48px touch targets) — oculto durante Play */}
      {role === 'performer' && !isPlayingFocusMode && (
        <div className="shrink-0 border-b border-slate-800/90 bg-slate-900/80 px-3 sm:px-5 py-2.5 flex flex-col sm:flex-row sm:items-center justify-between gap-2.5 z-10">
          <div className="flex items-center gap-2 overflow-x-auto pb-0.5 sm:pb-0">
            {DEMO_INSTRUMENTS.map((inst) => {
              const active = selectedInstrument === inst.xmlName
              return (
                <button
                  key={inst.id}
                  type="button"
                  onClick={() => setSelectedInstrument(inst.xmlName)}
                  aria-pressed={active}
                  className={`min-h-12 px-4 rounded-xl text-sm font-bold whitespace-nowrap flex items-center gap-2 border transition-all cursor-pointer shrink-0 ${
                    active
                      ? 'bg-amber-500 text-slate-950 border-amber-400 shadow-lg shadow-amber-500/20'
                      : 'bg-slate-950 text-slate-200 border-slate-800 hover:border-amber-500/40 hover:text-amber-300'
                  }`}
                >
                  <span className="text-base leading-none" aria-hidden="true">
                    {inst.clefSymbol}
                  </span>
                  <span>{isEn ? inst.labelEn : inst.labelEs}</span>
                </button>
              )
            })}
          </div>

          <div className="flex items-center justify-between sm:justify-end gap-2 text-xs">
            <span className="text-slate-400 hidden md:inline">{copy.performerHint}</span>
            <button
              type="button"
              onClick={() => setScoreView((v) => (v === 'osmd' ? 'systems' : 'osmd'))}
              className="sm:hidden min-h-10 px-3 rounded-lg bg-slate-950 border border-slate-800 text-amber-300 font-semibold flex items-center gap-1.5"
            >
              <Layers className="w-3.5 h-3.5" aria-hidden="true" />
              <span>{scoreView === 'osmd' ? copy.viewSystems : copy.viewOsmd}</span>
            </button>
            <Link
              href={`/${locale}/demo/${roomId}`}
              className="min-h-10 px-3 rounded-lg bg-slate-800 hover:bg-slate-700 border border-slate-700 text-slate-200 font-semibold inline-flex items-center gap-1.5 whitespace-nowrap"
            >
              <Sliders className="w-3.5 h-3.5 text-amber-400" aria-hidden="true" />
              <span>{copy.switchToDirector}</span>
            </Link>
          </div>
        </div>
      )}

      {/* Main Content Area: Score Stand + Optional Desktop QR Sidebar */}
      <div className="flex-1 relative min-h-0 flex overflow-hidden">
        {/* Score Canvas — maximizado a 100% del viewport durante Play */}
        <div
          className={`flex-1 min-w-0 min-h-0 flex flex-col overflow-hidden ${
            isPlayingFocusMode ? 'p-0' : 'p-2 sm:p-4'
          }`}
        >
          <div
            className={`flex-1 min-h-0 w-full relative flex flex-col overflow-hidden ${
              isPlayingFocusMode
                ? 'max-w-none bg-[#0b0f17] border-0 rounded-none p-0 sm:p-1 shadow-none'
                : 'max-w-5xl mx-auto bg-[#0f172a]/95 border border-slate-800 rounded-2xl p-2.5 sm:p-4 shadow-2xl'
            }`}
          >
            {/* Director quick part-preview bar — oculto durante Play */}
            {role === 'director' && !isPlayingFocusMode && (
              <div className="shrink-0 flex flex-wrap items-center justify-between gap-2 pb-2 mb-2 border-b border-slate-800/80">
                <div className="flex items-center gap-1.5 overflow-x-auto">
                  <span className="text-[11px] font-semibold text-slate-400 mr-1 shrink-0">
                    {copy.directorPartLabel}
                  </span>
                  <button
                    type="button"
                    onClick={() => setSelectedInstrument('Todos')}
                    aria-pressed={selectedInstrument === 'Todos'}
                    className={`h-8 px-2.5 rounded-lg text-xs font-semibold transition-colors cursor-pointer shrink-0 ${
                      selectedInstrument === 'Todos'
                        ? 'bg-amber-500 text-slate-950 font-bold'
                        : 'bg-slate-950 text-slate-300 border border-slate-800 hover:border-slate-700'
                    }`}
                  >
                    {isEn ? 'All' : 'Todos'}
                  </button>
                  {DEMO_INSTRUMENTS.map((inst) => {
                    const active = selectedInstrument === inst.xmlName
                    return (
                      <button
                        key={inst.id}
                        type="button"
                        onClick={() => setSelectedInstrument(inst.xmlName)}
                        aria-pressed={active}
                        className={`h-8 px-2.5 rounded-lg text-xs font-semibold transition-colors cursor-pointer shrink-0 ${
                          active
                            ? 'bg-amber-500 text-slate-950 font-bold'
                            : 'bg-slate-950 text-slate-300 border border-slate-800 hover:border-slate-700'
                        }`}
                      >
                        {isEn ? inst.labelEn : inst.labelEs}
                      </button>
                    )
                  })}
                </div>

                <button
                  type="button"
                  onClick={() => setScoreView((v) => (v === 'osmd' ? 'systems' : 'osmd'))}
                  className="sm:hidden h-8 px-2.5 rounded-lg bg-slate-950 border border-slate-800 text-amber-300 text-xs font-semibold inline-flex items-center gap-1.5"
                >
                  <Layers className="w-3.5 h-3.5" aria-hidden="true" />
                  <span>{scoreView === 'osmd' ? copy.viewSystems : copy.viewOsmd}</span>
                </button>
              </div>
            )}

            {/* Score Renderer: OSMD MusicScoreSheet OR Normalized 0..1 Staff HighlightOverlay View */}
            {scoreView === 'osmd' ? (
              <MusicScoreSheet
                className="flex-1 min-h-0"
                title={copy.workTitle}
                composer={copy.workComposer}
                subtitle={copy.workSubtitle}
                timeSignature="2/4"
                keySignature="C minor"
                tempoBpm={tempoBpm}
                totalMeasures={DEMO_TOTAL_MEASURES}
                activeSystemIndex={activeSystemBandIndex}
                activeMeasure={currentMeasure}
                selectedInstrument={selectedInstrument}
                systems={DEMO_SCORE_SYSTEMS}
                onMeasureSelect={role === 'director' ? handleSeek : undefined}
                focusMode={isPlayingFocusMode}
                deviceLayout={deviceLayout}
                musicXml={DEMO_BEETHOVEN_MUSICXML}
                labels={{
                  activePart: isEn ? 'Active stand:' : 'Atril activo:',
                  loadingScore: isEn ? 'Engraving live MusicXML score...' : 'Renderizando partitura MusicXML...',
                  measureWord: copy.measureLabel,
                  measurePrefix: isEn ? 'm.' : 'c.',
                  pageWord: isEn ? 'Page' : 'Página',
                }}
              />
            ) : (
              /* Interactive Multi-Staff Stand Map powered by normalized 0..1 HighlightOverlay */
              <div className="flex-1 min-h-0 overflow-y-auto pr-1">
                <div className="relative w-full min-h-[580px] h-full rounded-xl bg-slate-950 border border-slate-800 overflow-hidden">
                  {DEMO_SYSTEM_BANDS.map((band) => {
                    const sysTopPct = band.systemIndex * 25
                    const isActiveBand = band.systemIndex === activeSystemBandIndex
                    return (
                      <div
                        key={band.systemIndex}
                        ref={(el) => {
                          systemRowRefs.current[band.systemIndex] = el
                        }}
                        style={{ top: `${sysTopPct}%`, height: '25%' }}
                        className={`absolute left-0 right-0 px-3 pt-1.5 pb-1 border-b border-slate-800/80 transition-colors ${
                          isActiveBand ? 'bg-slate-900/50' : 'bg-transparent'
                        }`}
                      >
                        <div className="flex items-center justify-between text-[11px] font-mono mb-1">
                          {role === 'director' ? (
                            <button
                              type="button"
                              onClick={() => handleSeek(band.measureStart)}
                              title={`${copy.jumpToMeasureLabel} ${band.measureStart}`}
                              className="inline-flex items-center gap-1.5 text-slate-300 hover:text-amber-300 font-bold cursor-pointer transition-colors"
                            >
                              <span className="px-1.5 py-0.5 rounded bg-slate-800 hover:bg-amber-500/20 border border-slate-700 hover:border-amber-400/60 text-amber-400">
                                {band.rehearsalMark}
                              </span>
                              <span>
                                {copy.systemLabel} {band.systemIndex + 1}
                              </span>
                            </button>
                          ) : (
                            <span className="inline-flex items-center gap-1.5 text-slate-300 font-bold">
                              <span className="px-1.5 py-0.5 rounded bg-slate-800 border border-slate-700 text-amber-400">
                                {band.rehearsalMark}
                              </span>
                              <span>
                                {copy.systemLabel} {band.systemIndex + 1}
                              </span>
                            </span>
                          )}
                          <span className="text-slate-400">
                            {copy.measuresShort} {band.measureStart}–
                            {band.measureStart + band.measureCount - 1}
                          </span>
                        </div>
                      </div>
                    )
                  })}

                  {/* 4 staves per system positioned using exact normalized coordinates matching DEMO_SCORE_SYSTEMS */}
                  {DEMO_SYSTEM_BANDS.map((band) => {
                    const sysTop = band.systemIndex * 0.25
                    return DEMO_INSTRUMENTS.map((inst, instIdx) => {
                      const topPct = (sysTop + 0.048 + instIdx * 0.049) * 100
                      const heightPct = 4.5
                      const isSelectedStaff =
                        selectedInstrument === 'Todos' || selectedInstrument === inst.xmlName
                      return (
                        <div
                          key={`${band.systemIndex}-${inst.id}`}
                          style={{
                            top: `${topPct}%`,
                            height: `${heightPct}%`,
                            left: '2%',
                            width: '96%',
                          }}
                          className={`absolute flex items-center rounded-md px-2 ${
                            isSelectedStaff ? 'opacity-100' : 'opacity-45'
                          }`}
                        >
                          {/* Instrument Label & Clef */}
                          <div className="w-20 sm:w-24 shrink-0 flex items-center gap-1.5 text-[11px] font-mono font-semibold text-slate-300 pr-2 border-r border-slate-700/80">
                            <span className="text-sm text-amber-400" aria-hidden="true">
                              {inst.clefSymbol}
                            </span>
                            <span className="truncate">
                              {isEn ? inst.shortEn : inst.shortEs}
                            </span>
                          </div>

                          {/* 4 Measure Cells with 5 Crisp Staff Lines */}
                          <div className="flex-1 h-full grid grid-cols-4 relative">
                            {/* 5 horizontal staff lines */}
                            <div
                              aria-hidden="true"
                              className="pointer-events-none absolute inset-x-0 inset-y-[18%] flex flex-col justify-between"
                            >
                              <div className="h-px bg-slate-600/70" />
                              <div className="h-px bg-slate-600/70" />
                              <div className="h-px bg-slate-600/70" />
                              <div className="h-px bg-slate-600/70" />
                              <div className="h-px bg-slate-600/70" />
                            </div>

                            {Array.from({ length: band.measureCount }).map((_, mOffset) => {
                              const mNum = band.measureStart + mOffset
                              const isCurrentMeasureCell = mNum === currentMeasure
                              const cellClassName = `relative h-full border-r border-slate-700/80 flex items-center justify-between px-1.5 ${
                                isCurrentMeasureCell && isSelectedStaff
                                  ? 'bg-amber-400/20'
                                  : ''
                              }`
                              const cellContent = (
                                <>
                                  <span
                                    className={`text-[10px] font-mono z-10 ${
                                      isCurrentMeasureCell
                                        ? 'text-amber-300 font-bold'
                                        : 'text-slate-500'
                                    }`}
                                  >
                                    {mNum}
                                  </span>
                                  {/* Stylized musical beat dots */}
                                  <span
                                    aria-hidden="true"
                                    className="text-[11px] text-slate-300/80 tracking-widest z-10"
                                  >
                                    {mNum % 2 === 1 ? '𝄾 ♪♪♪' : '𝅗𝅥'}
                                  </span>
                                </>
                              )
                              return role === 'director' ? (
                                <button
                                  key={mNum}
                                  type="button"
                                  onClick={() => handleSeek(mNum)}
                                  title={`${copy.measureLabel} ${mNum}`}
                                  aria-label={`${copy.measureLabel} ${mNum}`}
                                  className={`${cellClassName} hover:bg-amber-400/15 focus-visible:outline-2 focus-visible:outline-amber-400 cursor-pointer transition-colors`}
                                >
                                  {cellContent}
                                </button>
                              ) : (
                                <div key={mNum} className={cellClassName}>
                                  {cellContent}
                                </div>
                              )
                            })}
                          </div>
                        </div>
                      )
                    })
                  })}

                  {/* Official MaestroSync HighlightOverlay using normalized 0..1 coordinates */}
                  <HighlightOverlay
                    bboxX={activeOverlayBox.bboxX}
                    bboxY={activeOverlayBox.bboxY}
                    bboxW={activeOverlayBox.bboxW}
                    bboxH={activeOverlayBox.bboxH}
                    label={`${localizedInstrumentLabel(selectedInstrument)} — ${copy.measureLabel} ${currentMeasure}`}
                  />
                </div>
              </div>
            )}

            {/* Floating Live Measure & Tempo Pill — oculto durante Play */}
            {!isPlayingFocusMode && (
            <div className="absolute bottom-3 right-3 sm:bottom-4 sm:right-5 z-10 bg-slate-950/90 backdrop-blur-md px-3.5 py-2 rounded-xl border border-slate-800 flex items-center gap-3 shadow-xl">
              <div className="flex flex-col">
                <span className="text-[10px] text-slate-400 uppercase tracking-wider font-semibold">
                  {copy.measureLabel}
                </span>
                <span className="font-mono text-lg sm:text-xl font-bold text-amber-400 leading-none">
                  {currentMeasure}
                  <span className="text-xs font-normal text-slate-500">
                    {' '}
                    / {DEMO_TOTAL_MEASURES}
                  </span>
                </span>
              </div>
              <div className="h-7 w-px bg-slate-800" />
              <div className="flex flex-col">
                <span className="text-[10px] text-slate-400 uppercase tracking-wider font-semibold">
                  BPM
                </span>
                <span className="font-mono text-base sm:text-lg font-bold text-slate-100 leading-none">
                  {tempoBpm}
                </span>
              </div>
            </div>
            )}
          </div>
        </div>

        {/* Desktop Collapsible QR & 2nd Screen Side Panel (Director only) — oculto durante Play */}
        {role === 'director' && showDesktopQrPanel && !isPlayingFocusMode && (
          <aside
            aria-label={copy.qrPanelTitle}
            className="hidden xl:flex w-[340px] shrink-0 border-l border-slate-800 bg-[#0f172a]/95 p-5 flex-col overflow-y-auto"
          >
            <div className="flex items-center justify-between mb-4">
              <h2 className="text-sm font-bold text-slate-100 flex items-center gap-2">
                <QrCodeIcon className="w-4 h-4 text-amber-400" aria-hidden="true" />
                <span>{copy.qrPanelTitle}</span>
              </h2>
              <button
                type="button"
                onClick={() => setShowDesktopQrPanel(false)}
                aria-label={copy.hidePanel}
                className="p-1.5 rounded-lg text-slate-400 hover:text-slate-100 hover:bg-slate-800 transition-colors cursor-pointer"
              >
                <X className="w-4 h-4" aria-hidden="true" />
              </button>
            </div>
            {qrPanelContent}
          </aside>
        )}

        {/* Pastilla discreta de cuenta regresiva durante el modo reproducción maximizado */}
        {isPlayingFocusMode && remainingDemoSec !== null && !demoExpired && (
          <div
            aria-label={copy.demoTimeLeftAria}
            className={`fixed top-3 right-3 z-40 px-3 py-1.5 rounded-full border backdrop-blur-md text-xs font-mono font-bold flex items-center gap-1.5 shadow-lg transition-colors pointer-events-none ${
              remainingDemoSec <= 10
                ? 'bg-amber-500/25 border-amber-400/70 text-amber-200 animate-pulse'
                : 'bg-slate-950/75 border-slate-700/70 text-slate-200'
            }`}
          >
            <Timer className="w-3.5 h-3.5 text-amber-400" aria-hidden="true" />
            <span>{formatCountdown(remainingDemoSec)}</span>
          </div>
        )}

        {/* Botón flotante único de Pausa durante el modo reproducción maximizado */}
        {isPlayingFocusMode && role === 'director' && (
          <button
            type="button"
            onClick={handlePause}
            aria-label={copy.pauseAria}
            title={copy.pauseAria}
            className="fixed bottom-5 right-5 z-40 w-14 h-14 rounded-full bg-amber-500/95 hover:bg-amber-400 active:scale-95 text-slate-950 flex items-center justify-center shadow-2xl shadow-amber-500/35 ring-2 ring-amber-300/60 backdrop-blur-md transition-all cursor-pointer touch-manipulation"
          >
            <Pause className="w-7 h-7 fill-current" aria-hidden="true" />
          </button>
        )}
      </div>

      {/* Bottom Toolbar: Director Controls (>= 48px) OR Performer Status Bar — oculto durante la reproducción */}
      {!isPlayingFocusMode && (role === 'director' ? (
        <footer className="shrink-0 border-t border-slate-800 bg-[#0f172a]/95 backdrop-blur-md px-3 sm:px-6 py-2.5 z-20">
          <div className="max-w-6xl mx-auto flex flex-wrap items-center justify-between gap-3">
            {/* Transport & Measure Seek Controls (all >= 48px touch targets) */}
            <div className="flex items-center gap-2">
              <button
                type="button"
                onClick={() => handleSeek(1)}
                aria-label={copy.restartAria}
                title={copy.restartAria}
                className="min-h-12 min-w-12 rounded-xl bg-slate-900 hover:bg-slate-800 border border-slate-800 text-slate-300 hover:text-amber-400 flex items-center justify-center transition-colors cursor-pointer"
              >
                <SkipBack className="w-5 h-5" aria-hidden="true" />
              </button>

              <button
                type="button"
                onClick={() => handleSeek((measureFromAnchor() ?? currentMeasure) - 1)}
                aria-label={copy.prevMeasureAria}
                title={copy.prevMeasureAria}
                className="min-h-12 min-w-12 px-3 rounded-xl bg-slate-900 hover:bg-slate-800 border border-slate-800 text-slate-200 hover:text-amber-400 font-mono text-sm font-bold flex items-center justify-center gap-0.5 transition-colors cursor-pointer"
              >
                <ChevronLeft className="w-4 h-4" aria-hidden="true" />
                <span>-1</span>
              </button>

              <button
                type="button"
                onClick={handlePlay}
                aria-label={copy.playAria}
                className="min-h-12 min-w-12 px-5 rounded-xl bg-amber-500 hover:bg-amber-400 text-slate-950 font-bold text-sm flex items-center justify-center gap-2 shadow-lg shadow-amber-500/25 transition-all cursor-pointer"
              >
                <Play className="w-5 h-5 fill-current ml-0.5" aria-hidden="true" />
                <span className="hidden sm:inline">{isEn ? 'Play' : 'Iniciar'}</span>
              </button>

              <button
                type="button"
                onClick={handleStop}
                aria-label={copy.stopAria}
                title={copy.stopAria}
                className="min-h-12 min-w-12 rounded-xl bg-slate-900 hover:bg-slate-800 border border-slate-800 text-slate-300 hover:text-rose-400 flex items-center justify-center transition-colors cursor-pointer"
              >
                <Square className="w-5 h-5" aria-hidden="true" />
              </button>

              <button
                type="button"
                onClick={() => handleSeek((measureFromAnchor() ?? currentMeasure) + 1)}
                aria-label={copy.nextMeasureAria}
                title={copy.nextMeasureAria}
                className="min-h-12 min-w-12 px-3 rounded-xl bg-slate-900 hover:bg-slate-800 border border-slate-800 text-slate-200 hover:text-amber-400 font-mono text-sm font-bold flex items-center justify-center gap-0.5 transition-colors cursor-pointer"
              >
                <span>+1</span>
                <ChevronRight className="w-4 h-4" aria-hidden="true" />
              </button>
            </div>

            {/* Direct Measure Jump & Rehearsal Marks (A, B, C, D) */}
            <div className="flex items-center gap-2 bg-slate-950/90 border border-slate-800 rounded-xl px-2.5 py-1.5 min-h-12">
              <label
                htmlFor="demo-measure-jump"
                className="text-[11px] font-semibold uppercase tracking-wider text-slate-400 whitespace-nowrap"
              >
                {copy.jumpToMeasureLabel}
              </label>
              <select
                id="demo-measure-jump"
                value={currentMeasure}
                onChange={(e) => handleSeek(Number(e.target.value))}
                aria-label={copy.jumpToMeasureAria}
                className="h-9 rounded-lg bg-slate-900 hover:bg-slate-800 border border-slate-700 text-amber-300 font-mono text-xs font-bold px-2.5 focus:outline-none focus:border-amber-400 cursor-pointer"
              >
                {Array.from({ length: DEMO_TOTAL_MEASURES }, (_, idx) => {
                  const m = idx + 1
                  const mark = DEMO_SYSTEM_BANDS.find((b) => b.measureStart === m)?.rehearsalMark
                  return (
                    <option key={m} value={m}>
                      {mark ? `${m} (${mark})` : `${m}`}
                    </option>
                  )
                })}
              </select>

              <div className="hidden lg:flex items-center gap-1 pl-1 border-l border-slate-800">
                {DEMO_SYSTEM_BANDS.map((band) => {
                  const isActiveSection =
                    currentMeasure >= band.measureStart &&
                    currentMeasure < band.measureStart + band.measureCount
                  return (
                    <button
                      key={band.rehearsalMark}
                      type="button"
                      onClick={() => handleSeek(band.measureStart)}
                      title={`${band.rehearsalMark} — ${copy.measureLabel} ${band.measureStart}`}
                      className={`h-8 px-2 rounded-lg font-mono text-xs font-bold transition-colors cursor-pointer ${
                        isActiveSection
                          ? 'bg-amber-500/20 text-amber-300 border border-amber-400/60'
                          : 'bg-slate-900 hover:bg-slate-800 text-slate-300 hover:text-amber-300 border border-slate-800'
                      }`}
                    >
                      {band.rehearsalMark}
                    </button>
                  )
                })}
              </div>
            </div>

            {/* Live Tempo BPM Slider (60 - 180 BPM) */}
            <div className="flex items-center gap-2.5 flex-1 min-w-[230px] max-w-md bg-slate-950/90 border border-slate-800 rounded-xl px-3 py-1.5">
              <label
                htmlFor="demo-tempo-slider"
                className="text-[11px] font-semibold uppercase tracking-wider text-slate-400 whitespace-nowrap hidden md:inline"
              >
                {copy.tempoLabel}
              </label>

              <button
                type="button"
                onClick={() => handleTempoChange(tempoBpm - 5)}
                aria-label={isEn ? 'Decrease tempo by 5 BPM' : 'Bajar tempo 5 BPM'}
                className="min-h-10 min-w-10 rounded-lg bg-slate-900 hover:bg-slate-800 text-slate-300 hover:text-amber-400 font-bold text-base flex items-center justify-center transition-colors cursor-pointer shrink-0"
              >
                −
              </button>

              <input
                id="demo-tempo-slider"
                type="range"
                min={DEMO_MIN_TEMPO}
                max={DEMO_MAX_TEMPO}
                step={1}
                value={tempoBpm}
                onChange={(e) => handleTempoChange(Number(e.target.value))}
                aria-label={copy.tempoLabel}
                className="flex-1 h-2 accent-amber-500 cursor-pointer"
              />

              <button
                type="button"
                onClick={() => handleTempoChange(tempoBpm + 5)}
                aria-label={isEn ? 'Increase tempo by 5 BPM' : 'Subir tempo 5 BPM'}
                className="min-h-10 min-w-10 rounded-lg bg-slate-900 hover:bg-slate-800 text-slate-300 hover:text-amber-400 font-bold text-base flex items-center justify-center transition-colors cursor-pointer shrink-0"
              >
                +
              </button>

              <span className="font-mono text-sm font-bold text-amber-400 min-w-[62px] text-right shrink-0">
                {tempoBpm} BPM
              </span>
            </div>

            {/* Mobile/Tablet Conversion CTA */}
            <Link
              href={`/${locale}/login?mode=register`}
              className="lg:hidden min-h-12 px-4 rounded-xl bg-amber-500 hover:bg-amber-400 text-slate-950 font-bold text-xs flex items-center justify-center gap-1.5 transition-colors"
            >
              <Sparkles className="w-3.5 h-3.5" aria-hidden="true" />
              <span>{copy.trialCtaShort}</span>
            </Link>
          </div>
        </footer>
      ) : (
        <footer className="shrink-0 border-t border-slate-800 bg-[#0f172a]/95 backdrop-blur-md px-4 py-3 z-20">
          <div className="max-w-5xl mx-auto flex flex-wrap items-center justify-between gap-3">
            <div className="flex items-center gap-2.5 text-xs sm:text-sm">
              <span className="w-2.5 h-2.5 rounded-full bg-emerald-400" />
              <span className="font-semibold text-slate-200">{copy.performerWaiting}</span>
            </div>

            <Link
              href={`/${locale}/login?mode=register`}
              className="min-h-11 px-4 rounded-xl bg-amber-500 hover:bg-amber-400 text-slate-950 font-bold text-xs flex items-center gap-1.5 transition-colors"
            >
              <Sparkles className="w-3.5 h-3.5" aria-hidden="true" />
              <span>{copy.trialCtaFull}</span>
            </Link>
          </div>
        </footer>
      ))}

      {/* Native Modal Dialog for QR & 2nd Screen (light-dismiss closedby="any" + Safari fallback) */}
      {role === 'director' && (
        <dialog
          ref={qrDialogRef}
          aria-labelledby={qrDialogTitleId}
          {...({ closedby: 'any' } as Record<string, string>)}
          className="m-auto w-[min(92vw,420px)] max-h-[90dvh] rounded-2xl border border-slate-800 bg-[#0f172a] text-slate-100 p-0 shadow-2xl open:flex flex-col overflow-hidden"
        >
          <div className="flex items-center justify-between px-5 py-4 border-b border-slate-800 shrink-0">
            <h1 id={qrDialogTitleId} className="text-base font-bold text-slate-100 flex items-center gap-2">
              <QrCodeIcon className="w-5 h-5 text-amber-400" aria-hidden="true" />
              <span>{copy.qrPanelTitle}</span>
            </h1>
            <button
              type="button"
              onClick={closeQrModal}
              aria-label={copy.closeModal}
              className="min-h-10 min-w-10 rounded-xl text-slate-400 hover:text-slate-100 hover:bg-slate-800 flex items-center justify-center transition-colors cursor-pointer"
            >
              <X className="w-5 h-5" aria-hidden="true" />
            </button>
          </div>
          <div className="p-5 overflow-y-auto">{qrPanelContent}</div>
        </dialog>
      )}

      {/* Thank-You & Account Creation Invitation Modal after 1-minute Demo */}
      <dialog
        ref={expiredDialogRef}
        aria-labelledby={expiredDialogTitleId}
        onCancel={(e) => {
          e.preventDefault()
          handleGoHome()
        }}
        className="m-auto w-[min(92vw,480px)] rounded-2xl border border-amber-500/40 bg-[#0f172a] text-slate-100 p-0 shadow-2xl shadow-black/80 backdrop:bg-slate-950/85 backdrop:backdrop-blur-md open:flex flex-col overflow-hidden"
      >
        <div className="p-6 sm:p-7 flex flex-col items-center text-center gap-4">
          <div className="w-14 h-14 rounded-2xl bg-amber-500/15 border border-amber-400/40 flex items-center justify-center text-amber-400 shadow-lg shadow-amber-500/15">
            <Sparkles className="w-7 h-7" aria-hidden="true" />
          </div>

          <span className="inline-flex items-center gap-1.5 px-3 py-1 rounded-full bg-amber-500/15 border border-amber-500/30 text-[11px] font-bold uppercase tracking-wider text-amber-300">
            <Timer className="w-3.5 h-3.5" aria-hidden="true" />
            <span>{copy.expiredBadge}</span>
          </span>

          <h2 id={expiredDialogTitleId} className="text-xl sm:text-2xl font-extrabold text-white tracking-tight">
            {copy.expiredTitle}
          </h2>

          <p className="text-sm text-slate-300 leading-relaxed max-w-md">
            {role === 'director' ? copy.expiredBodyDirector : copy.expiredBodyPerformer}
          </p>

          <div className="w-full flex flex-col gap-2.5 pt-2">
            <button
              type="button"
              onClick={handleGoToSignup}
              className="w-full min-h-12 px-5 rounded-xl bg-gradient-to-r from-amber-500 to-amber-600 hover:from-amber-400 hover:to-amber-500 text-slate-950 font-bold text-sm flex items-center justify-center gap-2 shadow-lg shadow-amber-500/25 transition-all cursor-pointer"
            >
              <Sparkles className="w-4 h-4" aria-hidden="true" />
              <span>{copy.expiredPrimaryCta}</span>
              <ArrowRight className="w-4 h-4" aria-hidden="true" />
            </button>

            <button
              type="button"
              onClick={handleGoHome}
              className="w-full min-h-12 px-5 rounded-xl bg-slate-900 hover:bg-slate-800 border border-slate-700 text-slate-200 hover:text-white font-semibold text-sm flex items-center justify-center gap-2 transition-colors cursor-pointer"
            >
              <Home className="w-4 h-4" aria-hidden="true" />
              <span>{copy.expiredSecondaryCta}</span>
            </button>
          </div>

          <p className="text-xs font-mono text-slate-400 pt-1">
            {copy.expiredRedirectNote}
          </p>
        </div>
      </dialog>
    </main>
  )
}

export default function DemoRoomPage({
  params,
}: {
  params: Promise<{ locale: string; demoId: string }>
}) {
  const { locale, demoId } = React.use(params)

  return (
    <Suspense
      fallback={
        <main className="h-dvh bg-[#0b0f17] flex flex-col items-center justify-center gap-3 text-slate-300">
          <Loader2 className="w-8 h-8 text-amber-400 animate-spin" />
          <p className="text-sm font-medium">
            {locale === 'en' ? 'Preparing live demo room...' : 'Preparando sala demo en vivo...'}
          </p>
        </main>
      }
    >
      <DemoRoomInner locale={locale} demoId={demoId} />
    </Suspense>
  )
}
