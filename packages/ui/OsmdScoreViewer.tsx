'use client'

import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react'
import { OpenSheetMusicDisplay, CursorType, TransposeCalculator } from 'opensheetmusicdisplay'
import { Loader2, AlertCircle, ZoomIn, ZoomOut, RotateCcw, Music, FileMusic } from 'lucide-react'
import { cn } from './utils'

export interface OsmdMeasureTiming {
  measureNumber: number
  beats: number
  beatType: number
  tempoBpm?: number
}

export interface OsmdInstrumentCue {
  /** Compás (1-indexed) donde el músico retoma la obra */
  entranceMeasure: number
  /** Cantidad de compases consecutivos en silencio antes de esta entrada */
  restLength: number
  /** Compás (1-indexed) donde comienza la guía (1–2 compases antes de entrar) */
  cueStartMeasure: number
  /** Instrumento guía más prominente justo antes de la entrada */
  cueInstrument: string
  /** Primeras notas audibles del instrumento guía en el compás previo (ej. ['G4', 'B4', 'D5']) */
  cueNotes: string[]
}

export interface OsmdLoadedScoreInfo {
  title?: string
  composer?: string
  /** Tonalidad original detectada en el MusicXML (antes de cualquier transposición), p. ej. 'C minor' */
  keySignature?: string
  instruments: Array<{ id: string; name: string }>
  totalMeasures: number
  /** Mapa por nombre de instrumento: array booleano de longitud totalMeasures donde true = compás solo de silencio */
  restMapByInstrument?: Record<string, boolean[]>
  /** Mapa de compás (beats/beatType) y tempo por cada compás de la obra */
  measureTimings?: OsmdMeasureTiming[]
  /** Guías musicales ("Cues") automáticas por instrumento para preparar reintegraciones tras silencios */
  cuesByInstrument?: Record<string, OsmdInstrumentCue[]>
}

export interface OsmdScoreViewerProps {
  className?: string
  /** Contenido MusicXML en texto plano */
  musicXml?: string | null
  /** URL para descargar archivo MusicXML o MXL (ej. firmado desde Supabase) */
  musicXmlUrl?: string | null
  /** Título de la obra (para síntesis digital si no hay MusicXML nativo) */
  title?: string | null
  /** Compositor de la obra */
  composer?: string | null
  /** Compás base (ej. '4/4', '3/4') */
  timeSignature?: string | null
  /** Tonalidad (ej. 'C major', 'G minor') */
  keySignature?: string | null
  /** Tempo en BPM */
  tempoBpm?: number | null
  /** Total de compases de la obra */
  totalMeasures?: number | null
  /** Partes o instrumentación configurada */
  parts?: Array<{ name: string; instrumentCode?: string }> | null
  /** Compás activo (1-indexed) sincronizado con el playback */
  activeMeasure?: number | null
  /** Instrumento o voz seleccionada para filtrar el atril (o 'Todos'/'All' para partitura completa) */
  selectedInstrument?: string | null
  /** Modo de visualización de atriles: 'part' (solo mi particella) o 'full_score' (partitura general / música de cámara) */
  scoreDisplayMode?: 'part' | 'full_score'
  /** Nivel de zoom inicial (ej. 1.0) */
  zoom?: number
  /** Transposición nativa en semitonos (-12 a +12, por defecto 0) */
  transposeSemitones?: number
  /** Modo de dispositivo para zoom responsivo en atril */
  deviceLayout?: 'mobile' | 'tablet' | 'desktop'
  /** Si se debe mostrar el cursor musical de playback */
  showCursor?: boolean
  /** Modo oscuro Stand-Ready (por defecto true) */
  darkMode?: boolean
  /** Mostrar barra flotante de zoom/atril */
  showControls?: boolean
  /** Callback al completar la carga y parseo */
  onScoreLoaded?: (info: OsmdLoadedScoreInfo) => void
  /** Permite al director hacer clic/tap en cualquier compás para saltar a ese compás */
  onMeasureSelect?: (measureNumber: number) => void
  /** Callback en caso de error de carga */
  onError?: (err: Error) => void
  /** Etiquetas localizadas */
  labels?: {
    loading?: string
    error?: string
    retry?: string
    zoomIn?: string
    zoomOut?: string
    zoomReset?: string
    allInstruments?: string
    activePart?: string
    noMusicXmlTitle?: string
    noMusicXmlDescription?: string
  }
}

const DEFAULT_ZOOM_BY_LAYOUT: Record<'mobile' | 'tablet' | 'desktop', number> = {
  mobile: 0.65,
  tablet: 0.92,
  desktop: 1.0,
}

/**
 * Normaliza nombres de instrumentos eliminando tildes, sufijos de mano/clave (RH/LH, Mano derecha/izquierda),
 * números romanos/arábigos y puntuación para mantener siempre agrupadas las claves (ej. Piano Sol + Fa).
 */
