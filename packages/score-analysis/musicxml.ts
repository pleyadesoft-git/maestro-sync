import type { ScoreAnalysisResult, DetectedPart, PlaybackJump } from './types.ts'

const FIFTHS_TO_KEY: Record<string, string> = {
  '0_major': 'C major',
  '1_major': 'G major',
  '2_major': 'D major',
  '3_major': 'A major',
  '4_major': 'E major',
  '5_major': 'B major',
  '6_major': 'F# major',
  '-1_major': 'F major',
  '-2_major': 'Bb major',
  '-3_major': 'Eb major',
  '-4_major': 'Ab major',
  '-5_major': 'Db major',
  '-6_major': 'Gb major',
  '0_minor': 'A minor',
  '1_minor': 'E minor',
  '2_minor': 'B minor',
  '3_minor': 'F# minor',
  '4_minor': 'C# minor',
  '-1_minor': 'D minor',
  '-2_minor': 'G minor',
  '-3_minor': 'C minor',
  '-4_minor': 'F minor',
  '-5_minor': 'Bb minor',
}

const INSTRUMENT_NAME_MAP: Record<string, string> = {
  violin: 'violin_1',
  'violin 1': 'violin_1',
  'violin i': 'violin_1',
  'violín 1': 'violin_1',
  'violín i': 'violin_1',
  'violin 2': 'violin_2',
  'violin ii': 'violin_2',
  'violín 2': 'violin_2',
  'violín ii': 'violin_2',
  viola: 'viola',
  violoncello: 'cello',
  cello: 'cello',
  violonchelo: 'cello',
  contrabass: 'contrabass',
  doublebass: 'contrabass',
  'double bass': 'contrabass',
  contrabajo: 'contrabass',
  flute: 'flute',
  flauta: 'flute',
  piccolo: 'piccolo',
  oboe: 'oboe',
  clarinet: 'clarinet',
  clarinete: 'clarinet',
  bassoon: 'bassoon',
  fagot: 'bassoon',
  horn: 'horn',
  'french horn': 'horn',
  corno: 'horn',
  trumpet: 'trumpet',
  trompeta: 'trumpet',
  trombone: 'trombone',
  trombón: 'trombone',
  tuba: 'tuba',
  timpani: 'timpani',
  timbales: 'timpani',
  percussion: 'percussion',
  percusión: 'percussion',
  piano: 'piano',
  pianoforte: 'piano',
  klavier: 'piano',
  keyboard: 'piano',
  teclado: 'piano',
  organ: 'organ',
  organo: 'organ',
  órgano: 'organ',
  harpsichord: 'harpsichord',
  clavecin: 'harpsichord',
  clavecín: 'harpsichord',
  accordion: 'accordion',
  acordeon: 'accordion',
  acordeón: 'accordion',
  celesta: 'celesta',
  marimba: 'marimba',
  harp: 'harp',
  arpa: 'harp',
  guitar: 'guitar',
  guitarra: 'guitar',
}

const TWO_HANDS_INSTRUMENT_CODES = new Set([
  'piano',
  'harp',
  'organ',
  'harpsichord',
  'accordion',
  'celesta',
  'marimba',
])

const INSTRUMENT_SOUND_TO_INFO: Array<{ pattern: RegExp; code: string; label: string; isTwoHands: boolean }> = [
  { pattern: /^keyboard\.piano/i, code: 'piano', label: 'Piano', isTwoHands: true },
  { pattern: /^keyboard\.organ/i, code: 'organ', label: 'Órgano', isTwoHands: true },
  { pattern: /^keyboard\.harpsichord/i, code: 'harpsichord', label: 'Clavecín', isTwoHands: true },
  { pattern: /^keyboard\.accordion/i, code: 'accordion', label: 'Acordeón', isTwoHands: true },
  { pattern: /^keyboard\.celesta/i, code: 'celesta', label: 'Celesta', isTwoHands: true },
  { pattern: /^pluck\.harp/i, code: 'harp', label: 'Arpa', isTwoHands: true },
  { pattern: /^pluck\.guitar/i, code: 'guitar', label: 'Guitarra', isTwoHands: false },
  { pattern: /^pitched-percussion\.marimba/i, code: 'marimba', label: 'Marimba', isTwoHands: true },
]

function isGenericPartName(name: string): boolean {
  const n = name.trim().toLowerCase()
  return (
    !n ||
    n === 'todos' ||
    n === 'all' ||
    n === 'musicxml part' ||
    /^part(?:e)?\s*\d*$/i.test(n) ||
    /^instrument(?:o)?\s*\d*$/i.test(n) ||
    /^p\d+$/i.test(n)
  )
}

