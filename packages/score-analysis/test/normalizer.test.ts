import { describe, it } from 'node:test'
import assert from 'node:assert/strict'
import { normalizeAndValidateMusicXml } from '../musicxmlNormalizer.ts'
import { parseMusicXml } from '../musicxml.ts'

describe('MusicXML Normalizer & Validator (OSMD-Safe)', () => {
  it('renumbers merged multi-page OMR measures sequentially and fills empty measures with full rests', () => {
    const rawHomrXml = `\`\`\`xml
    <score-partwise version="3.1">
      <part-list>
        <score-part id="P1"><part-name>Piano</part-name></score-part>
      </part-list>
      <part id="P1">
        <measure number="1">
          <attributes>
            <divisions>4</divisions>
            <key><fifths>1</fifths></key>
            <time><beats>3</beats><beat-type>4</beat-type></time>
            <staves>2</staves>
            <clef number="1"><sign>G</sign><line>2</line></clef>
            <clef number="2"><sign>F</sign><line>4</line></clef>
          </attributes>
          <note><pitch><step>G</step><octave>4</octave></pitch><duration>12</duration><voice>1</voice><staff>1</staff></note>
        </measure>
        <measure number="2"/>
        <measure number="1">
          <barline location="right"><bar-style>light-heavy</bar-style></barline>
        </measure>
      </part>
    </score-partwise>
    \`\`\``

    const res = normalizeAndValidateMusicXml(rawHomrXml, {
      title: 'Vals en Sol',
      composer: 'J. S. Bach',
      tempoBpm: 96,
    })

    assert.equal(res.isValid, true)
    assert.equal(res.measuresCount, 3)
    assert.equal(res.partsCount, 1)
    assert.equal(res.detectedFifths, 1)
    assert.equal(res.timeSignature, '3/4')
    assert.ok(res.fixesApplied.includes('renumbered_measures_sequentially'))
    assert.ok(res.fixesApplied.includes('filled_2_empty_measures'))
    assert.ok(res.fixesApplied.includes('injected_tempo_sound'))
    assert.ok(res.musicXml.startsWith('<?xml version="1.0" encoding="UTF-8"?>'))
    assert.ok(res.musicXml.includes('<measure number="1">'))
    assert.ok(res.musicXml.includes('<measure number="2">'))
    assert.ok(res.musicXml.includes('<measure number="3">'))
    // Grand staff (2 staves) in 3/4 with divisions=4 => duration = 12 per staff
    assert.ok(res.musicXml.includes('<rest measure="yes"/><duration>12</duration><voice>1</voice><staff>1</staff>'))
    assert.ok(res.musicXml.includes('<rest measure="yes"/><duration>12</duration><voice>2</voice><staff>2</staff>'))

    // Verify parseMusicXml reads the normalized XML accurately
    const parsed = parseMusicXml(res.musicXml)
    assert.equal(parsed.title, 'Vals en Sol')
    assert.equal(parsed.composer, 'J. S. Bach')
    assert.equal(parsed.totalMeasures, 3)
    assert.equal(parsed.tempoBpm, 96)
    assert.equal(parsed.timeSignature, '3/4')
  })

  it('preserves pickup measure (number="0") and renumbers subsequent measures starting at 1', () => {
    const xml = `<?xml version="1.0" encoding="UTF-8"?>
    <score-partwise version="4.0">
      <part-list>
        <score-part id="P1"><part-name>Violin I</part-name></score-part>
      </part-list>
      <part id="P1">
        <measure implicit="yes" number="0">
          <attributes><divisions>2</divisions><time><beats>4</beats><beat-type>4</beat-type></time><clef><sign>G</sign><line>2</line></clef></attributes>
          <note><pitch><step>E</step><octave>5</octave></pitch><duration>2</duration><voice>1</voice></note>
        </measure>
        <measure width="200" number="1">
          <note><pitch><step>F</step><octave>5</octave></pitch><duration>8</duration><voice>1</voice></note>
        </measure>
        <measure width="200" number="99"/>
      </part>
    </score-partwise>`

    const res = normalizeAndValidateMusicXml(xml)
    assert.equal(res.isValid, true)
    assert.equal(res.hasPickupMeasure, true)
    assert.equal(res.measuresCount, 3)
    assert.ok(res.musicXml.includes('number="0"'))
    assert.ok(res.musicXml.includes('number="1"'))
    assert.ok(res.musicXml.includes('number="2"'))
    assert.ok(!res.musicXml.includes('number="99"'))
  })

  it('repairs missing attributes in measure 1, missing part-list entries, and equalizes unequal part measure counts', () => {
    const brokenXml = `<score-partwise version="3.1">
      <part id="P1">
        <measure number="1"><note><pitch><step>C</step><octave>4</octave></pitch><duration>16</duration><voice>1</voice></note></measure>
        <measure number="2"><note><pitch><step>D</step><octave>4</octave></pitch><duration>16</duration><voice>1</voice></note></measure>
        <measure number="3"><note><pitch><step>E</step><octave>4</octave></pitch><duration>16</duration><voice>1</voice></note></measure>
      </part>
      <part id="P2">
        <measure number="1"><note><pitch><step>C</step><octave>3</octave></pitch><duration>16</duration><voice>1</voice></note></measure>
      </part>
    </score-partwise>`

    const res = normalizeAndValidateMusicXml(brokenXml, {
      timeSignature: '4/4',
      instruments: ['Violin I', 'Cello'],
    })

    assert.equal(res.isValid, true)
    assert.equal(res.partsCount, 2)
    assert.equal(res.measuresCount, 3)
    assert.ok(res.fixesApplied.includes('added_missing_measure1_attributes'))
    assert.ok(res.fixesApplied.includes('equalized_part_measure_counts'))
    assert.ok(res.fixesApplied.includes('repaired_part_list'))
    assert.ok(res.musicXml.includes('<score-part id="P1"><part-name>Violin I</part-name></score-part>'))
    assert.ok(res.musicXml.includes('<score-part id="P2"><part-name>Cello</part-name></score-part>'))
    // Both parts should now have 3 measures
    const p2Match = res.musicXml.match(/<part[^>]*id="P2"[^>]*>([\s\S]*?)<\/part>/)
    assert.ok(p2Match)
    assert.equal((p2Match[1].match(/<measure\b/g) || []).length, 3)
  })

  it('preserves <part-list>, <measure-numbering>, and hyphenated MusicXML tags without corrupting XML', () => {
    const validXml = `<?xml version="1.0" encoding="UTF-8"?>
    <score-partwise version="4.0">
      <part-list>
        <score-part id="P1">
          <part-name>Piano</part-name>
        </score-part>
      </part-list>
      <part id="P1">
        <measure number="1">
          <print><measure-numbering>system</measure-numbering></print>
          <attributes>
            <divisions>4</divisions>
            <key><fifths>3</fifths></key>
            <time><beats>3</beats><beat-type>4</beat-type></time>
            <staves>2</staves>
            <clef number="1"><sign>G</sign><line>2</line></clef>
            <clef number="2"><sign>F</sign><line>4</line></clef>
          </attributes>
          <note><pitch><step>A</step><octave>4</octave></pitch><duration>4</duration><voice>1</voice><staff>1</staff></note>
          <backup><duration>4</duration></backup>
          <note><pitch><step>A</step><octave>2</octave></pitch><duration>4</duration><voice>2</voice><staff>2</staff></note>
        </measure>
      </part>
    </score-partwise>`

    const res = normalizeAndValidateMusicXml(validXml, { title: 'Hijo de la Luna', composer: 'José Mario Cano' })
    assert.equal(res.isValid, true)
    assert.equal(res.partsCount, 1)
    assert.equal(res.measuresCount, 1)
    assert.ok(res.musicXml.includes('<part-list>'))
    assert.ok(res.musicXml.includes('</part-list>'))
    assert.ok(res.musicXml.includes('<part id="P1">'))
    assert.ok(!res.musicXml.includes('<part-list id='))
    assert.ok(res.musicXml.includes('<measure-numbering>system</measure-numbering>'))
  })

  it('rejects empty or non-MusicXML input cleanly', () => {
    const res1 = normalizeAndValidateMusicXml('')
    assert.equal(res1.isValid, false)
    assert.equal(res1.measuresCount, 0)

    const res2 = normalizeAndValidateMusicXml('<html><body>Not a score</body></html>')
    assert.equal(res2.isValid, false)
    assert.equal(res2.measuresCount, 0)
  })
})
