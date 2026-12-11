'use client'

import {
  analyzeScore,
  normalizeAndValidateMusicXml,
  parseMusicXml,
  type ScoreAnalysisResult,
  type PixelBuffer,
} from '@music-flow/score-analysis'

export interface ProcessedScoreOutput {
  analysis: ScoreAnalysisResult
  pageImages: Array<{
    pageNumber: number
    dataUrl: string
    width: number
    height: number
  }>
  fileType: 'pdf' | 'image' | 'musicxml'
  musicXmlContent?: string
}

/**
 * Descomprime un buffer DEFLATE raw usando la Web Streams API nativa (DecompressionStream).
 */
async function inflateRaw(compressed: Uint8Array): Promise<Uint8Array> {
  const ds = new DecompressionStream('deflate-raw')
  const writer = ds.writable.getWriter()
  const copy = new Uint8Array(compressed.byteLength)
  copy.set(compressed)
  await writer.write(copy)
  await writer.close()
  const chunks: Uint8Array[] = []
  const reader = ds.readable.getReader()
  while (true) {
    const { done, value } = await reader.read()
    if (done) break
    if (value) chunks.push(value)
  }
  const totalLen = chunks.reduce((sum, c) => sum + c.byteLength, 0)
  const out = new Uint8Array(totalLen)
  let offset = 0
  for (const c of chunks) {
    out.set(c, offset)
    offset += c.byteLength
  }
  return out
}

/**
 * Extrae las entradas de un archivo ZIP (.mxl) leyendo el Central Directory
 * sin dependencias externas (soporta Stored método 0 y Deflate método 8).
 */
async function extractZipEntries(buffer: ArrayBuffer): Promise<Map<string, Uint8Array>> {
  const view = new DataView(buffer)
  const bytes = new Uint8Array(buffer)
  const decoder = new TextDecoder('utf-8')
  const entries = new Map<string, Uint8Array>()

  // Localizar End of Central Directory (EOCD: 0x06054b50) desde el final
  let eocdOffset = -1
  const minOffset = Math.max(0, bytes.byteLength - 65557)
  for (let i = bytes.byteLength - 22; i >= minOffset; i--) {
    if (view.getUint32(i, true) === 0x06054b50) {
      eocdOffset = i
      break
    }
  }
  if (eocdOffset === -1) {
    throw new Error('Invalid .mxl ZIP archive (EOCD not found).')
  }

  const totalEntries = view.getUint16(eocdOffset + 10, true)
  let cdOffset = view.getUint32(eocdOffset + 16, true)

  for (let idx = 0; idx < totalEntries; idx++) {
    if (view.getUint32(cdOffset, true) !== 0x02014b50) break
    const method = view.getUint16(cdOffset + 10, true)
    const compressedSize = view.getUint32(cdOffset + 20, true)
    const nameLen = view.getUint16(cdOffset + 28, true)
    const extraLen = view.getUint16(cdOffset + 30, true)
    const commentLen = view.getUint16(cdOffset + 32, true)
    const localHeaderOffset = view.getUint32(cdOffset + 42, true)

    const name = decoder.decode(bytes.subarray(cdOffset + 46, cdOffset + 46 + nameLen))
    cdOffset += 46 + nameLen + extraLen + commentLen

    if (name.endsWith('/')) continue
    if (view.getUint32(localHeaderOffset, true) !== 0x04034b50) continue

    const localNameLen = view.getUint16(localHeaderOffset + 26, true)
    const localExtraLen = view.getUint16(localHeaderOffset + 28, true)
    const dataStart = localHeaderOffset + 30 + localNameLen + localExtraLen
    const slice = bytes.subarray(dataStart, dataStart + compressedSize)

    if (method === 0) {
      entries.set(name, slice)
    } else if (method === 8) {
      entries.set(name, await inflateRaw(slice))
    }
  }

  return entries
}

/**
 * Extrae el contenido XML principal desde un archivo comprimido .mxl (MusicXML ZIP)
 * siguiendo la especificación META-INF/container.xml.
 */
