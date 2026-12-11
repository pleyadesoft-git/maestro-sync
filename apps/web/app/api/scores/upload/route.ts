import { NextRequest, NextResponse } from 'next/server'
import { createServiceRoleClient, transcribeScorePagesToMusicXml } from '@music-flow/supabase/server'
import { normalizeAndValidateMusicXml } from '@music-flow/score-analysis'

export const maxDuration = 300

const INSTRUMENT_LABEL_TO_CODE: Record<string, string> = {
  'Violín I': 'violin_1',
  'Violín II': 'violin_2',
  Viola: 'viola',
  Violonchelo: 'cello',
  Contrabajo: 'contrabass',
  Flauta: 'flute',
  Piccolo: 'piccolo',
  Oboe: 'oboe',
  'Corno Inglés': 'english_horn',
  Clarinete: 'clarinet',
  'Clarinete Bajo': 'bass_clarinet',
  Fagot: 'bassoon',
  Contrafagot: 'contrabassoon',
  'Saxofón Alto': 'alto_sax',
  'Saxofón Tenor': 'tenor_sax',
  'Saxofón Barítono': 'baritone_sax',
  Corno: 'horn',
  Trompeta: 'trumpet',
  Trombón: 'trombone',
  Tuba: 'tuba',
  Eufonio: 'euphonium',
  Timbales: 'timpani',
  Percusión: 'percussion',
  Batería: 'drum_set',
  Xilófono: 'xylophone',
  Marimba: 'marimba',
  Piano: 'piano',
  Arpa: 'harp',
  Guitarra: 'guitar',
  Bajo: 'electric_bass',
  Soprano: 'soprano',
  Contralto: 'alto',
  Tenor: 'tenor',
  BajoVoz: 'bass',
  Todos: 'piano',
}

function resolveInstrumentCode(name: string): string {
  if (!name) return 'violin_1'
  if (INSTRUMENT_LABEL_TO_CODE[name]) return INSTRUMENT_LABEL_TO_CODE[name]
  const lower = name.toLowerCase().trim()
  for (const [label, code] of Object.entries(INSTRUMENT_LABEL_TO_CODE)) {
    if (lower === label.toLowerCase() || lower === code.toLowerCase()) {
      return code
    }
  }
  if (lower.includes('violin 1') || lower.includes('violín 1') || lower.includes('vln 1') || lower.includes('vln. 1') || lower.includes('violín i') || lower.includes('violin i')) return 'violin_1'
  if (lower.includes('violin 2') || lower.includes('violín 2') || lower.includes('vln 2') || lower.includes('vln. 2') || lower.includes('violín ii') || lower.includes('violin ii')) return 'violin_2'
  if (lower.includes('viola') || lower.includes('vla')) return 'viola'
  if (lower.includes('cello') || lower.includes('violonchelo') || lower.includes('violoncello') || lower.includes('vcl')) return 'cello'
  if (lower.includes('contrabajo') || lower.includes('contrabass') || lower.includes('double bass') || lower.includes('cb')) return 'contrabass'
  if (lower.includes('flauta') || lower.includes('flute') || lower.includes('fl')) return 'flute'
  if (lower.includes('oboe') || lower.includes('ob')) return 'oboe'
  if (lower.includes('clarinete') || lower.includes('clarinet') || lower.includes('cl')) return 'clarinet'
  if (lower.includes('fagot') || lower.includes('bassoon') || lower.includes('fg')) return 'bassoon'
  if (lower.includes('trompeta') || lower.includes('trumpet') || lower.includes('tpt')) return 'trumpet'
  if (lower.includes('corno') || lower.includes('horn') || lower.includes('hn')) return 'horn'
  if (lower.includes('trombon') || lower.includes('trombón') || lower.includes('trombone') || lower.includes('tbn')) return 'trombone'
  if (lower.includes('tuba')) return 'tuba'
  if (lower.includes('timbal') || lower.includes('timpani') || lower.includes('timp')) return 'timpani'
  if (lower.includes('piano') || lower.includes('pno')) return 'piano'
  if (lower.includes('soprano')) return 'soprano'
  if (lower.includes('alto') || lower.includes('contralto')) return 'alto'
  if (lower.includes('tenor')) return 'tenor'
  if (lower.includes('bajo') || lower.includes('bass')) return 'bass'
  return 'violin_1'
}

