'use client'

import React, { useEffect, useRef, useState } from 'react'
import Link from 'next/link'
import { useRouter } from 'next/navigation'
import { useTranslations } from 'next-intl'
import { Button, Card, CardHeader, CardTitle, CardDescription, HighlightOverlay, Input, MusicScoreSheet } from '@music-flow/ui'
import { createBrowserClient } from '@music-flow/supabase'
import { processScoreFile, processScoreImages, type ProcessedScoreOutput } from '@/lib/scoreProcessor'
import { dataUrlToFile } from '@/lib/scoreImageOptimizer'
import { CopyrightNotice } from '../../components/CopyrightNotice'
import LanguageSwitcher from '../../components/LanguageSwitcher'
import {
  ScoreCameraScannerModal,
  type ScannedScorePage,
} from '../../components/upload/ScoreCameraScannerModal'
import type { DetectedPage, ScoreAnalysisResult } from '@music-flow/score-analysis'
import {
  Upload,
  ArrowLeft,
  Check,
  Plus,
  Trash2,
  AlertCircle,
  Loader2,
  Sparkles,
  ChevronLeft,
  ChevronRight,
  Layers,
  Music,
  ShieldCheck,
  AlertTriangle,
  FileCode2,
  Wand2,
  Camera,
  Crop,
  Play,
  Pause,
  RotateCcw,
  CheckCircle2,
} from 'lucide-react'

const KEY_SIGNATURES = [
  'C major', 'G major', 'D major', 'A major', 'E major', 'B major', 'F# major',
  'F major', 'Bb major', 'Eb major', 'Ab major', 'Db major',
  'A minor', 'E minor', 'B minor', 'F# minor', 'C# minor', 'G# minor',
  'D minor', 'G minor', 'C minor', 'F minor', 'Bb minor', 'Eb minor',
]

const TIME_SIGNATURES = ['2/4', '3/4', '4/4', '5/4', '6/4', '6/8', '9/8', '12/8', '2/2', '3/8', '7/8']

async function compressDataUrlForVision(dataUrl: string, maxWidth = 1600): Promise<string> {
  try {
    const img = await new Promise<HTMLImageElement>((resolve, reject) => {
      const el = new Image()
      el.onload = () => resolve(el)
      el.onerror = reject
      el.src = dataUrl
    })
    const scale = img.width > maxWidth ? maxWidth / img.width : 1
    const w = Math.max(1, Math.round(img.width * scale))
    const h = Math.max(1, Math.round(img.height * scale))
    const canvas = document.createElement('canvas')
    canvas.width = w
    canvas.height = h
    const ctx = canvas.getContext('2d')
    if (!ctx) return dataUrl
    ctx.fillStyle = '#ffffff'
    ctx.fillRect(0, 0, w, h)
    ctx.drawImage(img, 0, 0, w, h)
    return canvas.toDataURL('image/jpeg', 0.9)
  } catch {
    return dataUrl
  }
}

/**
 * Recorta a alta resolución la zona de la armadura y primeros compases del primer sistema
 * para que Vision AI cuente con exactitud cada sostenido (#) o bemol (♭).
 */
async function cropKeySignatureForVision(dataUrl: string): Promise<string | null> {
  try {
    const img = await new Promise<HTMLImageElement>((resolve, reject) => {
      const el = new Image()
      el.onload = () => resolve(el)
      el.onerror = reject
      el.src = dataUrl
    })
    const sx = 0
    const sy = Math.round(img.height * 0.10)
    const sw = Math.round(img.width * 0.62)
    const sh = Math.round(img.height * 0.36)
    if (sw < 40 || sh < 40) return null
    const targetW = Math.max(sw, 900)
    const scale = targetW / sw
    const canvas = document.createElement('canvas')
    canvas.width = Math.round(sw * scale)
    canvas.height = Math.round(sh * scale)
    const ctx = canvas.getContext('2d')
    if (!ctx) return null
    ctx.fillStyle = '#ffffff'
    ctx.fillRect(0, 0, canvas.width, canvas.height)
    ctx.drawImage(img, sx, sy, sw, sh, 0, 0, canvas.width, canvas.height)
    return canvas.toDataURL('image/jpeg', 0.92)
  } catch {
    return null
  }
}

const STANDARD_INSTRUMENTS_BY_LOCALE: Record<'es' | 'en', string[]> = {
  es: [
    'Violín I', 'Violín II', 'Viola', 'Violonchelo', 'Contrabajo',
    'Flauta', 'Piccolo', 'Oboe', 'Corno Inglés', 'Clarinete', 'Clarinete Bajo', 'Fagot', 'Contrafagot',
    'Saxofón Alto', 'Saxofón Tenor', 'Saxofón Barítono',
    'Corno', 'Trompeta', 'Trombón', 'Tuba', 'Eufonio',
    'Timbales', 'Percusión', 'Batería', 'Piano', 'Órgano', 'Arpa', 'Acordeón', 'Clavecín', 'Celesta', 'Marimba', 'Guitarra', 'Bajo',
    'Soprano', 'Contralto', 'Tenor', 'Bajo (Voz)', 'Todos',
  ],
  en: [
    'Violin I', 'Violin II', 'Viola', 'Cello', 'Double Bass',
    'Flute', 'Piccolo', 'Oboe', 'English Horn', 'Clarinet', 'Bass Clarinet', 'Bassoon', 'Contrabassoon',
    'Alto Saxophone', 'Tenor Saxophone', 'Baritone Saxophone',
    'French Horn', 'Trumpet', 'Trombone', 'Tuba', 'Euphonium',
    'Timpani', 'Percussion', 'Drums', 'Piano', 'Organ', 'Harp', 'Accordion', 'Harpsichord', 'Celesta', 'Marimba', 'Guitar', 'Bass',
    'Soprano', 'Alto', 'Tenor', 'Bass (Voice)', 'All',
  ],
}

