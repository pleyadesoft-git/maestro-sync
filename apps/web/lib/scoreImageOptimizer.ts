'use client'

/**
 * Motor 100% cliente para optimización de fotografías de partituras:
 * - Corrección de perspectiva por 4 esquinas (homografía proyectiva + interpolación bilineal)
 * - Rotación 90° + rotación fina (±15° para nivelar pentagramas)
 * - Centrado y márgenes blancos limpios
 * - Normalización de iluminación (elimina sombras de atril / papel amarillento)
 * - Presets optimizados para detección de pentagramas (HPP) y lectura en atril
 */

export interface NormalizedPoint {
  x: number // 0..1
  y: number // 0..1
}

/** Orden: [topLeft, topRight, bottomRight, bottomLeft] */
export type QuadCorners = [NormalizedPoint, NormalizedPoint, NormalizedPoint, NormalizedPoint]

export type ScoreFilterPreset = 'score_crisp' | 'bw_high_contrast' | 'original'

export interface ScorePageEditOptions {
  corners: QuadCorners
  rotation90: 0 | 90 | 180 | 270
  fineAngleDeg: number // -15..15
  marginPct: number // 0..0.08
  filter: ScoreFilterPreset
  contrast: number // -40..40
  brightness: number // -40..40
}

export interface OptimizedPageResult {
  dataUrl: string
  width: number
  height: number
  blob: Blob
}

export const DEFAULT_CORNERS: QuadCorners = [
  { x: 0.04, y: 0.04 },
  { x: 0.96, y: 0.04 },
  { x: 0.96, y: 0.96 },
  { x: 0.04, y: 0.96 },
]

export const FULL_CORNERS: QuadCorners = [
  { x: 0, y: 0 },
  { x: 1, y: 0 },
  { x: 1, y: 1 },
  { x: 0, y: 1 },
]

export function createDefaultEditOptions(
  corners: QuadCorners = DEFAULT_CORNERS
): ScorePageEditOptions {
  return {
    corners: [
      { ...corners[0] },
      { ...corners[1] },
      { ...corners[2] },
      { ...corners[3] },
    ],
    rotation90: 0,
    fineAngleDeg: 0,
    marginPct: 0.02,
    filter: 'score_crisp',
    contrast: 0,
    brightness: 0,
  }
}

export function loadImageElement(src: string): Promise<HTMLImageElement> {
  return new Promise((resolve, reject) => {
    const img = new Image()
    img.crossOrigin = 'anonymous'
    img.onload = () => resolve(img)
    img.onerror = () => reject(new Error('Could not load image'))
    img.src = src
  })
}

/**
 * Rota la imagen base en múltiplos de 90 grados para que el editor de esquinas
 * siempre trabaje en la orientación vertical que ve el músico.
 */
export function renderRotatedSource(
  img: HTMLImageElement,
  rotation90: 0 | 90 | 180 | 270,
  maxSide?: number
): HTMLCanvasElement {
  const srcW = img.naturalWidth || img.width
  const srcH = img.naturalHeight || img.height
  const swapped = rotation90 === 90 || rotation90 === 270
  let outW = swapped ? srcH : srcW
  let outH = swapped ? srcW : srcH

  if (maxSide && Math.max(outW, outH) > maxSide) {
    const scale = maxSide / Math.max(outW, outH)
    outW = Math.max(1, Math.round(outW * scale))
    outH = Math.max(1, Math.round(outH * scale))
  }

  const canvas = document.createElement('canvas')
  canvas.width = outW
  canvas.height = outH
  const ctx = canvas.getContext('2d', { willReadFrequently: true })
  if (!ctx) return canvas

  ctx.save()
  ctx.translate(outW / 2, outH / 2)
  ctx.rotate((rotation90 * Math.PI) / 180)
  if (swapped) {
    ctx.drawImage(img, -outH / 2, -outW / 2, outH, outW)
  } else {
    ctx.drawImage(img, -outW / 2, -outH / 2, outW, outH)
  }
  ctx.restore()
  return canvas
}