async function extractXmlFromMxl(file: File): Promise<string> {
  const entries = await extractZipEntries(await file.arrayBuffer())
  const decoder = new TextDecoder('utf-8')

  // 1. Buscar META-INF/container.xml para resolver el rootfile oficial
  for (const [name, data] of entries.entries()) {
    if (name.toLowerCase() === 'meta-inf/container.xml') {
      const containerXml = decoder.decode(data)
      const rootfileMatch = containerXml.match(/<rootfile\b[^>]*full-path=["']([^"']+)["']/i)
      if (rootfileMatch?.[1]) {
        const targetData = entries.get(rootfileMatch[1])
        if (targetData) {
          return decoder.decode(targetData)
        }
      }
    }
  }

  // 2. Fallback: primer archivo .musicxml o .xml fuera de META-INF/
  for (const [name, data] of entries.entries()) {
    if (!/^META-INF\//i.test(name) && /\.(musicxml|xml)$/i.test(name)) {
      return decoder.decode(data)
    }
  }

  throw new Error(
    isEnglishLocale()
      ? 'Could not find a valid MusicXML document inside the .mxl archive.'
      : 'No se encontró un documento MusicXML válido dentro del archivo .mxl.'
  )
}

/**
 * Procesa un archivo subido (PDF, Imagen o MusicXML) extrayendo automáticamente
 * su metadata, páginas renderizadas y bounding boxes de pentagramas y compases.
 */
function isEnglishLocale(): boolean {
  return (
    typeof document !== 'undefined' &&
    document.documentElement.lang.toLowerCase().startsWith('en')
  )
}

