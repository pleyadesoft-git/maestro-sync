export type MusicalMode = 'major' | 'minor'

export interface ParsedMusicalKey {
  pitchClass: number // 0 = C, 1 = C#/Db, ..., 11 = B
  mode: MusicalMode
}

export interface TransposedKeyDisplay {
  originalLabel: string
  originalShort: string
  transposedLabel: string
  transposedShort: string
}

// Prefer standard enharmonic spellings for Major and Minor keys
const MAJOR_NAMES_EN = ['C', 'D♭', 'D', 'E♭', 'E', 'F', 'F♯', 'G', 'A♭', 'A', 'B♭', 'B']
const MINOR_NAMES_EN = ['C', 'C♯', 'D', 'E♭', 'E', 'F', 'F♯', 'G', 'G♯', 'A', 'B♭', 'B']

const MAJOR_NAMES_ES = ['Do', 'Re♭', 'Re', 'Mi♭', 'Mi', 'Fa', 'Fa♯', 'Sol', 'La♭', 'La', 'Si♭', 'Si']
const MINOR_NAMES_ES = ['Do', 'Do♯', 'Re', 'Mi♭', 'Mi', 'Fa', 'Fa♯', 'Sol', 'Sol♯', 'La', 'Si♭', 'Si']

const LETTER_TO_PC: Record<string, number> = {
  c: 0,
  d: 2,
  e: 4,
  f: 5,
  g: 7,
  a: 9,
  b: 11,
  do: 0,
  re: 2,
  mi: 4,
  fa: 5,
  sol: 7,
  la: 9,
  si: 11,
}

const FIFTHS_TO_MAJOR_EN: Record<number, string> = {
  [-7]: 'Cb major',
  [-6]: 'Gb major',
  [-5]: 'Db major',
  [-4]: 'Ab major',
  [-3]: 'Eb major',
  [-2]: 'Bb major',
  [-1]: 'F major',
  0: 'C major',
  1: 'G major',
  2: 'D major',
  3: 'A major',
  4: 'E major',
  5: 'B major',
  6: 'F# major',
  7: 'C# major',
}

const FIFTHS_TO_MINOR_EN: Record<number, string> = {
  [-7]: 'Ab minor',
  [-6]: 'Eb minor',
  [-5]: 'Bb minor',
  [-4]: 'F minor',
  [-3]: 'C minor',
  [-2]: 'G minor',
  [-1]: 'D minor',
  0: 'A minor',
  1: 'E minor',
  2: 'B minor',
  3: 'F# minor',
  4: 'C# minor',
  5: 'G# minor',
  6: 'D# minor',
  7: 'A# minor',
}

/**
 * Converts MusicXML/OSMD fifths (-7..+7) and mode to a canonical key string (e.g. "C minor").
 */
export function fifthsToKeySignature(
  fifths: number,
  mode: MusicalMode = 'major'
): string | undefined {
  if (!Number.isInteger(fifths) || fifths < -7 || fifths > 7) return undefined
  return mode === 'minor' ? FIFTHS_TO_MINOR_EN[fifths] : FIFTHS_TO_MAJOR_EN[fifths]
}

/**
 * Parses English or Spanish key signature strings (e.g. "C minor", "Do menor", "Bb major", "Si♭ mayor", "F#m").
 */
export function parseMusicalKey(raw: string | null | undefined): ParsedMusicalKey | null {
  if (!raw) return null
  const normalized = raw
    .trim()
    .normalize('NFD')
    .replace(/[\u0300-\u036f]/g, '')
    .replace(/♯/g, '#')
    .replace(/♭/g, 'b')
    .replace(/\s+/g, ' ')
    .toLowerCase()

  if (!normalized) return null

  // Match solfege (sol, do, re, mi, fa, la, si) or letter (a-g), optional accidental, optional mode
  const match = /^(sol|do|re|mi|fa|la|si|[a-g])\s*(#|b|sostenido|bemol|sharp|flat)?\s*(.*)$/i.exec(
    normalized
  )
  if (!match) return null

  const rootStr = match[1].toLowerCase()
  const accStr = (match[2] || '').toLowerCase()
  const restStr = (match[3] || '').trim().toLowerCase()

  const basePc = LETTER_TO_PC[rootStr]
  if (basePc === undefined) return null

  let delta = 0
  if (accStr === '#' || accStr === 'sostenido' || accStr === 'sharp') delta = 1
  else if (accStr === 'b' || accStr === 'bemol' || accStr === 'flat') delta = -1

  const pitchClass = (basePc + delta + 12) % 12

  const isMinor =
    restStr === 'm' ||
    restStr === 'min' ||
    restStr.startsWith('minor') ||
    restStr.startsWith('menor') ||
    /\b(minor|menor|min)\b/.test(restStr)

  return {
    pitchClass,
    mode: isMinor ? 'minor' : 'major',
  }
}

export function formatMusicalKey(
  pitchClass: number,
  mode: MusicalMode,
  locale: 'es' | 'en'
): { label: string; short: string } {
  const pc = ((pitchClass % 12) + 12) % 12
  if (locale === 'en') {
    const note = mode === 'minor' ? MINOR_NAMES_EN[pc] : MAJOR_NAMES_EN[pc]
    return {
      label: `${note} ${mode === 'minor' ? 'minor' : 'major'}`,
      short: mode === 'minor' ? `${note}m` : note,
    }
  }
  const note = mode === 'minor' ? MINOR_NAMES_ES[pc] : MAJOR_NAMES_ES[pc]
  return {
    label: `${note} ${mode === 'minor' ? 'menor' : 'mayor'}`,
    short: mode === 'minor' ? `${note}m` : note,
  }
}

export function getTransposedKeyDisplay(
  rawOriginalKey: string | null | undefined,
  semitones: number,
  locale: 'es' | 'en'
): TransposedKeyDisplay | null {
  const parsed = parseMusicalKey(rawOriginalKey)
  if (!parsed) return null

  const orig = formatMusicalKey(parsed.pitchClass, parsed.mode, locale)
  const next = formatMusicalKey(parsed.pitchClass + semitones, parsed.mode, locale)

  return {
    originalLabel: orig.label,
    originalShort: orig.short,
    transposedLabel: next.label,
    transposedShort: next.short,
  }
}