/**
 * Resuelve un sistema lineal Ax = b de tamaño n x n por eliminación gaussiana
 * con pivoteo parcial.
 */
function solveLinearSystem(A: number[][], b: number[]): number[] | null {
  const n = b.length
  const M = A.map((row, i) => [...row, b[i]])

  for (let col = 0; col < n; col++) {
    let pivotRow = col
    let maxVal = Math.abs(M[col][col])
    for (let r = col + 1; r < n; r++) {
      const v = Math.abs(M[r][col])
      if (v > maxVal) {
        maxVal = v
        pivotRow = r
      }
    }
    if (maxVal < 1e-10) return null
    if (pivotRow !== col) {
      const tmp = M[col]
      M[col] = M[pivotRow]
      M[pivotRow] = tmp
    }
    const pivot = M[col][col]
    for (let j = col; j <= n; j++) {
      M[col][j] /= pivot
    }
    for (let r = 0; r < n; r++) {
      if (r === col) continue
      const factor = M[r][col]
      if (factor === 0) continue
      for (let j = col; j <= n; j++) {
        M[r][j] -= factor * M[col][j]
      }
    }
  }

  return M.map((row) => row[n])
}

/**
 * Calcula la matriz de homografía (destino -> origen) para mapear el rectángulo
 * de salida [0..dstW, 0..dstH] al cuadrilátero de la partitura en la imagen origen.
 */
function computeInverseHomography(
  dstW: number,
  dstH: number,
  srcQuad: [NormalizedPoint, NormalizedPoint, NormalizedPoint, NormalizedPoint]
): number[] | null {
  const dstPts: Array<[number, number]> = [
    [0, 0],
    [dstW, 0],
    [dstW, dstH],
    [0, dstH],
  ]
  const srcPts: Array<[number, number]> = srcQuad.map((p) => [p.x, p.y])

  const A: number[][] = []
  const b: number[] = []

  for (let i = 0; i < 4; i++) {
    const [u, v] = dstPts[i]
    const [x, y] = srcPts[i]
    A.push([u, v, 1, 0, 0, 0, -x * u, -x * v])
    b.push(x)
    A.push([0, 0, 0, u, v, 1, -y * u, -y * v])
    b.push(y)
  }

  const h = solveLinearSystem(A, b)
  if (!h) return null
  return [...h, 1]
}

/**
 * Intenta detectar automáticamente el borde de una hoja blanca/clara sobre un
 * fondo más oscuro (atril negro o mesa). Si no hay suficiente contraste,
 * devuelve DEFAULT_CORNERS de forma segura.
 */
