'use client'

import React, { useMemo } from 'react'
import QRCode from 'qrcode'
import { cn } from './utils'

export interface QrCodeProps {
  /** Texto o URL a codificar en el código QR */
  value: string
  /** Tamaño en píxeles del SVG (por defecto 200) */
  size?: number
  /** Clase CSS adicional para el contenedor SVG */
  className?: string
  /** Color de los módulos oscuros (por defecto #020617 para máximo contraste) */
  fgColor?: string
  /** Color del fondo / quiet zone (por defecto #ffffff para escaneo confiable en cámara) */
  bgColor?: string
  /** Etiqueta accesible para lectores de pantalla */
  label?: string
}

/**
 * Componente QR SVG puro y síncrono (100% offline, sin llamadas externas ni flicker).
 * Optimizado para escaneo instantáneo en escenarios con baja iluminación.
 */
export function QrCode({
  value,
  size = 200,
  className,
  fgColor = '#020617',
  bgColor = '#ffffff',
  label,
}: QrCodeProps) {
  const qrData = useMemo(() => {
    if (!value) return null
    try {
      const qr = QRCode.create(value, { errorCorrectionLevel: 'M' })
      const count = qr.modules.size
      const cells: Array<{ x: number; y: number }> = []
      for (let row = 0; row < count; row++) {
        for (let col = 0; col < count; col++) {
          if (qr.modules.get(row, col)) {
            cells.push({ x: col, y: row })
          }
        }
      }
      return { count, cells }
    } catch {
      return null
    }
  }, [value])

  if (!qrData) {
    return (
      <div
        style={{ width: size, height: size }}
        className={cn(
          'rounded-xl bg-slate-900 border border-slate-800 flex items-center justify-center text-xs text-slate-500',
          className
        )}
      >
        QR
      </div>
    )
  }

  const margin = 3
  const viewBoxSize = qrData.count + margin * 2

  return (
    <svg
      role="img"
      aria-label={label || `QR Code: ${value}`}
      width={size}
      height={size}
      viewBox={`0 0 ${viewBoxSize} ${viewBoxSize}`}
      shapeRendering="crispEdges"
      className={cn('rounded-xl block select-none', className)}
    >
      <rect width={viewBoxSize} height={viewBoxSize} fill={bgColor} />
      <g transform={`translate(${margin}, ${margin})`} fill={fgColor}>
        {qrData.cells.map((cell) => (
          <rect
            key={`${cell.x}-${cell.y}`}
            x={cell.x}
            y={cell.y}
            width={1}
            height={1}
          />
        ))}
      </g>
    </svg>
  )
}
