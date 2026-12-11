'use client'

import React, { useCallback, useEffect, useRef, useState } from 'react'
import { useTranslations } from 'next-intl'
import { Button } from '@music-flow/ui'
import {
  Camera,
  X,
  RotateCw,
  Check,
  Plus,
  Trash2,
  ArrowUp,
  ArrowDown,
  SlidersHorizontal,
  Sparkles,
  Flashlight,
  FlashlightOff,
  SwitchCamera,
  RefreshCw,
  ImagePlus,
  Crop,
  Eye,
  Loader2,
  Maximize2,
  Wand2,
  AlertCircle,
  Edit3,
} from 'lucide-react'
import {
  DEFAULT_CORNERS,
  FULL_CORNERS,
  createDefaultEditOptions,
  exportOptimizedScorePage,
  loadImageElement,
  renderOptimizedScoreCanvas,
  renderRotatedSource,
  suggestDocumentCorners,
  type QuadCorners,
  type ScoreFilterPreset,
  type ScorePageEditOptions,
} from '@/lib/scoreImageOptimizer'

export interface ScannedScorePage {
  id: string
  rawDataUrl: string
  optimizedDataUrl: string
  width: number
  height: number
  options: ScorePageEditOptions
}

interface ScoreCameraScannerModalProps {
  open: boolean
  initialRawDataUrl?: string | null
  initialPages?: ScannedScorePage[]
  onClose: () => void
  onComplete: (pages: ScannedScorePage[]) => void
}

type ModalMode = 'camera' | 'edit' | 'review'

