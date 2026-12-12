import type { DetectedSystem, DetectedStaff, DetectedMeasure } from './types.ts'

export interface PixelBuffer {
  width: number
  height: number
  data: Uint8ClampedArray | Uint8Array // RGBA or Grayscale
  isRgba?: boolean
}

/**
 * Convierte un buffer de píxeles a array unidimensional de luminosidad normalizada (0=negro, 255=blanco)
 */
function getGrayscale(buf: PixelBuffer): Uint8Array {
  const { width, height, data, isRgba = true } = buf
  const len = width * height
  const gray = new Uint8Array(len)

  if (isRgba) {
    for (let i = 0, p = 0; p < data.length; i++, p += 4) {
      // Perceptual luminance formula: 0.299 R + 0.587 G + 0.114 B
      gray[i] = Math.round(0.299 * data[p] + 0.587 * data[p + 1] + 0.114 * data[p + 2])
    }
  } else {
    gray.set(data.subarray(0, len))
  }
  return gray
}

export interface StaffLineGroup {
  topY: number
  bottomY: number
  lineSpacing: number
  confidence: number
}

/**
 * Detección de pentagramas mediante Proyección Horizontal (HPP)
 */
export function detectStaffLines(buf: PixelBuffer): StaffLineGroup[] {
  const { width, height } = buf
  const gray = getGrayscale(buf)

  // 1. Proyección Horizontal: suma de píxeles oscuros por fila
  const hpp = new Float32Array(height)
  const DARK_THRESHOLD = 185 // Tolerante a líneas finas anti-aliased en PDFs renderizados

  for (let y = 0; y < height; y++) {
    let darkCount = 0
    const rowOffset = y * width
    // Muestreo central (ignora márgenes extremos izquierdo/derecho para evitar sombras del escáner)
    const startX = Math.floor(width * 0.1)
    const endX = Math.floor(width * 0.9)
    for (let x = startX; x < endX; x++) {
      if (gray[rowOffset + x] < DARK_THRESHOLD) {
        darkCount++
      }
    }
    hpp[y] = darkCount / (endX - startX)
  }

  // 2. Encontrar centros de picos de líneas horizontales (resistente a líneas de grosor > 1px)
  const peaks: number[] = []
  const PEAK_THRESHOLD = 0.28 // Al menos 28% de la fila es línea negra
  let segStart = -1

  for (let y = 0; y < height; y++) {
    if (hpp[y] >= PEAK_THRESHOLD) {
      if (segStart === -1) segStart = y
    } else {
      if (segStart !== -1) {
        peaks.push(Math.round((segStart + y - 1) / 2))
        segStart = -1
      }
    }
  }
  if (segStart !== -1) peaks.push(Math.round((segStart + height - 1) / 2))

  // 3. Agrupar picos en quintetos (5 líneas con espaciado uniforme)
  const staves: StaffLineGroup[] = []
  let i = 0

  while (i <= peaks.length - 5) {
    const p0 = peaks[i]
    const p1 = peaks[i + 1]
    const p2 = peaks[i + 2]
    const p3 = peaks[i + 3]
    const p4 = peaks[i + 4]

    const d1 = p1 - p0
    const d2 = p2 - p1
    const d3 = p3 - p2
    const d4 = p4 - p3

    const avgSpacing = (d1 + d2 + d3 + d4) / 4
    const maxDiff = Math.max(
      Math.abs(d1 - avgSpacing),
      Math.abs(d2 - avgSpacing),
      Math.abs(d3 - avgSpacing),
      Math.abs(d4 - avgSpacing)
    )

    // Un pentagrama típico tiene espaciado entre 4px y 35px y variación <= 30% del espaciado.
    // Tolerar 1px de cuantización entera entre picos para que pentagramas nítidos alcancen 100% de confianza.
    if (avgSpacing >= 4 && avgSpacing <= 35 && maxDiff <= Math.max(2.5, avgSpacing * 0.3)) {
      const effectiveDiff = Math.max(0, maxDiff - 1.0)
      staves.push({
        topY: p0,
        bottomY: p4,
        lineSpacing: avgSpacing,
        confidence: Math.max(0.6, Math.min(1.0, 1.0 - effectiveDiff / avgSpacing)),
      })
      i += 5 // Avanzar al siguiente grupo
    } else {
      i++ // Probar siguiente pico
    }
  }

  return staves
}