export async function processScoreFile(
  file: File,
  onProgress?: (stage: string, progress: number) => void
): Promise<ProcessedScoreOutput> {
  const isEn = isEnglishLocale()
  const msg = {
    analyzingXml: isEn ? 'Analyzing MusicXML structure...' : 'Analizando estructura MusicXML...',
    done: isEn ? 'Analysis complete' : 'Análisis completado',
    processingImage: isEn ? 'Processing image...' : 'Procesando imagen...',
    imageLoadError: isEn ? 'Could not load the score image.' : 'No se pudo cargar la imagen de la partitura.',
    canvasError: isEn ? 'Could not initialize image context.' : 'No se pudo inicializar el contexto de imagen.',
    detectingStaves: isEn ? 'Detecting staves and measures...' : 'Detectando pentagramas y compases...',
    initPdf: isEn ? 'Initializing PDF engine...' : 'Inicializando motor PDF...',
    processingPage: (p: number, total: number) =>
      isEn ? `Processing page ${p} of ${total}...` : `Procesando página ${p} de ${total}...`,
    unsupported: isEn
      ? 'Unsupported file format. Use PDF, Image (PNG/JPG), or MusicXML.'
      : 'Formato de archivo no soportado. Usa PDF, Imagen (PNG/JPG) o MusicXML.',
  }

  const fileName = file.name.toLowerCase()
  const isMxl = fileName.endsWith('.mxl') || file.type === 'application/vnd.recordare.musicxml'
  const isMusicXml = isMxl || fileName.endsWith('.musicxml') || fileName.endsWith('.xml')
  const isPdf = file.type === 'application/pdf' || fileName.endsWith('.pdf')
  const isImage = file.type.startsWith('image/') || /\.(png|jpe?g|webp)$/i.test(fileName)

  // 1. MUSICXML / MXL: Análisis exacto y directo (descomprimiendo .mxl y normalizando para OSMD)
  if (isMusicXml) {
    onProgress?.(msg.analyzingXml, 40)
    const rawXmlContent = isMxl ? await extractXmlFromMxl(file) : await file.text()
    const normalized = normalizeAndValidateMusicXml(rawXmlContent)
    if (!normalized.isValid) {
      throw new Error(
        normalized.warnings[0] ||
          (isEn
            ? 'The MusicXML file is invalid or contains no readable measures.'
            : 'El archivo MusicXML no es válido o no contiene compases legibles.')
      )
    }
    const xmlContent = normalized.musicXml
    const analysis = parseMusicXml(xmlContent)
    onProgress?.(msg.done, 100)

    return {
      analysis,
      pageImages: [],
      fileType: 'musicxml',
      musicXmlContent: xmlContent,
    }
  }

  // 2. IMAGEN: Renderizado en canvas y extracción visual
  if (isImage) {
    onProgress?.(msg.processingImage, 30)
    const imgUrl = URL.createObjectURL(file)

    const img = await new Promise<HTMLImageElement>((resolve, reject) => {
      const el = new Image()
      el.onload = () => resolve(el)
      el.onerror = () => reject(new Error(msg.imageLoadError))
      el.src = imgUrl
    })

    const canvas = document.createElement('canvas')
    canvas.width = img.naturalWidth || img.width
    canvas.height = img.naturalHeight || img.height
    const ctx = canvas.getContext('2d', { willReadFrequently: true })
    if (!ctx) throw new Error(msg.canvasError)

    ctx.drawImage(img, 0, 0)
    const imageData = ctx.getImageData(0, 0, canvas.width, canvas.height)
    const dataUrl = canvas.toDataURL('image/png')
    URL.revokeObjectURL(imgUrl)

    onProgress?.(msg.detectingStaves, 70)
    const pixelBuf: PixelBuffer = {
      width: canvas.width,
      height: canvas.height,
      data: imageData.data,
      isRgba: true,
    }

    const analysis = analyzeScore({
      fileType: 'image',
      pagesBuffers: [pixelBuf],
      pageWidth: canvas.width,
      pageHeight: canvas.height,
      pageCount: 1,
    })

    onProgress?.(msg.done, 100)

    return {
      analysis,
      pageImages: [
        {
          pageNumber: 1,
          dataUrl,
          width: canvas.width,
          height: canvas.height,
        },
      ],
      fileType: 'image',
    }
  }

  // 3. PDF: Renderizado multipágina con pdfjs-dist y detección heurística
  if (isPdf) {
    onProgress?.(msg.initPdf, 10)
    const pdfjsLib = await import('pdfjs-dist/legacy/build/pdf')

    try {
      if (!pdfjsLib.GlobalWorkerOptions.workerSrc) {
        const workerScript = `importScripts('https://cdnjs.cloudflare.com/ajax/libs/pdf.js/${pdfjsLib.version}/pdf.worker.min.js');`
        const blob = new Blob([workerScript], { type: 'application/javascript' })
        pdfjsLib.GlobalWorkerOptions.workerSrc = URL.createObjectURL(blob)
      }
    } catch {
      /* fallback al hilo principal */
    }

    const arrayBuffer = await file.arrayBuffer()
    const loadingTask = pdfjsLib.getDocument({
      data: arrayBuffer,
      cMapUrl: `https://cdnjs.cloudflare.com/ajax/libs/pdf.js/${pdfjsLib.version}/cmaps/`,
      cMapPacked: true,
    })

    const pdf = await loadingTask.promise
    const numPages = pdf.numPages
    const pageImages: Array<{ pageNumber: number; dataUrl: string; width: number; height: number }> = []
    const pagesBuffers: PixelBuffer[] = []
    let firstPageTextItems: any[] = []

    // Extraer texto de la primera página para título, compositor y metadatos
    try {
      const firstPage = await pdf.getPage(1)
      const textContent = await firstPage.getTextContent()
      const viewport = firstPage.getViewport({ scale: 1.0 })

      firstPageTextItems = textContent.items.map((it: any) => {
        // En PDF.js la transformación [scaleX, skewY, skewX, scaleY, transformX, transformY]
        const tx = it.transform ? it.transform[4] : 0
        const ty = it.transform ? viewport.height - it.transform[5] : 0
        const fontSize = it.transform ? Math.abs(it.transform[0] || it.transform[3] || 12) : 12
        return {
          str: it.str || '',
          x: tx,
          y: ty,
          width: it.width,
          height: it.height || fontSize,
          fontSize,
        }
      })
    } catch (err) {
      console.warn('Could not extract PDF text:', err)
    }

    // Renderizar las páginas (máximo 8 páginas para análisis rápido en cliente)
    const pagesToAnalyze = Math.min(numPages, 8)
    for (let p = 1; p <= pagesToAnalyze; p++) {
      onProgress?.(msg.processingPage(p, numPages), 20 + Math.floor((p / pagesToAnalyze) * 60))
      const page = await pdf.getPage(p)
      const viewport = page.getViewport({ scale: 1.5 })

      const canvas = document.createElement('canvas')
      canvas.width = Math.floor(viewport.width)
      canvas.height = Math.floor(viewport.height)
      const ctx = canvas.getContext('2d', { willReadFrequently: true })

      if (ctx) {
        await page.render({ canvasContext: ctx, viewport }).promise
        const dataUrl = canvas.toDataURL('image/png')
        pageImages.push({
          pageNumber: p,
          dataUrl,
          width: canvas.width,
          height: canvas.height,
        })

        const imgData = ctx.getImageData(0, 0, canvas.width, canvas.height)
        pagesBuffers.push({
          width: canvas.width,
          height: canvas.height,
          data: imgData.data,
          isRgba: true,
        })
      }
    }

    onProgress?.(msg.detectingStaves, 85)
    const analysis = analyzeScore({
      fileType: 'pdf',
      pagesBuffers,
      firstPageTextItems,
      pageWidth: pageImages[0]?.width || 1000,
      pageHeight: pageImages[0]?.height || 1400,
      pageCount: numPages,
    })

    onProgress?.(msg.done, 100)

    return {
      analysis,
      pageImages,
      fileType: 'pdf',
    }
  }

  throw new Error(msg.unsupported)
}