export async function POST(req: NextRequest) {
  let createdWorkId: string | null = null
  let uploadedFilePath: string | null = null
  const uploadedPagePaths: string[] = []
  const supabase = createServiceRoleClient()

  try {
    // 1. Validar autorización del usuario
    const authHeader = req.headers.get('Authorization')
    const token = authHeader?.replace(/^Bearer\s+/i, '').trim()
    if (!token) {
      return NextResponse.json(
        { ok: false, error: 'Debes iniciar sesión para subir partituras.' },
        { status: 401 }
      )
    }

    const {
      data: { user },
      error: authError,
    } = await supabase.auth.getUser(token)

    if (authError || !user) {
      return NextResponse.json(
        { ok: false, error: 'Tu sesión ha expirado o es inválida. Inicia sesión nuevamente.' },
        { status: 401 }
      )
    }

    // 2. Garantizar perfil de usuario en public.profiles y verificar período de prueba / suscripción
    const { data: profile } = await supabase
      .from('profiles')
      .select('id, trial_ends_at, is_suspended')
      .eq('id', user.id)
      .maybeSingle()

    if (!profile) {
      await supabase.from('profiles').upsert({
        id: user.id,
        full_name: user.user_metadata?.full_name || user.email?.split('@')[0] || 'Usuario',
        preferred_language: 'es',
        is_platform_admin: false,
      })
    } else if (profile.is_suspended) {
      return NextResponse.json(
        { ok: false, error: 'Tu cuenta ha sido suspendida.' },
        { status: 403 }
      )
    }

    // 3. Validar vigencia de la prueba gratuita o suscripción activa
    const trialEnds = profile?.trial_ends_at ? Date.parse(profile.trial_ends_at) : Date.now() + 7 * 86400000
    const isTrialActive = trialEnds > Date.now()

    if (!isTrialActive) {
      // Verificar suscripción activa individual u organizacional
      const { data: subs } = await supabase
        .from('subscriptions')
        .select('id, status, current_period_end')
        .or(`owner_user_id.eq.${user.id}`)
        .in('status', ['active', 'trialing'])

      const hasPaidPlan = (subs ?? []).some(
        (s) => !s.current_period_end || Date.parse(s.current_period_end) > Date.now()
      )

      if (!hasPaidPlan) {
        return NextResponse.json(
          {
            ok: false,
            error: 'Tu período de prueba gratuita de 7 días ha finalizado. Suscríbete a un plan para continuar subiendo partituras.',
          },
          { status: 403 }
        )
      }
    }

    // 4. Extraer y validar FormData
    const formData = await req.formData()
    const file = formData.get('file') as File | null
    const title = ((formData.get('title') as string) || '').trim()
    const composer = ((formData.get('composer') as string) || '').trim()
    const catalogRef = ((formData.get('catalogRef') as string) || '').trim()
    const keySignature = ((formData.get('keySignature') as string) || 'C major').trim()
    const timeSignature = ((formData.get('timeSignature') as string) || '4/4').trim()
    const tempo = Math.min(320, Math.max(30, Number(formData.get('tempo')) || 120))
    const totalMeasures = Math.max(1, Number(formData.get('totalMeasures')) || 32)
    const pageCount = Math.max(1, Number(formData.get('pageCount')) || 1)
    const organizationId = ((formData.get('organizationId') as string) || '').trim() || null

    const rawParts = formData.get('parts') as string | null
    const rawPages = formData.get('pages') as string | null
    const rawPlaybackMap = formData.get('playbackMap') as string | null
    const rawPageImages = formData.get('pageImages') as string | null
    const preTranscribedMusicXml = ((formData.get('preTranscribedMusicXml') as string) || '').trim() || null
    const preTranscribedProvider = ((formData.get('preTranscribedProvider') as string) || '').trim() || 'homr-tromr'

    if (!file || typeof file === 'string' || file.size === 0) {
      return NextResponse.json(
        { ok: false, error: 'Por favor selecciona un archivo de partitura válido.' },
        { status: 400 }
      )
    }

    if (!title) {
      return NextResponse.json(
        { ok: false, error: 'El título de la obra es obligatorio.' },
        { status: 400 }
      )
    }

    let parsedParts: Array<{ name: string; instrumentCode?: string; partOrder?: number; deskCount?: number }> = []
    if (rawParts) {
      try {
        parsedParts = JSON.parse(rawParts)
      } catch {
        parsedParts = []
      }
    }
    if (parsedParts.length === 0) {
      parsedParts = [{ name: 'Todos', partOrder: 1, deskCount: 1 }]
    }

    let parsedPages: any[] = []
    if (rawPages) {
      try {
        parsedPages = JSON.parse(rawPages)
      } catch {
        parsedPages = []
      }
    }

    let parsedPlaybackMap: any[] = []
    if (rawPlaybackMap) {
      try {
        parsedPlaybackMap = JSON.parse(rawPlaybackMap)
      } catch {
        parsedPlaybackMap = []
      }
    }

    // 5. Subir archivo original a Supabase Storage (bucket scores)
    const rawExtension = (file.name.split('.').pop() || '').replace(/[^a-z0-9]/gi, '').toLowerCase()
    const isPdf = file.type === 'application/pdf' || rawExtension === 'pdf'
    const isMusicXml = rawExtension === 'musicxml' || rawExtension === 'xml' || rawExtension === 'mxl'
    const extension = rawExtension || (isPdf ? 'pdf' : isMusicXml ? (rawExtension === 'mxl' ? 'mxl' : 'musicxml') : 'png')

    const fileType = isPdf ? 'pdf' : isMusicXml ? (rawExtension === 'mxl' ? 'mxl' : 'musicxml') : 'image'
    const slug =
      title
        .toLowerCase()
        .replace(/[^a-z0-9]+/gi, '-')
        .replace(/^-+|-+$/g, '')
        .slice(0, 60) || 'score'

    uploadedFilePath = `${user.id}/${crypto.randomUUID()}/${slug}.${extension}`
    let fileBuffer: Buffer = Buffer.from(await file.arrayBuffer())

    // Si el usuario subió MusicXML plano (.xml / .musicxml), normalizarlo antes de guardar para garantizar cursor OSMD limpio
    if (isMusicXml && rawExtension !== 'mxl') {
      const normalizedUpload = normalizeAndValidateMusicXml(fileBuffer.toString('utf-8'), {
        title,
        composer,
        timeSignature,
        tempoBpm: tempo,
        instruments: parsedParts.map((p) => p.name).filter(Boolean),
      })
      if (normalizedUpload.isValid) {
        fileBuffer = Buffer.from(normalizedUpload.musicXml, 'utf-8')
      }
    }

    const { error: uploadError } = await supabase.storage
      .from('scores')
      .upload(uploadedFilePath, fileBuffer, {
        contentType: file.type || (isPdf ? 'application/pdf' : isMusicXml ? 'application/xml' : 'image/png'),
        upsert: false,
      })

    if (uploadError) {
      throw new Error(`Error en el almacenamiento: ${uploadError.message}`)
    }

    // 6. Subir imágenes de páginas renderizadas si fueron enviadas
    let pageImagesMap = new Map<number, string>()
    if (rawPageImages) {
      try {
        const imagesList: Array<{ pageNumber: number; dataUrl: string }> = JSON.parse(rawPageImages)
        for (const item of imagesList) {
          if (item.dataUrl && item.dataUrl.startsWith('data:image/')) {
            const mimeMatch = item.dataUrl.match(/^data:(image\/[a-z0-9.+-]+);base64,/i)
            const contentType = mimeMatch?.[1]?.toLowerCase() || 'image/png'
            const pageExt =
              contentType === 'image/jpeg' || contentType === 'image/jpg'
                ? 'jpg'
                : contentType === 'image/webp'
                  ? 'webp'
                  : 'png'
            const base64Data = item.dataUrl.split(',')[1]
            if (base64Data) {
              const imgBuffer = Buffer.from(base64Data, 'base64')
              const pPath = `${user.id}/${crypto.randomUUID()}/${slug}-page-${item.pageNumber}.${pageExt}`
              const { error: pErr } = await supabase.storage.from('scores').upload(pPath, imgBuffer, {
                contentType,
                upsert: true,
              })
              if (!pErr) {
                uploadedPagePaths.push(pPath)
                pageImagesMap.set(item.pageNumber, pPath)
              }
            }
          }
        }
      } catch (err) {
        console.warn('Error subiendo imágenes de páginas:', err)
      }
    }

    // 7. Base de datos: Registrar Obra
    const { data: work, error: workError } = await supabase
      .from('works')
      .insert({
        owner_id: user.id,
        title,
        composer: composer || null,
        catalog_reference: catalogRef || null,
        key_signature: keySignature,
        time_signature: timeSignature,
        default_tempo_bpm: tempo,
        total_measures: totalMeasures,
        organization_id: organizationId,
      })
      .select('id')
      .single()

    if (workError || !work) {
      throw new Error(workError?.message || 'No se pudo crear la obra.')
    }
    createdWorkId = work.id

    // 8. Registrar Versión con playback_map
    const { data: version, error: versionError } = await (supabase as any)
      .from('work_versions')
      .insert({
        work_id: work.id,
        version_name: 'Original',
        tempo_bpm_override: tempo,
        total_measures_override: totalMeasures,
        playback_map: parsedPlaybackMap,
      })
      .select('id')
      .single()

    if (versionError || !version) {
      throw new Error(versionError?.message || 'No se pudo crear la versión.')
    }

    // 9. Registrar Partes (instrumentos de la obra)
    const { data: instruments } = await supabase.from('instruments').select('id, code')
    const instrumentByCode = new Map<string, string>()
    for (const inst of instruments ?? []) {
      instrumentByCode.set(inst.code, inst.id)
    }

    const partRows = parsedParts.map((p, idx) => {
      const code = p.instrumentCode || INSTRUMENT_LABEL_TO_CODE[p.name]
      const instId = code ? instrumentByCode.get(code) ?? null : null
      return {
        work_version_id: version.id,
        instrument_id: instId,
        name: p.name,
        part_order: p.partOrder || idx + 1,
        desk_count: p.deskCount || 1,
      }
    })

    const { data: insertedParts, error: partsError } = await (supabase as any)
      .from('parts')
      .insert(partRows)
      .select('id, name')

    if (partsError) {
      console.warn('Error registrando partes:', partsError)
    }

    const partIdByName = new Map<string, string>()
    for (const ip of insertedParts ?? []) {
      partIdByName.set(ip.name, ip.id)
    }

    // 10. Registrar Score
    const { data: score, error: scoreError } = await (supabase as any)
      .from('scores')
      .insert({
        work_version_id: version.id,
        owner_id: user.id,
        file_path: uploadedFilePath,
        file_type: fileType,
        page_count: Math.max(pageCount, parsedPages.length || 1),
        status: 'ready',
        omr_engine: isMusicXml ? 'musicxml' : 'auto',
      })
      .select('id')
      .single()

    if (scoreError || !score) {
      throw new Error(scoreError?.message || 'No se pudo registrar la partitura.')
    }

    // 11. Registrar Páginas, Sistemas, Staves y Measures
    const totalPgCount = Math.max(pageCount, parsedPages.length || 1)

    for (let pNum = 1; pNum <= totalPgCount; pNum++) {
      const pageImagePath = pageImagesMap.get(pNum) || uploadedFilePath
      const pageData = parsedPages.find((p) => p.pageNumber === pNum)

      const { data: pageRecord, error: pageErr } = await supabase
        .from('score_pages')
        .insert({
          score_id: score.id,
          page_number: pNum,
          image_path: pageImagePath,
          width_px: pageData?.widthPx || null,
          height_px: pageData?.heightPx || null,
        })
        .select('id')
        .single()

      if (pageErr || !pageRecord) {
        console.warn(`Error registrando página ${pNum}:`, pageErr)
        continue
      }

      // Sistemas dentro de esta página: se guarda cada pentagrama/instrumento individualmente
      // para que el highlight resalte con precisión milimétrica el pentagrama del ejecutante.
      let systemsList = pageData?.systems || []
      const hasOnlyLowerStaff =
        systemsList.length === 1 && (systemsList[0].bboxY ?? 0) > 0.40

      if (systemsList.length === 0 || hasOnlyLowerStaff) {
        const fallbackCount = 4
        const mPerSys = Math.max(2, Math.round(totalMeasures / (totalPgCount * fallbackCount)))
        const pageStartMeasure = (pNum - 1) * fallbackCount * mPerSys + 1
        systemsList = []
        for (let s = 1; s <= fallbackCount; s++) {
          const sysStartM = pageStartMeasure + (s - 1) * mPerSys
          systemsList.push({
            systemOrder: s,
            measureStart: sysStartM,
            measureCount: mPerSys,
            bboxX: 0.04,
            bboxY: 0.14 + (s - 1) * 0.20,
            bboxW: 0.92,
            bboxH: 0.16,
            confidence: 0.6,
          })
        }
      }

      for (const sys of systemsList) {
        const stavesList = sys.staves && sys.staves.length > 0 ? sys.staves : [{
          staffOrder: 1,
          bboxX: sys.bboxX,
          bboxY: sys.bboxY,
          bboxW: sys.bboxW,
          bboxH: sys.bboxH,
          partName: 'Todos',
        }]

        for (const [staffIndex, st] of stavesList.entries()) {
          const staffPartName = st.partName || parsedParts[staffIndex]?.name || 'Todos'
          const staffPartId = partIdByName.get(staffPartName) || (insertedParts?.[staffIndex]?.id ?? insertedParts?.[0]?.id ?? null)
          const staffInstCode = resolveInstrumentCode(staffPartName)
          const staffInstId = staffInstCode ? instrumentByCode.get(staffInstCode) ?? null : null

          const { data: systemRecord, error: sysErr } = await (supabase as any)
            .from('score_systems')
            .insert({
              score_page_id: pageRecord.id,
              instrument_id: staffInstId,
              system_order: sys.systemOrder || 1,
              measure_start: sys.measureStart || 1,
              measure_count: sys.measureCount || 4,
              bbox_x: st.bboxX ?? sys.bboxX,
              bbox_y: st.bboxY ?? sys.bboxY,
              bbox_w: st.bboxW ?? sys.bboxW,
              bbox_h: st.bboxH ?? sys.bboxH,
              confidence: sys.confidence || 0.8,
              detection_source: isMusicXml ? 'musicxml' : 'auto',
              is_manually_corrected: true,
            })
            .select('id')
            .single()

          if (sysErr || !systemRecord) {
            console.warn('Error registrando sistema/pentagrama:', sysErr)
            continue
          }

          // Registrar staff en score_staves
          await (supabase as any).from('score_staves').insert({
            score_system_id: systemRecord.id,
            part_id: staffPartId,
            staff_order: st.staffOrder || staffIndex + 1,
            bbox_x: st.bboxX ?? sys.bboxX,
            bbox_y: st.bboxY ?? sys.bboxY,
            bbox_w: st.bboxW ?? sys.bboxW,
            bbox_h: st.bboxH ?? sys.bboxH,
          })

          // Measures dentro de este pentagrama
          if (sys.measures && sys.measures.length > 0) {
            const measuresRows = sys.measures.map((m: any) => ({
              score_system_id: systemRecord.id,
              measure_number: m.measureNumber,
              x_start: m.xStart,
              x_end: m.xEnd,
            }))
            await (supabase as any).from('score_measures').insert(measuresRows)
          }
        }
      }
    }

    // 9. Transcripción automática OMR con homr (o reutilización directa del MusicXML ya verificado en Paso 2)
    let omrGenerated = false
    if (!isMusicXml && preTranscribedMusicXml) {
      try {
        const normalizedPre = normalizeAndValidateMusicXml(preTranscribedMusicXml, {
          title,
          composer,
          timeSignature,
          tempoBpm: tempo,
          instruments: parsedParts.map((p) => p.name).filter(Boolean),
        })

        if (normalizedPre.isValid && normalizedPre.measuresCount > 0) {
          const xmlStoragePath = `${user.id}/${version.id}/omr-${slug}.musicxml`
          const { error: xmlUploadErr } = await supabase.storage
            .from('scores')
            .upload(xmlStoragePath, Buffer.from(normalizedPre.musicXml, 'utf-8'), {
              contentType: 'application/vnd.recordare.musicxml+xml',
              upsert: true,
            })

          if (!xmlUploadErr) {
            const { data: xmlScoreRow } = await supabase
              .from('scores')
              .insert({
                work_version_id: version.id,
                owner_id: user.id,
                file_path: xmlStoragePath,
                file_type: 'musicxml',
                page_count: totalPgCount,
              })
              .select('id')
              .single()

            if (xmlScoreRow) {
              await Promise.all([
                supabase
                  .from('works')
                  .update({ total_measures: normalizedPre.measuresCount })
                  .eq('id', work.id),
                supabase
                  .from('work_versions')
                  .update({ total_measures_override: normalizedPre.measuresCount })
                  .eq('id', version.id),
              ])
              await supabase.from('omr_jobs').insert({
                score_id: xmlScoreRow.id,
                engine: `verified-preview:${preTranscribedProvider}`,
                status: 'done',
                raw_output: {
                  pagesTranscribed: totalPgCount,
                  measuresExtracted: normalizedPre.measuresCount,
                  fixesApplied: normalizedPre.fixesApplied,
                  warnings: normalizedPre.warnings,
                },
                completed_at: new Date().toISOString(),
              })
              omrGenerated = true
            }
          }
        }
      } catch (preOmrErr) {
        console.warn('[upload] Error guardando MusicXML pre-verificado:', preOmrErr)
      }
    }

    if (!isMusicXml && !omrGenerated) {
      try {
        const orderedDataUrls = rawPageImages
          ? (JSON.parse(rawPageImages) as Array<{ pageNumber: number; dataUrl: string }>)
              .filter((item) => item.dataUrl && item.dataUrl.startsWith('data:image/'))
              .sort((a, b) => a.pageNumber - b.pageNumber)
              .slice(0, 12)
              .map((item) => item.dataUrl)
          : []

        if (isPdf || orderedDataUrls.length > 0) {
          const omrResult = await transcribeScorePagesToMusicXml({
            pdfBuffer: isPdf ? fileBuffer : null,
            images: isPdf ? undefined : orderedDataUrls,
            hints: {
              title,
              composer,
              keySignature,
              timeSignature,
              tempoBpm: tempo,
              instruments: parsedParts.map((p) => p.name).filter(Boolean),
            },
          })

          const xmlStoragePath = `${user.id}/${version.id}/omr-${slug}.musicxml`
          const { error: xmlUploadErr } = await supabase.storage
            .from('scores')
            .upload(xmlStoragePath, Buffer.from(omrResult.musicXml, 'utf-8'), {
              contentType: 'application/vnd.recordare.musicxml+xml',
              upsert: true,
            })

          if (!xmlUploadErr) {
            const { data: xmlScoreRow } = await supabase
              .from('scores')
              .insert({
                work_version_id: version.id,
                owner_id: user.id,
                file_path: xmlStoragePath,
                file_type: 'musicxml',
                page_count: omrResult.pagesTranscribed,
              })
              .select('id')
              .single()

            if (xmlScoreRow) {
              if (omrResult.measuresExtracted > 0) {
                await Promise.all([
                  supabase
                    .from('works')
                    .update({ total_measures: omrResult.measuresExtracted })
                    .eq('id', work.id),
                  supabase
                    .from('work_versions')
                    .update({ total_measures_override: omrResult.measuresExtracted })
                    .eq('id', version.id),
                ])
              }
              await supabase.from('omr_jobs').insert({
                score_id: xmlScoreRow.id,
                engine: `vision-ai:${omrResult.providerUsed}`,
                status: 'done',
                raw_output: {
                  pagesTranscribed: omrResult.pagesTranscribed,
                  measuresExtracted: omrResult.measuresExtracted,
                  warnings: omrResult.warnings,
                },
                completed_at: new Date().toISOString(),
              })
              omrGenerated = true
            }
          }
        }
      } catch (omrErr) {
        console.warn('[upload] OMR con IA omitido (se conserva Facsímil):', omrErr)
      }
    }

    return NextResponse.json({
      ok: true,
      workId: work.id,
      versionId: version.id,
      omrGenerated,
      message: 'Partitura procesada y guardada con éxito.',
    })
  } catch (err: any) {
    // Rollback best-effort en caso de error
    if (createdWorkId) {
      try {
        await supabase.from('works').delete().eq('id', createdWorkId)
      } catch {
        /* best effort */
      }
    }
    if (uploadedFilePath) {
      try {
        await supabase.storage.from('scores').remove([uploadedFilePath, ...uploadedPagePaths])
      } catch {
        /* best effort */
      }
    }

    return NextResponse.json(
      { ok: false, error: err?.message || 'Error inesperado al guardar la partitura.' },
      { status: 500 }
    )
  }
}