function normalizeInstrument(str: string): string {
  return str
    .toLowerCase()
    .normalize('NFD')
    .replace(/[\u0300-\u036f]/g, '')
    .replace(/\b(right\s*hand|left\s*hand|mano\s*derecha|mano\s*izquierda|rh|lh|treble|bass|clave\s*de\s*sol|clave\s*de\s*fa)\b/g, '')
    .replace(/[^a-z0-9]/g, '')
    .replace(/i{1,3}$/, (m) => String(m.length))
}

function instrumentsMatch(instName: string, selected: string): boolean {
  const normA = normalizeInstrument(instName)
  const normB = normalizeInstrument(selected)
  if (!normA || !normB) return false
  if (normA === normB) return true
  if (normA.includes(normB) || normB.includes(normA)) return true

  // Alias comunes (incluyendo instrumentos de doble clave Sol + Fa)
  if ((normA.includes('piano') || normA.includes('teclad') || normA.includes('keyboard') || normA.includes('pno')) && (normB.includes('piano') || normB.includes('teclad') || normB.includes('keyboard') || normB.includes('pno'))) return true
  if ((normA.includes('organ') || normA.includes('organo')) && (normB.includes('organ') || normB.includes('organo'))) return true
  if ((normA.includes('harp') || normA.includes('arpa')) && (normB.includes('harp') || normB.includes('arpa'))) return true
  if ((normA.includes('cello') || normA.includes('violoncel')) && (normB.includes('cello') || normB.includes('violoncel'))) return true
  if ((normA.includes('flaut') || normA.includes('flute')) && (normB.includes('flaut') || normB.includes('flute'))) return true
  if ((normA.includes('trompet') || normA.includes('trumpet')) && (normB.includes('trompet') || normB.includes('trumpet'))) return true
  if ((normA.includes('trombon') || normA.includes('trombone')) && (normB.includes('trombon') || normB.includes('trombone'))) return true
  if ((normA.includes('corno') || normA.includes('horn')) && (normB.includes('corno') || normB.includes('horn'))) return true
  if ((normA.includes('clarin') || normA.includes('clarin')) && (normB.includes('clarin') || normB.includes('clarin'))) return true
  if ((normA.includes('contrab') || normA.includes('doublebass')) && (normB.includes('contrab') || normB.includes('doublebass'))) return true
  if ((normA.includes('fagot') || normA.includes('bassoon')) && (normB.includes('fagot') || normB.includes('bassoon'))) return true

  return false
}