export interface CapturedScorePageInput {
  dataUrl: string
  width?: number
  height?: number
}

/**
 * Procesa una o varias páginas de partitura capturadas/optimizadas (cámara o galería),
 * ejecutando la detección automática de pentagramas y compases en todas las páginas.
 */
export async function processScoreImages(
  pages: CapturedScorePageInput[],
  onProgress?: (stage: string, progress: number) => void
): Promise<ProcessedScoreOutput> {
  const isEn = isEnglishLocale()
  const msg = {
    emptyError: isEn
      ? 'At least one captured page is required.'
      : 'Se requiere al menos una página capturada.',
    imageLoadError: isEn
      ? 'Could not load one of the captured pages.'
      : 'No se pudo cargar una de las páginas capturadas.',
    canvasError: isEn
      ? 'Could not initialize image context.'
      : 'No se pudo inicializar el contexto de imagen.',
    processingPage: (p: number, total: number) =>
      isEn ? `Processing page ${p} of ${total}...` : `Procesando página ${p} de ${total}...`,
    detectingStaves: isEn
      ? 'Detecting staves and measures...'
      : 'Detectando pentagramas y compases...',
    done: isEn ? 'Analysis complete' : 'Análisis completado',
  }

  if (!pages || pages.length === 0) {
    throw new Error(msg.emptyError)
  }

  const pageImages: Array<{ pageNumber: number; dataUrl: string; width: number; height: number }> = []
  const pagesBuffers: PixelBuffer[] = []

  for (let i = 0; i < pages.length; i++) {
    const pageNum = i + 1
    onProgress?.(msg.processingPage(pageNum, pages.length), 15 + Math.floor((pageNum / pages.length) * 60))

    const img = await new Promise<HTMLImageElement>((resolve, reject) => {
      const el = new Image()
      el.onload = () => resolve(el)
      el.onerror = () => reject(new Error(msg.imageLoadError))
      el.src = pages[i].dataUrl
    })

    const w = img.naturalWidth || img.width || pages[i].width || 1200
    const h = img.naturalHeight || img.height || pages[i].height || 1600
    const canvas = document.createElement('canvas')
    canvas.width = w
    canvas.height = h
    const ctx = canvas.getContext('2d', { willReadFrequently: true })
    if (!ctx) throw new Error(msg.canvasError)

    ctx.drawImage(img, 0, 0, w, h)
    const imageData = ctx.getImageData(0, 0, w, h)

    pageImages.push({
      pageNumber: pageNum,
      dataUrl: pages[i].dataUrl,
      width: w,
      height: h,
    })

    pagesBuffers.push({
      width: w,
      height: h,
      data: imageData.data,
      isRgba: true,
    })
  }

  onProgress?.(msg.detectingStaves, 82)
  const analysis = analyzeScore({
    fileType: 'image',
    pagesBuffers,
    pageWidth: pageImages[0]?.width || 1200,
    pageHeight: pageImages[0]?.height || 1600,
    pageCount: pageImages.length,
  })

  onProgress?.(msg.done, 100)

  return {
    analysis,
    pageImages,
    fileType: 'image',
  }
}