export default function UploadPage({ params }: { params: Promise<{ locale: string }> }) {
  const { locale } = React.use(params)
  const t = useTranslations('uploadPage')
  const tScanner = useTranslations('scoreScanner')
  const tKeys = useTranslations('keySignatures')
  const tSheet = useTranslations('scoreSheet')
  const tInst = useTranslations('instruments')
  const standardInstruments = STANDARD_INSTRUMENTS_BY_LOCALE[locale === 'en' ? 'en' : 'es']
  const allInstrumentsLabel = tInst('all')
  const router = useRouter()
  const supabase = createBrowserClient()

  const [step, setStep] = useState<'meta' | 'mark'>('meta')
  const [title, setTitle] = useState('')
  const [composer, setComposer] = useState('')
  const [catalogRef, setCatalogRef] = useState('')
  const [keySignature, setKeySignature] = useState('C major')
  const [timeSignature, setTimeSignature] = useState('4/4')
  const [tempo, setTempo] = useState(120)
  const [totalMeasures, setTotalMeasures] = useState(64)
  const [fileName, setFileName] = useState<string | null>(null)
  const [fileError, setFileError] = useState<string | null>(null)
  const [fileType, setFileType] = useState<'pdf' | 'image' | 'musicxml'>('pdf')
  const [musicXmlContent, setMusicXmlContent] = useState<string | null>(null)
  const [copyrightAccepted, setCopyrightAccepted] = useState(false)
  const [consentError, setConsentError] = useState<string | null>(null)

  // Partes e instrumentación (Punto 6 + detección de 2 manos / Gran Pentagrama)
  const [parts, setParts] = useState<
    Array<{
      name: string
      instrumentCode?: string
      partOrder: number
      isTwoHands?: boolean
      staffCount?: number
    }>
  >([{ name: allInstrumentsLabel, partOrder: 1, instrumentCode: 'piano' }])
  const [selectedPartIndex, setSelectedPartIndex] = useState(0)

  // Estado del análisis automático
  const [isAnalyzing, setIsAnalyzing] = useState(false)
  const [analysisProgress, setAnalysisProgress] = useState(0)
  const [analysisStage, setAnalysisStage] = useState('')
  const [analysisResult, setAnalysisResult] = useState<ScoreAnalysisResult | null>(null)
  const [autoDetectedBadge, setAutoDetectedBadge] = useState<string | null>(null)
  const [isEnriching, setIsEnriching] = useState(false)
  const [enrichmentBadge, setEnrichmentBadge] = useState<string | null>(null)

  // Páginas renderizadas y navegación
  const [pageImages, setPageImages] = useState<Array<{ pageNumber: number; dataUrl: string; width: number; height: number }>>([])
  const [currentPage, setCurrentPage] = useState(1)
  const [pagesData, setPagesData] = useState<DetectedPage[]>([])
  const [activeSystemId, setActiveSystemId] = useState<string>('sys-1')
  const [viewMode, setViewMode] = useState<'uploaded' | 'digital'>('uploaded')

  // Estado de previsualización OMR y prueba de cursor OSMD en Paso 2
  const [isTranscribingPreview, setIsTranscribingPreview] = useState(false)
  const [omrPreviewError, setOmrPreviewError] = useState<string | null>(null)
  const [omrPreviewInfo, setOmrPreviewInfo] = useState<{
    providerUsed: string
    measuresExtracted: number
    pagesTranscribed: number
  } | null>(null)
  const [previewMeasure, setPreviewMeasure] = useState(1)
  const [isPreviewPlaying, setIsPreviewPlaying] = useState(false)
  const [osmdVerifiedMeasures, setOsmdVerifiedMeasures] = useState<number | null>(null)
  const previewRafRef = useRef<number | null>(null)
  const previewAnchorRef = useRef<{ startedAtMs: number; startMeasure: number } | null>(null)

  const [isSaving, setIsSaving] = useState(false)
  const [saveError, setSaveError] = useState<string | null>(null)
  const [titleError, setTitleError] = useState<string | null>(null)
  const [uniformMeasuresInput, setUniformMeasuresInput] = useState('4')
  const [uniformMeasuresError, setUniformMeasuresError] = useState<string | null>(null)
  const [uniformAppliedNotice, setUniformAppliedNotice] = useState<string | null>(null)
  const [currentUser, setCurrentUser] = useState<any | null>(null)
  const [authChecked, setAuthChecked] = useState(false)
  const [canUseCamera, setCanUseCamera] = useState(false)
  const [scannerOpen, setScannerOpen] = useState(false)
  const [scannerInitialRawUrl, setScannerInitialRawUrl] = useState<string | null>(null)
  const [scannedPages, setScannedPages] = useState<ScannedScorePage[]>([])
  const [defaultProfileInstrument, setDefaultProfileInstrument] = useState<{
    name: string
    code: string
  } | null>(null)
  const fileRef = useRef<File | null>(null)

  const isEn = locale === 'en'
  const uploadUxCopy = {
    musicXmlBadge: isEn
      ? 'Recommended — Automatic sync without manual markup'
      : 'Recomendado — Sincronización automática sin marcar a mano',
    musicXmlFormats: isEn
      ? 'MusicXML (.musicxml, .xml, .mxl) • Instant multi-instrument staves, measures & OSMD cursor'
      : 'MusicXML (.musicxml, .xml, .mxl) • Pentagramas, compases y cursor OSMD automáticos',
    otherFormatsHint: isEn
      ? 'Also supports multi-page PDF and JPG/PNG scans with visual markup assistant.'
      : 'También admite PDF multipágina y escaneos JPG/PNG con asistente visual.',
    confidenceTitle: isEn ? 'Automatic Detection Confidence' : 'Confianza de la detección automática',
    confidenceHigh: isEn ? 'High' : 'Alta',
    confidenceMedium: isEn ? 'Medium' : 'Media',
    confidenceReview: isEn ? 'Review recommended' : 'Revisión recomendada',
    confidenceHighDesc: isEn
      ? 'Staves, instrumentation, and measure structure were detected with high precision.'
      : 'Pentagramas, instrumentación y compases detectados con alta precisión.',
    confidenceMediumDesc: isEn
      ? 'Most systems were detected automatically. A quick check in Step 2 is suggested.'
      : 'La mayoría de sistemas se detectaron automáticamente. Se sugiere una revisión rápida en el Paso 2.',
    confidenceReviewDesc: isEn
      ? 'Low visual clarity or dense layout. Verify measure counts and alignment in Step 2.'
      : 'Baja nitidez o maquetación compleja. Verifica los compases y la alineación en el Paso 2.',
    metaLabel: isEn ? 'Metadata' : 'Metadatos',
    layoutLabel: isEn ? 'Layout' : 'Maquetación',
    uniformTitle: isEn ? 'Autofill uniform measures' : 'Autocompletar compases uniformes',
    uniformInputLabel: isEn ? 'Measures / system' : 'Compases / sistema',
    uniformApplyBtn: isEn ? 'Apply to page' : 'Aplicar a la página',
    uniformInvalidErr: isEn
      ? 'Enter a whole number between 1 and 64.'
      : 'Introduce un número entero entre 1 y 64.',
    uniformNoSystemsErr: isEn
      ? 'Add at least one system on this page first.'
      : 'Agrega al menos un sistema en esta página primero.',
    uniformSuccess: (n: number, count: number) =>
      isEn
        ? `Assigned ${n} measures/system across ${count} systems.`
        : `Se asignaron ${n} compases/sistema en ${count} sistemas.`,
  }

  const confidenceSummary = React.useMemo(() => {
    if (!analysisResult) return null
    const metaPct = Math.round((analysisResult.confidence?.metadata ?? 0) * 100)
    const layoutPct = Math.round((analysisResult.confidence?.layout ?? 0) * 100)
    const overallPct = Math.round(metaPct * 0.4 + layoutPct * 0.6)
    const tier: 'high' | 'medium' | 'review' =
      analysisResult.source === 'musicxml' || overallPct >= 85
        ? 'high'
        : overallPct >= 60
          ? 'medium'
          : 'review'
    return { metaPct, layoutPct, overallPct, tier }
  }, [analysisResult])

  useEffect(() => {
    supabase.auth.getUser().then(async ({ data }) => {
      if (!data.user) {
        router.replace(
          `/${locale}/login?next=${encodeURIComponent(`/${locale}/upload`)}&reason=auth_required`
        )
        return
      }
      setCurrentUser(data.user)
      setAuthChecked(true)

      // Consultar instrumento predeterminado del perfil del músico (opcional)
      try {
        const { data: profile } = await supabase
          .from('profiles')
          .select('default_instrument_id')
          .eq('id', data.user.id)
          .maybeSingle()

        if (profile?.default_instrument_id) {
          const { data: inst } = await supabase
            .from('instruments')
            .select('code')
            .eq('id', profile.default_instrument_id)
            .maybeSingle()

          if (inst?.code) {
            const label = tInst.has(inst.code) ? tInst(inst.code) : inst.code
            setDefaultProfileInstrument({ code: inst.code, name: label })
          }
        }
      } catch {
        /* opcional: no bloquear la carga si no existe instrumento predeterminado */
      }
    })
  }, [supabase, router, locale, tInst])

  // Detectar si el dispositivo permite captura con cámara
  useEffect(() => {
    let active = true
    const detectCameraSupport = async () => {
      if (typeof window === 'undefined' || typeof navigator === 'undefined') return
      const isTouchMobile =
        /Android|iPhone|iPad|iPod/i.test(navigator.userAgent) ||
        (navigator.maxTouchPoints > 1 && window.matchMedia?.('(pointer: coarse)').matches)
      const hasMediaDevices = Boolean(navigator.mediaDevices?.getUserMedia)

      if (!hasMediaDevices) {
        if (active) setCanUseCamera(Boolean(isTouchMobile))
        return
      }

      try {
        if (typeof navigator.mediaDevices.enumerateDevices === 'function') {
          const devices = await navigator.mediaDevices.enumerateDevices()
          const hasVideoInput = devices.some((d) => d.kind === 'videoinput')
          if (active) setCanUseCamera(hasVideoInput || Boolean(isTouchMobile))
        } else if (active) {
          setCanUseCamera(true)
        }
      } catch {
        if (active) setCanUseCamera(hasMediaDevices || Boolean(isTouchMobile))
      }
    }
    detectCameraSupport()
    return () => {
      active = false
    }
  }, [])

  // Loop de prueba interactiva del cursor nativo de OSMD en Paso 2 (sin drift con requestAnimationFrame)
  useEffect(() => {
    if (!isPreviewPlaying || step !== 'mark' || !musicXmlContent) {
      if (previewRafRef.current) {
        cancelAnimationFrame(previewRafRef.current)
        previewRafRef.current = null
      }
      previewAnchorRef.current = null
      return
    }

    const effectiveMax = Math.max(1, osmdVerifiedMeasures || totalMeasures || 1)
    const tsBeats = Math.max(1, parseInt((timeSignature || '4/4').split('/')[0], 10) || 4)
    const effectiveTempo = Math.min(260, Math.max(30, Number(tempo) || 120))
    const secondsPerMeasure = (tsBeats * 60) / effectiveTempo

    previewAnchorRef.current = {
      startedAtMs: performance.now(),
      startMeasure: previewMeasure >= effectiveMax ? 1 : previewMeasure,
    }
    if (previewMeasure >= effectiveMax) {
      setPreviewMeasure(1)
    }

    const tick = () => {
      const anchor = previewAnchorRef.current
      if (!anchor) return
      const elapsedSec = Math.max(0, (performance.now() - anchor.startedAtMs) / 1000)
      const nextMeasure = anchor.startMeasure + Math.floor(elapsedSec / secondsPerMeasure)
      if (nextMeasure >= effectiveMax) {
        setPreviewMeasure(effectiveMax)
        setIsPreviewPlaying(false)
        return
      }
      setPreviewMeasure((prev) => (prev === nextMeasure ? prev : nextMeasure))
      previewRafRef.current = requestAnimationFrame(tick)
    }

    previewRafRef.current = requestAnimationFrame(tick)
    return () => {
      if (previewRafRef.current) {
        cancelAnimationFrame(previewRafRef.current)
        previewRafRef.current = null
      }
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [isPreviewPlaying, step, musicXmlContent, tempo, timeSignature, osmdVerifiedMeasures, totalMeasures])

  // Transcribir PDF/imagen a MusicXML en Paso 2 para verificar OSMD antes de guardar
  const handleTranscribePreviewToOmr = async () => {
    if (isTranscribingPreview) return
    setIsTranscribingPreview(true)
    setOmrPreviewError(null)
    setIsPreviewPlaying(false)

    try {
      const { data: sessionData } = await supabase.auth.getSession()
      const token = sessionData.session?.access_token
      if (!token) {
        throw new Error(t('authRequiredSave'))
      }

      const hintsPayload = {
        title: title.trim() || undefined,
        composer: composer.trim() || undefined,
        keySignature,
        timeSignature,
        tempoBpm: tempo,
        instruments: parts.map((p) => p.name).filter(Boolean),
      }

      let res: Response
      if (fileType === 'pdf' && fileRef.current) {
        const fd = new FormData()
        fd.append('file', fileRef.current)
        fd.append('hints', JSON.stringify(hintsPayload))
        res = await fetch('/api/scores/transcribe-omr', {
          method: 'POST',
          headers: { Authorization: `Bearer ${token}` },
          body: fd,
        })
      } else if (pageImages.length > 0) {
        res = await fetch('/api/scores/transcribe-omr', {
          method: 'POST',
          headers: {
            'Content-Type': 'application/json',
            Authorization: `Bearer ${token}`,
          },
          body: JSON.stringify({
            images: pageImages.slice(0, 8).map((p) => p.dataUrl),
            hints: hintsPayload,
          }),
        })
      } else {
        throw new Error(t('selectFileStep1'))
      }

      const json = await res.json()
      if (!res.ok || !json.ok || !json.musicXml) {
        throw new Error(json.error || t('omrPreviewErrorFallback'))
      }

      setMusicXmlContent(json.musicXml)
      setPreviewMeasure(1)
      setOsmdVerifiedMeasures(null)
      setOmrPreviewInfo({
        providerUsed: json.providerUsed || 'homr-tromr',
        measuresExtracted: Number(json.measuresExtracted) || totalMeasures,
        pagesTranscribed: Number(json.pagesTranscribed) || Math.max(1, pageImages.length),
      })
      if (typeof json.measuresExtracted === 'number' && json.measuresExtracted > 0) {
        setTotalMeasures(json.measuresExtracted)
      }
      setAnalysisResult((prev) => {
        if (!prev) return prev
        const nextLayout = 1.0
        const nextMeta = Math.max(prev.confidence.metadata, 0.9)
        const nextOverall = Math.round((nextMeta * 0.4 + nextLayout * 0.6) * 100)
        setAutoDetectedBadge(
          parts.length > 1
            ? t('autoDetectedMulti', { count: parts.length, conf: nextOverall })
            : t('autoDetectedSingle', { conf: nextOverall })
        )
        return {
          ...prev,
          confidence: { metadata: nextMeta, layout: nextLayout },
        }
      })
      setViewMode('digital')
    } catch (err: any) {
      setOmrPreviewError(err?.message || t('omrPreviewErrorFallback'))
    } finally {
      setIsTranscribingPreview(false)
    }
  }

  // Obtener los sistemas de la página actualmente visible
  const activePageObj = pagesData.find((p) => p.pageNumber === currentPage)
  const currentSystems = activePageObj?.systems || []

  const runMetadataEnrichment = async (opts: {
    images?: Array<{ dataUrl: string }>
    hints?: { title?: string; composer?: string; fileName?: string }
    currentPartsCount?: number
  }) => {
    setIsEnriching(true)
    setEnrichmentBadge(null)
    try {
      const { data: sessionData } = await supabase.auth.getSession()
      const token = sessionData.session?.access_token
      if (!token) return

      const rawImages = opts.images || []
      const selectedUrls: string[] = []
      if (rawImages.length > 0) {
        selectedUrls.push(await compressDataUrlForVision(rawImages[0].dataUrl))
        const keyCrop = await cropKeySignatureForVision(rawImages[0].dataUrl)
        if (keyCrop) selectedUrls.push(keyCrop)
        if (rawImages.length > 1) {
          selectedUrls.push(await compressDataUrlForVision(rawImages[rawImages.length - 1].dataUrl))
        }
      }

      const res = await fetch('/api/scores/enrich-metadata', {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          Authorization: `Bearer ${token}`,
        },
        body: JSON.stringify({
          images: selectedUrls,
          hints: opts.hints,
        }),
      })

      if (!res.ok) return
      const data = await res.json()
      if (!data?.ok || !data?.metadata) return

      const m = data.metadata
      let filledAny = false
      if (m.title) { setTitle(m.title); filledAny = true }
      if (m.composer) { setComposer(m.composer); filledAny = true }
      if (m.catalogRef) { setCatalogRef(m.catalogRef); filledAny = true }
      if (m.keySignature && KEY_SIGNATURES.includes(m.keySignature)) {
        setKeySignature(m.keySignature)
        filledAny = true
      }
      if (m.timeSignature && TIME_SIGNATURES.includes(m.timeSignature)) {
        setTimeSignature(m.timeSignature)
        filledAny = true
      }
      if (typeof m.tempoBpm === 'number' && m.tempoBpm >= 30 && m.tempoBpm <= 320) {
        setTempo(m.tempoBpm)
        filledAny = true
      }
      if (typeof m.totalMeasures === 'number' && m.totalMeasures >= 1 && m.totalMeasures <= 9999) {
        setTotalMeasures(m.totalMeasures)
        filledAny = true
      }
      if (Array.isArray(m.instruments) && m.instruments.length > 0 && (opts.currentPartsCount ?? parts.length) <= 1) {
        const TWO_HANDS_RE = /\b(piano|arpa|harp|[oó]rgano|organ|acorde[oó]n|accordion|clavec[ií]n|harpsichord|celesta|marimba|teclado|keyboard)\b/i
        setParts(
          m.instruments.map((inst: string, idx: number) => {
            const twoHands = Boolean(m.isTwoHands && m.instruments.length === 1) || TWO_HANDS_RE.test(inst)
            return {
              name: inst,
              instrumentCode: twoHands ? 'piano' : 'violin_1',
              partOrder: idx + 1,
              isTwoHands: twoHands || undefined,
              staffCount: twoHands ? 2 : 1,
            }
          })
        )
        setSelectedPartIndex(0)
        filledAny = true
      } else if (m.isTwoHands && parts.length === 1 && !parts[0].isTwoHands) {
        setParts((prev) =>
          prev.map((p, idx) =>
            idx === 0
              ? {
                  ...p,
                  name: p.name === allInstrumentsLabel ? 'Piano' : p.name,
                  instrumentCode: p.instrumentCode || 'piano',
                  isTwoHands: true,
                  staffCount: 2,
                }
              : p
          )
        )
        filledAny = true
      }

      const sourcesList: string[] = []
      if (data.visionProviderUsed) sourcesList.push(data.visionProviderUsed)
      if (Array.isArray(data.catalogSourcesUsed)) {
        for (const s of data.catalogSourcesUsed) {
          if (s === 'musicbrainz') sourcesList.push('MusicBrainz')
          else if (s === 'openopus') sourcesList.push('OpenOpus')
          else sourcesList.push(s)
        }
      }

      if (filledAny) {
        // Recalcular confianza de metadatos tras el enriquecimiento IA/Catálogo para reflejar la precisión real
        let enrichedMetaConf = 0
        if (m.title || opts.hints?.title) enrichedMetaConf += 0.3
        if (m.composer || opts.hints?.composer) enrichedMetaConf += 0.25
        if (m.keySignature || m.timeSignature) enrichedMetaConf += 0.2
        if ((Array.isArray(m.instruments) && m.instruments.length > 0) || m.isTwoHands) enrichedMetaConf += 0.15
        if (m.tempoBpm || m.catalogRef || m.totalMeasures) enrichedMetaConf += 0.1
        enrichedMetaConf = Math.min(1.0, enrichedMetaConf)

        setAnalysisResult((prev) => {
          if (!prev) return prev
          const nextMeta = Math.max(prev.confidence.metadata, enrichedMetaConf)
          const nextLayout = prev.confidence.layout
          const nextOverall = Math.round((nextMeta * 0.4 + nextLayout * 0.6) * 100)
          const resolvedPartsCount =
            Array.isArray(m.instruments) && m.instruments.length > 0
              ? m.instruments.length
              : prev.parts.length
          setAutoDetectedBadge(
            resolvedPartsCount > 1
              ? t('autoDetectedMulti', { count: resolvedPartsCount, conf: nextOverall })
              : t('autoDetectedSingle', { conf: nextOverall })
          )
          return {
            ...prev,
            confidence: {
              metadata: nextMeta,
              layout: nextLayout,
            },
          }
        })
      }

      if (filledAny && sourcesList.length > 0) {
        setEnrichmentBadge(t('enrichedBadge', { sources: sourcesList.join(' + ') }))
      } else if (!filledAny && !opts.images?.length) {
        setEnrichmentBadge(t('enrichNotFound'))
      }
    } catch (err) {
      console.warn('Error en enriquecimiento en línea:', err)
    } finally {
      setIsEnriching(false)
    }
  }

  const handleFileChange = async (e: React.ChangeEvent<HTMLInputElement>) => {
    if (e.target.files && e.target.files[0]) {
      const selectedFile = e.target.files[0]
      fileRef.current = selectedFile
      setScannedPages([])
      setFileName(selectedFile.name)
      setFileError(null)
      setSaveError(null)
      setEnrichmentBadge(null)
      setOmrPreviewError(null)
      setOmrPreviewInfo(null)
      setOsmdVerifiedMeasures(null)
      setPreviewMeasure(1)
      setIsPreviewPlaying(false)
      setIsAnalyzing(true)
      setAnalysisProgress(10)
      setAnalysisStage(t('startingRead'))

      try {
        const output: ProcessedScoreOutput = await processScoreFile(selectedFile, (stage, prog) => {
          setAnalysisStage(stage)
          setAnalysisProgress(Math.min(85, prog))
        })

        setFileType(output.fileType)
        setAnalysisResult(output.analysis)
        setPageImages(output.pageImages)
        setCurrentPage(1)

        if (output.fileType === 'musicxml') {
          try {
            const xml = output.musicXmlContent ?? (await selectedFile.text())
            setMusicXmlContent(xml)
            setViewMode('digital')
          } catch {
            /* ignore */
          }
        } else {
          setMusicXmlContent(null)
          setViewMode('uploaded')
        }

        // Rellenar automáticamente los metadatos detectados localmente
        if (output.analysis.title) setTitle(output.analysis.title)
        if (output.analysis.composer) setComposer(output.analysis.composer)
        if (output.analysis.catalogRef) setCatalogRef(output.analysis.catalogRef)
        if (output.analysis.keySignature) setKeySignature(output.analysis.keySignature)
        if (output.analysis.timeSignature) setTimeSignature(output.analysis.timeSignature)
        if (output.analysis.tempoBpm) setTempo(output.analysis.tempoBpm)
        if (output.analysis.totalMeasures) setTotalMeasures(output.analysis.totalMeasures)

        // Asignar sistemas detectados
        if (output.analysis.pages && output.analysis.pages.length > 0) {
          setPagesData(output.analysis.pages)
        }

        const confPct = Math.round((output.analysis.confidence.metadata * 0.4 + output.analysis.confidence.layout * 0.6) * 100)
        
        const detectedParts = output.analysis.parts && output.analysis.parts.length > 0
          ? output.analysis.parts.map((p, idx) => ({
              name: p.name,
              instrumentCode: p.instrumentCode || (p.isTwoHands ? 'piano' : 'violin_1'),
              partOrder: idx + 1,
              isTwoHands: p.isTwoHands,
              staffCount: p.staffCount,
            }))
          : [{ name: allInstrumentsLabel, partOrder: 1, instrumentCode: 'piano' }]
        setParts(detectedParts)
        setSelectedPartIndex(0)

        if (detectedParts.length > 1) {
          setAutoDetectedBadge(t('autoDetectedMulti', { count: detectedParts.length, conf: confPct }))
        } else {
          setAutoDetectedBadge(t('autoDetectedSingle', { conf: confPct }))
        }
        if (output.fileType !== 'musicxml') {
          setViewMode('uploaded')
        }

        // Para PDF e Imágenes, consultar automáticamente Visión IA (failover) + MusicBrainz/OpenOpus
        if (output.fileType !== 'musicxml') {
          setAnalysisStage(t('enrichingStage'))
          setAnalysisProgress(92)
          await runMetadataEnrichment({
            images: output.pageImages,
            hints: {
              title: output.analysis.title,
              composer: output.analysis.composer,
              fileName: selectedFile.name,
            },
            currentPartsCount: detectedParts.length,
          })
          setAnalysisProgress(100)
        }
      } catch (err: any) {
        console.warn('Error en análisis automático:', err)
        setFileError(err?.message || t('analysisFallbackError'))
      } finally {
        setIsAnalyzing(false)
      }
    }
  }

  const handleScannedPagesComplete = async (capturedPages: ScannedScorePage[]) => {
    setScannerOpen(false)
    setScannerInitialRawUrl(null)
    if (!capturedPages || capturedPages.length === 0) return

    setScannedPages(capturedPages)
    const generatedName =
      capturedPages.length === 1
        ? isEn
          ? 'scanned-score-page-1.jpg'
          : 'partitura-escaneada-pag-1.jpg'
        : isEn
          ? `scanned-score-${capturedPages.length}-pages.jpg`
          : `partitura-escaneada-${capturedPages.length}-pags.jpg`

    const primaryFile = dataUrlToFile(capturedPages[0].optimizedDataUrl, generatedName)
    fileRef.current = primaryFile
    setFileName(generatedName)
    setFileError(null)
    setSaveError(null)
    setEnrichmentBadge(null)
    setOmrPreviewError(null)
    setOmrPreviewInfo(null)
    setOsmdVerifiedMeasures(null)
    setPreviewMeasure(1)
    setIsPreviewPlaying(false)
    setIsAnalyzing(true)
    setAnalysisProgress(10)
    setAnalysisStage(t('startingRead'))

    try {
      const output: ProcessedScoreOutput = await processScoreImages(
        capturedPages.map((p) => ({
          dataUrl: p.optimizedDataUrl,
          width: p.width,
          height: p.height,
        })),
        (stage, prog) => {
          setAnalysisStage(stage)
          setAnalysisProgress(Math.min(85, prog))
        }
      )

      setFileType('image')
      setMusicXmlContent(null)
      setViewMode('uploaded')
      setAnalysisResult(output.analysis)
      setPageImages(output.pageImages)
      setCurrentPage(1)

      if (output.analysis.title) setTitle(output.analysis.title)
      if (output.analysis.composer) setComposer(output.analysis.composer)
      if (output.analysis.catalogRef) setCatalogRef(output.analysis.catalogRef)
      if (output.analysis.keySignature) setKeySignature(output.analysis.keySignature)
      if (output.analysis.timeSignature) setTimeSignature(output.analysis.timeSignature)
      if (output.analysis.tempoBpm) setTempo(output.analysis.tempoBpm)
      if (output.analysis.totalMeasures) setTotalMeasures(output.analysis.totalMeasures)

      if (output.analysis.pages && output.analysis.pages.length > 0) {
        setPagesData(output.analysis.pages)
      }

      const confPct = Math.round(
        (output.analysis.confidence.metadata * 0.4 + output.analysis.confidence.layout * 0.6) * 100
      )

      const fallbackPart = defaultProfileInstrument
        ? {
            name: defaultProfileInstrument.name,
            instrumentCode: defaultProfileInstrument.code,
            partOrder: 1,
          }
        : { name: allInstrumentsLabel, partOrder: 1, instrumentCode: 'piano' }

      const detectedParts =
        output.analysis.parts && output.analysis.parts.length > 0
          ? output.analysis.parts.map((p, idx) => ({
              name: p.name,
              instrumentCode: p.instrumentCode || (p.isTwoHands ? 'piano' : defaultProfileInstrument?.code || 'violin_1'),
              partOrder: idx + 1,
              isTwoHands: p.isTwoHands,
              staffCount: p.staffCount,
            }))
          : [fallbackPart]

      setParts(detectedParts)
      setSelectedPartIndex(0)

      if (detectedParts.length > 1) {
        setAutoDetectedBadge(t('autoDetectedMulti', { count: detectedParts.length, conf: confPct }))
      } else {
        setAutoDetectedBadge(t('autoDetectedSingle', { conf: confPct }))
      }

      setAnalysisStage(t('enrichingStage'))
      setAnalysisProgress(92)
      await runMetadataEnrichment({
        images: output.pageImages,
        hints: {
          title: output.analysis.title,
          composer: output.analysis.composer,
          fileName: generatedName,
        },
        currentPartsCount: detectedParts.length,
      })
      setAnalysisProgress(100)
    } catch (err: any) {
      console.warn('Error procesando partitura escaneada:', err)
      setFileError(err?.message || t('analysisFallbackError'))
    } finally {
      setIsAnalyzing(false)
    }
  }

  const handleUpdatePart = (
    index: number,
    updates: Partial<{
      name: string
      instrumentCode: string
      partOrder: number
      isTwoHands: boolean
      staffCount: number
    }>
  ) => {
    setParts((prev) => prev.map((p, i) => (i === index ? { ...p, ...updates } : p)))
  }

  const handleAddPart = () => {
    setParts((prev) => [
      ...prev,
      {
        name: t('defaultPartName', { num: prev.length + 1 }),
        instrumentCode: 'violin_1',
        partOrder: prev.length + 1,
      },
    ])
  }

  const handleRemovePart = (index: number) => {
    if (parts.length <= 1) return
    setParts((prev) => prev.filter((_, i) => i !== index).map((p, i) => ({ ...p, partOrder: i + 1 })))
    if (selectedPartIndex >= parts.length - 1) {
      setSelectedPartIndex(Math.max(0, parts.length - 2))
    }
  }

  const handleUpdateStaffY = (systemOrder: number, staffIndex: number, deltaY: number) => {
    setPagesData((prev) =>
      prev.map((p) => {
        if (p.pageNumber === currentPage) {
          return {
            ...p,
            systems: p.systems.map((s) => {
              if (s.systemOrder === systemOrder && s.staves && s.staves[staffIndex]) {
                const updatedStaves = [...s.staves]
                const st = updatedStaves[staffIndex]
                updatedStaves[staffIndex] = {
                  ...st,
                  bboxY: Math.max(0, Math.min(0.95, st.bboxY + deltaY)),
                }
                return { ...s, staves: updatedStaves }
              }
              return s
            }),
          }
        }
        return p
      })
    )
  }

  const handleAddSystem = () => {
    const lastMeasure = currentSystems.length > 0
      ? currentSystems[currentSystems.length - 1].measureStart + currentSystems[currentSystems.length - 1].measureCount
      : 1

    const newSysOrder = currentSystems.length + 1
    const bboxY = Math.min(0.85, 0.12 + (newSysOrder - 1) * 0.18)

    // Si hay varias partes configuradas, crear un staff para cada una dentro del sistema
    const staves = parts.map((part, pIdx) => {
      const staffHeight = Math.min(0.12, 0.14 / Math.max(1, parts.length))
      const staffY = bboxY + pIdx * staffHeight
      return {
        staffOrder: pIdx + 1,
        bboxX: 0.04,
        bboxY: staffY,
        bboxW: 0.92,
        bboxH: staffHeight * 0.85,
        partName: part.name,
        confidence: 1.0,
      }
    })

    const newSystem = {
      systemOrder: newSysOrder,
      measureStart: lastMeasure,
      measureCount: 4,
      bboxX: 0.04,
      bboxY,
      bboxW: 0.92,
      bboxH: 0.14,
      staves: staves.length > 0 ? staves : [
        {
          staffOrder: 1,
          bboxX: 0.04,
          bboxY: bboxY + 0.02,
          bboxW: 0.92,
          bboxH: 0.1,
          partName: allInstrumentsLabel,
          confidence: 1.0,
        },
      ],
      measures: [
        { measureNumber: lastMeasure, xStart: 0.04, xEnd: 0.27 },
        { measureNumber: lastMeasure + 1, xStart: 0.27, xEnd: 0.5 },
        { measureNumber: lastMeasure + 2, xStart: 0.5, xEnd: 0.73 },
        { measureNumber: lastMeasure + 3, xStart: 0.73, xEnd: 0.96 },
      ],
      confidence: 1.0,
    }

    setPagesData((prev) =>
      prev.map((p) => {
        if (p.pageNumber === currentPage) {
          return { ...p, systems: [...p.systems, newSystem] }
        }
        return p
      })
    )
  }

  const handleRemoveSystem = (systemOrder: number) => {
    setPagesData((prev) =>
      prev.map((p) => {
        if (p.pageNumber === currentPage) {
          return { ...p, systems: p.systems.filter((s) => s.systemOrder !== systemOrder) }
        }
        return p
      })
    )
  }

  const handleUpdateSystem = (systemOrder: number, updates: Partial<(typeof currentSystems)[0]>) => {
    setPagesData((prev) =>
      prev.map((p) => {
        if (p.pageNumber === currentPage) {
          return {
            ...p,
            systems: p.systems.map((s) => (s.systemOrder === systemOrder ? { ...s, ...updates } : s)),
          }
        }
        return p
      })
    )
  }

  const handleAutofillUniformMeasures = () => {
    setUniformMeasuresError(null)
    setUniformAppliedNotice(null)

    const trimmed = uniformMeasuresInput.trim()
    if (!/^\d+$/.test(trimmed)) {
      setUniformMeasuresError(uploadUxCopy.uniformInvalidErr)
      return
    }
    const parsed = parseInt(trimmed, 10)
    if (Number.isNaN(parsed) || parsed < 1 || parsed > 64) {
      setUniformMeasuresError(uploadUxCopy.uniformInvalidErr)
      return
    }

    if (currentSystems.length === 0) {
      setUniformMeasuresError(uploadUxCopy.uniformNoSystemsErr)
      return
    }

    const startMeasure = Math.max(1, currentSystems[0]?.measureStart || 1)
    setPagesData((prev) =>
      prev.map((p) => {
        if (p.pageNumber !== currentPage) return p
        const updatedSystems = p.systems.map((sys, idx) => {
          const sysStart = startMeasure + idx * parsed
          const width = 0.92 / parsed
          const measures = Array.from({ length: parsed }, (_, mIdx) => ({
            measureNumber: sysStart + mIdx,
            xStart: Number((0.04 + mIdx * width).toFixed(4)),
            xEnd: Number((0.04 + (mIdx + 1) * width).toFixed(4)),
          }))
          return {
            ...sys,
            measureStart: sysStart,
            measureCount: parsed,
            measures,
          }
        })
        return { ...p, systems: updatedSystems }
      })
    )

    setUniformAppliedNotice(uploadUxCopy.uniformSuccess(parsed, currentSystems.length))
    setTimeout(() => setUniformAppliedNotice(null), 4000)
  }

  const handleSaveScore = async () => {
    if (isSaving) return
    setSaveError(null)

    const file = fileRef.current
    if (!file) {
      setSaveError(t('selectFileStep1'))
      setStep('meta')
      return
    }
    if (!title.trim()) {
      setSaveError(t('titleRequiredError'))
      setStep('meta')
      return
    }

    setIsSaving(true)
    try {
      const { data: sessionData } = await supabase.auth.getSession()
      const token = sessionData.session?.access_token
      if (!token) {
        setSaveError(t('authRequiredSave'))
        return
      }

      const formData = new FormData()
      formData.append('file', file)
      formData.append('title', title.trim())
      formData.append('composer', composer.trim())
      if (catalogRef.trim()) formData.append('catalogRef', catalogRef.trim())
      formData.append('keySignature', keySignature)
      formData.append('timeSignature', timeSignature)
      formData.append('tempo', String(tempo))
      formData.append('totalMeasures', String(totalMeasures))
      formData.append('pageCount', String(Math.max(1, pagesData.length || pageImages.length || 1)))

      // Partes configuradas por el usuario
      formData.append('parts', JSON.stringify(parts))

      // Páginas, sistemas, staves y measures
      formData.append('pages', JSON.stringify(pagesData))

      // Mapa de repeticiones y saltos
      if (analysisResult?.playbackMap && analysisResult.playbackMap.length > 0) {
        formData.append('playbackMap', JSON.stringify(analysisResult.playbackMap))
      }

      // Imágenes de las páginas renderizadas en canvas
      if (pageImages.length > 0) {
        formData.append('pageImages', JSON.stringify(pageImages.map((p) => ({ pageNumber: p.pageNumber, dataUrl: p.dataUrl }))))
      }

      // Si ya transcribimos y verificamos el MusicXML en Paso 2, enviarlo para evitar duplicar OMR al guardar
      if (fileType !== 'musicxml' && musicXmlContent) {
        formData.append('preTranscribedMusicXml', musicXmlContent)
        if (omrPreviewInfo?.providerUsed) {
          formData.append('preTranscribedProvider', omrPreviewInfo.providerUsed)
        }
      }

      setIsPreviewPlaying(false)

      const res = await fetch('/api/scores/upload', {
        method: 'POST',
        headers: {
          Authorization: `Bearer ${token}`,
        },
        body: formData,
      })

      const json = await res.json()
      if (!res.ok || !json.ok) {
        throw new Error(json.error || t('saveError'))
      }

      router.push(`/${locale}/library`)
    } catch (e: any) {
      setSaveError(e?.message || t('saveError'))
    } finally {
      setIsSaving(false)
    }
  }

  const activePageImage = pageImages.find((p) => p.pageNumber === currentPage)?.dataUrl

  return (
    <main className="min-h-screen bg-slate-950 p-6 sm:p-10">
      <div className="max-w-5xl mx-auto">
        <div className="flex items-center justify-between gap-4 mb-6">
          <Link href={`/${locale}/library`} className="inline-flex items-center gap-2 text-sm text-slate-400 hover:text-amber-400 transition-colors">
            <ArrowLeft className="w-4 h-4" />
            <span>{t('backToLibrary')}</span>
          </Link>
          <LanguageSwitcher />
        </div>

        <div className="flex items-center justify-between mb-8">
          <div>
            <h1 className="text-2xl sm:text-3xl font-bold text-slate-100">{t('title')}</h1>
            <p className="text-sm text-slate-400">
              {step === 'meta'
                ? t('step1Subtitle')
                : t('step2Subtitle')}
            </p>
          </div>
          {autoDetectedBadge && (
            <span className="hidden sm:inline-flex items-center gap-1.5 px-3 py-1 rounded-full bg-amber-500/10 border border-amber-500/30 text-amber-400 text-xs font-medium">
              <Sparkles className="w-3.5 h-3.5" />
              {autoDetectedBadge}
            </span>
          )}
        </div>

        {step === 'meta' ? (
          <Card className="border-amber-500/20">
            <CardHeader>
              <CardTitle>{t('cardTitle')}</CardTitle>
              <CardDescription>
                {t('cardDesc')}
              </CardDescription>
            </CardHeader>

            {authChecked && !currentUser && (
              <div className="mb-6 p-4 rounded-2xl bg-amber-950/20 border border-amber-500/30 flex flex-col sm:flex-row items-start sm:items-center justify-between gap-3 text-amber-200">
                <div className="flex items-center gap-3">
                  <div className="p-2 rounded-xl bg-amber-500/10 text-amber-400">
                    <AlertCircle className="w-5 h-5 shrink-0" />
                  </div>
                  <div>
                    <p className="text-sm font-semibold">{t('authTitle')}</p>
                    <p className="text-xs text-amber-400/80">
                      {t('authDesc')}
                    </p>
                  </div>
                </div>
                <div className="flex items-center gap-2 shrink-0">
                  <Link
                    href={`/${locale}/login`}
                    className="px-3.5 py-1.5 rounded-xl bg-amber-500 text-slate-950 font-bold text-xs hover:bg-amber-400 transition-colors"
                  >
                    {t('signIn')}
                  </Link>
                </div>
              </div>
            )}

            {saveError && (
              <div role="alert" className="mb-4 flex items-start gap-2 rounded-xl border border-rose-500/40 bg-rose-950/20 px-4 py-3 text-xs font-medium text-rose-300">
                <AlertCircle className="w-4 h-4 mt-0.5 shrink-0" />
                <span>{saveError}</span>
              </div>
            )}

            <form
              noValidate
              onSubmit={(e) => {
                e.preventDefault()
                let hasError = false

                if (!fileName) {
                  setFileError(t('fileRequiredError'))
                  hasError = true
                }
                if (!title.trim()) {
                  setTitleError(t('titleRequiredError'))
                  hasError = true
                } else {
                  setTitleError(null)
                }
                if (!copyrightAccepted) {
                  setConsentError(t('copyrightRequiredError'))
                  hasError = true
                }

                if (!hasError) {
                  setStep('mark')
                }
              }}
              className="space-y-6"
            >
              {/* File Upload Box */}
              <div className="space-y-3">
                {/* Destacado MusicXML Recomendado */}
                <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-2.5 rounded-2xl border border-emerald-500/35 bg-emerald-950/20 px-4 py-3">
                  <div className="flex items-start sm:items-center gap-2.5">
                    <div className="p-2 rounded-xl bg-emerald-500/15 border border-emerald-500/30 text-emerald-400 shrink-0">
                      <FileCode2 className="w-4 h-4" />
                    </div>
                    <div className="space-y-0.5">
                      <span className="inline-flex items-center gap-1.5 px-2.5 py-0.5 rounded-full bg-emerald-500/20 border border-emerald-400/40 text-emerald-300 text-[11px] font-bold">
                        <Sparkles className="w-3 h-3" />
                        {uploadUxCopy.musicXmlBadge}
                      </span>
                      <p className="text-xs text-slate-300">{uploadUxCopy.musicXmlFormats}</p>
                    </div>
                  </div>
                </div>

                <div
                  className={`border-2 border-dashed rounded-2xl p-8 text-center transition-all cursor-pointer relative ${
                    fileError
                      ? 'border-rose-500/80 bg-rose-950/15 hover:border-rose-400 shadow-sm shadow-rose-950/40'
                      : 'border-slate-800 hover:border-amber-500/50 bg-slate-900/50'
                  }`}
                >
                  <input
                    type="file"
                    accept="application/pdf,image/*,.xml,.musicxml,.mxl"
                    onChange={handleFileChange}
                    className="absolute inset-0 opacity-0 cursor-pointer"
                  />
                  <Upload className={`w-10 h-10 mx-auto mb-3 ${fileError ? 'text-rose-400' : 'text-amber-500'}`} />
                  <p className="text-sm font-semibold text-slate-200">
                    {fileName ? fileName : t('dropzonePrompt')}
                  </p>
                  <p className="text-xs text-slate-500 mt-1">
                    {uploadUxCopy.otherFormatsHint}
                  </p>
                </div>

                {/* Acciones de Escáner con Cámara y Optimización de Imagen */}
                {(canUseCamera ||
                  scannedPages.length > 0 ||
                  (fileType === 'image' && pageImages.length > 0 && !isAnalyzing)) && (
                  <div className="flex flex-col sm:flex-row flex-wrap items-stretch sm:items-center gap-2.5">
                    {canUseCamera && (
                      <button
                        type="button"
                        onClick={() => {
                          setScannerInitialRawUrl(null)
                          setScannerOpen(true)
                        }}
                        className="flex-1 sm:flex-none inline-flex items-center justify-center gap-2 px-4 py-3 rounded-xl bg-amber-500/15 hover:bg-amber-500/25 border border-amber-500/40 text-amber-300 text-xs font-bold transition-colors min-h-[48px]"
                      >
                        <Camera className="w-4 h-4 shrink-0" />
                        <span>
                          {scannedPages.length > 0
                            ? tScanner('manageScannedPagesBtn', { count: scannedPages.length })
                            : tScanner('openCameraBtn')}
                        </span>
                      </button>
                    )}

                    {!canUseCamera && scannedPages.length > 0 && (
                      <button
                        type="button"
                        onClick={() => {
                          setScannerInitialRawUrl(null)
                          setScannerOpen(true)
                        }}
                        className="flex-1 sm:flex-none inline-flex items-center justify-center gap-2 px-4 py-3 rounded-xl bg-amber-500/15 hover:bg-amber-500/25 border border-amber-500/40 text-amber-300 text-xs font-bold transition-colors min-h-[48px]"
                      >
                        <Crop className="w-4 h-4 shrink-0" />
                        <span>{tScanner('manageScannedPagesBtn', { count: scannedPages.length })}</span>
                      </button>
                    )}

                    {fileType === 'image' &&
                      pageImages.length > 0 &&
                      scannedPages.length === 0 &&
                      !isAnalyzing && (
                        <button
                          type="button"
                          onClick={() => {
                            setScannerInitialRawUrl(pageImages[0].dataUrl)
                            setScannerOpen(true)
                          }}
                          className="flex-1 sm:flex-none inline-flex items-center justify-center gap-2 px-4 py-3 rounded-xl bg-slate-900 hover:bg-slate-800 border border-slate-700 hover:border-amber-500/40 text-slate-200 text-xs font-semibold transition-colors min-h-[48px]"
                        >
                          <Crop className="w-4 h-4 text-amber-400 shrink-0" />
                          <span>{tScanner('optimizeUploadedImageBtn')}</span>
                        </button>
                      )}
                  </div>
                )}

                {isAnalyzing && (
                  <div className="mt-4 p-4 rounded-xl bg-slate-900 border border-amber-500/30 flex items-center gap-3">
                    <Loader2 className="w-5 h-5 text-amber-400 animate-spin shrink-0" />
                    <div className="flex-1 space-y-1">
                      <div className="flex justify-between text-xs text-slate-300">
                        <span>{analysisStage}</span>
                        <span className="text-amber-400 font-mono">{analysisProgress}%</span>
                      </div>
                      <div className="w-full h-1.5 rounded-full bg-slate-800 overflow-hidden">
                        <div
                          className="h-full bg-gradient-to-r from-amber-500 to-amber-400 transition-all duration-300"
                          style={{ width: `${analysisProgress}%` }}
                        />
                      </div>
                    </div>
                  </div>
                )}

                {/* Indicador visual de confianza de detección automática */}
                {confidenceSummary && !isAnalyzing && (
                  <div
                    className={`rounded-2xl border p-4 space-y-2.5 ${
                      confidenceSummary.tier === 'high'
                        ? 'border-emerald-500/35 bg-emerald-950/15'
                        : confidenceSummary.tier === 'medium'
                          ? 'border-amber-500/35 bg-amber-950/15'
                          : 'border-rose-500/40 bg-rose-950/15'
                    }`}
                  >
                    <div className="flex flex-wrap items-center justify-between gap-2">
                      <div className="flex items-center gap-2">
                        {confidenceSummary.tier === 'high' ? (
                          <ShieldCheck className="w-4 h-4 text-emerald-400 shrink-0" />
                        ) : confidenceSummary.tier === 'medium' ? (
                          <Sparkles className="w-4 h-4 text-amber-400 shrink-0" />
                        ) : (
                          <AlertTriangle className="w-4 h-4 text-rose-400 shrink-0" />
                        )}
                        <span className="text-xs font-semibold text-slate-200">
                          {uploadUxCopy.confidenceTitle}
                        </span>
                        <span
                          className={`px-2 py-0.5 rounded-full text-[11px] font-bold border ${
                            confidenceSummary.tier === 'high'
                              ? 'bg-emerald-500/15 border-emerald-500/40 text-emerald-300'
                              : confidenceSummary.tier === 'medium'
                                ? 'bg-amber-500/15 border-amber-500/40 text-amber-300'
                                : 'bg-rose-500/15 border-rose-500/40 text-rose-300'
                          }`}
                        >
                          {confidenceSummary.tier === 'high'
                            ? uploadUxCopy.confidenceHigh
                            : confidenceSummary.tier === 'medium'
                              ? uploadUxCopy.confidenceMedium
                              : uploadUxCopy.confidenceReview}{' '}
                          ({confidenceSummary.overallPct}%)
                        </span>
                      </div>

                      <div className="flex items-center gap-2 text-[11px] font-mono text-slate-400">
                        <span>
                          {uploadUxCopy.metaLabel}: <strong className="text-slate-200">{confidenceSummary.metaPct}%</strong>
                        </span>
                        <span>•</span>
                        <span>
                          {uploadUxCopy.layoutLabel}: <strong className="text-slate-200">{confidenceSummary.layoutPct}%</strong>
                        </span>
                      </div>
                    </div>

                    <div className="w-full h-1.5 rounded-full bg-slate-900 overflow-hidden">
                      <div
                        className={`h-full transition-all duration-300 ${
                          confidenceSummary.tier === 'high'
                            ? 'bg-emerald-400'
                            : confidenceSummary.tier === 'medium'
                              ? 'bg-amber-400'
                              : 'bg-rose-400'
                        }`}
                        style={{ width: `${Math.max(8, Math.min(100, confidenceSummary.overallPct))}%` }}
                      />
                    </div>

                    <p className="text-xs text-slate-300">
                      {confidenceSummary.tier === 'high'
                        ? uploadUxCopy.confidenceHighDesc
                        : confidenceSummary.tier === 'medium'
                          ? uploadUxCopy.confidenceMediumDesc
                          : uploadUxCopy.confidenceReviewDesc}
                    </p>

                    {analysisResult?.warnings && analysisResult.warnings.length > 0 && (
                      <ul className="space-y-1 pt-1 border-t border-slate-800/60">
                        {analysisResult.warnings.slice(0, 3).map((warn, wIdx) => (
                          <li key={wIdx} className="flex items-start gap-1.5 text-[11px] text-amber-300/90">
                            <AlertCircle className="w-3.5 h-3.5 mt-0.5 shrink-0" />
                            <span>{warn}</span>
                          </li>
                        ))}
                      </ul>
                    )}
                  </div>
                )}

                {fileError && (
                  <p role="alert" className="flex items-center gap-1.5 text-xs font-medium text-rose-400 mt-2">
                    <AlertCircle className="w-3.5 h-3.5 text-rose-400 shrink-0" />
                    <span>{fileError}</span>
                  </p>
                )}
              </div>

              {/* Barra de Enriquecimiento con Visión IA y Catálogos Abiertos */}
              <div className="flex flex-wrap items-center justify-between gap-3 rounded-xl border border-slate-800 bg-slate-900/60 px-4 py-3">
                <div className="flex items-center gap-2 text-xs text-slate-300">
                  <Sparkles className="w-4 h-4 text-amber-400 shrink-0" />
                  <span>
                    {enrichmentBadge
                      ? enrichmentBadge
                      : t('enrichingStage')}
                  </span>
                </div>
                <Button
                  type="button"
                  variant="secondary"
                  size="sm"
                  disabled={isEnriching || isAnalyzing || (!pageImages.length && !title.trim() && !fileName)}
                  onClick={() =>
                    runMetadataEnrichment({
                      images: pageImages,
                      hints: {
                        title: title.trim() || undefined,
                        composer: composer.trim() || undefined,
                        fileName: fileName || undefined,
                      },
                      currentPartsCount: parts.length,
                    })
                  }
                >
                  {isEnriching ? (
                    <>
                      <Loader2 className="w-3.5 h-3.5 mr-1.5 animate-spin" />
                      {t('enrichingButton')}
                    </>
                  ) : (
                    <>
                      <Sparkles className="w-3.5 h-3.5 mr-1.5 text-amber-400" />
                      {t('enrichButton')}
                    </>
                  )}
                </Button>
              </div>

              {/* Form Metadata Fields */}
              <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
                <Input
                  label={t('workTitleLabel')}
                  required
                  placeholder={t('workTitlePlaceholder')}
                  value={title}
                  onChange={(e) => {
                    setTitle(e.target.value)
                    if (e.target.value.trim()) setTitleError(null)
                  }}
                  errorMessage={titleError || undefined}
                  helperText={!titleError && autoDetectedBadge ? t('autoDetectedHelper') : undefined}
                />

                <Input
                  label={t('composerLabel')}
                  placeholder={t('composerPlaceholder')}
                  value={composer}
                  onChange={(e) => setComposer(e.target.value)}
                  helperText={composer ? t('autoDetectedHelper') : undefined}
                />

                <Input
                  label={t('catalogRefLabel')}
                  placeholder={t('catalogRefPlaceholder')}
                  value={catalogRef}
                  onChange={(e) => setCatalogRef(e.target.value)}
                  helperText={t('catalogRefHelper')}
                />

                <Input
                  label={t('tempoLabel')}
                  type="number"
                  min={30}
                  max={320}
                  required
                  value={tempo}
                  onChange={(e) => setTempo(Number(e.target.value))}
                  helperText={t('tempoHelper')}
                />

                <div className="space-y-1.5">
                  <label htmlFor="keySignature" className="block text-sm font-medium text-slate-300">
                    {t('keySignatureLabel')}
                  </label>
                  <select
                    id="keySignature"
                    value={keySignature}
                    onChange={(e) => setKeySignature(e.target.value)}
                    className="w-full h-12 px-4 rounded-xl bg-slate-950 border border-slate-800 text-slate-100 focus:outline-none focus:border-amber-500 focus:ring-1 focus:ring-amber-500/40 text-sm appearance-none"
                  >
                    {KEY_SIGNATURES.map((k) => (
                      <option key={k} value={k}>
                        {tKeys.has(k) ? tKeys(k) : k}
                      </option>
                    ))}
                  </select>
                </div>

                <div className="space-y-1.5">
                  <label htmlFor="timeSignature" className="block text-sm font-medium text-slate-300">
                    {t('timeSignatureLabel')}
                  </label>
                  <select
                    id="timeSignature"
                    value={timeSignature}
                    onChange={(e) => setTimeSignature(e.target.value)}
                    className="w-full h-12 px-4 rounded-xl bg-slate-950 border border-slate-800 text-slate-100 focus:outline-none focus:border-amber-500 focus:ring-1 focus:ring-amber-500/40 text-sm appearance-none"
                  >
                    {TIME_SIGNATURES.map((ts) => (
                      <option key={ts} value={ts}>
                        {ts}
                      </option>
                    ))}
                  </select>
                </div>

                <Input
                  label={t('totalMeasuresLabel')}
                  type="number"
                  min={1}
                  max={9999}
                  required
                  value={totalMeasures}
                  onChange={(e) => setTotalMeasures(Number(e.target.value))}
                  helperText={t('totalMeasuresHelper')}
                />

                <div className="space-y-1.5">
                  <label className="block text-sm font-medium text-slate-300">{t('detectedPagesLabel')}</label>
                  <div className="w-full h-12 px-4 rounded-xl bg-slate-950 border border-slate-800 text-slate-300 flex items-center text-sm font-semibold">
                    {t('pagesCount', { count: Math.max(1, pagesData.length || pageImages.length || 1) })}
                  </div>
                </div>
              </div>

              {/* Instrumentos y Separación Multi-Instrumental */}
              <div className="p-5 rounded-2xl bg-slate-900 border border-slate-800 space-y-4">
                <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-2">
                  <div>
                    <h3 className="text-sm font-semibold text-slate-200 flex items-center gap-2">
                      <Music className="w-4 h-4 text-amber-400" />
                      {t('partsHeading')}
                      {parts.length > 1 ? (
                        <span className="px-2 py-0.5 rounded-full bg-amber-500/10 border border-amber-500/30 text-amber-400 text-[10px] font-bold">
                          {t('multiInstrumentalBadge', { count: parts.length })}
                        </span>
                      ) : (
                        <span className="px-2 py-0.5 rounded-full bg-slate-800 text-slate-400 text-[10px] font-medium">
                          {t('soloUnifiedBadge')}
                        </span>
                      )}
                    </h3>
                    <p className="text-xs text-slate-400 mt-0.5">
                      {t('partsDesc')}
                    </p>
                  </div>
                  <Button
                    type="button"
                    onClick={handleAddPart}
                    variant="ghost"
                    size="sm"
                    className="self-start sm:self-auto text-amber-400 hover:text-amber-300"
                  >
                    <Plus className="w-3.5 h-3.5 mr-1" />
                    {t('addPart')}
                  </Button>
                </div>

                <div className="space-y-2.5">
                  {parts.map((part, idx) => (
                    <div
                      key={idx}
                      className="p-3 rounded-xl bg-slate-950 border border-slate-800 flex flex-col sm:flex-row items-stretch sm:items-center gap-2.5"
                    >
                      <div className="w-7 h-7 rounded-lg bg-amber-500/10 border border-amber-500/20 text-amber-400 flex items-center justify-center text-xs font-bold shrink-0">
                        #{idx + 1}
                      </div>

                      <div className="flex-1">
                        <input
                          type="text"
                          value={part.name}
                          onChange={(e) => handleUpdatePart(idx, { name: e.target.value })}
                          placeholder={t('partNamePlaceholder')}
                          className="w-full h-9 px-3 rounded-lg bg-slate-900 border border-slate-800 text-slate-200 text-xs focus:outline-none focus:border-amber-500"
                        />
                      </div>

                      <div className="w-full sm:w-48">
                        <select
                          value={
                            standardInstruments.find(
                              (si) =>
                                si.toLowerCase() === (part.name || '').toLowerCase() ||
                                si.toLowerCase() === (part.instrumentCode || '').toLowerCase()
                            ) || allInstrumentsLabel
                          }
                          onChange={(e) => {
                            const chosen = e.target.value
                            const isKnownTwoHands =
                              /\b(piano|arpa|harp|[oó]rgano|organ|acorde[oó]n|accordion|clavec[ií]n|harpsichord|celesta|marimba)\b/i.test(
                                chosen
                              )
                            handleUpdatePart(idx, {
                              name: chosen,
                              instrumentCode: chosen,
                              isTwoHands: isKnownTwoHands || part.isTwoHands,
                              staffCount: isKnownTwoHands || part.isTwoHands ? 2 : 1,
                            })
                          }}
                          className="w-full h-9 px-2.5 rounded-lg bg-slate-900 border border-slate-800 text-slate-200 text-xs focus:outline-none focus:border-amber-500"
                        >
                          {standardInstruments.map((inst) => (
                            <option key={inst} value={inst}>
                              {inst}
                            </option>
                          ))}
                        </select>
                      </div>

                      {/* Indicador / Selector de 2 Manos (Gran Pentagrama: Piano, Arpa, Guitarra, Órgano, etc.) */}
                      <button
                        type="button"
                        onClick={() => {
                          const nextTwoHands = !part.isTwoHands
                          handleUpdatePart(idx, {
                            isTwoHands: nextTwoHands,
                            staffCount: nextTwoHands ? 2 : 1,
                          })
                        }}
                        aria-pressed={Boolean(part.isTwoHands)}
                        title={t('twoHandsToggleTooltip')}
                        className={`h-9 px-2.5 rounded-lg border text-[11px] font-semibold whitespace-nowrap transition-colors cursor-pointer shrink-0 ${
                          part.isTwoHands
                            ? 'bg-emerald-500/15 border-emerald-500/40 text-emerald-300 hover:bg-emerald-500/25'
                            : 'bg-slate-900 border-slate-800 text-slate-400 hover:border-amber-500/40 hover:text-slate-200'
                        }`}
                      >
                        {part.isTwoHands ? t('twoHandsBadge') : t('singleStaffBadge')}
                      </button>

                      {parts.length > 1 && (
                        <button
                          type="button"
                          onClick={() => handleRemovePart(idx)}
                          className="p-2 text-slate-500 hover:text-rose-400 rounded-lg hover:bg-slate-900 transition-colors self-end sm:self-auto"
                          title={t('deletePartTitle')}
                        >
                          <Trash2 className="w-4 h-4" />
                        </button>
                      )}
                    </div>
                  ))}
                </div>
              </div>

              {/* Aviso de derechos de autor y aceptación obligatoria */}
              <div className="space-y-2">
                <CopyrightNotice locale={locale} />
                <label
                  className={`flex items-start gap-2.5 rounded-xl border p-3 text-xs cursor-pointer transition-colors ${
                    consentError
                      ? 'border-rose-500/70 bg-rose-950/15 text-rose-200'
                      : 'border-slate-800 bg-slate-950 text-slate-300'
                  }`}
                >
                  <input
                    type="checkbox"
                    checked={copyrightAccepted}
                    onChange={(e) => {
                      setCopyrightAccepted(e.target.checked)
                      if (e.target.checked) setConsentError(null)
                    }}
                    aria-invalid={consentError ? 'true' : 'false'}
                    className="accent-amber-500 w-4 h-4 mt-0.5 shrink-0"
                  />
                  <span>
                    {t('copyrightDeclaration')}
                  </span>
                </label>
                {consentError && (
                  <p role="alert" className="flex items-center gap-1.5 text-xs font-medium text-rose-400">
                    <AlertCircle className="w-3.5 h-3.5 text-rose-400 shrink-0" />
                    <span>{consentError}</span>
                  </p>
                )}
              </div>

              <Button type="submit" variant="primary" className="w-full" disabled={isAnalyzing}>
                {t('continueToVisual')}
              </Button>
            </form>
          </Card>
        ) : (
          /* PASO 2: ASISTENTE VISUAL Y REVISIÓN DE PENTAGRAMAS */
          <div className="grid grid-cols-1 lg:grid-cols-3 gap-8">
            <div className="lg:col-span-2 bg-slate-900 border border-slate-800 rounded-2xl p-6 min-h-[560px] relative overflow-hidden flex flex-col items-center justify-between gap-4">
              {/* Top Bar con Paginación */}
              <div className="w-full flex items-center justify-between text-xs text-slate-400">
                <div className="flex items-center gap-3">
                  <span className="font-semibold text-slate-200">
                    {t('pageOf', { current: currentPage, total: Math.max(1, pagesData.length || pageImages.length || 1) })}
                  </span>
                  {pagesData.length > 1 && (
                    <div className="flex items-center gap-1">
                      <button
                        type="button"
                        disabled={currentPage <= 1}
                        onClick={() => setCurrentPage((p) => Math.max(1, p - 1))}
                        className="p-1 rounded bg-slate-800 text-slate-300 disabled:opacity-40 hover:bg-slate-700"
                      >
                        <ChevronLeft className="w-3.5 h-3.5" />
                      </button>
                      <button
                        type="button"
                        disabled={currentPage >= (pagesData.length || pageImages.length || 1)}
                        onClick={() => setCurrentPage((p) => p + 1)}
                        className="p-1 rounded bg-slate-800 text-slate-300 disabled:opacity-40 hover:bg-slate-700"
                      >
                        <ChevronRight className="w-3.5 h-3.5" />
                      </button>
                    </div>
                  )}
                </div>

                <div className="flex items-center gap-1 bg-slate-950 p-1 rounded-xl border border-slate-800">
                  {activePageImage && (
                    <button
                      type="button"
                      onClick={() => {
                        setIsPreviewPlaying(false)
                        setViewMode('uploaded')
                      }}
                      className={`px-2.5 py-1 rounded-lg text-xs font-medium transition-colors ${
                        viewMode === 'uploaded' ? 'bg-amber-500 text-slate-950 font-bold' : 'text-slate-400 hover:text-slate-200'
                      }`}
                    >
                      {t('viewOriginal')}
                    </button>
                  )}
                  <button
                    type="button"
                    onClick={() => setViewMode('digital')}
                    className={`px-2.5 py-1 rounded-lg text-xs font-medium transition-colors ${
                      viewMode === 'digital' ? 'bg-amber-500 text-slate-950 font-bold' : 'text-slate-400 hover:text-slate-200'
                    }`}
                  >
                    {t('viewSvg')}
                  </button>
                </div>
              </div>

              {/* Banner OMR para PDF/Imagen: convertir a MusicXML y verificar OSMD antes de guardar */}
              {fileType !== 'musicxml' && !musicXmlContent && (
                <div className="w-full rounded-xl border border-amber-500/35 bg-amber-500/10 p-3.5 flex flex-col sm:flex-row sm:items-center justify-between gap-3">
                  <div className="flex items-start gap-2.5">
                    <Sparkles className="w-4 h-4 text-amber-400 shrink-0 mt-0.5" />
                    <div className="space-y-0.5">
                      <p className="text-xs font-bold text-amber-200">{t('omrPreviewTitle')}</p>
                      <p className="text-[11px] text-slate-300 leading-snug">{t('omrPreviewDesc')}</p>
                    </div>
                  </div>
                  <Button
                    type="button"
                    variant="primary"
                    size="sm"
                    disabled={isTranscribingPreview}
                    onClick={() => void handleTranscribePreviewToOmr()}
                    className="shrink-0 h-10 text-xs font-bold flex items-center gap-1.5"
                  >
                    {isTranscribingPreview ? (
                      <>
                        <Loader2 className="w-3.5 h-3.5 animate-spin" />
                        <span>{t('omrPreviewTranscribing')}</span>
                      </>
                    ) : (
                      <>
                        <Wand2 className="w-3.5 h-3.5" />
                        <span>{t('omrPreviewBtn')}</span>
                      </>
                    )}
                  </Button>
                </div>
              )}

              {omrPreviewError && (
                <div
                  role="alert"
                  className="w-full rounded-xl border border-rose-500/40 bg-rose-950/30 px-3.5 py-2.5 text-xs text-rose-200 flex items-start justify-between gap-3"
                >
                  <div className="flex items-start gap-2">
                    <AlertCircle className="w-4 h-4 text-rose-400 shrink-0 mt-0.5" />
                    <span>{omrPreviewError}</span>
                  </div>
                  <button
                    type="button"
                    onClick={() => void handleTranscribePreviewToOmr()}
                    disabled={isTranscribingPreview}
                    className="shrink-0 text-amber-300 hover:text-amber-200 font-semibold underline"
                  >
                    {t('omrPreviewRetry')}
                  </button>
                </div>
              )}

              {/* Barra interactiva de prueba del cursor nativo de OSMD (para MusicXML directo o transcrito con OMR) */}
              {musicXmlContent && viewMode === 'digital' && (
                <div className="w-full rounded-xl border border-emerald-500/30 bg-slate-950/90 px-3.5 py-2.5 flex flex-wrap items-center justify-between gap-2.5">
                  <div className="flex items-center gap-2">
                    <button
                      type="button"
                      onClick={() => setIsPreviewPlaying((p) => !p)}
                      aria-label={isPreviewPlaying ? t('osmdTestPause') : t('osmdTestPlay')}
                      className="h-9 px-3 rounded-lg bg-amber-500 hover:bg-amber-400 text-slate-950 font-bold text-xs flex items-center gap-1.5 shadow transition-colors cursor-pointer"
                    >
                      {isPreviewPlaying ? (
                        <>
                          <Pause className="w-3.5 h-3.5 fill-current" />
                          <span>{t('osmdTestPause')}</span>
                        </>
                      ) : (
                        <>
                          <Play className="w-3.5 h-3.5 fill-current" />
                          <span>{t('osmdTestPlay')}</span>
                        </>
                      )}
                    </button>

                    <div className="flex items-center gap-1">
                      <button
                        type="button"
                        onClick={() => {
                          setIsPreviewPlaying(false)
                          setPreviewMeasure((m) => Math.max(1, m - 1))
                        }}
                        disabled={previewMeasure <= 1}
                        aria-label={t('osmdTestPrev')}
                        className="h-9 w-9 rounded-lg bg-slate-900 border border-slate-800 hover:border-amber-500/50 text-slate-300 disabled:opacity-40 flex items-center justify-center cursor-pointer"
                      >
                        <ChevronLeft className="w-4 h-4" />
                      </button>
                      <span className="px-2.5 font-mono text-xs font-bold text-amber-400">
                        {t('measureShort', { num: previewMeasure })} / {osmdVerifiedMeasures || totalMeasures}
                      </span>
                      <button
                        type="button"
                        onClick={() => {
                          setIsPreviewPlaying(false)
                          const maxM = Math.max(1, osmdVerifiedMeasures || totalMeasures || 1)
                          setPreviewMeasure((m) => Math.min(maxM, m + 1))
                        }}
                        disabled={previewMeasure >= Math.max(1, osmdVerifiedMeasures || totalMeasures || 1)}
                        aria-label={t('osmdTestNext')}
                        className="h-9 w-9 rounded-lg bg-slate-900 border border-slate-800 hover:border-amber-500/50 text-slate-300 disabled:opacity-40 flex items-center justify-center cursor-pointer"
                      >
                        <ChevronRight className="w-4 h-4" />
                      </button>
                      <button
                        type="button"
                        onClick={() => {
                          setIsPreviewPlaying(false)
                          setPreviewMeasure(1)
                        }}
                        title={t('osmdTestReset')}
                        aria-label={t('osmdTestReset')}
                        className="h-9 w-9 rounded-lg bg-slate-900 border border-slate-800 hover:border-amber-500/50 text-slate-400 hover:text-amber-300 flex items-center justify-center cursor-pointer"
                      >
                        <RotateCcw className="w-3.5 h-3.5" />
                      </button>
                    </div>
                  </div>

                  {osmdVerifiedMeasures && (
                    <span className="inline-flex items-center gap-1.5 px-2.5 py-1 rounded-full bg-emerald-500/15 border border-emerald-500/35 text-emerald-300 text-[11px] font-semibold">
                      <CheckCircle2 className="w-3.5 h-3.5 text-emerald-400 shrink-0" />
                      <span>{t('osmdVerifiedBadge', { count: osmdVerifiedMeasures })}</span>
                    </span>
                  )}
                </div>
              )}

              {/* Selector de Instrumento/Parte a previsualizar */}
              {parts.length > 1 && (
                <div className="w-full flex flex-wrap items-center gap-2 p-2 rounded-xl bg-slate-950 border border-slate-800/80">
                  <span className="text-xs font-semibold text-slate-400 flex items-center gap-1 mr-1">
                    <Music className="w-3.5 h-3.5 text-amber-400" />
                    {t('previewStaffLabel')}
                  </span>
                  {parts.map((part, idx) => (
                    <button
                      key={idx}
                      type="button"
                      onClick={() => setSelectedPartIndex(idx)}
                      className={`px-3 py-1 rounded-lg text-xs font-medium transition-all ${
                        selectedPartIndex === idx
                          ? 'bg-amber-500 text-slate-950 font-bold shadow-md shadow-amber-500/20'
                          : 'bg-slate-900 border border-slate-800 text-slate-300 hover:border-amber-500/40'
                      }`}
                    >
                      {part.name}
                    </button>
                  ))}
                </div>
              )}

              {/* Score Display Area with Staves & Measure Markers */}
              <div className="w-full h-[520px] bg-slate-950 border border-slate-800 rounded-xl relative p-4 flex items-center justify-center select-none overflow-hidden shadow-inner">
                {activePageImage && viewMode === 'uploaded' ? (
                  <div className="relative inline-flex max-w-full max-h-full items-center justify-center">
                    {/* eslint-disable-next-line @next/next/no-img-element */}
                    <img
                      src={activePageImage}
                      alt={t('pageAlt', { page: currentPage })}
                      className="block max-w-full max-h-[488px] w-auto h-auto object-contain pointer-events-none select-none"
                    />

                    {/* Overlaid Systems & Staves (anclados exactamente a las dimensiones renderizadas de la imagen) */}
                    {currentSystems.map((sys) => {
                      const targetStaff = sys.staves?.[selectedPartIndex]
                      const highlightBox = targetStaff
                        ? {
                            bboxX: targetStaff.bboxX,
                            bboxY: targetStaff.bboxY,
                            bboxW: targetStaff.bboxW,
                            bboxH: targetStaff.bboxH,
                          }
                        : {
                            bboxX: sys.bboxX,
                            bboxY: sys.bboxY,
                            bboxW: sys.bboxW,
                            bboxH: sys.bboxH,
                          }

                      return (
                        <React.Fragment key={sys.systemOrder}>
                          <HighlightOverlay
                            bboxX={highlightBox.bboxX}
                            bboxY={highlightBox.bboxY}
                            bboxW={highlightBox.bboxW}
                            bboxH={highlightBox.bboxH}
                            label={`${parts[selectedPartIndex]?.name || t('systemFallbackLabel', { order: sys.systemOrder })} (${t('measureShort', { num: sys.measureStart })}-${sys.measureStart + sys.measureCount - 1})`}
                          />
                          {/* Indicador discreto de compases dentro del sistema */}
                          {sys.measures && sys.measures.map((m) => (
                            <div
                              key={m.measureNumber}
                              style={{
                                left: `${m.xStart * 100}%`,
                                top: `${(highlightBox.bboxY + highlightBox.bboxH) * 100}%`,
                              }}
                              className="absolute mt-0.5 px-1 py-0.5 rounded bg-slate-950/85 border border-amber-500/40 text-[9px] font-mono text-amber-300 font-bold pointer-events-none z-10"
                            >
                              {t('measureShort', { num: m.measureNumber })}
                            </div>
                          ))}
                        </React.Fragment>
                      )
                    })}
                  </div>
                ) : (
                  <div className="w-full h-full flex flex-col justify-between">
                    <MusicScoreSheet
                      title={title || t('scoreInProgress')}
                      composer={composer || t('composerLabel')}
                      timeSignature={timeSignature}
                      tempoBpm={tempo}
                      selectedInstrument={parts[selectedPartIndex]?.name || allInstrumentsLabel}
                      musicXml={musicXmlContent}
                      activeMeasure={previewMeasure}
                      viewMode={fileType === 'musicxml' || Boolean(musicXmlContent) ? (viewMode === 'uploaded' && activePageImage ? 'facsimile' : 'digital') : 'digital'}
                      onScoreLoaded={(info) => {
                        if (info.totalMeasures > 0) {
                          setOsmdVerifiedMeasures(info.totalMeasures)
                          setTotalMeasures(info.totalMeasures)
                        }
                      }}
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
                      }}
                    />
                  </div>
                )}
              </div>

              <p className="text-[11px] text-slate-500 text-center w-full">
                {t('visualHint')}
              </p>
            </div>

            {/* Sidebar Controls */}
            <div className="space-y-6">
              <Card>
                <CardHeader>
                  <CardTitle className="text-base flex items-center justify-between">
                    <span>{t('systemsOnPage', { page: currentPage, count: currentSystems.length })}</span>
                    <Button onClick={handleAddSystem} variant="ghost" size="sm">
                      <Plus className="w-3.5 h-3.5 mr-1" />
                      {t('addSystem')}
                    </Button>
                  </CardTitle>
                  <CardDescription>{t('systemsDesc')}</CardDescription>
                  {confidenceSummary && (
                    <div className="mt-2 inline-flex items-center gap-1.5 px-2.5 py-1 rounded-full text-[11px] font-semibold border w-fit bg-slate-950/80 border-slate-800 text-slate-300">
                      <span
                        className={`w-2 h-2 rounded-full ${
                          confidenceSummary.tier === 'high'
                            ? 'bg-emerald-400'
                            : confidenceSummary.tier === 'medium'
                              ? 'bg-amber-400'
                              : 'bg-rose-400'
                        }`}
                      />
                      <span>
                        {confidenceSummary.tier === 'high'
                          ? uploadUxCopy.confidenceHigh
                          : confidenceSummary.tier === 'medium'
                            ? uploadUxCopy.confidenceMedium
                            : uploadUxCopy.confidenceReview}{' '}
                        ({confidenceSummary.overallPct}%)
                      </span>
                    </div>
                  )}
                </CardHeader>

                {/* Acción rápida: Autocompletar compases uniformes (validación CSS moderna sin tooltips HTML5) */}
                <div className="mb-4 rounded-xl border border-slate-800 bg-slate-950/80 p-3 space-y-2">
                  <div className="flex items-center gap-1.5 text-xs font-semibold text-amber-300">
                    <Wand2 className="w-3.5 h-3.5 shrink-0" />
                    <span>{uploadUxCopy.uniformTitle}</span>
                  </div>
                  <div className="flex items-center gap-2">
                    <div className="w-24 shrink-0">
                      <label htmlFor="uniform-measures-input" className="sr-only">
                        {uploadUxCopy.uniformInputLabel}
                      </label>
                      <input
                        id="uniform-measures-input"
                        type="text"
                        inputMode="numeric"
                        value={uniformMeasuresInput}
                        onChange={(e) => {
                          setUniformMeasuresInput(e.target.value)
                          if (uniformMeasuresError) setUniformMeasuresError(null)
                        }}
                        aria-invalid={uniformMeasuresError ? 'true' : 'false'}
                        placeholder="4"
                        className={`w-full h-9 px-2.5 rounded-lg bg-slate-900 border text-xs font-mono text-slate-100 focus:outline-none transition-colors ${
                          uniformMeasuresError
                            ? 'border-rose-500/80 ring-1 ring-rose-500/40 focus:border-rose-400'
                            : 'border-slate-800 focus:border-amber-500'
                        }`}
                      />
                    </div>
                    <Button
                      type="button"
                      variant="secondary"
                      size="sm"
                      onClick={handleAutofillUniformMeasures}
                      className="flex-1 h-9 text-xs border-amber-500/30 hover:border-amber-400/60"
                    >
                      {uploadUxCopy.uniformApplyBtn}
                    </Button>
                  </div>
                  {uniformMeasuresError && (
                    <p role="alert" className="flex items-center gap-1.5 text-[11px] font-medium text-rose-400">
                      <AlertCircle className="w-3.5 h-3.5 shrink-0" />
                      <span>{uniformMeasuresError}</span>
                    </p>
                  )}
                  {uniformAppliedNotice && (
                    <p role="status" className="flex items-center gap-1.5 text-[11px] font-medium text-emerald-400">
                      <Check className="w-3.5 h-3.5 shrink-0" />
                      <span>{uniformAppliedNotice}</span>
                    </p>
                  )}
                </div>

                <div className="space-y-3 max-h-[340px] overflow-y-auto pr-1">
                  {currentSystems.map((sys) => {
                    const isSelected = activeSystemId === `sys-${sys.systemOrder}`
                    return (
                      <div
                        key={sys.systemOrder}
                        onClick={() => setActiveSystemId(`sys-${sys.systemOrder}`)}
                        className={`p-3 rounded-xl border text-xs space-y-2 cursor-pointer transition-all ${
                          isSelected
                            ? 'bg-slate-900 border-amber-500/60 ring-1 ring-amber-500/30'
                            : 'bg-slate-950 border-slate-800 hover:border-slate-700'
                        }`}
                      >
                        <div className="flex items-center justify-between font-semibold text-amber-400">
                          <span className="flex items-center gap-1.5">
                            <Layers className="w-3 h-3 text-amber-400" />
                            <span>{t('systemFallbackLabel', { order: sys.systemOrder })}</span>
                            <span className="text-[10px] text-slate-400 font-normal">
                              ({sys.confidence >= 0.8 ? t('highConfidence') : t('reviewSuggested')})
                            </span>
                          </span>
                          <button
                            type="button"
                            onClick={(e) => {
                              e.stopPropagation()
                              handleRemoveSystem(sys.systemOrder)
                            }}
                            className="text-slate-500 hover:text-red-400"
                          >
                            <Trash2 className="w-3.5 h-3.5" />
                          </button>
                        </div>

                        <div className="grid grid-cols-2 gap-2">
                          <div>
                            <label className="text-[10px] text-slate-500">{t('measureStartLabel')}</label>
                            <input
                              type="number"
                              min={1}
                              value={sys.measureStart}
                              onChange={(e) => {
                                const val = Math.max(1, Number(e.target.value))
                                handleUpdateSystem(sys.systemOrder, { measureStart: val })
                              }}
                              className="w-full h-8 px-2 rounded-lg bg-slate-900 border border-slate-800 text-slate-200 text-xs focus:outline-none focus:border-amber-500"
                            />
                          </div>
                          <div>
                            <label className="text-[10px] text-slate-500">{t('measureCountLabel')}</label>
                            <input
                              type="number"
                              min={1}
                              value={sys.measureCount}
                              onChange={(e) => {
                                const val = Math.max(1, Number(e.target.value))
                                handleUpdateSystem(sys.systemOrder, { measureCount: val })
                              }}
                              className="w-full h-8 px-2 rounded-lg bg-slate-900 border border-slate-800 text-slate-200 text-xs focus:outline-none focus:border-amber-500"
                            />
                          </div>
                        </div>

                        {/* Alineación vertical del sistema */}
                        <div className="pt-1 flex items-center justify-between text-[10px] text-slate-500 border-t border-slate-800/60">
                          <span>{t('systemAlignment')}</span>
                          <div className="flex items-center gap-1">
                            <button
                              type="button"
                              onClick={(e) => {
                                e.stopPropagation()
                                handleUpdateSystem(sys.systemOrder, { bboxY: Math.max(0, sys.bboxY - 0.02) })
                              }}
                              className="px-1.5 py-0.5 rounded bg-slate-800 text-slate-300 hover:bg-slate-700"
                            >
                              ▲
                            </button>
                            <button
                              type="button"
                              onClick={(e) => {
                                e.stopPropagation()
                                handleUpdateSystem(sys.systemOrder, { bboxY: Math.min(0.85, sys.bboxY + 0.02) })
                              }}
                              className="px-1.5 py-0.5 rounded bg-slate-800 text-slate-300 hover:bg-slate-700"
                            >
                              ▼
                            </button>
                          </div>
                        </div>

                        {/* Alineación individual del pentagrama seleccionado */}
                        {parts.length > 1 && (
                          <div className="pt-1 flex items-center justify-between text-[10px] text-amber-400/90 border-t border-slate-800/40">
                            <span className="truncate max-w-[120px]">
                              {t('staffLabel', { name: parts[selectedPartIndex]?.name || '' })}
                            </span>
                            <div className="flex items-center gap-1">
                              <button
                                type="button"
                                onClick={(e) => {
                                  e.stopPropagation()
                                  handleUpdateStaffY(sys.systemOrder, selectedPartIndex, -0.01)
                                }}
                                className="px-1.5 py-0.5 rounded bg-slate-800 text-slate-300 hover:bg-slate-700"
                                title={t('moveStaffUp')}
                              >
                                ▲
                              </button>
                              <button
                                type="button"
                                onClick={(e) => {
                                  e.stopPropagation()
                                  handleUpdateStaffY(sys.systemOrder, selectedPartIndex, 0.01)
                                }}
                                className="px-1.5 py-0.5 rounded bg-slate-800 text-slate-300 hover:bg-slate-700"
                                title={t('moveStaffDown')}
                              >
                                ▼
                              </button>
                            </div>
                          </div>
                        )}
                      </div>
                    )
                  })}
                </div>

                {saveError && (
                  <p role="alert" className="flex items-start gap-1.5 text-xs font-medium text-rose-400 mb-2">
                    <AlertCircle className="w-3.5 h-3.5 text-rose-400 shrink-0 mt-0.5" />
                    <span>{saveError}</span>
                  </p>
                )}

                <div className="pt-4 border-t border-slate-800 flex gap-2">
                  <Button onClick={() => setStep('meta')} variant="outline" className="w-1/2" disabled={isSaving}>
                    {t('back')}
                  </Button>
                  <Button onClick={() => void handleSaveScore()} variant="primary" className="w-1/2" disabled={isSaving}>
                    {isSaving ? (
                      <>
                        <Loader2 className="w-4 h-4 mr-1 animate-spin" />
                        {t('saving')}
                      </>
                    ) : (
                      <>
                        <Check className="w-4 h-4 mr-1" />
                        {t('saveWork')}
                      </>
                    )}
                  </Button>
                </div>
              </Card>
            </div>
          </div>
        )}
      </div>

      <ScoreCameraScannerModal
        open={scannerOpen}
        initialRawDataUrl={scannerInitialRawUrl}
        initialPages={scannedPages.length > 0 ? scannedPages : undefined}
        onClose={() => {
          setScannerOpen(false)
          setScannerInitialRawUrl(null)
        }}
        onComplete={(captured) => void handleScannedPagesComplete(captured)}
      />
    </main>
  )
}