/**
 * Detecta visualmente si dos pentagramas consecutivos están unidos por una llave/brace `{`
 * o barra de sistema continua en el margen izquierdo (típico de Piano, Arpa, Órgano, Acordeón,
 * o Guitarra escrita en doble pentagrama para mano derecha + mano izquierda).
 */
export function detectGrandStaffBrace(
  buf: PixelBuffer,
  upperStaff: StaffLineGroup,
  lowerStaff: StaffLineGroup
): boolean {
  const { width, height } = buf
  if (width < 40 || height < 40) return false
  const gapTop = upperStaff.bottomY + 1
  const gapBottom = lowerStaff.topY - 1
  const gapHeight = gapBottom - gapTop
  if (gapHeight <= 2) return false

  // En un Gran Pentagrama la separación suele estar entre 2x y 10x el interlineado
  const avgSpacing = (upperStaff.lineSpacing + lowerStaff.lineSpacing) / 2
  if (gapHeight > avgSpacing * 11) return false

  const gray = getGrayscale(buf)
  const DARK_THRESHOLD = 165

  // Escanear el margen izquierdo (entre 1% y 16% del ancho de la página) buscando continuidad vertical
  // a través del espacio entre el pentagrama superior e inferior (la llave `{` o barra inicial)
  const scanStartX = Math.max(0, Math.floor(width * 0.01))
  const scanEndX = Math.min(width - 1, Math.floor(width * 0.16))

  let bestColumnCoverage = 0
  let braceZoneRowsWithInk = 0

  for (let y = gapTop; y <= gapBottom; y++) {
    const rowOffset = y * width
    let hasDarkInLeftMargin = false
    for (let x = scanStartX; x <= scanEndX; x++) {
      if (gray[rowOffset + x] < DARK_THRESHOLD) {
        hasDarkInLeftMargin = true
        break
      }
    }
    if (hasDarkInLeftMargin) braceZoneRowsWithInk++
  }

  for (let x = scanStartX; x <= scanEndX; x++) {
    let darkRows = 0
    for (let y = gapTop; y <= gapBottom; y++) {
      if (gray[y * width + x] < DARK_THRESHOLD) {
        darkRows++
      }
    }
    const coverage = darkRows / gapHeight
    if (coverage > bestColumnCoverage) bestColumnCoverage = coverage
  }

  const rowContinuity = braceZoneRowsWithInk / gapHeight
  // Una llave `{` curva cubre casi todas las filas en el margen izquierdo (rowContinuity >= 0.72)
  // y/o una barra de sistema vertical cubre >= 65% de una misma columna en el espacio entre claves
  return rowContinuity >= 0.72 || bestColumnCoverage >= 0.65
}

/**
 * Detecta los límites horizontales reales [startX, endX] de un pentagrama escaneando sus 5 líneas.
 */
function detectStaffHorizontalBounds(
  gray: Uint8Array,
  width: number,
  height: number,
  staff: StaffLineGroup
): { startX: number; endX: number } {
  const DARK_THRESHOLD = 190
  const fallbackStart = Math.floor(width * 0.04)
  const fallbackEnd = Math.floor(width * 0.96)
  const lineYs: number[] = []
  for (let l = 0; l < 5; l++) {
    const y = Math.round(staff.topY + l * staff.lineSpacing)
    if (y >= 0 && y < height) lineYs.push(y)
  }
  if (lineYs.length < 3) return { startX: fallbackStart, endX: fallbackEnd }

  const minLinesHit = Math.max(3, Math.ceil(lineYs.length * 0.6))
  const colHasStaff = (x: number): boolean => {
    let hits = 0
    for (const y of lineYs) {
      const yMin = Math.max(0, y - 1)
      const yMax = Math.min(height - 1, y + 1)
      let found = false
      for (let yy = yMin; yy <= yMax; yy++) {
        if (gray[yy * width + x] < DARK_THRESHOLD) {
          found = true
          break
        }
      }
      if (found) hits++
    }
    return hits >= minLinesHit
  }

  let leftX = -1
  let run = 0
  for (let x = 0; x < width; x++) {
    if (colHasStaff(x)) {
      run++
      if (run >= 8) {
        leftX = x - run + 1
        break
      }
    } else {
      run = 0
    }
  }

  let rightX = -1
  run = 0
  for (let x = width - 1; x >= 0; x--) {
    if (colHasStaff(x)) {
      run++
      if (run >= 8) {
        rightX = x + run - 1
        break
      }
    } else {
      run = 0
    }
  }

  if (leftX < 0 || rightX < 0 || rightX - leftX < width * 0.3) {
    return { startX: fallbackStart, endX: fallbackEnd }
  }

  return {
    startX: Math.max(0, leftX),
    endX: Math.min(width - 1, rightX),
  }
}