export function suggestDocumentCorners(sourceCanvas: HTMLCanvasElement): QuadCorners {
  try {
    const sampleW = 160
    const scale = Math.min(1, sampleW / Math.max(sourceCanvas.width, sourceCanvas.height))
    const w = Math.max(32, Math.round(sourceCanvas.width * scale))
    const h = Math.max(32, Math.round(sourceCanvas.height * scale))

    const tmp = document.createElement('canvas')
    tmp.width = w
    tmp.height = h
    const ctx = tmp.getContext('2d', { willReadFrequently: true })
    if (!ctx) return DEFAULT_CORNERS
    ctx.drawImage(sourceCanvas, 0, 0, w, h)
    const { data } = ctx.getImageData(0, 0, w, h)

    // Evaluar luminosidad promedio de los bordes externos vs centro
    const lum = new Uint8Array(w * h)
    for (let i = 0, p = 0; i < lum.length; i++, p += 4) {
      lum[i] = Math.round(0.299 * data[p] + 0.587 * data[p + 1] + 0.114 * data[p + 2])
    }

    let centerSum = 0
    let centerCount = 0
    for (let y = Math.floor(h * 0.25); y < Math.floor(h * 0.75); y++) {
      for (let x = Math.floor(w * 0.25); x < Math.floor(w * 0.75); x++) {
        centerSum += lum[y * w + x]
        centerCount++
      }
    }
    const centerMean = centerSum / Math.max(1, centerCount)

    // Umbral para distinguir papel claro del fondo oscuro del atril
    const paperThreshold = Math.max(95, centerMean * 0.72)

    let minX = w
    let maxX = 0
    let minY = h
    let maxY = 0
    let brightCount = 0

    for (let y = 1; y < h - 1; y++) {
      for (let x = 1; x < w - 1; x++) {
        if (lum[y * w + x] >= paperThreshold) {
          brightCount++
          if (x < minX) minX = x
          if (x > maxX) maxX = x
          if (y < minY) minY = y
          if (y > maxY) maxY = y
        }
      }
    }

    const areaRatio = ((maxX - minX) * (maxY - minY)) / (w * h)
    const fillRatio = brightCount / (w * h)

    // Solo aceptar si detectó una hoja razonable (ni demasiado pequeña ni toda la foto)
    if (areaRatio < 0.25 || areaRatio > 0.96 || fillRatio < 0.2) {
      return DEFAULT_CORNERS
    }

    const padX = 0.01
    const padY = 0.01
    const x0 = Math.max(0.01, minX / w - padX)
    const x1 = Math.min(0.99, maxX / w + padX)
    const y0 = Math.max(0.01, minY / h - padY)
    const y1 = Math.min(0.99, maxY / h + padY)

    return [
      { x: Number(x0.toFixed(4)), y: Number(y0.toFixed(4)) },
      { x: Number(x1.toFixed(4)), y: Number(y0.toFixed(4)) },
      { x: Number(x1.toFixed(4)), y: Number(y1.toFixed(4)) },
      { x: Number(x0.toFixed(4)), y: Number(y1.toFixed(4)) },
    ]
  } catch {
    return DEFAULT_CORNERS
  }
}

/**
 * Aplica filtro de mejora visual para partituras sobre un ImageData en el sitio.
 * - `score_crisp`: normaliza iluminación local (elimina sombras), escala de grises y realza pentagramas.
 * - `bw_high_contrast`: normalización + binarización suave de alto contraste.
 * - `original`: mantiene color aplicando brillo/contraste opcional.
 */
