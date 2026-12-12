export interface MusicXmlNormalizationHints {
  title?: string
  composer?: string
  timeSignature?: string | null
  tempoBpm?: number | null
  instruments?: string[]
}

export interface MusicXmlNormalizationResult {
  musicXml: string
  isValid: boolean
  measuresCount: number
  partsCount: number
  hasPickupMeasure: boolean
  detectedFifths: number | null
  timeSignature: string
  fixesApplied: string[]
  warnings: string[]
}

function escapeXml(str: string): string {
  return (str || '')
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
    .replace(/'/g, '&apos;')
}

function parseTimeSignature(ts?: string | null): { beats: number; beatType: number } {
  const m = (ts || '').trim().match(/^(\d{1,2})\s*\/\s*(\d{1,2})$/)
  if (m) {
    const beats = Math.max(1, Math.min(32, parseInt(m[1], 10)))
    const beatType = Math.max(1, Math.min(32, parseInt(m[2], 10)))
    return { beats, beatType }
  }
  return { beats: 4, beatType: 4 }
}

/**
 * Calcula la duración entera en unidades MusicXML (`divisions`) de un compás completo.
 */
function computeFullMeasureDuration(divisions: number, beats: number, beatType: number): number {
  const raw = (divisions * 4 * beats) / beatType
  return Math.max(1, Math.round(raw))
}

function buildFullMeasureRestNotes(duration: number, stavesCount: number): string {
  if (stavesCount <= 1) {
    return `\n      <note><rest measure="yes"/><duration>${duration}</duration><voice>1</voice></note>`
  }
  const chunks: string[] = []
  for (let staff = 1; staff <= stavesCount; staff++) {
    if (staff > 1) {
      chunks.push(`\n      <backup><duration>${duration}</duration></backup>`)
    }
    chunks.push(
      `\n      <note><rest measure="yes"/><duration>${duration}</duration><voice>${staff}</voice><staff>${staff}</staff></note>`
    )
  }
  return chunks.join('')
}

/**
 * Normaliza y valida un documento MusicXML (generado por OMR como `homr` o subido por el usuario)
 * para garantizar compatibilidad estricta con el cursor nativo de OpenSheetMusicDisplay (OSMD):
 *
 * 1. Limpia fences Markdown / BOM / preámbulo inválido y valida estructura `<score-partwise>`.
 * 2. Garantiza `<part-list>` consistente con todos los `<part id="...">`.
 * 3. Renumera secuencialmente los compases (evita reinicios `number="1"` al fusionar páginas OMR),
 *    preservando anacrusas (`number="0"` / `implicit="yes"`).
 * 4. Garantiza `<divisions>`, `<time>` y `<clef>` válidos en el primer compás.
 * 5. Rellena compases vacíos (sin `<note>`) con silencios de compás completo (`<rest measure="yes"/>`)
 *    para que el iterador de OSMD nunca salte compases durante la reproducción.
 * 6. Iguala la cantidad de compases entre todas las partes de una partitura multi-instrumento.
 */
export function normalizeAndValidateMusicXml(
  rawInput: string,
  hints?: MusicXmlNormalizationHints
): MusicXmlNormalizationResult {
  const fixesApplied: string[] = []
  const warnings: string[] = []

  if (!rawInput || typeof rawInput !== 'string') {
    return {
      musicXml: '',
      isValid: false,
      measuresCount: 0,
      partsCount: 0,
      hasPickupMeasure: false,
      detectedFifths: null,
      timeSignature: '4/4',
      fixesApplied,
      warnings: ['Contenido MusicXML vacío o no legible.'],
    }
  }

  // 1. Limpiar BOM y fences Markdown si provienen de un proveedor IA/OMR
  let xml = rawInput
    .replace(/^\uFEFF/, '')
    .replace(/^```(?:xml|musicxml)?\s*/i, '')
    .replace(/\s*```\s*$/i, '')
    .trim()

  const isPartwise = /<score-partwise(?=\s|>|\/)/i.test(xml) && /<\/score-partwise>/i.test(xml)
  const isTimewise = /<score-timewise(?=\s|>|\/)/i.test(xml) && /<\/score-timewise>/i.test(xml)

  if (!isPartwise && !isTimewise) {
    return {
      musicXml: xml,
      isValid: false,
      measuresCount: 0,
      partsCount: 0,
      hasPickupMeasure: false,
      detectedFifths: null,
      timeSignature: '4/4',
      fixesApplied,
      warnings: ['El documento no contiene una raíz válida <score-partwise> o <score-timewise>.'],
    }
  }

  // Garantizar declaración XML al inicio
  if (!/^<\?xml\b/i.test(xml)) {
    xml = `<?xml version="1.0" encoding="UTF-8"?>\n${xml}`
    fixesApplied.push('added_xml_declaration')
  }

  // Si es score-timewise, solo validar conteo básico y devolver limpio sin reescribir estructura
  if (isTimewise) {
    const measureCount = (xml.match(/<measure(?=\s|>|\/)/gi) || []).length
    const fifthsMatch = xml.match(/<fifths>(-?\d+)<\/fifths>/i)
    const beatsMatch = xml.match(/<beats>(\d+)<\/beats>/i)
    const beatTypeMatch = xml.match(/<beat-type>(\d+)<\/beat-type>/i)
    return {
      musicXml: xml,
      isValid: measureCount > 0,
      measuresCount: measureCount,
      partsCount: (xml.match(/<score-part(?=\s|>|\/)/gi) || []).length || 1,
      hasPickupMeasure: /<measure(?=\s|>|\/)[^>]*(?:number=["']0["']|implicit=["']yes["'])/i.test(xml),
      detectedFifths: fifthsMatch ? parseInt(fifthsMatch[1], 10) : null,
      timeSignature: beatsMatch && beatTypeMatch ? `${beatsMatch[1]}/${beatTypeMatch[1]}` : '4/4',
      fixesApplied,
      warnings: measureCount === 0 ? ['No se encontraron compases en el documento score-timewise.'] : warnings,
    }
  }

  // 2. Inyectar / normalizar título y compositor si se proveyeron en hints
  if (hints?.title) {
    const safeTitle = escapeXml(hints.title.trim())
    if (safeTitle) {
      if (/<work-title>[\s\S]*?<\/work-title>/i.test(xml)) {
        xml = xml.replace(/<work-title>[\s\S]*?<\/work-title>/i, `<work-title>${safeTitle}</work-title>`)
      } else if (/<work>/i.test(xml)) {
        xml = xml.replace(/<work>/i, `<work><work-title>${safeTitle}</work-title>`)
      } else {
        xml = xml.replace(/(<score-partwise[^>]*>)/i, `$1\n  <work><work-title>${safeTitle}</work-title></work>`)
      }
    }
  }

  if (hints?.composer && !/<creator(?=\s|>|\/)[^>]*type=["']composer["']/i.test(xml)) {
    const safeComposer = escapeXml(hints.composer.trim())
    if (safeComposer) {
      if (/<identification>/i.test(xml)) {
        xml = xml.replace(
          /<identification>/i,
          `<identification><creator type="composer">${safeComposer}</creator>`
        )
      } else if (/<\/work>/i.test(xml)) {
        xml = xml.replace(
          /<\/work>/i,
          `</work>\n  <identification><creator type="composer">${safeComposer}</creator></identification>`
        )
      } else {
        xml = xml.replace(
          /(<score-partwise[^>]*>)/i,
          `$1\n  <identification><creator type="composer">${safeComposer}</creator></identification>`
        )
      }
    }
  }

  // 3. Procesar cada <part id="..."> y sus compases
  const fallbackTime = parseTimeSignature(hints?.timeSignature)
  const partIdsFound: string[] = []
  const partMeasureCounts: number[] = []
  let hasPickupMeasure = false
  let firstTimeSignature = `${fallbackTime.beats}/${fallbackTime.beatType}`
  let timeSignatureCaptured = false
  let renumberedAny = false
  let filledEmptyMeasures = 0
  let addedMissingAttributes = false

  const partRegex = /<part(?=\s|>)([^>]*?)>([\s\S]*?)<\/part>/gi
  const partMatches: Array<{ fullMatch: string; attrs: string; body: string; partId: string }> = []
  let pm: RegExpExecArray | null
  while ((pm = partRegex.exec(xml)) !== null) {
    const idMatch = pm[1].match(/\bid=["']([^"']+)["']/i)
    const partId = idMatch?.[1] || `P${partMatches.length + 1}`
    partMatches.push({
      fullMatch: pm[0],
      attrs: idMatch ? pm[1] : `${pm[1]} id="${partId}"`,
      body: pm[2],
      partId,
    })
    partIdsFound.push(partId)
  }

  if (partMatches.length === 0) {
    return {
      musicXml: xml,
      isValid: false,
      measuresCount: 0,
      partsCount: 0,
      hasPickupMeasure: false,
      detectedFifths: null,
      timeSignature: firstTimeSignature,
      fixesApplied,
      warnings: ['El documento MusicXML no contiene bloques <part>.'],
    }
  }

  // Analizar y normalizar cada parte
  interface NormalizedPartData {
    partId: string
    attrs: string
    measures: string[]
    lastDivisions: number
    lastBeats: number
    lastBeatType: number
    lastStaves: number
  }

  const normalizedParts: NormalizedPartData[] = partMatches.map((part, pIdx) => {
    const measureRegex = /<measure(?=\s|>|\/)([^>]*?)(?:>([\s\S]*?)<\/measure>|\s*\/>)/gi
    const rawMeasures: Array<{ attrs: string; content: string }> = []
    let mm: RegExpExecArray | null
    while ((mm = measureRegex.exec(part.body)) !== null) {
      rawMeasures.push({
        attrs: mm[1] || '',
        content: mm[2] || '',
      })
    }

    let currentDivisions = 4
    let currentBeats = fallbackTime.beats
    let currentBeatType = fallbackTime.beatType
    // Detectar el número máximo de <staff> referenciado en toda la parte para evitar que OSMD
    // falle en MusicSheetReader.CreateMusicSheet cuando un compás usa <staff>2</staff> sin <staves>2</staves>
    let maxReferencedStaff = 1
    const staffRefRegex = /<staff>(\d+)<\/staff>/gi
    let srm: RegExpExecArray | null
    while ((srm = staffRefRegex.exec(part.body)) !== null) {
      const stNum = parseInt(srm[1], 10)
      if (stNum > maxReferencedStaff && stNum <= 8) maxReferencedStaff = stNum
    }
    let currentStaves = maxReferencedStaff
    let pickupDetectedInPart = false

    const rebuiltMeasures: string[] = []

    for (let i = 0; i < rawMeasures.length; i++) {
      let { attrs, content } = rawMeasures[i]

      // Detectar anacrusa solo en el primer compás
      const origNumMatch = attrs.match(/\bnumber=["']([^"']+)["']/i)
      const origNum = origNumMatch?.[1]?.trim() ?? ''
      const isExplicitPickup =
        i === 0 && (origNum === '0' || /\bimplicit=["']yes["']/i.test(attrs))
      if (isExplicitPickup) {
        pickupDetectedInPart = true
        if (pIdx === 0) hasPickupMeasure = true
      }

      const expectedNumber = pickupDetectedInPart ? String(i) : String(i + 1)
      if (origNum !== expectedNumber) {
        renumberedAny = true
      }

      // Actualizar atributo number preservando otros atributos (width, implicit, etc.)
      if (/\bnumber=["'][^"']*["']/i.test(attrs)) {
        attrs = attrs.replace(/\bnumber=["'][^"']*["']/i, `number="${expectedNumber}"`)
      } else {
        attrs = ` number="${expectedNumber}"${attrs}`
      }

      // Leer divisions, time y staves activos en este compás (y corregir <divisions>0</divisions>)
      content = content.replace(/<divisions>\s*0+\s*<\/divisions>/gi, `<divisions>${currentDivisions}</divisions>`)
      const divMatch = content.match(/<divisions>(\d+)<\/divisions>/i)
      if (divMatch) {
        const parsedDiv = parseInt(divMatch[1], 10)
        if (parsedDiv > 0) currentDivisions = parsedDiv
      }

      // Corregir duraciones <= 0 en <note> (no grace), <backup> y <forward> que hacen fallar a OSMD
      content = content.replace(
        /<(backup|forward)>([\s\S]*?)<\/\1>/gi,
        (block, tag, inner) => {
          const dMatch = inner.match(/<duration>(-?\d+)<\/duration>/i)
          if (!dMatch || parseInt(dMatch[1], 10) <= 0) {
            return `<${tag}><duration>${currentDivisions}</duration></${tag}>`
          }
          return block
        }
      )
      content = content.replace(
        /<note(?=\s|>)([^>]*)>([\s\S]*?)<\/note>/gi,
        (block, nAttrs, inner) => {
          if (/<grace(?=\s|>|\/)/i.test(inner)) return block
          const dMatch = inner.match(/<duration>(-?\d+)<\/duration>/i)
          if (!dMatch) {
            return `<note${nAttrs}>${inner}<duration>${currentDivisions}</duration></note>`
          }
          if (parseInt(dMatch[1], 10) <= 0) {
            return `<note${nAttrs}>${inner.replace(/<duration>-?\d+<\/duration>/i, `<duration>${currentDivisions}</duration>`)}</note>`
          }
          return block
        }
      )

      const beatsMatch = content.match(/<beats>(\d+)<\/beats>/i)
      const beatTypeMatch = content.match(/<beat-type>(\d+)<\/beat-type>/i)
      if (beatsMatch && beatTypeMatch) {
        const b = parseInt(beatsMatch[1], 10)
        const bt = parseInt(beatTypeMatch[1], 10)
        if (b > 0 && bt > 0) {
          currentBeats = b
          currentBeatType = bt
          if (!timeSignatureCaptured) {
            firstTimeSignature = `${b}/${bt}`
            timeSignatureCaptured = true
          }
        }
      }

      const stavesMatch = content.match(/<staves>(\d+)<\/staves>/i)
      if (stavesMatch) {
        const st = parseInt(stavesMatch[1], 10)
        if (st > 0) currentStaves = st
      }

      // En el primer compás, garantizar <attributes> con <divisions>, <time> y <clef>
      if (i === 0) {
        const hasAttributes = /<attributes(?=\s|>)[^>]*>[\s\S]*?<\/attributes>/i.test(content)
        const hasDiv = /<divisions>\d+<\/divisions>/i.test(content)
        const hasTime = /<time(?=\s|>)[^>]*>[\s\S]*?<\/time>/i.test(content)
        const hasClef = /<clef(?=\s|>)[^>]*>[\s\S]*?<\/clef>/i.test(content)

        if (!hasAttributes) {
          const stavesLine = currentStaves > 1 ? `\n        <staves>${currentStaves}</staves>` : ''
          const clefLines =
            currentStaves > 1
              ? `\n        <clef number="1"><sign>G</sign><line>2</line></clef>\n        <clef number="2"><sign>F</sign><line>4</line></clef>`
              : `\n        <clef><sign>G</sign><line>2</line></clef>`
          const attrsBlock = `\n      <attributes>\n        <divisions>${currentDivisions}</divisions>\n        <key><fifths>0</fifths></key>\n        <time><beats>${currentBeats}</beats><beat-type>${currentBeatType}</beat-type></time>${stavesLine}${clefLines}\n      </attributes>`
          content = `${attrsBlock}${content}`
          addedMissingAttributes = true
        } else {
          if (!hasDiv) {
            content = content.replace(
              /<attributes(?=\s|>)[^>]*>/i,
              (match) => `${match}\n        <divisions>${currentDivisions}</divisions>`
            )
            addedMissingAttributes = true
          }
          if (!hasTime) {
            content = content.replace(
              /<\/attributes>/i,
              `        <time><beats>${currentBeats}</beats><beat-type>${currentBeatType}</beat-type></time>\n      </attributes>`
            )
            addedMissingAttributes = true
          }
          if (currentStaves > 1) {
            const declaredStavesMatch = content.match(/<staves>(\d+)<\/staves>/i)
            const declaredStaves = declaredStavesMatch ? parseInt(declaredStavesMatch[1], 10) : 0
            if (declaredStaves < currentStaves) {
              if (declaredStavesMatch) {
                content = content.replace(/<staves>\d+<\/staves>/i, `<staves>${currentStaves}</staves>`)
              } else {
                content = content.replace(
                  /<\/attributes>/i,
                  `        <staves>${currentStaves}</staves>\n      </attributes>`
                )
              }
              addedMissingAttributes = true
            }
          }
          if (!hasClef) {
            const clefLines =
              currentStaves > 1
                ? `        <clef number="1"><sign>G</sign><line>2</line></clef>\n        <clef number="2"><sign>F</sign><line>4</line></clef>`
                : `        <clef><sign>G</sign><line>2</line></clef>`
            content = content.replace(/<\/attributes>/i, `${clefLines}\n      </attributes>`)
            addedMissingAttributes = true
          }
        }

        // Inyectar <sound tempo="..."/> en la primera parte si falta y hay hint de tempo
        if (
          pIdx === 0 &&
          hints?.tempoBpm &&
          hints.tempoBpm >= 20 &&
          hints.tempoBpm <= 360 &&
          !/<sound(?=\s|>|\/)[^>]*tempo=/i.test(xml)
        ) {
          content = content.replace(
            /<\/attributes>/i,
            `</attributes>\n      <direction placement="above"><sound tempo="${Math.round(hints.tempoBpm)}"/></direction>`
          )
          fixesApplied.push('injected_tempo_sound')
        }
      }

      // Si el compás no tiene ningún <note>, inyectar silencio de compás completo para que OSMD nunca lo salte
      if (!/<note(?=\s|>|\/)/i.test(content)) {
        const dur = computeFullMeasureDuration(currentDivisions, currentBeats, currentBeatType)
        const restXml = buildFullMeasureRestNotes(dur, currentStaves)
        if (/<barline(?=\s|>|\/)/i.test(content)) {
          content = content.replace(/(<barline(?=\s|>|\/))/i, `${restXml}\n      $1`)
        } else {
          content = `${content}${restXml}\n    `
        }
        filledEmptyMeasures++
      }

      rebuiltMeasures.push(`    <measure${attrs}>${content}</measure>`)
    }

    partMeasureCounts.push(rebuiltMeasures.length)

    return {
      partId: part.partId,
      attrs: part.attrs,
      measures: rebuiltMeasures,
      lastDivisions: currentDivisions,
      lastBeats: currentBeats,
      lastBeatType: currentBeatType,
      lastStaves: currentStaves,
    }
  })

  if (renumberedAny) fixesApplied.push('renumbered_measures_sequentially')
  if (addedMissingAttributes) fixesApplied.push('added_missing_measure1_attributes')
  if (filledEmptyMeasures > 0) fixesApplied.push(`filled_${filledEmptyMeasures}_empty_measures`)

  // 4. Igualar la cantidad de compases en todas las partes si alguna quedó más corta
  const maxMeasures = Math.max(0, ...partMeasureCounts)
  if (maxMeasures === 0) {
    return {
      musicXml: xml,
      isValid: false,
      measuresCount: 0,
      partsCount: normalizedParts.length,
      hasPickupMeasure,
      detectedFifths: null,
      timeSignature: firstTimeSignature,
      fixesApplied,
      warnings: ['No se encontraron compases válidos dentro de las partes del MusicXML.'],
    }
  }

  let paddedParts = false
  for (const part of normalizedParts) {
    while (part.measures.length < maxMeasures) {
      const nextNum = hasPickupMeasure ? part.measures.length : part.measures.length + 1
      const dur = computeFullMeasureDuration(part.lastDivisions, part.lastBeats, part.lastBeatType)
      const restXml = buildFullMeasureRestNotes(dur, part.lastStaves)
      part.measures.push(`    <measure number="${nextNum}">${restXml}\n    </measure>`)
      paddedParts = true
    }
  }
  if (paddedParts) {
    fixesApplied.push('equalized_part_measure_counts')
    warnings.push('Se completaron compases faltantes en una o más partes para mantener la sincronización.')
  }

  // 5. Reconstruir bloques <part> dentro del documento XML
  let partIdx = 0
  xml = xml.replace(/<part(?=\s|>)[^>]*>[\s\S]*?<\/part>/gi, () => {
    const p = normalizedParts[partIdx++]
    if (!p) return ''
    return `<part${p.attrs}>\n${p.measures.join('\n')}\n  </part>`
  })

  // 6. Garantizar <part-list> con todos los score-part declarados
  const existingScorePartIds = new Set<string>()
  const spRegex = /<score-part(?=\s|>)[^>]*\bid=["']([^"']+)["']/gi
  let spm: RegExpExecArray | null
  while ((spm = spRegex.exec(xml)) !== null) {
    existingScorePartIds.add(spm[1])
  }

  const missingPartIds = partIdsFound.filter((id) => !existingScorePartIds.has(id))
  if (missingPartIds.length > 0) {
    const missingEntries = missingPartIds
      .map((id, idx) => {
        const hintName = hints?.instruments?.[idx] || `Part ${idx + 1}`
        return `    <score-part id="${escapeXml(id)}"><part-name>${escapeXml(hintName)}</part-name></score-part>`
      })
      .join('\n')

    if (/<\/part-list>/i.test(xml)) {
      xml = xml.replace(/<\/part-list>/i, `${missingEntries}\n  </part-list>`)
    } else {
      xml = xml.replace(
        /(<part(?=\s|>))/i,
        `<part-list>\n${missingEntries}\n  </part-list>\n  $1`
      )
    }
    fixesApplied.push('repaired_part_list')
  }

  const fifthsMatch = xml.match(/<fifths>(-?\d+)<\/fifths>/i)
  const detectedFifths = fifthsMatch ? parseInt(fifthsMatch[1], 10) : null

  return {
    musicXml: xml,
    isValid: true,
    measuresCount: maxMeasures,
    partsCount: normalizedParts.length,
    hasPickupMeasure,
    detectedFifths,
    timeSignature: firstTimeSignature,
    fixesApplied,
    warnings,
  }
}
