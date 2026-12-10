/**
 * Catálogo de Obras Starter de Dominio Público en MusicXML 3.1 válido
 * (compatible con OpenSheetMusicDisplay) para onboarding de 0 fricción en MaestroSync.
 */

export type StarterScoreCategory = 'classical' | 'worship' | 'jazz'

export interface StarterScoreSystem {
  pageNumber: number
  systemOrder: number
  measureStart: number
  measureCount: number
  bboxX: number
  bboxY: number
  bboxW: number
  bboxH: number
  instrument: string
  instrumentCode: string
}

export interface StarterScore {
  slug: string
  title: string
  titleEn: string
  composer: string
  catalogReference: string
  keySignature: string
  timeSignature: string
  defaultTempoBpm: number
  totalMeasures: number
  category: StarterScoreCategory
  ensembleEs: string
  ensembleEn: string
  descriptionEs: string
  descriptionEn: string
  instruments: string[]
  instrumentCodes: string[]
  musicXml: string
  systems: StarterScoreSystem[]
}

// ---------------------------------------------------------------------------
// Compact MusicXML 3.1 Partwise Builder (divisions = 4 -> quarter = 4)
// ---------------------------------------------------------------------------

interface PartSpec {
  id: string
  name: string
  instrumentCode: string
  clef: 'treble' | 'alto' | 'bass'
  /**
   * Each measure is a space-separated list of tokens:
   * - Single note:  "F#5:4", "Bb3:8", "D4:6", "R:16" (rest)
   * - Chord:        "D4+F#4+A4:8" (simultaneous notes sharing duration)
   * Durations (divisions=4): 16=whole, 12=dotted-half, 8=half, 6=dotted-quarter, 4=quarter, 3=dotted-eighth, 2=eighth, 1=16th
   */
  measures: string[]
}

interface ScoreBuildConfig {
  title: string
  composer: string
  fifths: number
  mode?: 'major' | 'minor'
  beats: number
  beatType: number
  tempoBpm: number
  parts: PartSpec[]
}