export function ScoreCameraScannerModal({
  open,
  initialRawDataUrl,
  initialPages,
  onClose,
  onComplete,
}: ScoreCameraScannerModalProps) {
  const t = useTranslations('scoreScanner')

  const [mode, setMode] = useState<ModalMode>('camera')
  const [pages, setPages] = useState<ScannedScorePage[]>([])

  // Estado de cámara en vivo
  const videoRef = useRef<HTMLVideoElement | null>(null)
  const streamRef = useRef<MediaStream | null>(null)
  const nativeCameraInputRef = useRef<HTMLInputElement | null>(null)
  const galleryInputRef = useRef<HTMLInputElement | null>(null)
  const [cameraReady, setCameraReady] = useState(false)
  const [cameraError, setCameraError] = useState<string | null>(null)
  const [facingMode, setFacingMode] = useState<'environment' | 'user'>('environment')
  const [torchSupported, setTorchSupported] = useState(false)
  const [torchOn, setTorchOn] = useState(false)
  const [showGrid, setShowGrid] = useState(true)

  // Estado del editor de página actual
  const [editingPageId, setEditingPageId] = useState<string | null>(null)
  const [editingRawUrl, setEditingRawUrl] = useState<string | null>(null)
  const [rotatedSourceUrl, setRotatedSourceUrl] = useState<string | null>(null)
  const [rotatedDims, setRotatedDims] = useState<{ w: number; h: number }>({ w: 1, h: 1 })
  const [editOptions, setEditOptions] = useState<ScorePageEditOptions>(() =>
    createDefaultEditOptions()
  )
  const [previewUrl, setPreviewUrl] = useState<string | null>(null)
  const [isRenderingPreview, setIsRenderingPreview] = useState(false)
  const [isExportingPage, setIsExportingPage] = useState(false)
  const [mobileEditTab, setMobileEditTab] = useState<'crop' | 'preview'>('crop')
  const [draggingCorner, setDraggingCorner] = useState<number | null>(null)
  const cropStageRef = useRef<HTMLDivElement | null>(null)
  const loadedSourceImgRef = useRef<HTMLImageElement | null>(null)

  const releaseMediaTracks = useCallback(() => {
    if (streamRef.current) {
      streamRef.current.getTracks().forEach((track) => track.stop())
      streamRef.current = null
    }
  }, [])

  const stopCameraStream = useCallback(() => {
    releaseMediaTracks()
    setCameraReady(false)
    setTorchSupported(false)
    setTorchOn(false)
  }, [releaseMediaTracks])

  // Cargar una imagen cruda en el editor y sugerir esquinas automáticamente
  const openInEditor = useCallback(
    async (rawUrl: string, existingPage?: ScannedScorePage) => {
      stopCameraStream()
      setEditingPageId(existingPage?.id ?? null)
      setEditingRawUrl(rawUrl)
      setMobileEditTab('crop')
      setPreviewUrl(null)
      setMode('edit')

      try {
        const img = await loadImageElement(rawUrl)
        loadedSourceImgRef.current = img

        if (existingPage) {
          setEditOptions(existingPage.options)
          const rotCanvas = renderRotatedSource(img, existingPage.options.rotation90, 1200)
          setRotatedSourceUrl(rotCanvas.toDataURL('image/jpeg', 0.85))
          setRotatedDims({ w: rotCanvas.width, h: rotCanvas.height })
        } else {
          const rotCanvas = renderRotatedSource(img, 0, 1200)
          const suggested = suggestDocumentCorners(rotCanvas)
          const opts = createDefaultEditOptions(suggested)
          setEditOptions(opts)
          setRotatedSourceUrl(rotCanvas.toDataURL('image/jpeg', 0.85))
          setRotatedDims({ w: rotCanvas.width, h: rotCanvas.height })
        }
      } catch {
        setCameraError(t('loadImageError'))
      }
    },
    [stopCameraStream, t]
  )

  // Inicializar al abrir el modal (asíncrono para evitar setState síncrono en efecto)
  useEffect(() => {
    if (!open) {
      releaseMediaTracks()
      return
    }

    let cancelled = false
    const init = async () => {
      await Promise.resolve()
      if (cancelled) return
      if (initialPages && initialPages.length > 0) {
        setPages(initialPages)
        if (initialRawDataUrl) {
          void openInEditor(initialRawDataUrl)
        } else {
          setMode('review')
        }
      } else if (initialRawDataUrl) {
        setPages([])
        void openInEditor(initialRawDataUrl)
      } else {
        setPages([])
        setMode('camera')
      }
    }
    void init()
    return () => {
      cancelled = true
    }
  }, [open, initialRawDataUrl, initialPages, openInEditor, releaseMediaTracks])

  // Iniciar / detener cámara cuando estamos en modo 'camera'
  useEffect(() => {
    if (!open || mode !== 'camera') {
      releaseMediaTracks()
      return
    }

    let cancelled = false

    const startCamera = async () => {
      await Promise.resolve()
      if (cancelled) return
      setCameraError(null)
      setCameraReady(false)

      if (
        typeof navigator === 'undefined' ||
        !navigator.mediaDevices ||
        !navigator.mediaDevices.getUserMedia
      ) {
        setCameraError(t('cameraUnavailableFallback'))
        return
      }

      try {
        const stream = await navigator.mediaDevices.getUserMedia({
          video: {
            facingMode: { ideal: facingMode },
            width: { ideal: 2560 },
            height: { ideal: 1920 },
          },
          audio: false,
        })

        if (cancelled) {
          stream.getTracks().forEach((tr) => tr.stop())
          return
        }

        streamRef.current = stream
        const video = videoRef.current
        if (video) {
          video.srcObject = stream
          await video.play()
        }

        const track = stream.getVideoTracks()[0]
        if (track && typeof track.getCapabilities === 'function') {
          const caps = track.getCapabilities() as MediaTrackCapabilities & { torch?: boolean }
          setTorchSupported(Boolean(caps?.torch))
        }

        setCameraReady(true)
      } catch (err: any) {
        if (cancelled) return
        if (err?.name === 'NotAllowedError' || err?.name === 'PermissionDeniedError') {
          setCameraError(t('cameraPermissionDenied'))
        } else {
          setCameraError(t('cameraUnavailableFallback'))
        }
      }
    }

    void startCamera()

    return () => {
      cancelled = true
      releaseMediaTracks()
    }
  }, [open, mode, facingMode, releaseMediaTracks, t])

  // Actualizar imagen rotada cuando cambia rotation90
  useEffect(() => {
    if (mode !== 'edit' || !loadedSourceImgRef.current) return
    let cancelled = false
    const updateRotated = async () => {
      await Promise.resolve()
      if (cancelled || !loadedSourceImgRef.current) return
      const rotCanvas = renderRotatedSource(loadedSourceImgRef.current, editOptions.rotation90, 1200)
      setRotatedSourceUrl(rotCanvas.toDataURL('image/jpeg', 0.85))
      setRotatedDims({ w: rotCanvas.width, h: rotCanvas.height })
    }
    void updateRotated()
    return () => {
      cancelled = true
    }
  }, [mode, editOptions.rotation90])

  // Renderizar vista previa optimizada con debounce corto
  useEffect(() => {
    if (mode !== 'edit' || !loadedSourceImgRef.current) return
    let cancelled = false

    const timer = window.setTimeout(async () => {
      setIsRenderingPreview(true)
      try {
        if (!loadedSourceImgRef.current) return
        const canvas = await renderOptimizedScoreCanvas(
          loadedSourceImgRef.current,
          editOptions,
          680
        )
        if (!cancelled) {
          setPreviewUrl(canvas.toDataURL('image/jpeg', 0.82))
        }
      } catch {
        /* ignore preview error */
      } finally {
        if (!cancelled) setIsRenderingPreview(false)
      }
    }, 110)

    return () => {
      cancelled = true
      window.clearTimeout(timer)
    }
  }, [mode, editOptions])

  const handleToggleTorch = async () => {
    const track = streamRef.current?.getVideoTracks()[0]
    if (!track || !torchSupported) return
    const next = !torchOn
    try {
      await track.applyConstraints({
        advanced: [{ torch: next } as MediaTrackConstraintSet],
      })
      setTorchOn(next)
    } catch {
      /* algunos dispositivos rechazan cambio dinámico de linterna */
    }
  }

  const handleCaptureFrame = () => {
    const video = videoRef.current
    if (!video || !video.videoWidth || !video.videoHeight) return
    const canvas = document.createElement('canvas')
    canvas.width = video.videoWidth
    canvas.height = video.videoHeight
    const ctx = canvas.getContext('2d')
    if (!ctx) return
    ctx.drawImage(video, 0, 0, canvas.width, canvas.height)
    const rawUrl = canvas.toDataURL('image/jpeg', 0.94)
    openInEditor(rawUrl)
  }

  const handlePickedImageFile = (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0]
    e.target.value = ''
    if (!file) return
    const reader = new FileReader()
    reader.onload = () => {
      if (typeof reader.result === 'string') {
        openInEditor(reader.result)
      }
    }
    reader.readAsDataURL(file)
  }

  // Arrastrar las 4 esquinas con Pointer Events (mouse + táctil + lápiz)
  const updateCornerFromPointer = useCallback(
    (cornerIdx: number, clientX: number, clientY: number) => {
      const el = cropStageRef.current
      if (!el) return
      const rect = el.getBoundingClientRect()
      if (rect.width <= 0 || rect.height <= 0) return

      const nx = Math.max(0.005, Math.min(0.995, (clientX - rect.left) / rect.width))
      const ny = Math.max(0.005, Math.min(0.995, (clientY - rect.top) / rect.height))

      setEditOptions((prev) => {
        const next: QuadCorners = [
          { ...prev.corners[0] },
          { ...prev.corners[1] },
          { ...prev.corners[2] },
          { ...prev.corners[3] },
        ]
        next[cornerIdx] = { x: Number(nx.toFixed(4)), y: Number(ny.toFixed(4)) }
        return { ...prev, corners: next }
      })
    },
    []
  )

  const handleCornerPointerDown = (cornerIdx: number, e: React.PointerEvent<HTMLButtonElement>) => {
    e.preventDefault()
    e.stopPropagation()
    e.currentTarget.setPointerCapture(e.pointerId)
    setDraggingCorner(cornerIdx)
    updateCornerFromPointer(cornerIdx, e.clientX, e.clientY)
  }

  const handleCornerPointerMove = (cornerIdx: number, e: React.PointerEvent<HTMLButtonElement>) => {
    if (draggingCorner !== cornerIdx) return
    e.preventDefault()
    updateCornerFromPointer(cornerIdx, e.clientX, e.clientY)
  }

  const handleCornerPointerUp = (e: React.PointerEvent<HTMLButtonElement>) => {
    if (e.currentTarget.hasPointerCapture(e.pointerId)) {
      e.currentTarget.releasePointerCapture(e.pointerId)
    }
    setDraggingCorner(null)
  }

  const handleRotate90 = () => {
    setEditOptions((prev) => ({
      ...prev,
      rotation90: ((prev.rotation90 + 90) % 360) as 0 | 90 | 180 | 270,
      corners: DEFAULT_CORNERS.map((p) => ({ ...p })) as QuadCorners,
    }))
  }

  const handleAutoDetectCorners = () => {
    if (!loadedSourceImgRef.current) return
    const rotCanvas = renderRotatedSource(loadedSourceImgRef.current, editOptions.rotation90, 1200)
    const suggested = suggestDocumentCorners(rotCanvas)
    setEditOptions((prev) => ({ ...prev, corners: suggested }))
  }

  const handleFullFrameCorners = () => {
    setEditOptions((prev) => ({
      ...prev,
      corners: FULL_CORNERS.map((p) => ({ ...p })) as QuadCorners,
    }))
  }

  const handleResetEdits = () => {
    setEditOptions(createDefaultEditOptions(DEFAULT_CORNERS))
  }

  const handleAcceptEditedPage = async () => {
    if (!editingRawUrl || isExportingPage) return
    setIsExportingPage(true)
    try {
      const exported = await exportOptimizedScorePage(editingRawUrl, editOptions, 1800, 0.88)
      const pageObj: ScannedScorePage = {
        id: editingPageId || `scan-${Date.now()}-${Math.random().toString(36).slice(2, 7)}`,
        rawDataUrl: editingRawUrl,
        optimizedDataUrl: exported.dataUrl,
        width: exported.width,
        height: exported.height,
        options: {
          ...editOptions,
          corners: editOptions.corners.map((c) => ({ ...c })) as QuadCorners,
        },
      }

      setPages((prev) => {
        if (editingPageId) {
          return prev.map((p) => (p.id === editingPageId ? pageObj : p))
        }
        return [...prev, pageObj]
      })

      setEditingPageId(null)
      setEditingRawUrl(null)
      setMode('review')
    } catch {
      setCameraError(t('exportError'))
    } finally {
      setIsExportingPage(false)
    }
  }

  const handleMovePage = (index: number, delta: -1 | 1) => {
    const target = index + delta
    if (target < 0 || target >= pages.length) return
    setPages((prev) => {
      const next = [...prev]
      const tmp = next[index]
      next[index] = next[target]
      next[target] = tmp
      return next
    })
  }

  const handleDeletePage = (id: string) => {
    setPages((prev) => {
      const next = prev.filter((p) => p.id !== id)
      if (next.length === 0) {
        setMode('camera')
      }
      return next
    })
  }

  if (!open) return null

  const cornerLabels = ['TL', 'TR', 'BR', 'BL']
  const svgPoints = editOptions.corners
    .map((c) => `${(c.x * 100).toFixed(2)},${(c.y * 100).toFixed(2)}`)
    .join(' ')

  return (
    <div
      role="dialog"
      aria-modal="true"
      aria-label={t('modalTitle')}
      className="fixed inset-0 z-50 flex flex-col bg-[#0b0f17] text-slate-100"
    >
      {/* Inputs ocultos para cámara nativa (fallback) y galería */}
      <input
        ref={nativeCameraInputRef}
        type="file"
        accept="image/*"
        capture="environment"
        onChange={handlePickedImageFile}
        className="hidden"
      />
      <input
        ref={galleryInputRef}
        type="file"
        accept="image/*"
        onChange={handlePickedImageFile}
        className="hidden"
      />

      {/* Barra superior */}
      <header className="flex items-center justify-between gap-3 px-4 sm:px-6 py-3.5 border-b border-slate-800 bg-slate-950/95 shrink-0">
        <div className="flex items-center gap-2.5 min-w-0">
          <div className="p-2 rounded-xl bg-amber-500/15 border border-amber-500/30 text-amber-400 shrink-0">
            <Camera className="w-4 h-4" />
          </div>
          <div className="min-w-0">
            <h2 className="text-sm sm:text-base font-bold text-slate-100 truncate">
              {mode === 'camera'
                ? t('cameraHeader')
                : mode === 'edit'
                  ? t('editHeader')
                  : t('reviewHeader', { count: pages.length })}
            </h2>
            <p className="text-[11px] text-slate-400 truncate">
              {mode === 'camera'
                ? t('cameraSubtitle')
                : mode === 'edit'
                  ? t('editSubtitle')
                  : t('reviewSubtitle')}
            </p>
          </div>
        </div>

        <div className="flex items-center gap-2 shrink-0">
          {pages.length > 0 && mode === 'camera' && (
            <button
              type="button"
              onClick={() => setMode('review')}
              className="inline-flex items-center gap-1.5 px-3 py-2 rounded-xl bg-amber-500/15 border border-amber-500/40 text-amber-300 text-xs font-bold hover:bg-amber-500/25 transition-colors min-h-[40px]"
            >
              <span>{t('pagesBadge', { count: pages.length })}</span>
            </button>
          )}
          <button
            type="button"
            onClick={() => {
              stopCameraStream()
              onClose()
            }}
            aria-label={t('closeAria')}
            className="inline-flex items-center justify-center w-10 h-10 rounded-xl bg-slate-900 border border-slate-800 text-slate-400 hover:text-slate-100 hover:border-slate-700 transition-colors"
          >
            <X className="w-5 h-5" />
          </button>
        </div>
      </header>

      {/* CONTENIDO SEGÚN MODO */}
      {mode === 'camera' && (
        <div className="flex-1 flex flex-col min-h-0 overflow-hidden">
          <div className="relative flex-1 bg-black flex items-center justify-center overflow-hidden">
            {cameraError ? (
              <div className="max-w-md mx-auto p-6 text-center space-y-4">
                <div className="w-12 h-12 rounded-2xl bg-amber-500/15 border border-amber-500/30 text-amber-400 flex items-center justify-center mx-auto">
                  <AlertCircle className="w-6 h-6" />
                </div>
                <p className="text-sm text-slate-200 font-medium">{cameraError}</p>
                <div className="flex flex-col sm:flex-row items-center justify-center gap-2.5 pt-2">
                  <Button
                    type="button"
                    onClick={() => nativeCameraInputRef.current?.click()}
                    className="w-full sm:w-auto min-h-[48px] gap-2"
                  >
                    <Camera className="w-4 h-4" />
                    <span>{t('useNativeCamera')}</span>
                  </Button>
                  <Button
                    type="button"
                    variant="secondary"
                    onClick={() => galleryInputRef.current?.click()}
                    className="w-full sm:w-auto min-h-[48px] gap-2"
                  >
                    <ImagePlus className="w-4 h-4" />
                    <span>{t('chooseFromGallery')}</span>
                  </Button>
                </div>
              </div>
            ) : (
              <>
                <video
                  ref={videoRef}
                  playsInline
                  muted
                  autoPlay
                  className="w-full h-full object-contain"
                />

                {/* Guía de encuadre A4 / Carta para alinear la partitura */}
                {showGrid && cameraReady && (
                  <div className="pointer-events-none absolute inset-0 flex items-center justify-center p-6 sm:p-10">
                    <div className="relative w-full max-w-[420px] aspect-[1/1.414] max-h-full border-2 border-amber-400/70 rounded-xl shadow-[0_0_0_9999px_rgba(11,15,23,0.45)]">
                      {/* Esquinas reforzadas */}
                      <span className="absolute -top-1 -left-1 w-6 h-6 border-t-4 border-l-4 border-amber-400 rounded-tl-md" />
                      <span className="absolute -top-1 -right-1 w-6 h-6 border-t-4 border-r-4 border-amber-400 rounded-tr-md" />
                      <span className="absolute -bottom-1 -left-1 w-6 h-6 border-b-4 border-l-4 border-amber-400 rounded-bl-md" />
                      <span className="absolute -bottom-1 -right-1 w-6 h-6 border-b-4 border-r-4 border-amber-400 rounded-br-md" />
                      {/* Líneas guía horizontales para nivelar pentagramas */}
                      <div className="absolute inset-x-4 top-1/3 border-t border-dashed border-amber-300/35" />
                      <div className="absolute inset-x-4 top-2/3 border-t border-dashed border-amber-300/35" />
                      <div className="absolute bottom-3 inset-x-0 text-center">
                        <span className="inline-block px-2.5 py-1 rounded-full bg-slate-950/80 text-[11px] text-amber-300 font-medium">
                          {t('frameHint')}
                        </span>
                      </div>
                    </div>
                  </div>
                )}

                {!cameraReady && (
                  <div className="absolute inset-0 flex flex-col items-center justify-center gap-3 bg-slate-950/80">
                    <Loader2 className="w-8 h-8 text-amber-400 animate-spin" />
                    <p className="text-xs text-slate-300">{t('startingCamera')}</p>
                  </div>
                )}

                {/* Controles rápidos flotantes (linterna, cambiar cámara, guía) */}
                <div className="absolute top-3 right-3 flex items-center gap-2">
                  {torchSupported && (
                    <button
                      type="button"
                      onClick={handleToggleTorch}
                      aria-label={t('toggleTorch')}
                      className={`w-11 h-11 rounded-xl flex items-center justify-center border transition-colors ${
                        torchOn
                          ? 'bg-amber-500 text-slate-950 border-amber-400'
                          : 'bg-slate-950/80 text-slate-200 border-slate-700 hover:border-amber-500/50'
                      }`}
                    >
                      {torchOn ? <Flashlight className="w-5 h-5" /> : <FlashlightOff className="w-5 h-5" />}
                    </button>
                  )}
                  <button
                    type="button"
                    onClick={() => setShowGrid((g) => !g)}
                    aria-label={t('toggleGrid')}
                    className={`w-11 h-11 rounded-xl flex items-center justify-center border transition-colors ${
                      showGrid
                        ? 'bg-amber-500/20 text-amber-300 border-amber-500/50'
                        : 'bg-slate-950/80 text-slate-400 border-slate-700'
                    }`}
                  >
                    <Maximize2 className="w-4 h-4" />
                  </button>
                  <button
                    type="button"
                    onClick={() =>
                      setFacingMode((m) => (m === 'environment' ? 'user' : 'environment'))
                    }
                    aria-label={t('switchCamera')}
                    className="w-11 h-11 rounded-xl flex items-center justify-center bg-slate-950/80 text-slate-200 border border-slate-700 hover:border-amber-500/50 transition-colors"
                  >
                    <SwitchCamera className="w-5 h-5" />
                  </button>
                </div>
              </>
            )}
          </div>

          {/* Barra inferior de disparo */}
          <footer className="px-4 sm:px-6 py-4 bg-slate-950 border-t border-slate-800 flex items-center justify-between gap-4 shrink-0">
            <button
              type="button"
              onClick={() => galleryInputRef.current?.click()}
              className="inline-flex items-center gap-2 px-3.5 py-2.5 rounded-xl bg-slate-900 border border-slate-800 text-xs font-semibold text-slate-200 hover:border-amber-500/40 transition-colors min-h-[48px]"
            >
              <ImagePlus className="w-4 h-4 text-amber-400" />
              <span className="hidden sm:inline">{t('chooseFromGallery')}</span>
            </button>

            <button
              type="button"
              disabled={!cameraReady}
              onClick={handleCaptureFrame}
              aria-label={t('captureButton')}
              className="w-16 h-16 rounded-full bg-amber-500 hover:bg-amber-400 active:scale-95 disabled:opacity-40 disabled:cursor-not-allowed flex items-center justify-center ring-4 ring-amber-500/30 transition-all shadow-lg shadow-amber-500/20"
            >
              <span className="w-12 h-12 rounded-full border-2 border-slate-950 flex items-center justify-center">
                <Camera className="w-6 h-6 text-slate-950" />
              </span>
            </button>

            <button
              type="button"
              onClick={() => nativeCameraInputRef.current?.click()}
              className="inline-flex items-center gap-2 px-3.5 py-2.5 rounded-xl bg-slate-900 border border-slate-800 text-xs font-semibold text-slate-300 hover:border-slate-700 transition-colors min-h-[48px]"
            >
              <Camera className="w-4 h-4 text-slate-400" />
              <span className="hidden sm:inline">{t('nativeCameraShort')}</span>
            </button>
          </footer>
        </div>
      )}

      {mode === 'edit' && (
        <div className="flex-1 flex flex-col min-h-0 overflow-hidden">
          {/* Tabs móviles para alternar entre Esquinas y Vista Previa */}
          <div className="flex lg:hidden border-b border-slate-800 bg-slate-900/70 px-4 py-2 gap-2 shrink-0">
            <button
              type="button"
              onClick={() => setMobileEditTab('crop')}
              className={`flex-1 inline-flex items-center justify-center gap-1.5 py-2 rounded-xl text-xs font-bold min-h-[42px] transition-colors ${
                mobileEditTab === 'crop'
                  ? 'bg-amber-500 text-slate-950'
                  : 'bg-slate-900 text-slate-300 border border-slate-800'
              }`}
            >
              <Crop className="w-4 h-4" />
              <span>{t('tabCrop')}</span>
            </button>
            <button
              type="button"
              onClick={() => setMobileEditTab('preview')}
              className={`flex-1 inline-flex items-center justify-center gap-1.5 py-2 rounded-xl text-xs font-bold min-h-[42px] transition-colors ${
                mobileEditTab === 'preview'
                  ? 'bg-amber-500 text-slate-950'
                  : 'bg-slate-900 text-slate-300 border border-slate-800'
              }`}
            >
              <Eye className="w-4 h-4" />
              <span>{t('tabPreview')}</span>
            </button>
          </div>

          <div className="flex-1 grid grid-cols-1 lg:grid-cols-12 min-h-0 overflow-y-auto lg:overflow-hidden">
            {/* PANEL IZQUIERDO: Editor de 4 esquinas y perspectiva */}
            <div
              className={`lg:col-span-6 flex flex-col items-center justify-center p-4 sm:p-6 bg-[#0b0f17] border-b lg:border-b-0 lg:border-r border-slate-800 min-h-[340px] ${
                mobileEditTab === 'crop' ? 'flex' : 'hidden lg:flex'
              }`}
            >
              <div className="flex flex-wrap items-center justify-center gap-2 mb-3">
                <button
                  type="button"
                  onClick={handleRotate90}
                  className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg bg-slate-900 border border-slate-700 text-xs font-semibold text-slate-200 hover:border-amber-500/50 min-h-[38px]"
                >
                  <RotateCw className="w-3.5 h-3.5 text-amber-400" />
                  <span>{t('rotate90')}</span>
                </button>
                <button
                  type="button"
                  onClick={handleAutoDetectCorners}
                  className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg bg-slate-900 border border-slate-700 text-xs font-semibold text-slate-200 hover:border-amber-500/50 min-h-[38px]"
                >
                  <Wand2 className="w-3.5 h-3.5 text-amber-400" />
                  <span>{t('autoEdges')}</span>
                </button>
                <button
                  type="button"
                  onClick={handleFullFrameCorners}
                  className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg bg-slate-900 border border-slate-700 text-xs font-semibold text-slate-300 hover:border-slate-600 min-h-[38px]"
                >
                  <Maximize2 className="w-3.5 h-3.5" />
                  <span>{t('fullFrame')}</span>
                </button>
                <button
                  type="button"
                  onClick={handleResetEdits}
                  className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg bg-slate-900 border border-slate-700 text-xs font-semibold text-slate-400 hover:text-slate-200 min-h-[38px]"
                >
                  <RefreshCw className="w-3.5 h-3.5" />
                  <span>{t('reset')}</span>
                </button>
              </div>

              {rotatedSourceUrl ? (
                <div
                  ref={cropStageRef}
                  className="relative select-none touch-none max-w-full max-h-[56vh] lg:max-h-[68vh] rounded-xl overflow-visible shadow-2xl border border-slate-800"
                  style={{ aspectRatio: `${rotatedDims.w} / ${rotatedDims.h}` }}
                >
                  {/* eslint-disable-next-line @next/next/no-img-element */}
                  <img
                    src={rotatedSourceUrl}
                    alt={t('cropSourceAlt')}
                    draggable={false}
                    className="w-full h-full object-contain rounded-xl pointer-events-none select-none"
                  />

                  {/* Polígono SVG de perspectiva + rejilla interior */}
                  <svg
                    viewBox="0 0 100 100"
                    preserveAspectRatio="none"
                    className="absolute inset-0 w-full h-full pointer-events-none"
                  >
                    <polygon
                      points={svgPoints}
                      fill="rgba(245, 158, 11, 0.12)"
                      stroke="#f59e0b"
                      strokeWidth="0.6"
                      vectorEffect="non-scaling-stroke"
                    />
                    {/* Líneas internas guía horizontales y verticales interpoladas */}
                    {[0.333, 0.666].map((frac) => {
                      const [tl, tr, br, bl] = editOptions.corners
                      const lx = (tl.x + (bl.x - tl.x) * frac) * 100
                      const ly = (tl.y + (bl.y - tl.y) * frac) * 100
                      const rx = (tr.x + (br.x - tr.x) * frac) * 100
                      const ry = (tr.y + (br.y - tr.y) * frac) * 100
                      const tx = (tl.x + (tr.x - tl.x) * frac) * 100
                      const ty = (tl.y + (tr.y - tl.y) * frac) * 100
                      const bx = (bl.x + (br.x - bl.x) * frac) * 100
                      const by = (bl.y + (br.y - bl.y) * frac) * 100
                      return (
                        <g key={frac}>
                          <line
                            x1={lx}
                            y1={ly}
                            x2={rx}
                            y2={ry}
                            stroke="rgba(251, 191, 36, 0.45)"
                            strokeWidth="0.35"
                            strokeDasharray="1.5 1.5"
                            vectorEffect="non-scaling-stroke"
                          />
                          <line
                            x1={tx}
                            y1={ty}
                            x2={bx}
                            y2={by}
                            stroke="rgba(251, 191, 36, 0.35)"
                            strokeWidth="0.35"
                            strokeDasharray="1.5 1.5"
                            vectorEffect="non-scaling-stroke"
                          />
                        </g>
                      )
                    })}
                  </svg>

                  {/* 4 manijas táctiles arrastrables */}
                  {editOptions.corners.map((pt, idx) => (
                    <button
                      key={cornerLabels[idx]}
                      type="button"
                      aria-label={t('cornerHandleAria', { corner: cornerLabels[idx] })}
                      onPointerDown={(e) => handleCornerPointerDown(idx, e)}
                      onPointerMove={(e) => handleCornerPointerMove(idx, e)}
                      onPointerUp={handleCornerPointerUp}
                      onPointerCancel={handleCornerPointerUp}
                      style={{
                        left: `${pt.x * 100}%`,
                        top: `${pt.y * 100}%`,
                      }}
                      className={`absolute -translate-x-1/2 -translate-y-1/2 w-11 h-11 rounded-full flex items-center justify-center touch-none cursor-grab active:cursor-grabbing focus:outline-none ${
                        draggingCorner === idx ? 'z-30 scale-110' : 'z-20'
                      }`}
                    >
                      <span
                        className={`w-6 h-6 rounded-full border-2 shadow-lg transition-transform flex items-center justify-center ${
                          draggingCorner === idx
                            ? 'bg-amber-400 border-white scale-125'
                            : 'bg-slate-950/90 border-amber-400'
                        }`}
                      >
                        <span className="w-1.5 h-1.5 rounded-full bg-amber-300" />
                      </span>
                    </button>
                  ))}
                </div>
              ) : (
                <div className="flex items-center gap-2 text-slate-400 text-sm">
                  <Loader2 className="w-5 h-5 animate-spin text-amber-400" />
                  <span>{t('loadingImage')}</span>
                </div>
              )}

              <p className="text-[11px] text-slate-400 mt-3 text-center max-w-md">
                {t('cornersTip')}
              </p>
            </div>

            {/* PANEL DERECHO: Vista previa optimizada + controles de filtro, rotación fina y centrado */}
            <div
              className={`lg:col-span-6 flex flex-col p-4 sm:p-6 bg-slate-950/70 lg:overflow-y-auto ${
                mobileEditTab === 'preview' ? 'flex' : 'hidden lg:flex'
              }`}
            >
              <div className="flex items-center justify-between mb-3">
                <span className="text-xs font-bold uppercase tracking-wider text-amber-400 flex items-center gap-1.5">
                  <Sparkles className="w-3.5 h-3.5" />
                  {t('optimizedPreview')}
                </span>
                {isRenderingPreview && (
                  <span className="inline-flex items-center gap-1 text-[11px] text-slate-400">
                    <Loader2 className="w-3 h-3 animate-spin text-amber-400" />
                    {t('updatingPreview')}
                  </span>
                )}
              </div>

              {/* Previsualización con guía horizontal sutil para verificar nivelado */}
              <div className="relative rounded-xl bg-slate-900 border border-slate-800 p-3 flex items-center justify-center min-h-[240px] max-h-[42vh] overflow-hidden mb-5">
                {previewUrl ? (
                  <div className="relative max-h-[38vh] flex items-center justify-center">
                    {/* eslint-disable-next-line @next/next/no-img-element */}
                    <img
                      src={previewUrl}
                      alt={t('optimizedPreviewAlt')}
                      className="max-h-[38vh] w-auto object-contain rounded-lg shadow-lg"
                    />
                    {Math.abs(editOptions.fineAngleDeg) > 0.05 && (
                      <div className="pointer-events-none absolute inset-x-0 top-1/2 border-t border-amber-400/60 border-dashed" />
                    )}
                  </div>
                ) : (
                  <Loader2 className="w-6 h-6 animate-spin text-amber-400" />
                )}
              </div>

              {/* Presets de optimización para partitura */}
              <div className="space-y-4">
                <div>
                  <label className="block text-xs font-semibold text-slate-300 mb-2">
                    {t('filterModeLabel')}
                  </label>
                  <div className="grid grid-cols-3 gap-2">
                    {(
                      [
                        { id: 'score_crisp', label: t('filterCrisp') },
                        { id: 'bw_high_contrast', label: t('filterBW') },
                        { id: 'original', label: t('filterOriginal') },
                      ] as Array<{ id: ScoreFilterPreset; label: string }>
                    ).map((preset) => (
                      <button
                        key={preset.id}
                        type="button"
                        onClick={() =>
                          setEditOptions((prev) => ({ ...prev, filter: preset.id }))
                        }
                        className={`px-3 py-2.5 rounded-xl text-xs font-bold border transition-all min-h-[44px] ${
                          editOptions.filter === preset.id
                            ? 'bg-amber-500/20 border-amber-400 text-amber-300 shadow-sm shadow-amber-500/10'
                            : 'bg-slate-900 border-slate-800 text-slate-300 hover:border-slate-700'
                        }`}
                      >
                        {preset.label}
                      </button>
                    ))}
                  </div>
                </div>

                {/* Sliders finos */}
                <div className="grid grid-cols-1 sm:grid-cols-2 gap-4 pt-1">
                  <div className="space-y-1.5">
                    <div className="flex items-center justify-between text-xs">
                      <span className="text-slate-300 font-medium flex items-center gap-1.5">
                        <SlidersHorizontal className="w-3.5 h-3.5 text-amber-400" />
                        {t('fineAngleLabel')}
                      </span>
                      <span className="font-mono text-amber-400">
                        {editOptions.fineAngleDeg > 0 ? '+' : ''}
                        {editOptions.fineAngleDeg.toFixed(1)}°
                      </span>
                    </div>
                    <input
                      type="range"
                      min={-15}
                      max={15}
                      step={0.5}
                      value={editOptions.fineAngleDeg}
                      onChange={(e) =>
                        setEditOptions((prev) => ({
                          ...prev,
                          fineAngleDeg: Number(e.target.value),
                        }))
                      }
                      className="w-full accent-amber-500"
                    />
                  </div>

                  <div className="space-y-1.5">
                    <div className="flex items-center justify-between text-xs">
                      <span className="text-slate-300 font-medium">{t('marginLabel')}</span>
                      <span className="font-mono text-amber-400">
                        {Math.round(editOptions.marginPct * 100)}%
                      </span>
                    </div>
                    <input
                      type="range"
                      min={0}
                      max={8}
                      step={1}
                      value={Math.round(editOptions.marginPct * 100)}
                      onChange={(e) =>
                        setEditOptions((prev) => ({
                          ...prev,
                          marginPct: Number(e.target.value) / 100,
                        }))
                      }
                      className="w-full accent-amber-500"
                    />
                  </div>

                  <div className="space-y-1.5">
                    <div className="flex items-center justify-between text-xs">
                      <span className="text-slate-300 font-medium">{t('contrastLabel')}</span>
                      <span className="font-mono text-slate-400">
                        {editOptions.contrast > 0 ? '+' : ''}
                        {editOptions.contrast}
                      </span>
                    </div>
                    <input
                      type="range"
                      min={-30}
                      max={30}
                      step={2}
                      value={editOptions.contrast}
                      onChange={(e) =>
                        setEditOptions((prev) => ({
                          ...prev,
                          contrast: Number(e.target.value),
                        }))
                      }
                      className="w-full accent-amber-500"
                    />
                  </div>

                  <div className="space-y-1.5">
                    <div className="flex items-center justify-between text-xs">
                      <span className="text-slate-300 font-medium">{t('brightnessLabel')}</span>
                      <span className="font-mono text-slate-400">
                        {editOptions.brightness > 0 ? '+' : ''}
                        {editOptions.brightness}
                      </span>
                    </div>
                    <input
                      type="range"
                      min={-30}
                      max={30}
                      step={2}
                      value={editOptions.brightness}
                      onChange={(e) =>
                        setEditOptions((prev) => ({
                          ...prev,
                          brightness: Number(e.target.value),
                        }))
                      }
                      className="w-full accent-amber-500"
                    />
                  </div>
                </div>
              </div>
            </div>
          </div>

          {/* Footer del editor */}
          <footer className="px-4 sm:px-6 py-3.5 bg-slate-950 border-t border-slate-800 flex items-center justify-between gap-3 shrink-0">
            <Button
              type="button"
              variant="secondary"
              onClick={() => {
                if (pages.length > 0) {
                  setMode('review')
                } else {
                  setMode('camera')
                }
              }}
              className="min-h-[48px]"
            >
              {editingPageId ? t('cancelEdit') : t('retakePhoto')}
            </Button>

            <Button
              type="button"
              onClick={handleAcceptEditedPage}
              disabled={isExportingPage}
              className="min-h-[48px] gap-2 px-5"
            >
              {isExportingPage ? (
                <>
                  <Loader2 className="w-4 h-4 animate-spin" />
                  <span>{t('optimizingPage')}</span>
                </>
              ) : (
                <>
                  <Check className="w-4 h-4" />
                  <span>{editingPageId ? t('savePageChanges') : t('acceptPage')}</span>
                </>
              )}
            </Button>
          </footer>
        </div>
      )}

      {mode === 'review' && (
        <div className="flex-1 flex flex-col min-h-0 overflow-hidden">
          <div className="flex-1 overflow-y-auto p-4 sm:p-6">
            <div className="max-w-4xl mx-auto">
              <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-3 gap-4">
                {pages.map((page, index) => (
                  <div
                    key={page.id}
                    className="rounded-2xl bg-slate-900 border border-slate-800 overflow-hidden flex flex-col"
                  >
                    <div className="relative bg-slate-950 p-3 flex items-center justify-center aspect-[3/4]">
                      {/* eslint-disable-next-line @next/next/no-img-element */}
                      <img
                        src={page.optimizedDataUrl}
                        alt={t('pageThumbAlt', { num: index + 1 })}
                        className="max-w-full max-h-full object-contain rounded shadow"
                      />
                      <span className="absolute top-2.5 left-2.5 px-2.5 py-0.5 rounded-full bg-amber-500 text-slate-950 text-xs font-bold">
                        {t('pageLabel', { num: index + 1 })}
                      </span>
                    </div>
                    <div className="p-3 border-t border-slate-800 flex items-center justify-between gap-2">
                      <div className="flex items-center gap-1">
                        <button
                          type="button"
                          disabled={index === 0}
                          onClick={() => handleMovePage(index, -1)}
                          aria-label={t('moveUpAria')}
                          className="w-9 h-9 rounded-lg bg-slate-800 text-slate-300 hover:text-amber-400 disabled:opacity-30 flex items-center justify-center"
                        >
                          <ArrowUp className="w-4 h-4" />
                        </button>
                        <button
                          type="button"
                          disabled={index === pages.length - 1}
                          onClick={() => handleMovePage(index, 1)}
                          aria-label={t('moveDownAria')}
                          className="w-9 h-9 rounded-lg bg-slate-800 text-slate-300 hover:text-amber-400 disabled:opacity-30 flex items-center justify-center"
                        >
                          <ArrowDown className="w-4 h-4" />
                        </button>
                      </div>

                      <div className="flex items-center gap-1.5">
                        <button
                          type="button"
                          onClick={() => openInEditor(page.rawDataUrl, page)}
                          className="inline-flex items-center gap-1 px-2.5 py-1.5 rounded-lg bg-slate-800 text-xs font-semibold text-amber-300 hover:bg-slate-700 min-h-[36px]"
                        >
                          <Edit3 className="w-3.5 h-3.5" />
                          <span>{t('editPageBtn')}</span>
                        </button>
                        <button
                          type="button"
                          onClick={() => handleDeletePage(page.id)}
                          aria-label={t('deletePageAria')}
                          className="w-9 h-9 rounded-lg bg-slate-800 text-slate-400 hover:text-rose-400 flex items-center justify-center"
                        >
                          <Trash2 className="w-4 h-4" />
                        </button>
                      </div>
                    </div>
                  </div>
                ))}

                {/* Tarjeta rápida para añadir más páginas */}
                <div className="rounded-2xl border-2 border-dashed border-slate-800 hover:border-amber-500/40 bg-slate-900/40 p-6 flex flex-col items-center justify-center gap-3 min-h-[240px]">
                  <button
                    type="button"
                    onClick={() => setMode('camera')}
                    className="w-full inline-flex items-center justify-center gap-2 px-4 py-3 rounded-xl bg-amber-500/15 border border-amber-500/40 text-amber-300 text-xs font-bold hover:bg-amber-500/25 min-h-[48px]"
                  >
                    <Plus className="w-4 h-4" />
                    <span>{t('addCameraPage')}</span>
                  </button>
                  <button
                    type="button"
                    onClick={() => galleryInputRef.current?.click()}
                    className="w-full inline-flex items-center justify-center gap-2 px-4 py-3 rounded-xl bg-slate-900 border border-slate-700 text-slate-200 text-xs font-semibold hover:border-slate-600 min-h-[48px]"
                  >
                    <ImagePlus className="w-4 h-4 text-slate-400" />
                    <span>{t('addGalleryPage')}</span>
                  </button>
                </div>
              </div>
            </div>
          </div>

          <footer className="px-4 sm:px-6 py-4 bg-slate-950 border-t border-slate-800 flex flex-col sm:flex-row items-center justify-between gap-3 shrink-0">
            <div className="flex items-center gap-2 w-full sm:w-auto">
              <Button
                type="button"
                variant="secondary"
                onClick={() => setMode('camera')}
                className="flex-1 sm:flex-none min-h-[48px] gap-2"
              >
                <Camera className="w-4 h-4" />
                <span>{t('addCameraPage')}</span>
              </Button>
            </div>

            <Button
              type="button"
              disabled={pages.length === 0}
              onClick={() => {
                stopCameraStream()
                onComplete(pages)
              }}
              className="w-full sm:w-auto min-h-[48px] gap-2 px-6"
            >
              <Sparkles className="w-4 h-4" />
              <span>{t('importPagesBtn', { count: pages.length })}</span>
            </Button>
          </footer>
        </div>
      )}
    </div>
  )
}