function isHandSplitLabel(name: string): boolean {
  return /\b(right\s*hand|left\s*hand|mano\s*derecha|mano\s*izquierda|r\.?h\.?|l\.?h\.?|m\.?d\.?|m\.?i\.?|treble|bass\s*clef|clave\s*de\s*sol|clave\s*de\s*fa)\b/i.test(
    name
  )
}

function inferTwoHandsLabelFromContext(title?: string, fallback = 'Piano'): { name: string; code: string } {
  const text = (title || '').toLowerCase()
  if (/\b(arpa|harp)\b/i.test(text)) return { name: 'Arpa', code: 'harp' }
  if (/\b([oó]rgano|organ)\b/i.test(text)) return { name: 'Órgano', code: 'organ' }
  if (/\b(guitarra|guitar)\b/i.test(text)) return { name: 'Guitarra', code: 'guitar' }
  if (/\b(acorde[oó]n|accordion)\b/i.test(text)) return { name: 'Acordeón', code: 'accordion' }
  if (/\b(clavec[ií]n|harpsichord)\b/i.test(text)) return { name: 'Clavecín', code: 'harpsichord' }
  if (/\b(marimba)\b/i.test(text)) return { name: 'Marimba', code: 'marimba' }
  if (/\b(celesta)\b/i.test(text)) return { name: 'Celesta', code: 'celesta' }
  return { name: fallback, code: 'piano' }
}

function matchInstrumentCode(name: string): string | undefined {
  const norm = name.toLowerCase().replace(/[^a-záéíóú0-9 ]/gi, '').trim()
  if (INSTRUMENT_NAME_MAP[norm]) return INSTRUMENT_NAME_MAP[norm]
  for (const [key, code] of Object.entries(INSTRUMENT_NAME_MAP)) {
    if (norm.includes(key)) return code
  }
  return undefined
}

