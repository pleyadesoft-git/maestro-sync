'use client'

import React, { useId, useMemo, useRef, useState } from 'react'
import type { RehearsalMark } from '@music-flow/stores'
import { Bookmark, Plus, Sparkles, X, AlertCircle, Check } from 'lucide-react'

export interface RehearsalMarksBarProps {
  marks: RehearsalMark[]
  currentMeasure: number
  totalMeasures: number | null
  isDirector: boolean
  locale: string
  onJumpToMeasure: (measure: number) => void
  onUpdateMarks: (nextMarks: RehearsalMark[]) => void
}

const PRESET_LABELS_ES = ['Intro', 'A', 'B', 'Coro', 'Puente', 'Coda']
const PRESET_LABELS_EN = ['Intro', 'A', 'B', 'Chorus', 'Bridge', 'Coda']

function generateAutoLetters(totalMeasures: number | null): RehearsalMark[] {
  const effectiveTotal = Math.max(8, totalMeasures ?? 32)
  const marks: RehearsalMark[] = []
  const alphabet = 'ABCDEFGHIJKLMNOPQRSTUVWXYZ'
  let letterIdx = 0

  for (let measure = 1; measure <= effectiveTotal && letterIdx < alphabet.length; measure += 8) {
    const letter = alphabet[letterIdx]
    marks.push({
      id: `auto-${letter}-${measure}`,
      label: letter,
      measure,
    })
    letterIdx += 1
  }

  return marks
}