function escapeXml(str: string): string {
  return (str || '')
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
    .replace(/'/g, '&apos;')
}

function durationToTypeAndDot(dur: number): { type: string; dot: boolean } {
  switch (dur) {
    case 16:
      return { type: 'whole', dot: false }
    case 12:
      return { type: 'half', dot: true }
    case 8:
      return { type: 'half', dot: false }
    case 6:
      return { type: 'quarter', dot: true }
    case 4:
      return { type: 'quarter', dot: false }
    case 3:
      return { type: 'eighth', dot: true }
    case 2:
      return { type: 'eighth', dot: false }
    case 1:
      return { type: '16th', dot: false }
    default:
      return { type: 'quarter', dot: false }
  }
}

function parsePitch(pitchStr: string): { step: string; alter: number; octave: number } {
  const m = pitchStr.trim().match(/^([A-G])([#b]?)(-?\d)$/)
  if (!m) {
    return { step: 'C', alter: 0, octave: 4 }
  }
  const step = m[1]
  const alter = m[2] === '#' ? 1 : m[2] === 'b' ? -1 : 0
  const octave = parseInt(m[3], 10)
  return { step, alter, octave }
}

function renderTokenToXml(token: string): { xml: string; duration: number } {
  const [pitchPart, durStr] = token.split(':')
  const duration = Math.max(1, parseInt(durStr || '4', 10) || 4)
  const { type, dot } = durationToTypeAndDot(duration)

  if (!pitchPart || pitchPart.toUpperCase() === 'R') {
    let xml = '      <note>\n'
    xml += '        <rest/>\n'
    xml += `        <duration>${duration}</duration>\n`
    xml += '        <voice>1</voice>\n'
    xml += `        <type>${type}</type>\n`
    if (dot) xml += '        <dot/>\n'
    xml += '      </note>\n'
    return { xml, duration }
  }

  const pitches = pitchPart.split('+')
  let xml = ''
  pitches.forEach((pStr, idx) => {
    const { step, alter, octave } = parsePitch(pStr)
    xml += '      <note>\n'
    if (idx > 0) xml += '        <chord/>\n'
    xml += '        <pitch>\n'
    xml += `          <step>${step}</step>\n`
    if (alter !== 0) xml += `          <alter>${alter}</alter>\n`
    xml += `          <octave>${octave}</octave>\n`
    xml += '        </pitch>\n'
    xml += `        <duration>${duration}</duration>\n`
    xml += '        <voice>1</voice>\n'
    xml += `        <type>${type}</type>\n`
    if (dot) xml += '        <dot/>\n'
    xml += '      </note>\n'
  })

  return { xml, duration }
}

function buildStarterMusicXml(cfg: ScoreBuildConfig): string {
  const divisions = 4
  const expectedMeasureDur = Math.round(divisions * cfg.beats * (4 / cfg.beatType))
  const mode = cfg.mode ?? 'major'

  let xml = '<?xml version="1.0" encoding="UTF-8"?>\n'
  xml +=
    '<!DOCTYPE score-partwise PUBLIC "-//Recordare//DTD MusicXML 3.1 Partwise//EN" "http://www.musicxml.org/dtds/partwise.dtd">\n'
  xml += '<score-partwise version="3.1">\n'
  xml += '  <work>\n'
  xml += `    <work-title>${escapeXml(cfg.title)}</work-title>\n`
  xml += '  </work>\n'
  xml += '  <identification>\n'
  xml += `    <creator type="composer">${escapeXml(cfg.composer)}</creator>\n`
  xml += '  </identification>\n'
  xml += '  <part-list>\n'

  for (const part of cfg.parts) {
    xml += `    <score-part id="${part.id}">\n`
    xml += `      <part-name>${escapeXml(part.name)}</part-name>\n`
    xml += `      <score-instrument id="${part.id}-I1">\n`
    xml += `        <instrument-name>${escapeXml(part.name)}</instrument-name>\n`
    xml += '      </score-instrument>\n'
    xml += '    </score-part>\n'
  }
  xml += '  </part-list>\n'

  cfg.parts.forEach((part, pIdx) => {
    const clefSign = part.clef === 'bass' ? 'F' : part.clef === 'alto' ? 'C' : 'G'
    const clefLine = part.clef === 'bass' ? 4 : part.clef === 'alto' ? 3 : 2

    xml += `  <part id="${part.id}">\n`

    part.measures.forEach((mStr, mIdx) => {
      const mNum = mIdx + 1
      xml += `    <measure number="${mNum}">\n`

      if (mNum === 1) {
        xml += '      <attributes>\n'
        xml += `        <divisions>${divisions}</divisions>\n`
        xml += '        <key>\n'
        xml += `          <fifths>${cfg.fifths}</fifths>\n`
        xml += `          <mode>${mode}</mode>\n`
        xml += '        </key>\n'
        xml += '        <time>\n'
        xml += `          <beats>${cfg.beats}</beats>\n`
        xml += `          <beat-type>${cfg.beatType}</beat-type>\n`
        xml += '        </time>\n'
        xml += '        <clef>\n'
        xml += `          <sign>${clefSign}</sign>\n`
        xml += `          <line>${clefLine}</line>\n`
        xml += '        </clef>\n'
        xml += '      </attributes>\n'

        if (pIdx === 0) {
          xml += '      <direction placement="above">\n'
          xml += '        <direction-type>\n'
          xml += '          <metronome>\n'
          xml += '            <beat-unit>quarter</beat-unit>\n'
          xml += `            <per-minute>${cfg.tempoBpm}</per-minute>\n`
          xml += '          </metronome>\n'
          xml += '        </direction-type>\n'
          xml += `        <sound tempo="${cfg.tempoBpm}"/>\n`
          xml += '      </direction>\n'
        }
      } else if (mNum % 4 === 1) {
        xml += '      <print new-system="yes"/>\n'
      }

      const tokens = mStr.trim().split(/\s+/).filter(Boolean)
      let totalDur = 0
      for (const tok of tokens) {
        const rendered = renderTokenToXml(tok)
        xml += rendered.xml
        totalDur += rendered.duration
      }

      // Safety pad if any measure is short
      if (totalDur < expectedMeasureDur) {
        const rem = expectedMeasureDur - totalDur
        const padded = renderTokenToXml(`R:${rem}`)
        xml += padded.xml
      }

      if (mNum === part.measures.length) {
        xml += '      <barline location="right">\n'
        xml += '        <bar-style>light-heavy</bar-style>\n'
        xml += '      </barline>\n'
      }

      xml += '    </measure>\n'
    })

    xml += '  </part>\n'
  })

  xml += '</score-partwise>\n'
  return xml
}

function buildNormalizedSystems(
  totalMeasures: number,
  parts: Array<{ name: string; instrumentCode: string }>,
  measuresPerSystem = 4
): StarterScoreSystem[] {
  const systems: StarterScoreSystem[] = []
  const totalSystems = Math.max(1, Math.ceil(totalMeasures / measuresPerSystem))
  const instCount = Math.max(1, parts.length)
  const topMargin = 0.08
  const usableHeight = 0.86
  const slotHeight = usableHeight / totalSystems
  const systemHeight = slotHeight * 0.9

  for (let s = 0; s < totalSystems; s++) {
    const measureStart = s * measuresPerSystem + 1
    const measureCount = Math.min(measuresPerSystem, totalMeasures - measureStart + 1)
    if (measureCount <= 0) break

    const sysTop = topMargin + s * slotHeight
    const staffSlot = systemHeight / instCount

    parts.forEach((part, pIdx) => {
      const bboxY = Number((sysTop + pIdx * staffSlot).toFixed(4))
      const bboxH = Number(Math.max(0.032, staffSlot * 0.84).toFixed(4))
      systems.push({
        pageNumber: 1,
        systemOrder: s + 1,
        measureStart,
        measureCount,
        bboxX: 0.04,
        bboxY,
        bboxW: 0.92,
        bboxH,
        instrument: part.name,
        instrumentCode: part.instrumentCode,
      })
    })
  }

  return systems
}

// ---------------------------------------------------------------------------
// 5 Public Domain Starter Works
// ---------------------------------------------------------------------------

// 1) Canon in D — Johann Pachelbel (String Quartet, 4/4, 72 BPM, 12 measures)
const CANON_PARTS: PartSpec[] = [
  {
    id: 'P1',
    name: 'Violín I',
    instrumentCode: 'violin_1',
    clef: 'treble',
    measures: [
      'F#5:8 E5:8',
      'D5:8 C#5:8',
      'B4:8 A4:8',
      'B4:8 C#5:8',
      'D5:4 F#5:4 A5:4 G5:4',
      'F#5:4 D5:4 F#5:4 E5:4',
      'D5:4 B4:4 D5:4 A5:4',
      'G5:4 B5:4 A5:4 G5:4',
      'F#5:2 D5:2 E5:2 F#5:2 E5:2 C#5:2 D5:2 E5:2',
      'D5:2 B4:2 C#5:2 D5:2 C#5:2 A4:2 B4:2 C#5:2',
      'B4:4 D5:4 F#5:4 D5:4',
      'G5:4 F#5:4 E5:4 D5:4',
    ],
  },
  {
    id: 'P2',
    name: 'Violín II',
    instrumentCode: 'violin_2',
    clef: 'treble',
    measures: [
      'R:16',
      'R:16',
      'F#5:8 E5:8',
      'D5:8 C#5:8',
      'B4:8 A4:8',
      'B4:8 C#5:8',
      'D5:4 F#5:4 A5:4 G5:4',
      'F#5:4 D5:4 F#5:4 E5:4',
      'D5:4 B4:4 D5:4 A5:4',
      'G5:4 B5:4 A5:4 G5:4',
      'F#5:8 E5:8',
      'D5:8 C#5:4 D5:4',
    ],
  },
  {
    id: 'P3',
    name: 'Viola',
    instrumentCode: 'viola',
    clef: 'alto',
    measures: [
      'A4:8 A4:8',
      'F#4:8 F#4:8',
      'G4:8 F#4:8',
      'G4:8 E4:8',
      'F#4:4 A4:4 A4:4 E4:4',
      'D4:4 F#4:4 F#4:4 C#4:4',
      'D4:4 G4:4 F#4:4 A4:4',
      'B4:4 G4:4 A4:4 E4:4',
      'A4:8 A4:8',
      'F#4:8 F#4:8',
      'G4:8 F#4:8',
      'G4:4 A4:4 A4:8',
    ],
  },
  {
    id: 'P4',
    name: 'Violonchelo',
    instrumentCode: 'cello',
    clef: 'bass',
    measures: [
      'D3:8 A2:8',
      'B2:8 F#2:8',
      'G2:8 D2:8',
      'G2:8 A2:8',
      'D3:8 A2:8',
      'B2:8 F#2:8',
      'G2:8 D2:8',
      'G2:8 A2:8',
      'D3:8 A2:8',
      'B2:8 F#2:8',
      'G2:8 D2:8',
      'G2:4 A2:4 D3:8',
    ],
  },
]

// 2) Eine kleine Nachtmusik K. 525 — W. A. Mozart (String Quartet, 4/4, 128 BPM, 12 measures)
const MOZART_PARTS: PartSpec[] = [
  {
    id: 'P1',
    name: 'Violín I',
    instrumentCode: 'violin_1',
    clef: 'treble',
    measures: [
      'G4:4 R:2 D4:2 G4:4 R:2 D4:2',
      'G4:2 D4:2 G4:2 B4:2 D5:4 R:4',
      'C5:4 R:2 A4:2 C5:4 R:2 A4:2',
      'C5:2 A4:2 F#4:2 A4:2 D4:4 R:4',
      'G4:4 G4:2 G4:2 B4:4 A4:4',
      'G4:4 F#4:4 G4:4 R:4',
      'B4:4 B4:2 B4:2 D5:4 C5:4',
      'B4:4 A4:4 B4:4 R:4',
      'D5:4 C5:2 B4:2 A4:4 G4:4',
      'F#4:4 A4:4 D5:4 C5:4',
      'B4:4 G4:4 A4:4 F#4:4',
      'G4:4 B4:4 G4:8',
    ],
  },
  {
    id: 'P2',
    name: 'Violín II',
    instrumentCode: 'violin_2',
    clef: 'treble',
    measures: [
      'G4:4 R:2 D4:2 G4:4 R:2 D4:2',
      'G4:2 D4:2 G4:2 B4:2 B4:4 R:4',
      'A4:4 R:2 F#4:2 A4:4 R:2 F#4:2',
      'A4:2 F#4:2 D4:2 F#4:2 D4:4 R:4',
      'D4:4 D4:4 G4:4 F#4:4',
      'D4:4 D4:4 D4:4 R:4',
      'G4:4 G4:4 B4:4 A4:4',
      'G4:4 F#4:4 G4:4 R:4',
      'B4:4 A4:4 F#4:4 E4:4',
      'D4:4 F#4:4 A4:4 A4:4',
      'G4:4 D4:4 F#4:4 D4:4',
      'D4:4 G4:4 D4:8',
    ],
  },
  {
    id: 'P3',
    name: 'Viola',
    instrumentCode: 'viola',
    clef: 'alto',
    measures: [
      'G3:4 R:2 D3:2 G3:4 R:2 D3:2',
      'G3:2 D3:2 G3:2 B3:2 G3:4 R:4',
      'F#3:4 R:2 D3:2 F#3:4 R:2 D3:2',
      'F#3:2 D3:2 D3:2 F#3:2 D3:4 R:4',
      'B3:4 B3:4 D4:4 C4:4',
      'B3:4 A3:4 B3:4 R:4',
      'D4:4 D4:4 G4:4 F#4:4',
      'D4:4 D4:4 D4:4 R:4',
      'G3:4 A3:4 D4:4 B3:4',
      'A3:4 D4:4 F#3:4 A3:4',
      'G3:4 B3:4 C4:4 A3:4',
      'B3:4 D4:4 B3:8',
    ],
  },
  {
    id: 'P4',
    name: 'Violonchelo',
    instrumentCode: 'cello',
    clef: 'bass',
    measures: [
      'G2:4 R:2 D2:2 G2:4 R:2 D2:2',
      'G2:2 D2:2 G2:2 B2:2 G2:4 R:4',
      'D3:4 R:2 D2:2 D3:4 R:2 D2:2',
      'D3:2 A2:2 F#2:2 A2:2 D2:4 R:4',
      'G2:4 G2:4 G2:4 D3:4',
      'G2:4 D2:4 G2:4 R:4',
      'G2:4 G2:4 G2:4 D3:4',
      'G2:4 D2:4 G2:4 R:4',
      'G2:4 A2:4 B2:4 C3:4',
      'D3:4 C3:4 B2:4 A2:4',
      'G2:4 B2:4 C3:4 D3:4',
      'G2:4 D2:4 G2:8',
    ],
  },
]

// 3) Ode to Joy — Symphony No. 9 — L. van Beethoven (Flute, Violin I, Cello, Piano, 4/4, 112 BPM, 16 measures)
const ODE_TO_JOY_PARTS: PartSpec[] = [
  {
    id: 'P1',
    name: 'Flauta',
    instrumentCode: 'flute',
    clef: 'treble',
    measures: [
      'F#5:4 F#5:4 G5:4 A5:4',
      'A5:4 G5:4 F#5:4 E5:4',
      'D5:4 D5:4 E5:4 F#5:4',
      'F#5:6 E5:2 E5:8',
      'F#5:4 F#5:4 G5:4 A5:4',
      'A5:4 G5:4 F#5:4 E5:4',
      'D5:4 D5:4 E5:4 F#5:4',
      'E5:6 D5:2 D5:8',
      'E5:4 E5:4 F#5:4 D5:4',
      'E5:4 F#5:2 G5:2 F#5:4 D5:4',
      'E5:4 F#5:2 G5:2 F#5:4 E5:4',
      'D5:4 E5:4 A4:8',
      'F#5:4 F#5:4 G5:4 A5:4',
      'A5:4 G5:4 F#5:4 E5:4',
      'D5:4 D5:4 E5:4 F#5:4',
      'E5:6 D5:2 D5:8',
    ],
  },
  {
    id: 'P2',
    name: 'Violín I',
    instrumentCode: 'violin_1',
    clef: 'treble',
    measures: [
      'F#4:4 F#4:4 G4:4 A4:4',
      'A4:4 G4:4 F#4:4 E4:4',
      'D4:4 D4:4 E4:4 F#4:4',
      'F#4:6 E4:2 E4:8',
      'F#4:4 F#4:4 G4:4 A4:4',
      'A4:4 G4:4 F#4:4 E4:4',
      'D4:4 D4:4 E4:4 F#4:4',
      'E4:6 D4:2 D4:8',
      'E4:4 E4:4 F#4:4 D4:4',
      'E4:4 F#4:2 G4:2 F#4:4 D4:4',
      'E4:4 F#4:2 G4:2 F#4:4 E4:4',
      'D4:4 E4:4 A3:8',
      'F#4:4 F#4:4 G4:4 A4:4',
      'A4:4 G4:4 F#4:4 E4:4',
      'D4:4 D4:4 E4:4 F#4:4',
      'E4:6 D4:2 D4:8',
    ],
  },
  {
    id: 'P3',
    name: 'Violonchelo',
    instrumentCode: 'cello',
    clef: 'bass',
    measures: [
      'D3:8 D3:8',
      'A2:8 A2:8',
      'B2:8 F#2:8',
      'G2:8 A2:8',
      'D3:8 D3:8',
      'A2:8 A2:8',
      'G2:8 A2:8',
      'D3:16',
      'A2:8 D3:8',
      'A2:8 D3:8',
      'A2:8 B2:8',
      'G2:8 A2:8',
      'D3:8 D3:8',
      'A2:8 A2:8',
      'G2:8 A2:8',
      'D3:16',
    ],
  },
  {
    id: 'P4',
    name: 'Piano',
    instrumentCode: 'piano',
    clef: 'treble',
    measures: [
      'D4+F#4+A4:8 D4+F#4+A4:8',
      'C#4+E4+A4:8 C#4+E4+A4:8',
      'D4+F#4+B4:8 D4+F#4+A4:8',
      'D4+G4+B4:8 C#4+E4+A4:8',
      'D4+F#4+A4:8 D4+F#4+A4:8',
      'C#4+E4+A4:8 C#4+E4+A4:8',
      'D4+G4+B4:8 C#4+E4+A4:8',
      'D4+F#4+A4:16',
      'C#4+E4+A4:8 D4+F#4+A4:8',
      'C#4+E4+A4:8 D4+F#4+A4:8',
      'C#4+E4+A4:8 D4+F#4+B4:8',
      'D4+G4+B4:8 C#4+E4+A4:8',
      'D4+F#4+A4:8 D4+F#4+A4:8',
      'C#4+E4+A4:8 C#4+E4+A4:8',
      'D4+G4+B4:8 C#4+E4+A4:8',
      'D4+F#4+A4:16',
    ],
  },
]

// 4) Amazing Grace — Traditional / Worship (Soprano, Piano, Violin I, 3/4, 76 BPM, 16 measures)
const AMAZING_GRACE_PARTS: PartSpec[] = [
  {
    id: 'P1',
    name: 'Soprano',
    instrumentCode: 'soprano',
    clef: 'treble',
    measures: [
      'R:8 D4:4',
      'G4:8 B4:2 G4:2',
      'B4:8 A4:4',
      'G4:8 E4:4',
      'D4:8 D4:4',
      'G4:8 B4:2 G4:2',
      'B4:8 A4:4',
      'D5:12',
      'D5:8 B4:4',
      'D5:6 B4:2 G4:4',
      'D4:8 E4:4',
      'G4:6 E4:2 D4:4',
      'D4:8 D4:4',
      'G4:8 B4:2 G4:2',
      'B4:8 A4:4',
      'G4:12',
    ],
  },
  {
    id: 'P2',
    name: 'Piano',
    instrumentCode: 'piano',
    clef: 'treble',
    measures: [
      'R:12',
      'G3+B3+D4:12',
      'G3+B3+D4:8 F#3+A3+D4:4',
      'G3+B3+D4:8 G3+C4+E4:4',
      'G3+B3+D4:12',
      'G3+B3+D4:12',
      'G3+B3+D4:8 F#3+A3+D4:4',
      'F#3+A3+D4:12',
      'G3+B3+D4:12',
      'G3+B3+D4:12',
      'G3+C4+E4:12',
      'G3+B3+D4:12',
      'G3+B3+D4:12',
      'G3+C4+E4:8 G3+B3+D4:4',
      'G3+B3+D4:8 F#3+A3+D4:4',
      'G3+B3+D4:12',
    ],
  },
  {
    id: 'P3',
    name: 'Violín I',
    instrumentCode: 'violin_1',
    clef: 'treble',
    measures: [
      'R:12',
      'B4:8 D5:4',
      'D5:8 C5:4',
      'B4:8 G4:4',
      'F#4:8 A4:4',
      'B4:8 D5:4',
      'D5:8 C5:4',
      'A4:12',
      'B4:8 D5:4',
      'G5:8 D5:4',
      'E5:8 C5:4',
      'B4:8 G4:4',
      'A4:8 F#4:4',
      'G4:8 B4:4',
      'D5:8 C5:4',
      'B4:12',
    ],
  },
]

// 5) Standard Blues in Bb — Jazz / Band Ensemble (Trumpet, Clarinet, Piano, Contrabass, 4/4, 116 BPM, 12 measures)
const JAZZ_BLUES_PARTS: PartSpec[] = [
  {
    id: 'P1',
    name: 'Trompeta',
    instrumentCode: 'trumpet',
    clef: 'treble',
    measures: [
      'Bb4:4 D5:4 F5:4 Ab5:4',
      'G5:6 F5:2 Eb5:4 R:4',
      'D5:4 F5:4 Ab5:4 G5:4',
      'F5:4 Db5:4 Bb4:8',
      'Eb5:4 G5:4 Bb5:4 Ab5:4',
      'G5:4 E5:4 Eb5:8',
      'D5:4 F5:4 G5:4 F5:4',
      'E5:4 G5:4 B4:4 D5:4',
      'C5:4 Eb5:4 G5:4 Bb5:4',
      'A5:4 F5:4 Eb5:4 C5:4',
      'D5:4 F5:4 G5:4 E5:4',
      'C5:4 Eb5:4 F5:4 Bb4:4',
    ],
  },
  {
    id: 'P2',
    name: 'Clarinete',
    instrumentCode: 'clarinet',
    clef: 'treble',
    measures: [
      'D4:8 Ab4:8',
      'G4:8 Db4:8',
      'D4:8 Ab4:8',
      'Ab4:4 F4:4 D4:8',
      'G4:8 Db5:8',
      'G4:4 Bb4:4 Db5:8',
      'F4:8 Ab4:8',
      'F4:8 B4:8',
      'Eb4:8 Bb4:8',
      'A4:8 Eb4:8',
      'D4:8 F4:8',
      'Eb4:8 A4:8',
    ],
  },
  {
    id: 'P3',
    name: 'Piano',
    instrumentCode: 'piano',
    clef: 'treble',
    measures: [
      'D4+F4+Ab4:6 R:2 D4+F4+Ab4:8',
      'Db4+G4+Bb4:6 R:2 Db4+G4+Bb4:8',
      'D4+F4+Ab4:6 R:2 D4+F4+Ab4:8',
      'D4+F4+Ab4:8 D4+F4+Ab4:8',
      'Db4+G4+Bb4:6 R:2 Db4+G4+Bb4:8',
      'Db4+G4+Bb4:8 Db4+G4+Bb4:8',
      'D4+F4+Ab4:6 R:2 D4+F4+Ab4:8',
      'F4+B4+D5:8 F4+B4+D5:8',
      'Eb4+G4+Bb4:6 R:2 Eb4+G4+Bb4:8',
      'Eb4+A4+C5:6 R:2 Eb4+A4+C5:8',
      'D4+F4+Ab4:8 F4+B4+D5:8',
      'Eb4+G4+Bb4:8 Eb4+A4+C5:8',
    ],
  },
  {
    id: 'P4',
    name: 'Contrabajo',
    instrumentCode: 'contrabass',
    clef: 'bass',
    measures: [
      'Bb2:4 D3:4 F3:4 Ab3:4',
      'Eb3:4 G3:4 Bb3:4 Db3:4',
      'Bb2:4 D3:4 F3:4 G3:4',
      'Bb2:4 C3:4 D3:4 D3:4',
      'Eb3:4 G3:4 Bb3:4 G3:4',
      'Eb3:4 F3:4 G3:4 E3:4',
      'Bb2:4 D3:4 F3:4 A2:4',
      'G2:4 B2:4 D3:4 F3:4',
      'C3:4 Eb3:4 G3:4 Bb2:4',
      'F2:4 A2:4 C3:4 Eb3:4',
      'Bb2:4 D3:4 G2:4 B2:4',
      'C3:4 Eb3:4 F2:4 A2:4',
    ],
  },
]

export const STARTER_SCORES: StarterScore[] = [
  {
    slug: 'canon-in-d',
    title: 'Canon en Re',
    titleEn: 'Canon in D',
    composer: 'Johann Pachelbel',
    catalogReference: 'PWC 37',
    keySignature: 'D major',
    timeSignature: '4/4',
    defaultTempoBpm: 72,
    totalMeasures: 12,
    category: 'classical',
    ensembleEs: 'Cuarteto de Cuerdas',
    ensembleEn: 'String Quartet',
    descriptionEs: 'El célebre canon barroco con bajo ostinato y entradas imitativas listas para ensayo sincronizado.',
    descriptionEn: 'The famous Baroque canon with ostinato bass and imitative entries ready for synced rehearsal.',
    instruments: CANON_PARTS.map((p) => p.name),
    instrumentCodes: CANON_PARTS.map((p) => p.instrumentCode),
    musicXml: buildStarterMusicXml({
      title: 'Canon en Re',
      composer: 'Johann Pachelbel',
      fifths: 2,
      mode: 'major',
      beats: 4,
      beatType: 4,
      tempoBpm: 72,
      parts: CANON_PARTS,
    }),
    systems: buildNormalizedSystems(
      12,
      CANON_PARTS.map((p) => ({ name: p.name, instrumentCode: p.instrumentCode })),
      4
    ),
  },
  {
    slug: 'eine-kleine-nachtmusik',
    title: 'Pequeña Serenata Nocturna K. 525',
    titleEn: 'Eine kleine Nachtmusik K. 525',
    composer: 'W. A. Mozart',
    catalogReference: 'K. 525',
    keySignature: 'G major',
    timeSignature: '4/4',
    defaultTempoBpm: 128,
    totalMeasures: 12,
    category: 'classical',
    ensembleEs: 'Cuarteto de Cuerdas',
    ensembleEn: 'String Quartet',
    descriptionEs: 'Allegro inicial en Sol mayor con unísonos enérgicos y fraseo clásico ideal para probar tempo vivo.',
    descriptionEn: 'Opening Allegro in G major with lively unisons and Classical phrasing to test brisk tempo sync.',
    instruments: MOZART_PARTS.map((p) => p.name),
    instrumentCodes: MOZART_PARTS.map((p) => p.instrumentCode),
    musicXml: buildStarterMusicXml({
      title: 'Pequeña Serenata Nocturna K. 525',
      composer: 'W. A. Mozart',
      fifths: 1,
      mode: 'major',
      beats: 4,
      beatType: 4,
      tempoBpm: 128,
      parts: MOZART_PARTS,
    }),
    systems: buildNormalizedSystems(
      12,
      MOZART_PARTS.map((p) => ({ name: p.name, instrumentCode: p.instrumentCode })),
      4
    ),
  },
  {
    slug: 'ode-to-joy',
    title: 'Oda a la Alegría — Sinfonía No. 9',
    titleEn: 'Ode to Joy — Symphony No. 9',
    composer: 'L. van Beethoven',
    catalogReference: 'Op. 125',
    keySignature: 'D major',
    timeSignature: '4/4',
    defaultTempoBpm: 112,
    totalMeasures: 16,
    category: 'classical',
    ensembleEs: 'Ensamble Mixto (Flauta, Violín I, Violonchelo, Piano)',
    ensembleEn: 'Mixed Ensemble (Flute, Violin I, Cello, Piano)',
    descriptionEs: 'Tema completo de 16 compases en Re mayor con arreglo para ensamble mixto de cámara.',
    descriptionEn: 'Complete 16-bar theme in D major arranged for a mixed chamber ensemble.',
    instruments: ODE_TO_JOY_PARTS.map((p) => p.name),
    instrumentCodes: ODE_TO_JOY_PARTS.map((p) => p.instrumentCode),
    musicXml: buildStarterMusicXml({
      title: 'Oda a la Alegría — Sinfonía No. 9',
      composer: 'L. van Beethoven',
      fifths: 2,
      mode: 'major',
      beats: 4,
      beatType: 4,
      tempoBpm: 112,
      parts: ODE_TO_JOY_PARTS,
    }),
    systems: buildNormalizedSystems(
      16,
      ODE_TO_JOY_PARTS.map((p) => ({ name: p.name, instrumentCode: p.instrumentCode })),
      4
    ),
  },
  {
    slug: 'amazing-grace',
    title: 'Amazing Grace',
    titleEn: 'Amazing Grace',
    composer: 'Tradicional / Worship',
    catalogReference: 'Hymn (G)',
    keySignature: 'G major',
    timeSignature: '3/4',
    defaultTempoBpm: 76,
    totalMeasures: 16,
    category: 'worship',
    ensembleEs: 'Voz Soprano, Piano y Violín I',
    ensembleEn: 'Soprano Voice, Piano & Violin I',
    descriptionEs: 'Himno tradicional en 3/4 con melodía vocal, acompañamiento de piano y obbligato de violín.',
    descriptionEn: 'Traditional hymn in 3/4 with vocal melody, piano accompaniment, and violin obbligato.',
    instruments: AMAZING_GRACE_PARTS.map((p) => p.name),
    instrumentCodes: AMAZING_GRACE_PARTS.map((p) => p.instrumentCode),
    musicXml: buildStarterMusicXml({
      title: 'Amazing Grace',
      composer: 'Tradicional / Worship',
      fifths: 1,
      mode: 'major',
      beats: 3,
      beatType: 4,
      tempoBpm: 76,
      parts: AMAZING_GRACE_PARTS,
    }),
    systems: buildNormalizedSystems(
      16,
      AMAZING_GRACE_PARTS.map((p) => ({ name: p.name, instrumentCode: p.instrumentCode })),
      4
    ),
  },
  {
    slug: 'bb-jazz-blues',
    title: 'Estándar Blues en Si♭',
    titleEn: 'Bb Jazz Blues Standard',
    composer: 'Ensamble Jazz / Banda',
    catalogReference: 'Blues Bb',
    keySignature: 'Bb major',
    timeSignature: '4/4',
    defaultTempoBpm: 116,
    totalMeasures: 12,
    category: 'jazz',
    ensembleEs: 'Trompeta, Clarinete, Piano y Contrabajo',
    ensembleEn: 'Trumpet, Clarinet, Piano & Double Bass',
    descriptionEs: 'Rueda clásica de 12 compases de jazz blues en Si♭ con línea walking bass y comping de piano.',
    descriptionEn: 'Classic 12-bar Bb jazz blues chorus with walking bassline and piano comping.',
    instruments: JAZZ_BLUES_PARTS.map((p) => p.name),
    instrumentCodes: JAZZ_BLUES_PARTS.map((p) => p.instrumentCode),
    musicXml: buildStarterMusicXml({
      title: 'Estándar Blues en Si♭',
      composer: 'Ensamble Jazz / Banda',
      fifths: -2,
      mode: 'major',
      beats: 4,
      beatType: 4,
      tempoBpm: 116,
      parts: JAZZ_BLUES_PARTS,
    }),
    systems: buildNormalizedSystems(
      12,
      JAZZ_BLUES_PARTS.map((p) => ({ name: p.name, instrumentCode: p.instrumentCode })),
      4
    ),
  },
]

export function getStarterScoreBySlug(slug: string): StarterScore | undefined {
  return STARTER_SCORES.find((s) => s.slug === slug)
}
