'use client'

import React, { useEffect, useId, useMemo, useRef, useState, useSyncExternalStore } from 'react'
import { QrCode } from '@music-flow/ui'
import { Check, Copy, QrCode as QrCodeIcon, Users, X } from 'lucide-react'

const emptySubscribe = () => () => {}
const getClientOrigin = () => (typeof window !== 'undefined' ? window.location.origin : '')
const getServerOrigin = () => ''

export interface RoomInviteQrModalProps {
  open: boolean
  onClose: () => void
  roomCode: string
  locale: string
  connectedCount: number
  workTitle?: string
}

export default function RoomInviteQrModal({
  open,
  onClose,
  roomCode,
  locale,
  connectedCount,
  workTitle,
}: RoomInviteQrModalProps) {
  const isEn = locale === 'en'
  const titleId = useId()
  const dialogRef = useRef<HTMLDialogElement | null>(null)
  const copyTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null)
  const [copied, setCopied] = useState(false)
  const origin = useSyncExternalStore(emptySubscribe, getClientOrigin, getServerOrigin)

  const normalizedCode = roomCode.toUpperCase()
  const inviteUrl = useMemo(() => {
    const path = `/${locale}/session/${normalizedCode}`
    return origin ? `${origin}${path}` : path
  }, [origin, locale, normalizedCode])

  // Sincroniza apertura/cierre con la API nativa showModal() del <dialog>
  useEffect(() => {
    const dialog = dialogRef.current
    if (!dialog) return

    if (open) {
      if (!dialog.open) {
        dialog.showModal()
      }
    } else if (dialog.open) {
      dialog.close()
    }
  }, [open])

  // Fallback de light-dismiss para navegadores sin soporte de closedby="any" (p. ej. Safari)
  useEffect(() => {
    const dialog = dialogRef.current
    if (!dialog) return

    const supportsClosedBy =
      typeof HTMLDialogElement !== 'undefined' && 'closedBy' in HTMLDialogElement.prototype

    if (supportsClosedBy) return

    const handleBackdropClick = (event: MouseEvent) => {
      if (event.target !== dialog) return
      const rect = dialog.getBoundingClientRect()
      const isInside =
        rect.top <= event.clientY &&
        event.clientY <= rect.top + rect.height &&
        rect.left <= event.clientX &&
        event.clientX <= rect.left + rect.width

      if (!isInside) {
        dialog.close()
      }
    }

    dialog.addEventListener('click', handleBackdropClick)
    return () => dialog.removeEventListener('click', handleBackdropClick)
  }, [])

  useEffect(() => {
    return () => {
      if (copyTimerRef.current) clearTimeout(copyTimerRef.current)
    }
  }, [])

  const handleCopyLink = async () => {
    try {
      if (navigator.clipboard?.writeText) {
        await navigator.clipboard.writeText(inviteUrl)
      } else {
        const helper = document.createElement('textarea')
        helper.value = inviteUrl
        helper.setAttribute('readonly', '')
        helper.style.position = 'fixed'
        helper.style.opacity = '0'
        document.body.appendChild(helper)
        helper.select()
        document.execCommand('copy')
        document.body.removeChild(helper)
      }
      setCopied(true)
      if (copyTimerRef.current) clearTimeout(copyTimerRef.current)
      copyTimerRef.current = setTimeout(() => setCopied(false), 2500)
    } catch {
      /* si el portapapeles está bloqueado no romper la sala */
    }
  }

  return (
    <dialog
      ref={dialogRef}
      {...({ closedby: 'any' } as Record<string, string>)}
      aria-labelledby={titleId}
      onClose={onClose}
      className="m-auto w-[calc(100%-2rem)] max-w-md rounded-2xl border border-slate-700/80 bg-slate-900 p-0 text-slate-100 shadow-2xl shadow-black/70 backdrop:bg-slate-950/80 backdrop:backdrop-blur-sm"
    >
      <div className="flex flex-col">
        {/* Encabezado */}
        <div className="flex items-start justify-between gap-3 border-b border-slate-800 px-5 py-4">
          <div className="min-w-0">
            <h2
              id={titleId}
              className="flex items-center gap-2 text-lg font-bold tracking-tight text-slate-100"
            >
              <QrCodeIcon className="h-5 w-5 shrink-0 text-amber-400" aria-hidden="true" />
              <span>{isEn ? 'Invite Musicians' : 'Invitar a la Sala'}</span>
            </h2>
            {workTitle && (
              <p className="mt-0.5 truncate text-xs text-slate-400">{workTitle}</p>
            )}
          </div>
          <button
            type="button"
            onClick={() => dialogRef.current?.close()}
            aria-label={isEn ? 'Close invite modal' : 'Cerrar invitación'}
            className="flex h-12 w-12 shrink-0 items-center justify-center rounded-xl text-slate-400 transition-colors hover:bg-slate-800 hover:text-slate-100 cursor-pointer"
          >
            <X className="h-5 w-5" aria-hidden="true" />
          </button>
        </div>

        {/* Contenido QR + Código legible */}
        <div className="flex flex-col items-center gap-4 px-6 py-6 text-center">
          <p className="text-xs text-slate-400">
            {isEn
              ? 'Scan from any tablet or phone to join this synchronized room instantly.'
              : 'Escanea desde cualquier tablet o celular para entrar al instante a esta sala sincronizada.'}
          </p>

          <div className="rounded-2xl bg-white p-3 shadow-xl shadow-black/40 ring-2 ring-amber-400/30">
            <QrCode
              value={inviteUrl}
              size={220}
              label={
                isEn
                  ? `QR code to join room ${normalizedCode}`
                  : `Código QR para unirse a la sala ${normalizedCode}`
              }
            />
          </div>

          {/* Código grande legible para atril */}
          <div className="w-full rounded-xl border border-slate-800 bg-slate-950 px-4 py-3">
            <span className="block text-[10px] font-semibold uppercase tracking-widest text-slate-400">
              {isEn ? 'Room Code' : 'Código de Sala'}
            </span>
            <span className="mt-1 block font-mono text-3xl font-black tracking-[0.2em] text-amber-400 select-all">
              {normalizedCode}
            </span>
          </div>

          {/* Conteo de músicos conectados */}
          <div className="inline-flex items-center gap-2 rounded-full border border-slate-800 bg-slate-950/90 px-3.5 py-1.5 text-xs font-semibold text-slate-300">
            <span className="h-2 w-2 rounded-full bg-emerald-400 animate-pulse" aria-hidden="true" />
            <Users className="h-3.5 w-3.5 text-amber-400" aria-hidden="true" />
            <span>
              {isEn
                ? `${connectedCount} ${connectedCount === 1 ? 'musician' : 'musicians'} connected`
                : `${connectedCount} ${connectedCount === 1 ? 'músico conectado' : 'músicos conectados'}`}
            </span>
          </div>

          {/* Enlace y botón copiar táctil */}
          <div className="w-full space-y-2">
            <button
              type="button"
              onClick={handleCopyLink}
              className={`flex min-h-12 w-full items-center justify-center gap-2 rounded-xl px-4 text-sm font-bold transition-all cursor-pointer touch-manipulation ${
                copied
                  ? 'bg-emerald-500 text-slate-950 shadow-lg shadow-emerald-500/25'
                  : 'bg-amber-500 text-slate-950 shadow-lg shadow-amber-500/25 hover:bg-amber-400'
              }`}
            >
              {copied ? (
                <>
                  <Check className="h-4 w-4 shrink-0" aria-hidden="true" />
                  <span>{isEn ? 'Link copied!' : '¡Enlace copiado!'}</span>
                </>
              ) : (
                <>
                  <Copy className="h-4 w-4 shrink-0" aria-hidden="true" />
                  <span>{isEn ? 'Copy link' : 'Copiar enlace'}</span>
                </>
              )}
            </button>
            <p className="truncate font-mono text-[11px] text-slate-500 select-all">
              {inviteUrl}
            </p>
          </div>
        </div>
      </div>
    </dialog>
  )
}