function applyScoreFilterInPlace(
  imgData: ImageData,
  filter: ScoreFilterPreset,
  brightness: number,
  contrast: number
): void {
  const { width, height, data } = imgData
  const len = width * height

  if (filter === 'original') {
    if (brightness === 0 && contrast === 0) return
    const cFactor = (259 * (contrast * 2.5 + 255)) / (255 * (259 - contrast * 2.5))
    const bOffset = brightness * 1.5
    for (let p = 0; p < data.length; p += 4) {
      data[p] = clampByte(cFactor * (data[p] + bOffset - 128) + 128)
      data[p + 1] = clampByte(cFactor * (data[p + 1] + bOffset - 128) + 128)
      data[p + 2] = clampByte(cFactor * (data[p + 2] + bOffset - 128) + 128)
    }
    return
  }

  // 1. Escala de grises perceptual
  const gray = new Uint8Array(len)
  for (let i = 0, p = 0; i < len; i++, p += 4) {
    gray[i] = Math.round(0.299 * data[p] + 0.587 * data[p + 1] + 0.114 * data[p + 2])
  }

  // 2. Mapa de iluminación local (downsampling + promedio 3x3) para eliminar sombras del atril
  const block = Math.max(12, Math.round(Math.min(width, height) / 28))
  const gw = Math.max(2, Math.ceil(width / block))
  const gh = Math.max(2, Math.ceil(height / block))
  const bgGrid = new Float32Array(gw * gh)

  for (let gy = 0; gy < gh; gy++) {
    const y0 = gy * block
    const y1 = Math.min(height, y0 + block)
    for (let gx = 0; gx < gw; gx++) {
      const x0 = gx * block
      const x1 = Math.min(width, x0 + block)
      // Tomar percentil alto (~80% más claro) del bloque para estimar el color del papel y no la tinta negra
      let sum = 0
      let cnt = 0
      let max1 = 0
      let max2 = 0
      for (let y = y0; y < y1; y += 2) {
        const row = y * width
        for (let x = x0; x < x1; x += 2) {
          const v = gray[row + x]
          sum += v
          cnt++
          if (v > max1) {
            max2 = max1
            max1 = v
          } else if (v > max2) {
            max2 = v
          }
        }
      }
      const mean = cnt > 0 ? sum / cnt : 220
      // Mezcla de media y máximo local para ignorar notas negras densas sin sobreexponer
      bgGrid[gy * gw + gx] = Math.max(60, mean * 0.35 + max2 * 0.65)
    }
  }

  // Suavizado 3x3 del mapa de fondo
  const smoothBg = new Float32Array(gw * gh)
  for (let gy = 0; gy < gh; gy++) {
    for (let gx = 0; gx < gw; gx++) {
      let s = 0
      let c = 0
      for (let dy = -1; dy <= 1; dy++) {
        const ny = gy + dy
        if (ny < 0 || ny >= gh) continue
        for (let dx = -1; dx <= 1; dx++) {
          const nx = gx + dx
          if (nx < 0 || nx >= gw) continue
          s += bgGrid[ny * gw + nx]
          c++
        }
      }
      smoothBg[gy * gw + gx] = s / c
    }
  }

  // 3. Normalizar cada píxel respecto al fondo local + aplicar curva de nitidez
  const contrastBoost = 1 + contrast / 80
  const brightShift = brightness * 1.2

  for (let y = 0; y < height; y++) {
    const fy = (y / height) * (gh - 1)
    const gy0 = Math.floor(fy)
    const gy1 = Math.min(gh - 1, gy0 + 1)
    const ty = fy - gy0
    const rowOffset = y * width

    for (let x = 0; x < width; x++) {
      const fx = (x / width) * (gw - 1)
      const gx0 = Math.floor(fx)
      const gx1 = Math.min(gw - 1, gx0 + 1)
      const tx = fx - gx0

      const b00 = smoothBg[gy0 * gw + gx0]
      const b10 = smoothBg[gy0 * gw + gx1]
      const b01 = smoothBg[gy1 * gw + gx0]
      const b11 = smoothBg[gy1 * gw + gx1]
      const bg =
        (b00 * (1 - tx) + b10 * tx) * (1 - ty) +
        (b01 * (1 - tx) + b11 * tx) * ty

      const raw = gray[rowOffset + x]
      let norm = (raw / Math.max(45, bg)) * 255 + brightShift

      if (filter === 'score_crisp') {
        // Estira el blanco del papel (>228 -> 255) y oscurece tinta (<190) preservando antialiasing
        if (norm >= 228) {
          norm = 255
        } else {
          const t = norm / 228
          // Curva gamma suave que refuerza líneas de pentagrama y cabezas de nota
          norm = Math.pow(Math.max(0, t), 1.45 * contrastBoost) * 255
        }
      } else {
        // bw_high_contrast: transición muy nítida alrededor de 195
        const pivot = 195 - brightness * 0.7
        const slope = 12 * contrastBoost
        const sig = 1 / (1 + Math.exp(-(norm - pivot) / Math.max(3, 18 / slope)))
        norm = sig * 255
      }

      const out = clampByte(norm)
      const p = (rowOffset + x) * 4
      data[p] = out
      data[p + 1] = out
      data[p + 2] = out
      data[p + 3] = 255
    }
  }
}

function clampByte(v: number): number {
  if (v <= 0) return 0
  if (v >= 255) return 255
  return Math.round(v)
}

/**
 * Ejecuta el pipeline completo sobre una imagen de partitura:
 * 1. Rotación 90°
 * 2. Corrección de perspectiva por 4 esquinas con interpolación bilineal
 * 3. Rotación fina + centrado con margen blanco
 * 4. Filtro de mejora visual (Partitura Nítida / B&N / Original)
 */