/**
 * Detecta barras de compás dentro de un sistema usando Proyección Vertical (VPP).
 * Cuando el sistema tiene múltiples pentagramas (ej. Gran Pentagrama de Piano),
 * exige continuidad vertical en ambos pentagramas extremos para descartar plicas de notas.
 */
export function detectBarLines(
  buf: PixelBuffer,
  staffTopY: number,
  staffBottomY: number,
  startX: number,
  endX: number,
  secondStaff?: { topY: number; bottomY: number }
): number[] {
  const { width } = buf
  const gray = getGrayscale(buf)
  const staffHeight = staffBottomY - staffTopY
  if (staffHeight <= 0 || endX <= startX) return []

  const spanWidth = endX - startX
  const vpp = new Float32Array(spanWidth)
  const DARK_THRESHOLD = 165

  const secondHeight = secondStaff ? secondStaff.bottomY - secondStaff.topY : 0
  const hasSecond = Boolean(secondStaff && secondHeight > 0)

  for (let x = startX; x < endX; x++) {
    let dark1 = 0
    for (let y = staffTopY; y <= staffBottomY; y++) {
      if (gray[y * width + x] < DARK_THRESHOLD) dark1++
    }
    const fill1 = dark1 / (staffHeight + 1)

    if (hasSecond && secondStaff) {
      let dark2 = 0
      for (let y = secondStaff.topY; y <= secondStaff.bottomY; y++) {
        if (gray[y * width + x] < DARK_THRESHOLD) dark2++
      }
      const fill2 = dark2 / (secondHeight + 1)
      // Para Gran Pentagrama, una barra de compás real cruza ambos pentagramas en la misma X
      vpp[x - startX] = Math.min(fill1, fill2)
    } else {
      vpp[x - startX] = fill1
    }
  }

  // Detección de picos verticales continuos y delgados (descarta plicas parciales y bloques anchos)
  const MIN_LINE_FILL = hasSecond ? 0.80 : 0.86
  const MIN_BAR_GAP = Math.max(24, staffHeight * 2.2, Math.floor(spanWidth * 0.08))
  // Ignorar zona inicial de clave + armadura + compás para barras internas
  const clefSkipPx = Math.min(Math.floor(spanWidth * 0.14), Math.round(staffHeight * 2.2))

  const barLines: number[] = []
  let lastX = -MIN_BAR_GAP
  let idx = 1
  while (idx < vpp.length - 1) {
    if (vpp[idx] >= MIN_LINE_FILL) {
      let runEnd = idx
      let bestIdx = idx
      let bestFill = vpp[idx]
      while (runEnd + 1 < vpp.length && vpp[runEnd + 1] >= MIN_LINE_FILL) {
        runEnd++
        if (vpp[runEnd] > bestFill) {
          bestFill = vpp[runEnd]
          bestIdx = runEnd
        }
      }
      const strokeWidth = runEnd - idx + 1
      const curX = startX + bestIdx
      const isEdgeBar = bestIdx <= 6 || bestIdx >= vpp.length - 7

      // Una barra de compás real es una línea vertical delgada (<= 6px, o doble barra final <= 10px)
      if (strokeWidth <= (isEdgeBar ? 10 : 6)) {
        // Descartar falsos picos en la zona de clave/armadura excepto la barra inicial del sistema
        if (isEdgeBar || bestIdx >= clefSkipPx) {
          if (curX - lastX >= MIN_BAR_GAP) {
            barLines.push(curX)
            lastX = curX
          }
        }
      }
      idx = runEnd + 1
    } else {
      idx++
    }
  }

  // Asegurar bordes izquierdo y derecho del sistema si se detectaron barras internas
  if (barLines.length >= 1) {
    if (barLines[0] - startX > MIN_BAR_GAP * 0.6) {
      barLines.unshift(startX)
    }
    if (endX - barLines[barLines.length - 1] > MIN_BAR_GAP * 0.6) {
      barLines.push(endX)
    }
  }

  return barLines
}

