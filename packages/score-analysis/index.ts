export type * from './types.ts'
export * from './musicxml.ts'
export * from './musicxmlNormalizer.ts'
export * from './staffDetector.ts'
export * from './metadataDetector.ts'

import type { ScoreAnalysisResult, DetectedPart, DetectedPage } from './types.ts'
import { parseMusicXml } from './musicxml.ts'
import { analyzePageImage, type PixelBuffer } from './staffDetector.ts'
import { detectMetadataFromText, type ExtractedTextItem } from './metadataDetector.ts'

export interface AnalyzeScoreInput {
  fileType: 'pdf' | 'image' | 'musicxml'
  xmlContent?: string
  pagesBuffers?: PixelBuffer[]
  firstPageTextItems?: ExtractedTextItem[]
  pageWidth?: number
  pageHeight?: number
  pageCount?: number
}

/**
 * Pipeline principal de análisis automático de partituras:
 * Integra detección por MusicXML, heurísticas visuales de pentagramas/compases
 * y extracción de metadatos de texto.
 */
export function analyzeScore(input: AnalyzeScoreInput): ScoreAnalysisResult {
  const { fileType, xmlContent, pagesBuffers, firstPageTextItems, pageWidth = 1000, pageHeight = 1400, pageCount = 1 } = input

  // 1. Si es archivo MusicXML, usar análisis exacto
  if (fileType === 'musicxml' && xmlContent) {
    return parseMusicXml(xmlContent)
  }

  // 2. Extraer metadatos de la capa de texto si está disponible
  const textMeta = firstPageTextItems
    ? detectMetadataFromText(firstPageTextItems, pageWidth, pageHeight)
    : { detectedInstrumentNames: [], confidence: 0 }

  // 3. Analizar visualmente cada página
  const detectedPages: DetectedPage[] = []
  let nextMeasure = 1
  let totalLayoutConf = 0

  if (pagesBuffers && pagesBuffers.length > 0) {
    for (let pIdx = 0; pIdx < pagesBuffers.length; pIdx++) {
      const pageResult = analyzePageImage(pagesBuffers[pIdx], pIdx + 1, nextMeasure)
      nextMeasure = pageResult.nextMeasure
      totalLayoutConf += pageResult.confidence

      detectedPages.push({
        pageNumber: pIdx + 1,
        widthPx: pagesBuffers[pIdx].width,
        heightPx: pagesBuffers[pIdx].height,
        systems: pageResult.systems,
      })
    }
  } else {
    // Si no se proporcionaron buffers de píxeles (ej. análisis de sólo metadatos o carga diferida)
    const totalPg = Math.max(1, pageCount)
    for (let p = 1; p <= totalPg; p++) {
      const fallbackResult = analyzePageImage(
        { width: pageWidth, height: pageHeight, data: new Uint8Array(0), isRgba: false },
        p,
        nextMeasure
      )
      nextMeasure = fallbackResult.nextMeasure
      detectedPages.push({
        pageNumber: p,
        widthPx: pageWidth,
        heightPx: pageHeight,
        systems: fallbackResult.systems,
      })
    }
  }

  const avgLayoutConfidence = detectedPages.length > 0
    ? totalLayoutConf / detectedPages.length
    : 0.4

  // Determinar partes e instrumentación detectando llaves `{` (Gran Pentagrama / dos manos) o nombres de instrumentos
  const TWO_HANDS_NAMES_REGEX = /\b(piano|arpa|harp|[oó]rgano|organ|acorde[oó]n|accordion|clavec[ií]n|harpsichord|marimba|celesta|teclado|keyboard)\b/i
  const GUITAR_NAME_REGEX = /\b(guitarra|guitar)\b/i

  const inferCodeFromName = (name: string): string | undefined => {
    const lower = name.toLowerCase()
    if (/piano|teclado|keyboard/.test(lower)) return 'piano'
    if (/arpa|harp/.test(lower)) return 'harp'
    if (/[oó]rgano|organ/.test(lower)) return 'organ'
    if (/guitarra|guitar/.test(lower)) return 'guitar'
    if (/acorde[oó]n|accordion/.test(lower)) return 'accordion'
    if (/clavec[ií]n|harpsichord/.test(lower)) return 'harpsichord'
    if (/marimba/.test(lower)) return 'marimba'
    if (/celesta/.test(lower)) return 'celesta'
    return undefined
  }

  const parts: DetectedPart[] = []
  const maxStavesInAnySystem = Math.max(
    1,
    ...detectedPages.flatMap((p) => p.systems.map((s) => s.staves.length))
  )
  const systemsWithBrace = detectedPages.flatMap((p) => p.systems).filter((s) => s.hasGrandStaffBrace)
  const hasVisualGrandStaffBrace = systemsWithBrace.length > 0
  const hasTwoHandsTextCue = Boolean(textMeta.hasTwoHandsIndication)
  const detectedTwoHandsName = textMeta.detectedInstrumentNames.find(
    (n) => TWO_HANDS_NAMES_REGEX.test(n) || (maxStavesInAnySystem >= 2 && GUITAR_NAME_REGEX.test(n))
  )

  if (
    maxStavesInAnySystem === 2 &&
    (hasVisualGrandStaffBrace || hasTwoHandsTextCue || Boolean(detectedTwoHandsName))
  ) {
    // Gran Pentagrama (2 manos unidas por llave `{` o indicación de mano derecha + izquierda):
    // Unificar ambos pentagramas bajo UN solo instrumento (Piano, Arpa, Guitarra, Órgano, etc.)
    const resolvedName = detectedTwoHandsName || 'Piano'
    const resolvedCode = inferCodeFromName(resolvedName) || 'piano'
    parts.push({
      name: resolvedName,
      instrumentCode: resolvedCode,
      partOrder: 1,
      deskCount: 1,
      isTwoHands: true,
      staffCount: 2,
      twoHandsReason: hasVisualGrandStaffBrace
        ? 'brace'
        : hasTwoHandsTextCue
          ? 'two_hands_cue'
          : 'instrument_name',
    })
  } else if (
    maxStavesInAnySystem === 3 &&
    (hasVisualGrandStaffBrace || Boolean(detectedTwoHandsName))
  ) {
    // Formato clásico Voz / Solista + Acompañamiento a 2 manos (Piano / Arpa)
    const soloInstrument = textMeta.detectedInstrumentNames.find((n) => n !== detectedTwoHandsName) || 'Voz / Solista'
    const accompanimentName = detectedTwoHandsName || 'Piano'
    parts.push({
      name: soloInstrument,
      partOrder: 1,
      deskCount: 1,
      staffCount: 1,
    })
    parts.push({
      name: accompanimentName,
      instrumentCode: inferCodeFromName(accompanimentName) || 'piano',
      partOrder: 2,
      deskCount: 1,
      isTwoHands: true,
      staffCount: 2,
      twoHandsReason: hasVisualGrandStaffBrace ? 'brace' : 'instrument_name',
    })
  } else if (textMeta.detectedInstrumentNames.length > 0) {
    textMeta.detectedInstrumentNames.forEach((name, idx) => {
      const isTwoHands = TWO_HANDS_NAMES_REGEX.test(name)
      parts.push({
        name,
        instrumentCode: inferCodeFromName(name),
        partOrder: idx + 1,
        deskCount: 1,
        isTwoHands: isTwoHands || undefined,
        staffCount: isTwoHands ? 2 : 1,
        twoHandsReason: isTwoHands ? 'instrument_name' : undefined,
      })
    })

    // Calcular cuántos pentagramas cubren ya las partes nombradas (una parte a 2 manos cubre 2 pentagramas)
    const coveredStaves = parts.reduce((sum, p) => sum + (p.staffCount || 1), 0)
    if (coveredStaves < maxStavesInAnySystem) {
      for (let s = coveredStaves + 1; s <= maxStavesInAnySystem; s++) {
        parts.push({
          name: `Atril ${parts.length + 1}`,
          partOrder: parts.length + 1,
          deskCount: 1,
          staffCount: 1,
        })
      }
    }
  } else if (maxStavesInAnySystem > 1) {
    // Partitura multi-pentagrama sin texto OCR explícito ni llave detectada
    if (maxStavesInAnySystem === 2) {
      parts.push({ name: 'Voz / Melodía', partOrder: 1, deskCount: 1, staffCount: 1 })
      parts.push({ name: 'Acompañamiento / Bajo', partOrder: 2, deskCount: 1, staffCount: 1 })
    } else if (maxStavesInAnySystem === 4) {
      parts.push({ name: 'Violín I', partOrder: 1, deskCount: 1, staffCount: 1 })
      parts.push({ name: 'Violín II', partOrder: 2, deskCount: 1, staffCount: 1 })
      parts.push({ name: 'Viola', partOrder: 3, deskCount: 1, staffCount: 1 })
      parts.push({ name: 'Violonchelo', partOrder: 4, deskCount: 1, staffCount: 1 })
    } else {
      for (let s = 1; s <= maxStavesInAnySystem; s++) {
        parts.push({
          name: `Instrumento ${s}`,
          partOrder: s,
          deskCount: 1,
          staffCount: 1,
        })
      }
    }
  } else {
    parts.push({
      name: 'Todos',
      partOrder: 1,
      deskCount: 1,
      staffCount: 1,
    })
  }

  const isMultiInstrumental = parts.length > 1

  // Asociar cada pentagrama visual a su parte / instrumento correspondiente.
  // Para partes de 2 manos (Gran Pentagrama), fusionar ambos pentagramas en una única caja unificada (Sol + Fa).
  for (const page of detectedPages) {
    for (const sys of page.systems) {
      const mergedStaves: typeof sys.staves = []
      let cursor = 0
      for (let pIdx = 0; pIdx < parts.length && cursor < sys.staves.length; pIdx++) {
        const part = parts[pIdx]
        const span = Math.max(1, part.staffCount || 1)
        const group = sys.staves.slice(cursor, cursor + span)
        cursor += span
        if (group.length === 0) continue

        if (group.length === 1) {
          mergedStaves.push({
            ...group[0],
            staffOrder: pIdx + 1,
            partName: part.name,
            instrumentGuess: part.instrumentCode,
          })
        } else {
          const topY = Math.min(...group.map((g) => g.bboxY))
          const bottomY = Math.max(...group.map((g) => g.bboxY + g.bboxH))
          const leftX = Math.min(...group.map((g) => g.bboxX))
          const rightX = Math.max(...group.map((g) => g.bboxX + g.bboxW))
          const avgConf = group.reduce((acc, g) => acc + g.confidence, 0) / group.length
          mergedStaves.push({
            staffOrder: pIdx + 1,
            bboxX: leftX,
            bboxY: topY,
            bboxW: rightX - leftX,
            bboxH: bottomY - topY,
            partName: part.name,
            instrumentGuess: part.instrumentCode,
            confidence: avgConf,
          })
        }
      }
      if (mergedStaves.length > 0) {
        sys.staves = mergedStaves
      }
    }
  }

  const totalMeasuresCalculated = Math.max(1, nextMeasure - 1)
  const warnings: string[] = []

  // Acreditar instrumentación detectada visualmente (ej. llave de Gran Pentagrama) en la confianza de metadatos
  const hasSpecificDetectedPart = parts.some(
    (p) => p.instrumentCode || (p.name && p.name !== 'Todos' && !p.name.startsWith('Instrumento '))
  )
  let metadataConfidence = textMeta.confidence
  if (hasSpecificDetectedPart && textMeta.detectedInstrumentNames.length === 0) {
    metadataConfidence = Math.min(1.0, metadataConfidence + 0.2)
  }
  if (textMeta.title && textMeta.composer && hasSpecificDetectedPart && metadataConfidence >= 0.9) {
    metadataConfidence = 1.0
  }

  if (metadataConfidence < 0.5) {
    warnings.push('Verifica el título y compositor detectados.')
  }
  if (avgLayoutConfidence < 0.6) {
    warnings.push('Revisa la alineación de los compases y renglones en el editor visual.')
  }

  return {
    title: textMeta.title,
    composer: textMeta.composer,
    catalogRef: textMeta.catalogRef,
    timeSignature: textMeta.timeSignature || '4/4',
    keySignature: 'C major',
    tempoBpm: textMeta.tempoBpm || 120,
    totalMeasures: totalMeasuresCalculated,
    pageCount: detectedPages.length,
    parts,
    pages: detectedPages,
    playbackMap: [],
    isMultiInstrumental,
    confidence: {
      metadata: metadataConfidence,
      layout: avgLayoutConfidence,
    },
    source: 'auto',
    warnings,
  }
}