export async function renderOptimizedScoreCanvas(
  sourceImg: HTMLImageElement,
  options: ScorePageEditOptions,
  maxDimension = 1800
): Promise<HTMLCanvasElement> {
  // 1. Rotar imagen fuente en múltiplos de 90°
  const rotatedSrc = renderRotatedSource(
    sourceImg,
    options.rotation90,
    maxDimension > 1000 ? Math.max(2400, maxDimension * 1.35) : maxDimension * 1.5
  )
  const srcW = rotatedSrc.width
  const srcH = rotatedSrc.height
  const srcCtx = rotatedSrc.getContext('2d', { willReadFrequently: true })
  if (!srcCtx) return rotatedSrc

  const srcPxCorners: QuadCorners = [
    { x: options.corners[0].x * srcW, y: options.corners[0].y * srcH },
    { x: options.corners[1].x * srcW, y: options.corners[1].y * srcH },
    { x: options.corners[2].x * srcW, y: options.corners[2].y * srcH },
    { x: options.corners[3].x * srcW, y: options.corners[3].y * srcH },
  ]

  // 2. Calcular dimensiones de salida respetando la proporción del documento recortado
  const topW = Math.hypot(srcPxCorners[1].x - srcPxCorners[0].x, srcPxCorners[1].y - srcPxCorners[0].y)
  const botW = Math.hypot(srcPxCorners[2].x - srcPxCorners[3].x, srcPxCorners[2].y - srcPxCorners[3].y)
  const leftH = Math.hypot(srcPxCorners[3].x - srcPxCorners[0].x, srcPxCorners[3].y - srcPxCorners[0].y)
  const rightH = Math.hypot(srcPxCorners[2].x - srcPxCorners[1].x, srcPxCorners[2].y - srcPxCorners[1].y)

  const estW = Math.max(64, Math.round((topW + botW) / 2))
  const estH = Math.max(64, Math.round((leftH + rightH) / 2))
  const scale = Math.max(estW, estH) > maxDimension ? maxDimension / Math.max(estW, estH) : 1
  const warpW = Math.max(64, Math.round(estW * scale))
  const warpH = Math.max(64, Math.round(estH * scale))

  const warpedCanvas = document.createElement('canvas')
  warpedCanvas.width = warpW
  warpedCanvas.height = warpH
  const warpCtx = warpedCanvas.getContext('2d', { willReadFrequently: true })
  if (!warpCtx) return rotatedSrc

  const H = computeInverseHomography(warpW, warpH, srcPxCorners)

  if (!H) {
    // Fallback rectangular si las esquinas son degeneradas
    warpCtx.drawImage(rotatedSrc, 0, 0, warpW, warpH)
  } else {
    const srcImgData = srcCtx.getImageData(0, 0, srcW, srcH)
    const srcData = srcImgData.data
    const dstImgData = warpCtx.createImageData(warpW, warpH)
    const dstData = dstImgData.data

    const [h0, h1, h2, h3, h4, h5, h6, h7, h8] = H
    const maxSrcX = srcW - 1
    const maxSrcY = srcH - 1

    for (let v = 0; v < warpH; v++) {
      const rowOffset = v * warpW
      for (let u = 0; u < warpW; u++) {
        const denom = h6 * u + h7 * v + h8
        if (Math.abs(denom) < 1e-8) continue
        const sx = (h0 * u + h1 * v + h2) / denom
        const sy = (h3 * u + h4 * v + h5) / denom

        const dstIdx = (rowOffset + u) * 4

        if (sx < 0 || sx >= maxSrcX || sy < 0 || sy >= maxSrcY) {
          dstData[dstIdx] = 255
          dstData[dstIdx + 1] = 255
          dstData[dstIdx + 2] = 255
          dstData[dstIdx + 3] = 255
          continue
        }

        // Interpolación bilineal para preservar nitidez en líneas de pentagrama
        const x0 = Math.floor(sx)
        const y0 = Math.floor(sy)
        const x1 = x0 + 1
        const y1 = y0 + 1
        const fx = sx - x0
        const fy = sy - y0
        const invFx = 1 - fx
        const invFy = 1 - fy

        const i00 = (y0 * srcW + x0) * 4
        const i10 = (y0 * srcW + x1) * 4
        const i01 = (y1 * srcW + x0) * 4
        const i11 = (y1 * srcW + x1) * 4

        const w00 = invFx * invFy
        const w10 = fx * invFy
        const w01 = invFx * fy
        const w11 = fx * fy

        dstData[dstIdx] =
          srcData[i00] * w00 + srcData[i10] * w10 + srcData[i01] * w01 + srcData[i11] * w11
        dstData[dstIdx + 1] =
          srcData[i00 + 1] * w00 +
          srcData[i10 + 1] * w10 +
          srcData[i01 + 1] * w01 +
          srcData[i11 + 1] * w11
        dstData[dstIdx + 2] =
          srcData[i00 + 2] * w00 +
          srcData[i10 + 2] * w10 +
          srcData[i01 + 2] * w01 +
          srcData[i11 + 2] * w11
        dstData[dstIdx + 3] = 255
      }
    }

    warpCtx.putImageData(dstImgData, 0, 0)
  }

  // 3. Aplicar rotación fina + centrado con margen blanco
  const finalCanvas = document.createElement('canvas')
  finalCanvas.width = warpW
  finalCanvas.height = warpH
  const finalCtx = finalCanvas.getContext('2d', { willReadFrequently: true })
  if (!finalCtx) return warpedCanvas

  finalCtx.fillStyle = '#ffffff'
  finalCtx.fillRect(0, 0, warpW, warpH)

  const marginFactor = 1 - Math.max(0, Math.min(0.16, options.marginPct * 2))
  finalCtx.save()
  finalCtx.translate(warpW / 2, warpH / 2)
  if (Math.abs(options.fineAngleDeg) > 0.05) {
    finalCtx.rotate((options.fineAngleDeg * Math.PI) / 180)
  }
  const drawW = warpW * marginFactor
  const drawH = warpH * marginFactor
  finalCtx.drawImage(warpedCanvas, -drawW / 2, -drawH / 2, drawW, drawH)
  finalCtx.restore()

  // 4. Filtro de mejora visual de partitura
  const finalImgData = finalCtx.getImageData(0, 0, warpW, warpH)
  applyScoreFilterInPlace(finalImgData, options.filter, options.brightness, options.contrast)
  finalCtx.putImageData(finalImgData, 0, 0)

  return finalCanvas
}