/**
 * Analiza la imagen de una página y genera los sistemas, pentagramas y compases normalizados
 */
export function analyzePageImage(
  buf: PixelBuffer,
  pageNumber: number,
  startingMeasure = 1,
  defaultMeasuresPerSystem = 4
): { systems: DetectedSystem[]; nextMeasure: number; confidence: number } {
  const { width, height } = buf
  const detectedStaffGroups = detectStaffLines(buf)

  const systems: DetectedSystem[] = []
  let currentMeasure = startingMeasure

  // Si no se detectaron pentagramas con proyección (ej. imagen de baja resolución o página de texto),
  // o si sólo se detectó un pentagrama aislado en la parte baja de la página (> 0.40),
  // se genera una cuadrícula estructurada de respaldo que cubre la página de arriba a abajo.
  const hasOnlyLowerStaff =
    detectedStaffGroups.length === 1 &&
    detectedStaffGroups[0].topY / height > 0.40

  if (detectedStaffGroups.length === 0 || hasOnlyLowerStaff) {
    const fallbackSystemCount = 4
    for (let s = 1; s <= fallbackSystemCount; s++) {
      const bboxY = 0.12 + (s - 1) * 0.2
      const bboxH = 0.15
      const measures: DetectedMeasure[] = []
      const measureWidth = 0.92 / defaultMeasuresPerSystem

      for (let m = 0; m < defaultMeasuresPerSystem; m++) {
        measures.push({
          measureNumber: currentMeasure + m,
          xStart: 0.04 + m * measureWidth,
          xEnd: 0.04 + (m + 1) * measureWidth,
        })
      }

      systems.push({
        systemOrder: s,
        measureStart: currentMeasure,
        measureCount: defaultMeasuresPerSystem,
        bboxX: 0.04,
        bboxY,
        bboxW: 0.92,
        bboxH,
        staves: [
          {
            staffOrder: 1,
            bboxX: 0.04,
            bboxY: bboxY + 0.02,
            bboxW: 0.92,
            bboxH: bboxH * 0.8,
            confidence: 0.4,
          },
        ],
        measures,
        confidence: 0.4, // Confianza baja para pedir revisión al usuario
      })

      currentMeasure += defaultMeasuresPerSystem
    }

    return {
      systems,
      nextMeasure: currentMeasure,
      confidence: 0.4,
    }
  }

  // Agrupar pentagramas en sistemas
  // Si la separación entre pentagramas consecutivos supera 6.5x el espaciado de línea, es un nuevo sistema
  const systemsGroups: StaffLineGroup[][] = []
  let currentSystem: StaffLineGroup[] = [detectedStaffGroups[0]]

  for (let k = 1; k < detectedStaffGroups.length; k++) {
    const prev = detectedStaffGroups[k - 1]
    const cur = detectedStaffGroups[k]
    const gap = cur.topY - prev.bottomY
    const thresholdGap = prev.lineSpacing * 6.5

    // Mantener unidos en el mismo sistema si están cerca o unidos por llave de Gran Pentagrama `{`
    const isConnectedGrandStaff =
      currentSystem.length === 1 && gap <= prev.lineSpacing * 11 && detectGrandStaffBrace(buf, prev, cur)

    if (gap > thresholdGap && !isConnectedGrandStaff) {
      systemsGroups.push(currentSystem)
      currentSystem = [cur]
    } else {
      currentSystem.push(cur)
    }
  }
  if (currentSystem.length > 0) {
    systemsGroups.push(currentSystem)
  }

  const pageGray = getGrayscale(buf)
  let totalConfidence = 0

  for (let sIdx = 0; sIdx < systemsGroups.length; sIdx++) {
    const staffGroup = systemsGroups[sIdx]
    const firstStaff = staffGroup[0]
    const lastStaff = staffGroup[staffGroup.length - 1]

    // Detectar límites horizontales reales de las líneas del pentagrama (evita incluir márgenes en blanco)
    const firstBounds = detectStaffHorizontalBounds(pageGray, width, height, firstStaff)
    const lastBounds =
      lastStaff !== firstStaff
        ? detectStaffHorizontalBounds(pageGray, width, height, lastStaff)
        : firstBounds
    const startX = Math.min(firstBounds.startX, lastBounds.startX)
    const endX = Math.max(firstBounds.endX, lastBounds.endX)

    // Margen para notas por arriba y por debajo
    const marginY = Math.round(firstStaff.lineSpacing * 2.5)
    const sysTopY = Math.max(0, firstStaff.topY - marginY)
    const sysBottomY = Math.min(height, lastStaff.bottomY + marginY)

    // Bounding box normalizada del sistema
    const bboxX = startX / width
    const bboxY = sysTopY / height
    const bboxW = (endX - startX) / width
    const bboxH = (sysBottomY - sysTopY) / height

    // Staves dentro de este sistema
    const staves: DetectedStaff[] = staffGroup.map((st, idx) => {
      const sTop = Math.max(0, st.topY - st.lineSpacing * 1.5)
      const sBottom = Math.min(height, st.bottomY + st.lineSpacing * 1.5)
      return {
        staffOrder: idx + 1,
        bboxX,
        bboxY: sTop / height,
        bboxW,
        bboxH: (sBottom - sTop) / height,
        confidence: st.confidence,
      }
    })

    // Detectar barras de compás (si hay 2+ pentagramas, validar continuidad en ambos extremos)
    const barXs = detectBarLines(
      buf,
      firstStaff.topY,
      firstStaff.bottomY,
      startX,
      endX,
      staffGroup.length >= 2 ? { topY: lastStaff.topY, bottomY: lastStaff.bottomY } : undefined
    )
    const measures: DetectedMeasure[] = []
    let measureCount = defaultMeasuresPerSystem

    if (barXs.length >= 2) {
      // Usar barras reales detectadas
      measureCount = barXs.length - 1
      for (let b = 0; b < measureCount; b++) {
        measures.push({
          measureNumber: currentMeasure + b,
          xStart: barXs[b] / width,
          xEnd: barXs[b + 1] / width,
        })
      }
    } else {
      // Fallback a división uniforme si no se detectaron suficientes barras claras
      const mWidth = bboxW / defaultMeasuresPerSystem
      for (let m = 0; m < defaultMeasuresPerSystem; m++) {
        measures.push({
          measureNumber: currentMeasure + m,
          xStart: bboxX + m * mWidth,
          xEnd: bboxX + (m + 1) * mWidth,
        })
      }
    }

    const sysConf = staffGroup.reduce((acc, st) => acc + st.confidence, 0) / staffGroup.length
    totalConfidence += sysConf

    // Detectar si los 2 pentagramas del sistema (o los 2 inferiores en un sistema de 3) están unidos por llave `{`
    let hasGrandStaffBrace = false
    if (staffGroup.length === 2) {
      hasGrandStaffBrace = detectGrandStaffBrace(buf, staffGroup[0], staffGroup[1])
    } else if (staffGroup.length === 3) {
      hasGrandStaffBrace = detectGrandStaffBrace(buf, staffGroup[1], staffGroup[2])
    }

    systems.push({
      systemOrder: sIdx + 1,
      measureStart: currentMeasure,
      measureCount,
      bboxX,
      bboxY,
      bboxW,
      bboxH,
      staves,
      measures,
      hasGrandStaffBrace,
      confidence: sysConf,
    })

    currentMeasure += measureCount
  }

  const avgConfidence = systems.length > 0 ? totalConfidence / systems.length : 0.5

  return {
    systems,
    nextMeasure: currentMeasure,
    confidence: avgConfidence,
  }
}