export default function RehearsalMarksBar({
  marks,
  currentMeasure,
  totalMeasures,
  isDirector,
  locale,
  onJumpToMeasure,
  onUpdateMarks,
}: RehearsalMarksBarProps) {
  const isEn = locale === 'en'
  const labelInputId = useId()
  const measureInputId = useId()
  const labelErrorId = useId()
  const measureErrorId = useId()

  const labelInputRef = useRef<HTMLInputElement | null>(null)
  const measureInputRef = useRef<HTMLInputElement | null>(null)

  const [isEditorOpen, setIsEditorOpen] = useState(false)
  const [labelValue, setLabelValue] = useState('')
  const [measureValue, setMeasureValue] = useState(String(currentMeasure))
  const [labelError, setLabelError] = useState<string | null>(null)
  const [measureError, setMeasureError] = useState<string | null>(null)

  const sortedMarks = useMemo(
    () =>
      [...marks].sort((a, b) => {
        if (a.measure !== b.measure) return a.measure - b.measure
        return a.label.localeCompare(b.label)
      }),
    [marks]
  )

  // Sección activa según el compás actual (último marcador <= currentMeasure)
  const activeMarkId = useMemo(() => {
    let activeId: string | null = null
    for (const mark of sortedMarks) {
      if (mark.measure <= currentMeasure) {
        activeId = mark.id
      } else {
        break
      }
    }
    return activeId
  }, [sortedMarks, currentMeasure])

  // Si es ejecutante y no hay marcadores aún, ocultar barra para maximizar espacio de partitura
  if (!isDirector && sortedMarks.length === 0) {
    return null
  }

  const maxAllowedMeasure = totalMeasures && totalMeasures > 0 ? totalMeasures : 9999
  const presets = isEn ? PRESET_LABELS_EN : PRESET_LABELS_ES

  const openEditor = () => {
    setMeasureValue(String(Math.max(1, currentMeasure)))
    setLabelValue('')
    setLabelError(null)
    setMeasureError(null)
    setIsEditorOpen(true)
  }

  const closeEditor = () => {
    setIsEditorOpen(false)
    setLabelError(null)
    setMeasureError(null)
  }

  const validateLabel = (raw: string): string | null => {
    const trimmed = raw.trim()
    if (!trimmed) {
      return isEn ? 'Enter a section label (e.g. A, Intro, Chorus).' : 'Ingresa un nombre de marcador (ej. A, Intro, Coro).'
    }
    if (trimmed.length > 24) {
      return isEn ? 'Label cannot exceed 24 characters.' : 'La etiqueta no puede superar 24 caracteres.'
    }
    return null
  }

  const validateMeasure = (raw: string): string | null => {
    const trimmed = raw.trim()
    if (!trimmed) {
      return isEn ? 'Enter a measure number.' : 'Ingresa un número de compás.'
    }
    const parsed = Number(trimmed)
    if (!Number.isInteger(parsed) || parsed < 1) {
      return isEn ? 'Measure must be a whole number ≥ 1.' : 'El compás debe ser un entero ≥ 1.'
    }
    if (totalMeasures && parsed > totalMeasures) {
      return isEn
        ? `Measure cannot exceed total (${totalMeasures}).`
        : `El compás no puede superar el total (${totalMeasures}).`
    }
    if (parsed > maxAllowedMeasure) {
      return isEn
        ? `Maximum allowed measure is ${maxAllowedMeasure}.`
        : `El compás máximo permitido es ${maxAllowedMeasure}.`
    }
    return null
  }

  const handleSubmit = (e: React.FormEvent<HTMLFormElement>) => {
    e.preventDefault()

    const nextLabelError = validateLabel(labelValue)
    const nextMeasureError = validateMeasure(measureValue)

    setLabelError(nextLabelError)
    setMeasureError(nextMeasureError)

    if (nextLabelError) {
      labelInputRef.current?.focus()
      return
    }
    if (nextMeasureError) {
      measureInputRef.current?.focus()
      return
    }

    const cleanLabel = labelValue.trim()
    const parsedMeasure = parseInt(measureValue.trim(), 10)

    // Reemplaza si ya existe un marcador en ese compás, o agrega uno nuevo
    const filtered = sortedMarks.filter((m) => m.measure !== parsedMeasure)
    const newMark: RehearsalMark = {
      id: `mark-${Date.now()}-${Math.random().toString(36).slice(2, 6)}`,
      label: cleanLabel,
      measure: parsedMeasure,
    }

    onUpdateMarks([...filtered, newMark])
    setLabelValue('')
    setLabelError(null)
    setMeasureError(null)
    setIsEditorOpen(false)
  }

  const handleRemoveMark = (id: string) => {
    onUpdateMarks(sortedMarks.filter((m) => m.id !== id))
  }

  const handleAutoGenerate = () => {
    onUpdateMarks(generateAutoLetters(totalMeasures))
  }

  const activeMark = sortedMarks.find((m) => m.id === activeMarkId) ?? null

  return (
    <section
      aria-label={isEn ? 'Rehearsal marks' : 'Marcadores de ensayo'}
      className="shrink-0 border-b border-slate-800/90 bg-slate-900/75 backdrop-blur-sm px-3 sm:px-6 py-1.5 z-10"
    >
      <div className="flex items-center gap-2 overflow-x-auto no-scrollbar">
        {/* Etiqueta fija de sección */}
        <div className="flex items-center gap-1.5 shrink-0 text-[11px] font-semibold uppercase tracking-wider text-slate-400 pr-1">
          <Bookmark className="w-3.5 h-3.5 text-amber-400 shrink-0" aria-hidden="true" />
          <span className="hidden sm:inline">{isEn ? 'Marks' : 'Marcadores'}</span>
          {activeMark && !isDirector && (
            <span className="px-2 py-0.5 rounded-md bg-amber-500/20 text-amber-300 border border-amber-500/40 font-mono text-[11px] normal-case">
              {isEn ? 'Section' : 'Sección'}: {activeMark.label}
            </span>
          )}
        </div>

        {/* Lista de chips de marcadores */}
        <div className="flex items-center gap-1.5 min-w-0 flex-1 overflow-x-auto py-0.5">
          {sortedMarks.length === 0 ? (
            <span className="text-xs text-slate-500 whitespace-nowrap">
              {isEn
                ? 'No rehearsal marks yet — use Auto A–D or add a mark.'
                : 'Sin marcadores — usa Auto A–D o agrega un marcador.'}
            </span>
          ) : (
            sortedMarks.map((mark) => {
              const isActive = mark.id === activeMarkId
              if (!isDirector) {
                return (
                  <span
                    key={mark.id}
                    aria-current={isActive ? 'location' : undefined}
                    className={`shrink-0 inline-flex items-center gap-1.5 px-2.5 h-8 rounded-lg border text-xs transition-colors ${
                      isActive
                        ? 'bg-amber-500 text-slate-950 border-amber-400 font-bold shadow-sm shadow-amber-500/30'
                        : 'bg-slate-950/70 text-slate-300 border-slate-800'
                    }`}
                  >
                    <span>{mark.label}</span>
                    <span
                      className={`font-mono text-[10px] ${
                        isActive ? 'text-slate-900/80' : 'text-slate-500'
                      }`}
                    >
                      {isEn ? `m.${mark.measure}` : `c.${mark.measure}`}
                    </span>
                  </span>
                )
              }

              return (
                <div
                  key={mark.id}
                  className={`shrink-0 inline-flex items-center rounded-lg border transition-colors ${
                    isActive
                      ? 'bg-amber-500 text-slate-950 border-amber-400 shadow-sm shadow-amber-500/30'
                      : 'bg-slate-950 text-slate-200 border-slate-700 hover:border-amber-500/50'
                  }`}
                >
                  <button
                    type="button"
                    onClick={() => onJumpToMeasure(mark.measure)}
                    title={
                      isEn
                        ? `Jump to ${mark.label} (measure ${mark.measure})`
                        : `Saltar a ${mark.label} (compás ${mark.measure})`
                    }
                    className="h-9 pl-2.5 pr-1.5 flex items-center gap-1.5 text-xs font-semibold cursor-pointer touch-manipulation"
                  >
                    <span>{mark.label}</span>
                    <span
                      className={`font-mono text-[10px] ${
                        isActive ? 'text-slate-900/80 font-bold' : 'text-slate-400'
                      }`}
                    >
                      {isEn ? `m.${mark.measure}` : `c.${mark.measure}`}
                    </span>
                  </button>
                  <button
                    type="button"
                    onClick={() => handleRemoveMark(mark.id)}
                    aria-label={
                      isEn ? `Delete mark ${mark.label}` : `Eliminar marcador ${mark.label}`
                    }
                    title={isEn ? 'Remove mark' : 'Eliminar marcador'}
                    className={`h-9 w-7 flex items-center justify-center rounded-r-lg transition-colors cursor-pointer ${
                      isActive
                        ? 'text-slate-900/70 hover:text-slate-950 hover:bg-amber-400'
                        : 'text-slate-500 hover:text-rose-400 hover:bg-slate-800/80'
                    }`}
                  >
                    <X className="w-3.5 h-3.5" aria-hidden="true" />
                  </button>
                </div>
              )
            })
          )}
        </div>

        {/* Controles rápidos del Director */}
        {isDirector && (
          <div className="flex items-center gap-1.5 shrink-0">
            <button
              type="button"
              onClick={handleAutoGenerate}
              title={
                isEn
                  ? 'Generate letter marks every 8 measures'
                  : 'Generar marcadores de letras cada 8 compases'
              }
              className="h-9 px-2.5 rounded-lg bg-slate-800 hover:bg-slate-700 border border-slate-700 text-xs font-semibold text-amber-300 flex items-center gap-1.5 transition-colors cursor-pointer whitespace-nowrap touch-manipulation"
            >
              <Sparkles className="w-3.5 h-3.5 text-amber-400 shrink-0" aria-hidden="true" />
              <span>Auto A–D</span>
            </button>

            <button
              type="button"
              onClick={() => (isEditorOpen ? closeEditor() : openEditor())}
              aria-expanded={isEditorOpen}
              className={`h-9 px-2.5 rounded-lg border text-xs font-semibold flex items-center gap-1 transition-colors cursor-pointer whitespace-nowrap touch-manipulation ${
                isEditorOpen
                  ? 'bg-amber-500 text-slate-950 border-amber-400'
                  : 'bg-slate-800 hover:bg-slate-700 text-slate-200 border-slate-700'
              }`}
            >
              <Plus className="w-3.5 h-3.5 shrink-0" aria-hidden="true" />
              <span className="hidden sm:inline">{isEn ? 'Mark' : 'Marcador'}</span>
            </button>
          </div>
        )}
      </div>

      {/* Editor inline del Director con <form noValidate> y validación CSS moderna */}
      {isDirector && isEditorOpen && (
        <form
          noValidate
          onSubmit={handleSubmit}
          className="mt-2 pt-2 border-t border-slate-800 flex flex-col gap-2"
        >
          {/* Atajos de etiquetas comunes */}
          <div className="flex items-center gap-1.5 flex-wrap">
            <span className="text-[10px] uppercase tracking-wider font-semibold text-slate-500 mr-1">
              {isEn ? 'Presets:' : 'Rápidos:'}
            </span>
            {presets.map((preset) => (
              <button
                key={preset}
                type="button"
                onClick={() => {
                  setLabelValue(preset)
                  if (labelError) setLabelError(null)
                }}
                className="px-2 py-1 rounded-md bg-slate-950 hover:bg-slate-800 border border-slate-800 hover:border-amber-500/40 text-[11px] font-semibold text-slate-300 transition-colors cursor-pointer"
              >
                {preset}
              </button>
            ))}
          </div>

          <div className="flex flex-wrap items-start gap-2">
            {/* Campo de Etiqueta */}
            <div className="flex-1 min-w-[150px] space-y-1">
              <label
                htmlFor={labelInputId}
                className={`block text-[10px] font-semibold uppercase tracking-wider ${
                  labelError ? 'text-rose-400' : 'text-slate-400'
                }`}
              >
                {isEn ? 'Section label' : 'Etiqueta'}
              </label>
              <input
                ref={labelInputRef}
                id={labelInputId}
                type="text"
                required
                minLength={1}
                maxLength={24}
                value={labelValue}
                placeholder={isEn ? 'e.g. Intro, A, Chorus' : 'ej. Intro, A, Coro'}
                aria-invalid={labelError ? 'true' : 'false'}
                aria-describedby={labelError ? labelErrorId : undefined}
                onInvalid={(e) => e.preventDefault()}
                onChange={(e) => {
                  setLabelValue(e.target.value)
                  if (labelError) setLabelError(validateLabel(e.target.value))
                }}
                onBlur={(e) => {
                  if (e.target.value.length > 0) {
                    setLabelError(validateLabel(e.target.value))
                  }
                }}
                className={`w-full h-11 px-3 rounded-xl bg-slate-950 border text-sm text-slate-100 placeholder-slate-600 focus:outline-none focus:ring-1 transition-colors [&:user-invalid]:border-rose-500 [&:user-invalid]:bg-rose-950/20 ${
                  labelError
                    ? 'border-rose-500 bg-rose-950/20 focus:border-rose-500 focus:ring-rose-500/40'
                    : 'border-slate-700 focus:border-amber-500 focus:ring-amber-500/40'
                }`}
              />
              {labelError && (
                <p
                  id={labelErrorId}
                  role="alert"
                  className="flex items-center gap-1 text-[11px] font-medium text-rose-400"
                >
                  <AlertCircle className="w-3.5 h-3.5 shrink-0" aria-hidden="true" />
                  <span>{labelError}</span>
                </p>
              )}
            </div>

            {/* Campo de Compás */}
            <div className="w-32 sm:w-36 space-y-1">
              <label
                htmlFor={measureInputId}
                className={`block text-[10px] font-semibold uppercase tracking-wider ${
                  measureError ? 'text-rose-400' : 'text-slate-400'
                }`}
              >
                {isEn ? 'Measure' : 'Compás'}
                {totalMeasures ? ` (1–${totalMeasures})` : ''}
              </label>
              <input
                ref={measureInputRef}
                id={measureInputId}
                type="number"
                inputMode="numeric"
                required
                min={1}
                max={maxAllowedMeasure}
                step={1}
                value={measureValue}
                aria-invalid={measureError ? 'true' : 'false'}
                aria-describedby={measureError ? measureErrorId : undefined}
                onInvalid={(e) => e.preventDefault()}
                onChange={(e) => {
                  setMeasureValue(e.target.value)
                  if (measureError) setMeasureError(validateMeasure(e.target.value))
                }}
                onBlur={(e) => {
                  setMeasureError(validateMeasure(e.target.value))
                }}
                className={`w-full h-11 px-3 rounded-xl bg-slate-950 border font-mono text-sm text-slate-100 placeholder-slate-600 focus:outline-none focus:ring-1 transition-colors [&:user-invalid]:border-rose-500 [&:user-invalid]:bg-rose-950/20 ${
                  measureError
                    ? 'border-rose-500 bg-rose-950/20 focus:border-rose-500 focus:ring-rose-500/40'
                    : 'border-slate-700 focus:border-amber-500 focus:ring-amber-500/40'
                }`}
              />
              {measureError && (
                <p
                  id={measureErrorId}
                  role="alert"
                  className="flex items-center gap-1 text-[11px] font-medium text-rose-400"
                >
                  <AlertCircle className="w-3.5 h-3.5 shrink-0" aria-hidden="true" />
                  <span>{measureError}</span>
                </p>
              )}
            </div>

            {/* Botones de acción */}
            <div className="flex items-center gap-2 pt-4">
              <button
                type="submit"
                className="h-11 px-4 rounded-xl bg-amber-500 hover:bg-amber-400 text-slate-950 font-bold text-xs flex items-center gap-1.5 shadow-md shadow-amber-500/20 transition-colors cursor-pointer touch-manipulation"
              >
                <Check className="w-4 h-4" aria-hidden="true" />
                <span>{isEn ? 'Save' : 'Agregar'}</span>
              </button>
              <button
                type="button"
                onClick={closeEditor}
                className="h-11 px-3 rounded-xl bg-slate-800 hover:bg-slate-700 text-slate-300 font-semibold text-xs border border-slate-700 transition-colors cursor-pointer touch-manipulation"
              >
                {isEn ? 'Cancel' : 'Cancelar'}
              </button>
            </div>
          </div>
        </form>
      )}
    </section>
  )
}