/**
 * Genera el resultado final optimizado listo para el análisis de pentagramas
 * y almacenamiento en Supabase (JPEG de alta calidad para mantener peso ligero).
 */
export async function exportOptimizedScorePage(
  sourceDataUrl: string,
  options: ScorePageEditOptions,
  maxDimension = 1800,
  jpegQuality = 0.88
): Promise<OptimizedPageResult> {
  const img = await loadImageElement(sourceDataUrl)
  const canvas = await renderOptimizedScoreCanvas(img, options, maxDimension)
  const dataUrl = canvas.toDataURL('image/jpeg', jpegQuality)
  const blob = await new Promise<Blob>((resolve, reject) => {
    canvas.toBlob(
      (b) => (b ? resolve(b) : reject(new Error('Could not encode score image'))),
      'image/jpeg',
      jpegQuality
    )
  })
  return {
    dataUrl,
    width: canvas.width,
    height: canvas.height,
    blob,
  }
}

/**
 * Convierte un DataURL en un File listo para enviar por FormData.
 */
export function dataUrlToFile(dataUrl: string, fileName: string): File {
  const [header, base64] = dataUrl.split(',')
  const mimeMatch = header?.match(/data:([^;]+);/)
  const mime = mimeMatch?.[1] || 'image/jpeg'
  const binary = atob(base64 || '')
  const bytes = new Uint8Array(binary.length)
  for (let i = 0; i < binary.length; i++) {
    bytes[i] = binary.charCodeAt(i)
  }
  return new File([bytes], fileName, { type: mime })
}