export function OsmdScoreViewer({
  className,
  musicXml,
  musicXmlUrl,
  title,
  composer,
  timeSignature,
  keySignature,
  tempoBpm,
  totalMeasures,
  parts,
  activeMeasure,
  selectedInstrument,
  scoreDisplayMode = 'part',
  zoom: externalZoom,
  transposeSemitones = 0,
  deviceLayout = 'tablet',
  showCursor = true,
  darkMode = true,
  showControls = true,
  onScoreLoaded,
  onMeasureSelect,
  onError,
  labels,
}: OsmdScoreViewerProps) {
  const uiLabels = {
    loading: labels?.loading ?? 'Cargando notación digital...',
    error: labels?.error ?? 'No se pudo cargar la partitura digital.',
    retry: labels?.retry ?? 'Reintentar',
    zoomIn: labels?.zoomIn ?? 'Aumentar zoom',
    zoomOut: labels?.zoomOut ?? 'Reducir zoom',
    zoomReset: labels?.zoomReset ?? 'Restablecer zoom',
    allInstruments: labels?.allInstruments ?? 'Todos',
    activePart: labels?.activePart ?? 'Parte:',
    noMusicXmlTitle: labels?.noMusicXmlTitle ?? 'Notación Digital SVG requiere MusicXML',
    noMusicXmlDescription:
      labels?.noMusicXmlDescription ??
      'Esta obra fue subida como PDF o imagen. Sube un archivo .musicxml o .mxl para verla con OpenSheetMusicDisplay y su cursor nativo.',
  }

  const scrollContainerRef = useRef<HTMLDivElement>(null)
  const containerRef = useRef<HTMLDivElement>(null)
  const osmdRef = useRef<OpenSheetMusicDisplay | null>(null)
  const activeMeasureRef = useRef<number | null>(activeMeasure ?? null)
  const lastCursorTopRef = useRef<number | null>(null)
  const [internalZoom, setInternalZoom] = useState(DEFAULT_ZOOM_BY_LAYOUT[deviceLayout])
  const currentZoom = externalZoom ?? internalZoom

  useEffect(() => {
    activeMeasureRef.current = activeMeasure ?? null
  }, [activeMeasure])

  // Ajustar zoom automáticamente al cambiar entre Móvil / Atril / Escritorio
  useEffect(() => {
    if (externalZoom == null) {
      setInternalZoom(DEFAULT_ZOOM_BY_LAYOUT[deviceLayout])
    }
  }, [deviceLayout, externalZoom])

  const [isLoading, setIsLoading] = useState(false)
  const [isScoreReady, setIsScoreReady] = useState(false)
  const [error, setError] = useState<string | null>(null)
  const [loadedInfo, setLoadedInfo] = useState<OsmdLoadedScoreInfo | null>(null)
  const [cursorMeasure, setCursorMeasure] = useState<number | null>(null)
  const [reloadNonce, setReloadNonce] = useState(0)

  // Solo aceptar MusicXML/MXL real (nunca generar silencios sintéticos ni alterar tonalidad)
  const effectiveXmlSource = useMemo(() => {
    if (musicXml && musicXml.trim().length > 0) return { type: 'string' as const, content: musicXml }
    if (musicXmlUrl && musicXmlUrl.trim().length > 0) return { type: 'url' as const, content: musicXmlUrl }
    return null
  }, [musicXml, musicXmlUrl])

  // Ajuste no intrusivo del elemento DOM del cursor nativo de OSMD
  const configureNativeCursorElement = useCallback((el: HTMLElement | null) => {
    if (!el) return
    el.style.pointerEvents = 'none'
    el.style.borderRadius = '4px'
    el.style.zIndex = '1'
    el.style.transition = 'top 0.12s ease-out, left 0.12s ease-out, width 0.12s ease-out, height 0.12s ease-out'
  }, [])

  // Posicionamiento exacto del cursor nativo de OSMD (CursorType.CurrentArea) sobre el compás indicado
  // sin disparar updates ni scrolls intermedios durante el recorrido del iterador.
  const positionCursorToMeasure = useCallback(
    (osmd: OpenSheetMusicDisplay, targetMeasure: number | null, allowScroll: boolean) => {
      if (!osmd.cursor) return
      if (!showCursor) {
        osmd.cursor.hide()
        return
      }
      const sourceMeasures = osmd.Sheet?.SourceMeasures ?? []
      const totalSourceMeasures = sourceMeasures.length
      const measure = Math.max(1, targetMeasure ?? 1)
      const targetIndex =
        totalSourceMeasures > 0
          ? Math.min(totalSourceMeasures - 1, measure - 1)
          : measure - 1

      const cursor = osmd.cursor
      try {
        // Ocultar temporalmente el cursor para evitar DOM updates y scrolls en cada paso intermedio
        cursor.hidden = true
        cursor.reset()

        const maxSteps = Math.max(totalSourceMeasures * 6, 3500)
        let steps = 0

        while (
          cursor.Iterator &&
          !cursor.Iterator.EndReached &&
          cursor.Iterator.CurrentMeasureIndex !== targetIndex &&
          steps < maxSteps
        ) {
          // Si no hay repeticiones que deban desenrollarse y ya pasamos el índice objetivo, detenernos
          const curIdx = cursor.Iterator.CurrentMeasureIndex
          if (curIdx > targetIndex && steps > 0) {
            break
          }
          steps++
          cursor.nextMeasure()
        }

        // Si el iterador llegó al final (p. ej. último compás o medidas ocultas), retroceder al último compás válido
        if (cursor.Iterator?.EndReached && typeof cursor.previousMeasure === 'function') {
          cursor.previousMeasure()
        }

        // Mostrar y actualizar el cursor nativo UNA sola vez en el compás exacto
        cursor.show()
        configureNativeCursorElement(cursor.cursorElement)

        if (allowScroll && cursor.cursorElement) {
          const top = cursor.cursorElement.offsetTop
          if (lastCursorTopRef.current === null || Math.abs(top - lastCursorTopRef.current) > 12) {
            lastCursorTopRef.current = top
            cursor.cursorElement.scrollIntoView({ behavior: 'smooth', block: 'center' })
          }
        }
      } catch (err) {
        console.warn('[OsmdScoreViewer] Error posicionando cursor nativo en compás:', measure, err)
      }
    },
    [showCursor, configureNativeCursorElement]
  )

  // Aplicar filtro de instrumento garantizando visibilidad de TODAS las claves (ej. Piano Sol + Fa)
  // y respetando el modo 'full_score' (Música de Cámara / obras contemporáneas / Director)
  const applyFilter = useCallback(
    (
      osmd: OpenSheetMusicDisplay,
      instrumentName?: string | null,
      displayMode: 'part' | 'full_score' = 'part'
    ) => {
      const instruments = osmd.Sheet?.Instruments
      if (!instruments || instruments.length === 0) return

      const showAllStaves = (inst: any) => {
        inst.Visible = true
        if (Array.isArray(inst.Staves)) {
          inst.Staves.forEach((stave: any) => {
            stave.Visible = true
          })
        }
      }

      const normalizedSel = (instrumentName || '').trim().toLowerCase()
      const isAll =
        displayMode === 'full_score' ||
        !normalizedSel ||
        normalizedSel === '__all__' ||
        normalizedSel === 'todos' ||
        normalizedSel === 'all' ||
        normalizedSel.startsWith('partitura completa') ||
        normalizedSel.startsWith('full score')

      if (!instrumentName || isAll) {
        instruments.forEach(showAllStaves)
        return
      }

      let matchFound = false
      instruments.forEach((inst) => {
        const match = instrumentsMatch(inst.Name || '', instrumentName)
        if (match) {
          showAllStaves(inst)
          matchFound = true
        } else {
          inst.Visible = false
        }
      })

      // Si ningún instrumento coincidió, mantener todos visibles (con todas sus claves) para no dejar en blanco el atril
      if (!matchFound) {
        instruments.forEach(showAllStaves)
      }
    },
    []
  )

  // 1. Inicialización y carga de OSMD con cursor nativo de compás completo (CurrentArea)
  useEffect(() => {
    let cancelled = false
    const hostEl = containerRef.current
    if (!hostEl) return

    hostEl.innerHTML = ''
    setIsScoreReady(false)
    setCursorMeasure(null)
    lastCursorTopRef.current = null

    if (!effectiveXmlSource) {
      setIsLoading(false)
      setError(null)
      return
    }

    setIsLoading(true)
    setError(null)

    let osmd: OpenSheetMusicDisplay
    try {
      osmd = new OpenSheetMusicDisplay(hostEl, {
        autoResize: false,
        backend: 'svg',
        drawingParameters: 'default',
        drawTitle: true,
        drawSubtitle: true,
        drawComposer: true,
        drawPartNames: true,
        drawMeasureNumbers: true,
        drawMeasureNumbersOnlyAtSystemStart: false,
        measureNumberInterval: 1,
        followCursor: false,
        autoGenerateMultipleRestMeasuresFromRestMeasures: false,
        newSystemFromXML: true,
        cursorsOptions: [
          {
            type: CursorType.CurrentArea, // Resaltado nativo de compás completo (cubre todas las claves del instrumento)
            color: '#f59e0b',             // Ámbar Stand-Ready
            alpha: 0.32,
            follow: false,
          },
        ],
      })

      // Reglas de Grabado Stand-Ready (Alto contraste / Modo Oscuro)
      const rules = osmd.EngravingRules
      if (darkMode) {
        rules.PageBackgroundColor = 'transparent'
        rules.StaffLineColor = '#64748b'            // Líneas de pentagrama (slate-500)
        rules.LedgerLineColorDefault = '#94a3b8'     // Líneas adicionales (slate-400)
        rules.DefaultColorMusic = '#f1f5f9'          // Notas, silencios, claves, alteraciones (slate-100)
        rules.DefaultColorNotehead = '#f1f5f9'
        rules.DefaultColorRest = '#f1f5f9'
        rules.DefaultColorStem = '#f1f5f9'
        rules.DefaultColorLabel = '#94a3b8'         // Nombres de instrumentos y números de compás
        rules.DefaultColorLyrics = '#cbd5e1'        // Letra (slate-300)
        rules.DefaultColorTitle = '#f8fafc'         // Título principal
        rules.DefaultColorCursor = '#f59e0b'        // Cursor ámbar MaestroSync (#f59e0b)
        rules.ColorBeams = true
        rules.ColorFlags = true
        rules.ColorStemsLikeNoteheads = true
      }
      rules.RenderSingleHorizontalStaffline = false
      rules.CompactMode = false
      rules.AutoBeamNotes = true
      ;(rules as any).AutoGenerateMultipleRestMeasuresFromRestMeasures = false

      // Silenciar console.error interno de OSMD (ej. MusicSheetReader.CreateMusicSheet {})
      // para manejar errores de MusicXML de forma controlada en la UI sin disparar overlays de Next.js
      if (typeof (osmd as any).setLogLevel === 'function') {
        ;(osmd as any).setLogLevel('silent')
      }

      // Habilitar transposición nativa de OSMD
      osmd.TransposeCalculator = new TransposeCalculator()

      osmdRef.current = osmd
    } catch (err: any) {
      console.error('[OsmdScoreViewer] Error inicializando OSMD:', err)
      setError(err?.message || uiLabels.error)
      setIsLoading(false)
      onError?.(err)
      return
    }

    async function loadScore() {
      try {
        const sourceContent = effectiveXmlSource!.content

        // Validar XML bien formado antes de pasarlo a OSMD cuando viene como string
        if (effectiveXmlSource!.type === 'string' && typeof DOMParser !== 'undefined') {
          const trimmed = sourceContent.trim()
          if (!trimmed.startsWith('<')) {
            throw new Error('El contenido recibido no es un documento MusicXML válido.')
          }
          const parsedDoc = new DOMParser().parseFromString(trimmed, 'application/xml')
          const parserErr = parsedDoc.querySelector('parsererror')
          if (parserErr) {
            throw new Error('El documento MusicXML contiene errores de sintaxis XML.')
          }
        }

        await osmd.load(sourceContent)

        if (cancelled) return

        const sheet = osmd.Sheet
        if (!sheet || !sheet.SourceMeasures || sheet.SourceMeasures.length === 0) {
          throw new Error('OpenSheetMusicDisplay no pudo construir la partitura desde el MusicXML generado.')
        }
        const instruments = sheet?.Instruments?.map((inst) => ({
          id: String(inst.Id || inst.IdString || ''),
          name: inst.Name || 'Instrumento',
        })) ?? []

        const parsedTitle = sheet?.Title?.text || sheet?.TitleString || undefined
        const parsedComposer = sheet?.Composer?.text || sheet?.ComposerString || undefined
        const sourceMeasures = sheet?.SourceMeasures ?? []
        const parsedMeasures = sourceMeasures.length || 1

        // Formatear nombre legible de nota desde Pitch de OSMD (ej. "G4", "F#5", "Bb3")
        const NOTE_ENUM_TO_NAME: Record<number, string> = {
          0: 'C',
          2: 'D',
          4: 'E',
          5: 'F',
          7: 'G',
          9: 'A',
          11: 'B',
        }
        const formatOsmdPitch = (pitch: any): string | null => {
          if (!pitch) return null
          const base = NOTE_ENUM_TO_NAME[pitch.FundamentalNote]
          if (!base) return null
          const accNum = Number(pitch.Accidental ?? 0)
          const accStr =
            accNum === 1 ? '♯' : accNum === -1 ? '♭' : accNum === 2 ? '𝄪' : accNum === -2 ? '𝄫' : ''
          const octave = typeof pitch.Octave === 'number' ? pitch.Octave + 3 : ''
          return `${base}${accStr}${octave}`
        }

        // Extraer mapa de compás y tempo por cada compás de la obra
        const measureTimings: OsmdMeasureTiming[] = sourceMeasures.map((sm: any, idx: number) => {
          const ts = sm?.ActiveTimeSignature
          const beats = typeof ts?.Numerator === 'number' && ts.Numerator > 0 ? ts.Numerator : 4
          const beatType = typeof ts?.Denominator === 'number' && ts.Denominator > 0 ? ts.Denominator : 4
          const rawTempo = Number(sm?.TempoInBPM)
          return {
            measureNumber: idx + 1,
            beats,
            beatType,
            tempoBpm: Number.isFinite(rawTempo) && rawTempo >= 20 && rawTempo <= 360 ? Math.round(rawTempo) : undefined,
          }
        })

        // Calcular mapa de compases de silencio y notas audibles por instrumento para Guías ("Cues") de reintegración
        const restMapByInstrument: Record<string, boolean[]> = {}
        const notesByInstPerMeasure: Record<string, string[][]> = {}

        if (sheet?.Instruments && sourceMeasures.length > 0) {
          for (const inst of sheet.Instruments) {
            const instName = (inst.Name || 'Instrumento').trim()
            const staffIds = new Set<number>(
              (inst.Staves ?? [])
                .map((st: any) => st?.idInMusicSheet)
                .filter((id: unknown): id is number => typeof id === 'number' && id >= 0)
            )
            if (staffIds.size === 0) continue

            const flags: boolean[] = []
            const perMeasureNotes: string[][] = []

            for (const sm of sourceMeasures as any[]) {
              const containers = sm?.VerticalSourceStaffEntryContainers ?? []
              const measureNotes: string[] = []
              let hasPlayableNote = false

              for (const container of containers) {
                const staffEntries = container?.StaffEntries ?? []
                for (const staffId of staffIds) {
                  const se = staffEntries[staffId]
                  if (!se?.VoiceEntries) continue
                  for (const ve of se.VoiceEntries) {
                    for (const note of ve?.Notes ?? []) {
                      const isRest = typeof note?.isRest === 'function' ? note.isRest() : Boolean(note?.isRestFlag)
                      if (!isRest) {
                        hasPlayableNote = true
                        if (measureNotes.length < 6) {
                          const pName = formatOsmdPitch(note?.Pitch)
                          if (pName) measureNotes.push(pName)
                        }
                      }
                    }
                  }
                }
              }

              flags.push(!hasPlayableNote)
              perMeasureNotes.push(measureNotes)
            }

            restMapByInstrument[instName] = flags
            notesByInstPerMeasure[instName] = perMeasureNotes
          }
        }

        // Generar Guías ("Cues") automáticas para cada reintegración tras compases de silencio en obras multi-instrumento
        const cuesByInstrument: Record<string, OsmdInstrumentCue[]> = {}
        const instrumentNames = Object.keys(restMapByInstrument)
        if (instrumentNames.length > 1) {
          for (const instName of instrumentNames) {
            const flags = restMapByInstrument[instName]
            const instCues: OsmdInstrumentCue[] = []
            let i = 0
            while (i < flags.length) {
              if (!flags[i]) {
                i++
                continue
              }
              const restStart = i
              while (i < flags.length && flags[i]) i++
              const entranceIdx = i
              const restLength = entranceIdx - restStart
              if (entranceIdx < flags.length && restLength >= 1) {
                const prevIdx = entranceIdx - 1
                // Elegir el otro instrumento más activo justo antes de la entrada
                let bestCueInst: string | null = null
                let bestCueNotes: string[] = []
                for (const other of instrumentNames) {
                  if (other === instName) continue
                  const otherFlags = restMapByInstrument[other]
                  if (!otherFlags || otherFlags[prevIdx]) continue
                  const candidateNotes = notesByInstPerMeasure[other]?.[prevIdx] ?? []
                  if (!bestCueInst || candidateNotes.length > bestCueNotes.length) {
                    bestCueInst = other
                    bestCueNotes = candidateNotes
                  }
                }
                if (bestCueInst) {
                  instCues.push({
                    entranceMeasure: entranceIdx + 1,
                    restLength,
                    cueStartMeasure: Math.max(restStart + 1, entranceIdx - 1),
                    cueInstrument: bestCueInst,
                    cueNotes: bestCueNotes.slice(0, 5),
                  })
                }
              }
            }
            if (instCues.length > 0) {
              cuesByInstrument[instName] = instCues
            }
          }
        }

        // Detectar tonalidad original desde la primera instrucción de armadura (antes de transponer)
        let parsedKeySignature: string | undefined
        try {
          const firstEntries = (sourceMeasures[0] as any)?.FirstInstructionsStaffEntries ?? []
          let keyInst: any = null
          for (const entry of firstEntries) {
            const instructions = entry?.Instructions ?? []
            for (const inst of instructions) {
              if (inst && typeof inst.Key === 'number' && typeof inst.Mode === 'number') {
                keyInst = inst
                break
              }
            }
            if (keyInst) break
          }
          if (keyInst) {
            const fifths = Number(keyInst.Key)
            const isMinor = Number(keyInst.Mode) === 1
            const FIFTHS_MAJOR: Record<number, string> = {
              [-7]: 'Cb major',
              [-6]: 'Gb major',
              [-5]: 'Db major',
              [-4]: 'Ab major',
              [-3]: 'Eb major',
              [-2]: 'Bb major',
              [-1]: 'F major',
              0: 'C major',
              1: 'G major',
              2: 'D major',
              3: 'A major',
              4: 'E major',
              5: 'B major',
              6: 'F# major',
              7: 'C# major',
            }
            const FIFTHS_MINOR: Record<number, string> = {
              [-7]: 'Ab minor',
              [-6]: 'Eb minor',
              [-5]: 'Bb minor',
              [-4]: 'F minor',
              [-3]: 'C minor',
              [-2]: 'G minor',
              [-1]: 'D minor',
              0: 'A minor',
              1: 'E minor',
              2: 'B minor',
              3: 'F# minor',
              4: 'C# minor',
              5: 'G# minor',
              6: 'D# minor',
              7: 'A# minor',
            }
            parsedKeySignature = isMinor ? FIFTHS_MINOR[fifths] : FIFTHS_MAJOR[fifths]
          }
        } catch {
          // Si OSMD no expone KeyInstruction en este archivo, mantener undefined
        }

        const info: OsmdLoadedScoreInfo = {
          title: parsedTitle,
          composer: parsedComposer,
          keySignature: parsedKeySignature,
          instruments,
          totalMeasures: parsedMeasures,
          restMapByInstrument,
          measureTimings,
          cuesByInstrument,
        }
        setLoadedInfo(info)
        onScoreLoaded?.(info)

        if (sheet && transposeSemitones !== 0) {
          sheet.Transpose = transposeSemitones
          osmd.updateGraphic()
        }

        osmd.zoom = currentZoom
        applyFilter(osmd, selectedInstrument, scoreDisplayMode)
        osmd.render()

        positionCursorToMeasure(osmd, activeMeasureRef.current, false)
        setCursorMeasure(activeMeasureRef.current ?? 1)
        setIsScoreReady(true)
        setIsLoading(false)
      } catch (err: any) {
        if (cancelled) return
        console.warn('[OsmdScoreViewer] No se pudo renderizar el MusicXML:', err?.message || err)
        setError(err?.message || uiLabels.error)
        setIsLoading(false)
        onError?.(err)
      }
    }

    loadScore()

    return () => {
      cancelled = true
      try {
        osmd.clear()
      } catch {
        /* cleanup */
      }
      osmdRef.current = null
      setIsScoreReady(false)
    }
  }, [effectiveXmlSource, darkMode, reloadNonce])

  // 2. Reaccionar a cambios en selectedInstrument o scoreDisplayMode (Particella vs Partitura General)
  useEffect(() => {
    const osmd = osmdRef.current
    if (!isScoreReady || !osmd || !osmd.IsReadyToRender()) return

    applyFilter(osmd, selectedInstrument, scoreDisplayMode)
    try {
      osmd.render()
      positionCursorToMeasure(osmd, activeMeasureRef.current, false)
    } catch (err) {
      console.warn('[OsmdScoreViewer] Error actualizando filtro de instrumento:', err)
    }
  }, [selectedInstrument, scoreDisplayMode, applyFilter, isScoreReady, positionCursorToMeasure])

  // 3. Reaccionar a cambios en Zoom (re-anclando cursor nativo tras re-render)
  useEffect(() => {
    const osmd = osmdRef.current
    if (!isScoreReady || !osmd || !osmd.IsReadyToRender()) return

    try {
      osmd.zoom = currentZoom
      osmd.render()
      positionCursorToMeasure(osmd, activeMeasureRef.current, false)
    } catch (err) {
      console.warn('[OsmdScoreViewer] Error aplicando zoom:', err)
    }
  }, [currentZoom, isScoreReady, positionCursorToMeasure])

  // 3b. Reaccionar a cambios de Transposición en vivo (nativo en OSMD)
  useEffect(() => {
    const osmd = osmdRef.current
    if (!isScoreReady || !osmd || !osmd.IsReadyToRender() || !osmd.Sheet) return
    if (osmd.Sheet.Transpose === transposeSemitones) return

    try {
      osmd.Sheet.Transpose = transposeSemitones
      osmd.updateGraphic()
      osmd.render()
      positionCursorToMeasure(osmd, activeMeasureRef.current, false)
    } catch (err) {
      console.warn('[OsmdScoreViewer] Error aplicando transposición:', err)
    }
  }, [transposeSemitones, isScoreReady, positionCursorToMeasure])

  // 4. Sincronización milimétrica con activeMeasure usando exclusivamente el cursor nativo de OSMD
  useEffect(() => {
    const osmd = osmdRef.current
    if (!isScoreReady || !osmd || !osmd.IsReadyToRender() || !osmd.cursor || activeMeasure == null) return
    if (cursorMeasure === activeMeasure) return

    positionCursorToMeasure(osmd, activeMeasure, true)
    setCursorMeasure(activeMeasure)
  }, [activeMeasure, cursorMeasure, isScoreReady, positionCursorToMeasure])

  // 5. Auto-Resize con debounce ante cambios de tamaño o rotación de tablet (re-ancla cursor nativo sin descuadre)
  useEffect(() => {
    const hostEl = scrollContainerRef.current
    if (!hostEl) return

    let resizeTimer: NodeJS.Timeout
    let lastWidth = hostEl.clientWidth

    const ro = new ResizeObserver((entries) => {
      for (const entry of entries) {
        const newWidth = Math.round(entry.contentRect.width)
        if (Math.abs(newWidth - lastWidth) > 15) {
          lastWidth = newWidth
          clearTimeout(resizeTimer)
          resizeTimer = setTimeout(() => {
            const osmd = osmdRef.current
            if (osmd && osmd.IsReadyToRender()) {
              try {
                osmd.render()
                positionCursorToMeasure(osmd, activeMeasureRef.current, false)
              } catch (e) {
                console.warn('[OsmdScoreViewer] Error en re-render de redimensión:', e)
              }
            }
          }, 150)
        }
      }
    })

    ro.observe(hostEl)
    return () => {
      clearTimeout(resizeTimer)
      ro.disconnect()
    }
  }, [positionCursorToMeasure])

  const handleZoomChange = (delta: number) => {
    const next = Math.min(2.0, Math.max(0.4, Number((currentZoom + delta).toFixed(2))))
    setInternalZoom(next)
  }

  const handleZoomReset = () => {
    setInternalZoom(DEFAULT_ZOOM_BY_LAYOUT[deviceLayout])
  }

  // Permite hacer clic/tap en cualquier compás de la partitura OSMD para saltar a ese compás
  const handleScoreClick = useCallback(
    (e: React.MouseEvent<HTMLDivElement>) => {
      if (!onMeasureSelect || !isScoreReady) return
      const osmd = osmdRef.current
      const container = containerRef.current
      if (!osmd || !container) return

      // 1. Camino rápido exacto: grupos SVG generados por OSMD con id="osmd-m<index>-<staff>"
      const targetEl = e.target as Element | null
      const measureGroup = targetEl?.closest?.('[id^="osmd-m"]')
      if (measureGroup?.id) {
        const match = /^osmd-m(\d+)-/.exec(measureGroup.id)
        if (match) {
          const measureNum = Number(match[1]) + 1
          if (Number.isFinite(measureNum) && measureNum >= 1) {
            onMeasureSelect(measureNum)
            return
          }
        }
      }

      // 2. Fallback geométrico por bounding boxes de MeasureList (cubre espacios entre pentagramas)
      const measureList = osmd.GraphicSheet?.MeasureList
      if (!measureList || measureList.length === 0) return

      const rect = container.getBoundingClientRect()
      const unitPx = 10 * (osmd.Zoom || currentZoom || 1)
      if (unitPx <= 0) return

      const clickX = (e.clientX - rect.left) / unitPx
      const clickY = (e.clientY - rect.top) / unitPx

      for (let mIdx = 0; mIdx < measureList.length; mIdx++) {
        const staffMeasures = measureList[mIdx]
        if (!staffMeasures || staffMeasures.length === 0) continue

        let minLeft = Infinity
        let maxRight = -Infinity
        let minTop = Infinity
        let maxBottom = -Infinity

        for (const gm of staffMeasures) {
          const ps = gm?.PositionAndShape
          if (!ps?.AbsolutePosition) continue
          const ax = ps.AbsolutePosition.x
          const ay = ps.AbsolutePosition.y
          const left = ax + (ps.BorderLeft ?? 0)
          const right = ax + (ps.BorderRight ?? 0)
          const top = ay + (ps.BorderTop ?? 0)
          const bottom = ay + (ps.BorderBottom ?? 0)
          if (left < minLeft) minLeft = left
          if (right > maxRight) maxRight = right
          if (top < minTop) minTop = top
          if (bottom > maxBottom) maxBottom = bottom
        }

        if (
          minLeft <= maxRight &&
          minTop <= maxBottom &&
          clickX >= minLeft - 0.5 &&
          clickX <= maxRight + 0.5 &&
          clickY >= minTop - 1.5 &&
          clickY <= maxBottom + 1.5
        ) {
          onMeasureSelect(mIdx + 1)
          return
        }
      }
    },
    [onMeasureSelect, isScoreReady, currentZoom]
  )

  return (
    <div
      className={cn(
        'relative w-full h-full flex flex-col select-none overflow-hidden',
        darkMode ? 'bg-slate-950 text-slate-100' : 'bg-white text-slate-900',
        className
      )}
      style={{
        colorScheme: darkMode ? 'only dark' : 'only light',
      }}
    >
      {/* Barra de herramientas flotante para atril / zoom */}
      {showControls && effectiveXmlSource && (
        <div className="absolute top-3 right-3 z-20 flex items-center gap-1.5 p-1 rounded-xl bg-slate-900/85 backdrop-blur-md border border-slate-800 shadow-xl">
          {loadedInfo?.instruments && loadedInfo.instruments.length > 1 && (
            <div className="hidden sm:flex items-center gap-1 px-2 py-0.5 text-[11px] font-semibold text-amber-400 border-r border-slate-800 mr-1">
              <Music className="w-3 h-3" />
              <span>{selectedInstrument || uiLabels.allInstruments}</span>
            </div>
          )}

          <button
            type="button"
            onClick={() => handleZoomChange(-0.15)}
            title={uiLabels.zoomOut}
            aria-label={uiLabels.zoomOut}
            className="p-1.5 rounded-lg text-slate-400 hover:text-amber-400 hover:bg-slate-800 transition-colors"
          >
            <ZoomOut className="w-4 h-4" />
          </button>

          <button
            type="button"
            onClick={handleZoomReset}
            title={uiLabels.zoomReset}
            aria-label={uiLabels.zoomReset}
            className="px-2 py-0.5 rounded-lg text-xs font-mono font-bold text-slate-300 hover:text-amber-400 hover:bg-slate-800 transition-colors"
          >
            {Math.round(currentZoom * 100)}%
          </button>

          <button
            type="button"
            onClick={() => handleZoomChange(0.15)}
            title={uiLabels.zoomIn}
            aria-label={uiLabels.zoomIn}
            className="p-1.5 rounded-lg text-slate-400 hover:text-amber-400 hover:bg-slate-800 transition-colors"
          >
            <ZoomIn className="w-4 h-4" />
          </button>
        </div>
      )}

      {/* Estado de carga */}
      {isLoading && (
        <div className="absolute inset-0 z-30 flex flex-col items-center justify-center gap-3 bg-slate-950/90 backdrop-blur-sm">
          <Loader2 className="w-7 h-7 text-amber-500 animate-spin" />
          <p className="text-sm font-medium text-slate-300">{uiLabels.loading}</p>
        </div>
      )}

      {/* Estado cuando la obra no posee MusicXML/MXL */}
      {!effectiveXmlSource && !isLoading && !error && (
        <div className="absolute inset-0 z-20 flex flex-col items-center justify-center gap-3 bg-slate-950 p-6 text-center">
          <div className="p-3 rounded-2xl bg-amber-500/10 border border-amber-500/30 text-amber-400">
            <FileMusic className="w-8 h-8" />
          </div>
          <p className="text-sm font-semibold text-slate-200 max-w-md">{uiLabels.noMusicXmlTitle}</p>
          <p className="text-xs text-slate-400 max-w-md leading-relaxed">{uiLabels.noMusicXmlDescription}</p>
        </div>
      )}

      {/* Estado de error */}
      {error && !isLoading && (
        <div className="absolute inset-0 z-30 flex flex-col items-center justify-center gap-3 bg-slate-950 p-6 text-center">
          <div className="p-3 rounded-2xl bg-rose-500/10 border border-rose-500/30 text-rose-400">
            <AlertCircle className="w-8 h-8" />
          </div>
          <p className="text-sm font-semibold text-rose-300 max-w-md">{error}</p>
          <button
            type="button"
            onClick={() => setReloadNonce((n) => n + 1)}
            className="inline-flex items-center gap-2 px-4 py-2 rounded-xl bg-slate-800 hover:bg-slate-700 text-slate-200 text-xs font-semibold transition-colors"
          >
            <RotateCcw className="w-3.5 h-3.5" />
            <span>{uiLabels.retry}</span>
          </button>
        </div>
      )}

      {/* Contenedor scrollable externo + host interno `relative` sin padding para anclaje exacto del cursor nativo OSMD */}
      <div
        ref={scrollContainerRef}
        className="flex-1 min-h-0 w-full overflow-y-auto overflow-x-hidden p-3 sm:p-6 scroll-smooth focus:outline-none"
      >
        <div
          ref={containerRef}
          data-testid="osmd-svg-container"
          onClick={onMeasureSelect ? handleScoreClick : undefined}
          className={cn(
            'relative w-full min-h-full',
            onMeasureSelect && isScoreReady && 'cursor-pointer'
          )}
        />
      </div>
    </div>
  )
}