function decodeXmlEntities(text: string): string {
  return text
    .replace(/&amp;/g, '&')
    .replace(/&lt;/g, '<')
    .replace(/&gt;/g, '>')
    .replace(/&quot;/g, '"')
    .replace(/&apos;/g, "'")
    .replace(/&#(\d+);/g, (_, num) => String.fromCharCode(parseInt(num, 10)))
    .replace(/&#x([0-9a-f]+);/gi, (_, hex) => String.fromCharCode(parseInt(hex, 16)))
}

function extractTag(xml: string, tag: string): string | null {
  const match = xml.match(new RegExp(`<${tag}(?:\\s[^>]*)?>([\\s\\S]*?)<\\/${tag}>`, 'i'))
  return match ? decodeXmlEntities(match[1].trim()) : null
}

function extractAllTags(xml: string, tag: string): string[] {
  const regex = new RegExp(`<${tag}(?:\\s[^>]*)?>([\\s\\S]*?)<\\/${tag}>`, 'gi')
  const results: string[] = []
  let m: RegExpExecArray | null
  while ((m = regex.exec(xml)) !== null) {
    results.push(m[1])
  }
  return results
}

export function parseMusicXml(xmlContent: string): ScoreAnalysisResult {
  const warnings: string[] = []

  // 1. Título
  const workTitle = extractTag(xmlContent, 'work-title')
  const movementTitle = extractTag(xmlContent, 'movement-title')
  const title = workTitle || movementTitle || undefined

  // 2. Compositor
  let composer: string | undefined
  const creatorMatches = xmlContent.match(/<creator(?=\s|>)[^>]*type=["']composer["'][^>]*>([\s\S]*?)<\/creator>/i)
  if (creatorMatches) {
    composer = decodeXmlEntities(creatorMatches[1].trim())
  }

  // 3. Partes e instrumentos (detectando Gran Pentagrama <staves>2</staves>, llaves <group-symbol>brace</group-symbol>,
  // <instrument-sound> y particellas divididas en Mano Derecha / Mano Izquierda)
  const parts: DetectedPart[] = []
  const partListBlock = extractTag(xmlContent, 'part-list') || xmlContent

  // Parsear bloques <part-group> y <score-part> en orden para detectar grupos unidos por llave `brace`
  const tokenRegex =
    /<part-group(?=\s|>|\/)([^>]*?)(?:>([\s\S]*?)<\/part-group>|\s*\/>)|<score-part(?=\s|>)([^>]*?)>([\s\S]*?)<\/score-part>/gi
  let tok: RegExpExecArray | null
  let inBraceGroup = false
  let braceGroupParts: Array<{ id: string; name: string; code?: string; soundInfo?: (typeof INSTRUMENT_SOUND_TO_INFO)[number] }> = []

  interface RawPartEntry {
    id: string
    name: string
    code?: string
    staffCount: number
    isTwoHands: boolean
    twoHandsReason?: DetectedPart['twoHandsReason']
  }

  const rawEntries: RawPartEntry[] = []

  const getStavesCountForPart = (partId: string): number => {
    const escapedId = partId.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')
    const pMatch = xmlContent.match(
      new RegExp(`<part\\b[^>]*\\bid=["']${escapedId}["'][^>]*>([\\s\\S]*?)<\\/part>`, 'i')
    )
    if (!pMatch) return 1
    const stavesMatches = pMatch[1].match(/<staves>(\d+)<\/staves>/gi) || []
    let maxStaves = 1
    for (const sm of stavesMatches) {
      const num = parseInt(sm.replace(/\D/g, ''), 10)
      if (num > maxStaves) maxStaves = num
    }
    return maxStaves
  }

  const flushBraceGroup = () => {
    if (braceGroupParts.length >= 2) {
      const firstNamed = braceGroupParts.find((p) => !isGenericPartName(p.name) && !isHandSplitLabel(p.name))
      const soundHit = braceGroupParts.find((p) => p.soundInfo)?.soundInfo
      const inferred = inferTwoHandsLabelFromContext(title)
      const resolvedName = firstNamed?.name || soundHit?.label || inferred.name
      const resolvedCode = firstNamed?.code || soundHit?.code || matchInstrumentCode(resolvedName) || inferred.code
      rawEntries.push({
        id: braceGroupParts[0].id,
        name: resolvedName,
        code: resolvedCode,
        staffCount: braceGroupParts.length,
        isTwoHands: true,
        twoHandsReason: 'brace',
      })
    } else if (braceGroupParts.length === 1) {
      const p = braceGroupParts[0]
      const stavesCount = getStavesCountForPart(p.id)
      const isTwoHands = stavesCount >= 2 || Boolean(p.soundInfo?.isTwoHands) || (p.code ? TWO_HANDS_INSTRUMENT_CODES.has(p.code) : false)
      rawEntries.push({
        id: p.id,
        name: isTwoHands && isGenericPartName(p.name) ? (p.soundInfo?.label || inferTwoHandsLabelFromContext(title).name) : p.name,
        code: p.code || p.soundInfo?.code || (isTwoHands ? inferTwoHandsLabelFromContext(title).code : undefined),
        staffCount: Math.max(stavesCount, isTwoHands ? 2 : 1),
        isTwoHands,
        twoHandsReason: stavesCount >= 2 ? 'grand_staff' : isTwoHands ? 'instrument_name' : undefined,
      })
    }
    braceGroupParts = []
  }

  while ((tok = tokenRegex.exec(partListBlock)) !== null) {
    if (tok[1] !== undefined) {
      // <part-group ...>
      const pgAttrs = tok[1] || ''
      const pgBody = tok[2] || ''
      const isStart = /\btype=["']start["']/i.test(pgAttrs)
      const isStop = /\btype=["']stop["']/i.test(pgAttrs)
      if (isStart && /<group-symbol[^>]*>\s*brace\s*<\/group-symbol>/i.test(pgBody)) {
        inBraceGroup = true
        braceGroupParts = []
      } else if (isStop && inBraceGroup) {
        flushBraceGroup()
        inBraceGroup = false
      }
    } else if (tok[3] !== undefined) {
      // <score-part ...>
      const spAttrs = tok[3] || ''
      const spBody = tok[4] || ''
      const idMatch = spAttrs.match(/\bid=["']([^"']+)["']/i)
      const partId = idMatch?.[1] || `P${rawEntries.length + braceGroupParts.length + 1}`
      const rawName = extractTag(spBody, 'part-name') || `Parte ${rawEntries.length + braceGroupParts.length + 1}`
      const soundTag = extractTag(spBody, 'instrument-sound') || ''
      const soundInfo = INSTRUMENT_SOUND_TO_INFO.find((s) => s.pattern.test(soundTag))
      const instCode = matchInstrumentCode(rawName) || soundInfo?.code

      if (inBraceGroup) {
        braceGroupParts.push({ id: partId, name: rawName, code: instCode, soundInfo })
      } else {
        const stavesCount = getStavesCountForPart(partId)
        const isGrandStaff = stavesCount >= 2
        const isKnownTwoHands = Boolean(soundInfo?.isTwoHands) || (instCode ? TWO_HANDS_INSTRUMENT_CODES.has(instCode) : false)
        const isTwoHands = isGrandStaff || isKnownTwoHands

        let finalName = rawName
        let finalCode = instCode
        if (isGrandStaff && isGenericPartName(rawName)) {
          const inferred = soundInfo
            ? { name: soundInfo.label, code: soundInfo.code }
            : inferTwoHandsLabelFromContext(title)
          finalName = inferred.name
          finalCode = inferred.code
        }

        rawEntries.push({
          id: partId,
          name: finalName,
          code: finalCode,
          staffCount: Math.max(stavesCount, isTwoHands ? 2 : 1),
          isTwoHands,
          twoHandsReason: isGrandStaff ? 'grand_staff' : isKnownTwoHands ? 'instrument_name' : undefined,
        })
      }
    }
  }
  if (inBraceGroup) {
    flushBraceGroup()
  }

  // Si quedaron exactamente 2 partes etiquetadas como Mano Derecha / Mano Izquierda (RH / LH), fusionarlas en un solo instrumento a 2 manos
  if (rawEntries.length === 2 && rawEntries.every((p) => isHandSplitLabel(p.name))) {
    const inferred = inferTwoHandsLabelFromContext(title)
    parts.push({
      name: inferred.name,
      instrumentCode: inferred.code,
      partOrder: 1,
      deskCount: 1,
      isTwoHands: true,
      staffCount: 2,
      twoHandsReason: 'two_hands_cue',
    })
  } else {
    rawEntries.forEach((entry, idx) => {
      parts.push({
        name: entry.name,
        instrumentCode: entry.code,
        partOrder: idx + 1,
        deskCount: 1,
        isTwoHands: entry.isTwoHands || undefined,
        staffCount: entry.staffCount,
        twoHandsReason: entry.twoHandsReason,
      })
    })
  }

  // 4. Medidas, compases, tonalidad y tempo
  let timeSignature = '4/4'
  let keySignature: string | undefined
  let tempoBpm = 120
  const playbackMap: PlaybackJump[] = []

  // Beats y Beat-type
  const beats = extractTag(xmlContent, 'beats')
  const beatType = extractTag(xmlContent, 'beat-type')
  if (beats && beatType) {
    timeSignature = `${beats}/${beatType}`
  }

  // Key (fifths & mode)
  const fifths = extractTag(xmlContent, 'fifths')
  const mode = extractTag(xmlContent, 'mode') || 'major'
  if (fifths !== null) {
    const keyLookup = `${fifths}_${mode.toLowerCase()}`
    keySignature = FIFTHS_TO_KEY[keyLookup] || `${fifths} fifths ${mode}`
  }

  // Tempo: soportar tanto <sound tempo="..."/> como <metronome><per-minute>...</per-minute></metronome>
  const soundTempo = xmlContent.match(/<sound(?=\s|>|\/)[^>]*tempo=["']([0-9.]+)["']/i)
  const perMinuteTempo = extractTag(xmlContent, 'per-minute')
  if (soundTempo) {
    const parsedTempo = Math.round(parseFloat(soundTempo[1]))
    if (Number.isFinite(parsedTempo) && parsedTempo >= 20 && parsedTempo <= 360) {
      tempoBpm = parsedTempo
    }
  } else if (perMinuteTempo) {
    const parsedTempo = Math.round(parseFloat(perMinuteTempo))
    if (Number.isFinite(parsedTempo) && parsedTempo >= 20 && parsedTempo <= 360) {
      tempoBpm = parsedTempo
    }
  }

  // Contar compases dentro de la primera parte (soportando score-partwise y score-timewise,
  // así como cualquier orden de atributos en <measure width="..." number="1"> y anacrusas number="0")
  const isTimewise = /<score-timewise(?=\s|>|\/)/i.test(xmlContent)
  let partBody = xmlContent
  if (!isTimewise) {
    const firstPartMatch = xmlContent.match(/<part(?=\s|>)[^>]*\bid=["'][^"']+["'][^>]*>([\s\S]*?)<\/part>/i)
    if (firstPartMatch) {
      partBody = firstPartMatch[1]
    }
  }

  // Detección precisa de todos los bloques <measure ...>...</measure> o <measure .../>
  const measureBlockRegex = /<measure(?=\s|>|\/)([^>]*?)(?:>([\s\S]*?)<\/measure>|\s*\/>)/gi
  let m: RegExpExecArray | null
  let totalMeasures = 0
  let repeatStartMeasure = 1

  while ((m = measureBlockRegex.exec(partBody)) !== null) {
    totalMeasures++
    const attrs = m[1] || ''
    const content = m[2] || ''
    const numMatch = attrs.match(/\bnumber=["'](\d+)["']/i)
    const measureNum = numMatch ? parseInt(numMatch[1], 10) : totalMeasures

    if (/repeat\b[^>]*direction=["']forward["']/i.test(content)) {
      repeatStartMeasure = Math.max(1, measureNum)
    }

    if (/repeat\b[^>]*direction=["']backward["']/i.test(content)) {
      playbackMap.push({
        at: Math.max(1, measureNum),
        to: repeatStartMeasure,
        times: 1,
        label: 'repeat',
      })
      repeatStartMeasure = Math.max(1, measureNum) + 1
    }

    if (content.includes('da-capo') || content.includes('Da Capo') || content.includes('D.C.')) {
      playbackMap.push({
        at: Math.max(1, measureNum),
        to: 1,
        times: 1,
        label: 'da_capo',
      })
    }
  }

  if (totalMeasures === 0) {
    totalMeasures = 32
    warnings.push('No se pudieron contar los compases exactos; se asignaron 32 por omisión.')
  }

  // Generar layout sintético para MusicXML
  // Si MusicXML tiene 1 parte, 4 compases por sistema; si tiene N partes, 2-3 compases por sistema
  const measuresPerSystem = parts.length > 2 ? 3 : 4
  const systemsPerPage = parts.length > 2 ? 3 : 5
  const totalSystems = Math.ceil(totalMeasures / measuresPerSystem)
  const totalPages = Math.max(1, Math.ceil(totalSystems / systemsPerPage))

  const pages = []
  let currentMeasure = 1

  for (let p = 1; p <= totalPages; p++) {
    const pageSystems = []
    const startSys = (p - 1) * systemsPerPage
    const endSys = Math.min(totalSystems, p * systemsPerPage)

    for (let s = startSys; s < endSys; s++) {
      const sysOrder = (s % systemsPerPage) + 1
      const count = Math.min(measuresPerSystem, totalMeasures - currentMeasure + 1)
      if (count <= 0) break

      const sysBboxY = 0.08 + (sysOrder - 1) * (0.85 / systemsPerPage)
      const sysBboxH = (0.8 / systemsPerPage) * 0.9

      // Staves dentro de este sistema (1 por parte)
      const staves = parts.map((part, pIdx) => {
        const staffH = sysBboxH / Math.max(1, parts.length)
        const staffY = sysBboxY + pIdx * staffH
        return {
          staffOrder: pIdx + 1,
          bboxX: 0.04,
          bboxY: staffY,
          bboxW: 0.92,
          bboxH: Math.max(0.04, staffH * 0.85),
          partName: part.name,
          instrumentGuess: part.instrumentCode,
          confidence: 1.0,
        }
      })

      // Measures
      const measures = []
      const measureWidth = 0.92 / count
      for (let mIdx = 0; mIdx < count; mIdx++) {
        measures.push({
          measureNumber: currentMeasure + mIdx,
          xStart: 0.04 + mIdx * measureWidth,
          xEnd: 0.04 + (mIdx + 1) * measureWidth,
        })
      }

      pageSystems.push({
        systemOrder: sysOrder,
        measureStart: currentMeasure,
        measureCount: count,
        bboxX: 0.04,
        bboxY: sysBboxY,
        bboxW: 0.92,
        bboxH: sysBboxH,
        staves,
        measures,
        confidence: 1.0,
      })

      currentMeasure += count
    }

    pages.push({
      pageNumber: p,
      systems: pageSystems,
    })
  }

  return {
    title,
    composer,
    keySignature,
    timeSignature,
    tempoBpm,
    totalMeasures,
    pageCount: totalPages,
    parts: parts.length > 0 ? parts : [{ name: 'Todos', partOrder: 1, deskCount: 1 }],
    pages,
    playbackMap,
    isMultiInstrumental: parts.length > 1,
    confidence: {
      metadata: 0.98,
      layout: 0.95,
    },
    source: 'musicxml',
    warnings,
  }
}
