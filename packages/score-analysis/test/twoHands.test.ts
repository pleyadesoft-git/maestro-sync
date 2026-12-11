import { describe, it } from 'node:test'
import assert from 'node:assert/strict'
import { analyzeScore, parseMusicXml, detectMetadataFromText } from '../index.ts'

describe('Two-Hand & Grand Staff Instrument Detection', () => {
  it('detects visual brace connecting 2 staves in a pixel buffer and unifies them into 1 two-hand Piano part', () => {
    const width = 400
    const height = 300
    const gray = new Uint8Array(width * height)
    gray.fill(255)

    // Draw Staff 1 (Treble): 5 lines at y = 40, 48, 56, 64, 72 (spacing = 8px)
    for (const y of [40, 48, 56, 64, 72]) {
      for (let x = 24; x < 380; x++) gray[y * width + x] = 0
    }

    // Draw Staff 2 (Bass): 5 lines at y = 112, 120, 128, 136, 144 (gap = 40px = 5x spacing)
    for (const y of [112, 120, 128, 136, 144]) {
      for (let x = 24; x < 380; x++) gray[y * width + x] = 0
    }

    // Draw curly brace / system barline on left margin (x = 18..20) spanning y = 40..144
    for (let y = 40; y <= 144; y++) {
      gray[y * width + 18] = 0
      gray[y * width + 19] = 0
    }

    const result = analyzeScore({
      fileType: 'image',
      pagesBuffers: [{ width, height, data: gray, isRgba: false }],
      pageWidth: width,
      pageHeight: height,
      pageCount: 1,
    })

    assert.equal(result.parts.length, 1)
    assert.equal(result.parts[0].name, 'Piano')
    assert.equal(result.parts[0].instrumentCode, 'piano')
    assert.equal(result.parts[0].isTwoHands, true)
    assert.equal(result.parts[0].staffCount, 2)
    assert.equal(result.parts[0].twoHandsReason, 'brace')

    // Verify both staves were merged into a single unified Grand Staff bounding box covering Treble + Bass
    const sys = result.pages[0].systems[0]
    assert.equal(sys.hasGrandStaffBrace, true)
    assert.equal(sys.staves.length, 1)
    assert.equal(sys.staves[0].partName, 'Piano')
    assert.ok(sys.staves[0].bboxH > 0.3, 'Unified Grand Staff bbox should cover both staves')
  })

  it('infers Arpa (Harp) as two-hand instrument when title mentions Arpa on a braced 2-staff score', () => {
    const width = 400
    const height = 300
    const gray = new Uint8Array(width * height)
    gray.fill(255)
    for (const y of [60, 68, 76, 84, 92, 132, 140, 148, 156, 164]) {
      for (let x = 24; x < 380; x++) gray[y * width + x] = 0
    }
    for (let y = 60; y <= 164; y++) gray[y * width + 18] = 0

    const result = analyzeScore({
      fileType: 'pdf',
      pagesBuffers: [{ width, height, data: gray, isRgba: false }],
      firstPageTextItems: [
        { str: 'Preludio para Arpa', x: 140, y: 20, fontSize: 24 },
      ],
      pageWidth: width,
      pageHeight: height,
      pageCount: 1,
    })

    assert.equal(result.parts.length, 1)
    assert.equal(result.parts[0].name, 'Arpa')
    assert.equal(result.parts[0].instrumentCode, 'harp')
    assert.equal(result.parts[0].isTwoHands, true)
    assert.equal(result.parts[0].staffCount, 2)
  })

  it('detects MusicXML <staves>2</staves> with generic part name as a unified Piano two-hand part', () => {
    const xml = `<?xml version="1.0" encoding="UTF-8"?>
    <score-partwise version="3.1">
      <work><work-title>Nocturne</work-title></work>
      <part-list>
        <score-part id="P1"><part-name>MusicXML Part</part-name></score-part>
      </part-list>
      <part id="P1">
        <measure number="1">
          <attributes>
            <divisions>4</divisions>
            <time><beats>4</beats><beat-type>4</beat-type></time>
            <staves>2</staves>
            <clef number="1"><sign>G</sign><line>2</line></clef>
            <clef number="2"><sign>F</sign><line>4</line></clef>
          </attributes>
        </measure>
      </part>
    </score-partwise>`

    const res = parseMusicXml(xml)
    assert.equal(res.parts.length, 1)
    assert.equal(res.parts[0].name, 'Piano')
    assert.equal(res.parts[0].instrumentCode, 'piano')
    assert.equal(res.parts[0].isTwoHands, true)
    assert.equal(res.parts[0].staffCount, 2)
    assert.equal(res.parts[0].twoHandsReason, 'grand_staff')
  })

  it('merges two MusicXML <score-part>s united by <group-symbol>brace</group-symbol> into one two-hand instrument', () => {
    const xml = `<?xml version="1.0" encoding="UTF-8"?>
    <score-partwise version="3.1">
      <work><work-title>Estudio para Guitarra</work-title></work>
      <part-list>
        <part-group number="1" type="start">
          <group-symbol>brace</group-symbol>
        </part-group>
        <score-part id="P1"><part-name>Right Hand</part-name></score-part>
        <score-part id="P2"><part-name>Left Hand</part-name></score-part>
        <part-group number="1" type="stop"/>
      </part-list>
      <part id="P1"><measure number="1"/></part>
      <part id="P2"><measure number="1"/></part>
    </score-partwise>`

    const res = parseMusicXml(xml)
    assert.equal(res.parts.length, 1)
    assert.equal(res.parts[0].name, 'Guitarra')
    assert.equal(res.parts[0].instrumentCode, 'guitar')
    assert.equal(res.parts[0].isTwoHands, true)
    assert.equal(res.parts[0].staffCount, 2)
    assert.equal(res.parts[0].twoHandsReason, 'brace')
  })

  it('detects two-hand text cues (m.d., m.i., Ped.) in PDF text metadata', () => {
    const meta = detectMetadataFromText(
      [
        { str: 'Estudio Op. 10', x: 300, y: 40, fontSize: 26 },
        { str: 'm.d.', x: 120, y: 300, fontSize: 10 },
        { str: 'Ped.', x: 140, y: 450, fontSize: 10 },
      ],
      1000,
      1400
    )
    assert.equal(meta.hasTwoHandsIndication, true)
  })
})
