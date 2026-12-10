import { NextRequest, NextResponse } from 'next/server'
import { createAuthedClient } from '@music-flow/supabase'
import { createServiceRoleClient } from '@music-flow/supabase/server'
import { STARTER_SCORES, type StarterScore } from '@music-flow/ui'

interface SeedRequestBody {
  slug?: string
  slugs?: string[]
  seedAll?: boolean
}

export interface SeededStarterItem {
  slug: string
  workId: string
  versionId: string
  title: string
  alreadyExisted: boolean
}

function normalizeMatch(value: string | null | undefined): string {
  return (value || '').trim().toLowerCase()
}

export async function POST(req: NextRequest) {
  try {
    // 1. Verificar autenticación estrictamente con createAuthedClient(token) + auth.getUser()
    const authHeader = req.headers.get('Authorization')
    const token = authHeader?.replace(/^Bearer\s+/i, '').trim()
    if (!token) {
      return NextResponse.json(
        { ok: false, error: 'Debes iniciar sesión para importar obras de práctica.' },
        { status: 401 }
      )
    }

    const authed = createAuthedClient(token)
    const {
      data: { user },
      error: authError,
    } = await authed.auth.getUser()

    if (authError || !user) {
      return NextResponse.json(
        { ok: false, error: 'Tu sesión ha expirado o es inválida. Inicia sesión nuevamente.' },
        { status: 401 }
      )
    }

    // 2. Parsear y validar payload ({ slug }, { slugs }, o { seedAll: true })
    let body: SeedRequestBody = {}
    try {
      body = (await req.json()) as SeedRequestBody
    } catch {
      return NextResponse.json(
        { ok: false, error: 'Cuerpo de solicitud JSON inválido.' },
        { status: 400 }
      )
    }

    let targets: StarterScore[] = []
    if (body.seedAll === true) {
      targets = [...STARTER_SCORES]
    } else if (Array.isArray(body.slugs) && body.slugs.length > 0) {
      const requested = new Set(body.slugs.map((s) => String(s).trim()))
      targets = STARTER_SCORES.filter((s) => requested.has(s.slug))
    } else if (typeof body.slug === 'string' && body.slug.trim()) {
      const found = STARTER_SCORES.find((s) => s.slug === body.slug!.trim())
      if (found) targets = [found]
    }

    if (targets.length === 0) {
      return NextResponse.json(
        { ok: false, error: 'No se encontró ninguna obra starter válida para importar.' },
        { status: 400 }
      )
    }

    // 3. Verificar estado del perfil (y asegurar su existencia si faltara por migración previa)
    const { data: profile } = await authed
      .from('profiles')
      .select('id, is_suspended')
      .eq('id', user.id)
      .maybeSingle()

    if (profile?.is_suspended) {
      return NextResponse.json(
        { ok: false, error: 'Tu cuenta ha sido suspendida.' },
        { status: 403 }
      )
    }

    if (!profile) {
      // profiles no tiene política INSERT para authenticated (se crea por trigger); asegurar solo para user.id autenticado
      try {
        const service = createServiceRoleClient()
        await service.from('profiles').upsert({
          id: user.id,
          full_name: user.user_metadata?.full_name || user.email?.split('@')[0] || 'Músico',
          preferred_language: 'es',
          is_platform_admin: false,
        })
      } catch {
        /* best effort si ya existe o no hay service role */
      }
    }

    // 4. Cargar obras existentes del usuario (RLS owner_id = user.id) e instrumentos del catálogo
    const [{ data: existingWorks }, { data: instrumentsRows }] = await Promise.all([
      authed
        .from('works')
        .select('id, title, catalog_reference')
        .eq('owner_id', user.id),
      authed.from('instruments').select('id, code'),
    ])

    const instrumentIdByCode = new Map<string, string>()
    for (const row of instrumentsRows ?? []) {
      instrumentIdByCode.set(row.code, row.id)
    }

    const seeded: SeededStarterItem[] = []
    let serviceClient: ReturnType<typeof createServiceRoleClient> | null = null
    const getServiceClient = () => {
      if (!serviceClient) serviceClient = createServiceRoleClient()
      return serviceClient
    }

    for (const starter of targets) {
      // Idempotencia: buscar obra ya existente por catalog_reference o title
      const matchedExisting = (existingWorks ?? []).find((w) => {
        const refMatch =
          Boolean(starter.catalogReference) &&
          normalizeMatch(w.catalog_reference) === normalizeMatch(starter.catalogReference)
        const titleMatch =
          normalizeMatch(w.title) === normalizeMatch(starter.title) ||
          normalizeMatch(w.title) === normalizeMatch(starter.titleEn)
        return refMatch || titleMatch
      })

      if (matchedExisting) {
        const { data: existingVersions } = await authed
          .from('work_versions')
          .select('id')
          .eq('work_id', matchedExisting.id)
          .order('created_at', { ascending: false })
          .limit(1)

        let versionId = existingVersions?.[0]?.id
        if (!versionId) {
          const { data: createdVer } = await authed
            .from('work_versions')
            .insert({
              work_id: matchedExisting.id,
              version_name: starter.ensembleEs,
              tempo_bpm_override: starter.defaultTempoBpm,
              total_measures_override: starter.totalMeasures,
              playback_map: [],
            })
            .select('id')
            .single()
          versionId = createdVer?.id
        }

        if (versionId) {
          seeded.push({
            slug: starter.slug,
            workId: matchedExisting.id,
            versionId,
            title: matchedExisting.title,
            alreadyExisted: true,
          })
          continue
        }
      }

      // Crear obra nueva respetando RLS con el cliente autenticado del usuario
      let createdWorkId: string | null = null
      let uploadedPath: string | null = null

      try {
        // A) Subir MusicXML al bucket 'scores' bajo el prefijo estricto del usuario autenticado
        const storagePath = `${user.id}/starter/${starter.slug}-${crypto.randomUUID()}.musicxml`
        const xmlBuffer = Buffer.from(starter.musicXml, 'utf-8')

        const { error: authedUploadErr } = await authed.storage
          .from('scores')
          .upload(storagePath, xmlBuffer, {
            contentType: 'application/vnd.recordare.musicxml+xml',
            upsert: false,
          })

        if (authedUploadErr) {
          // Si las políticas del bucket Storage requieren service role en el backend,
          // usamos service role verificando estrictamente que el prefijo pertenece a user.id.
          if (!storagePath.startsWith(`${user.id}/`)) {
            throw new Error('Ruta de almacenamiento inválida para el usuario autenticado.')
          }
          const { error: serviceUploadErr } = await getServiceClient()
            .storage.from('scores')
            .upload(storagePath, xmlBuffer, {
              contentType: 'application/vnd.recordare.musicxml+xml',
              upsert: false,
            })

          if (serviceUploadErr) {
            throw new Error(`No se pudo almacenar MusicXML: ${serviceUploadErr.message}`)
          }
        }
        uploadedPath = storagePath

        // B) Insertar obra en public.works (RLS: owner_id = auth.uid())
        const { data: work, error: workErr } = await authed
          .from('works')
          .insert({
            owner_id: user.id,
            title: starter.title,
            composer: starter.composer,
            catalog_reference: starter.catalogReference,
            genre: starter.category,
            key_signature: starter.keySignature,
            time_signature: starter.timeSignature,
            default_tempo_bpm: starter.defaultTempoBpm,
            total_measures: starter.totalMeasures,
          })
          .select('id, title')
          .single()

        if (workErr || !work) {
          throw new Error(workErr?.message || `No se pudo crear la obra ${starter.title}.`)
        }
        createdWorkId = work.id

        // C) Insertar versión en public.work_versions
        const { data: version, error: versionErr } = await authed
          .from('work_versions')
          .insert({
            work_id: work.id,
            version_name: starter.ensembleEs,
            tempo_bpm_override: starter.defaultTempoBpm,
            total_measures_override: starter.totalMeasures,
            playback_map: [],
          })
          .select('id')
          .single()

        if (versionErr || !version) {
          throw new Error(versionErr?.message || `No se pudo crear la versión para ${starter.title}.`)
        }

        // D) Insertar partes / instrumentación (best-effort)
        const partIdByName = new Map<string, string>()
        try {
          const partRows = starter.instruments.map((instName, idx) => {
            const code = starter.instrumentCodes[idx]
            return {
              work_version_id: version.id,
              instrument_id: code ? instrumentIdByCode.get(code) ?? null : null,
              name: instName,
              part_order: idx + 1,
              desk_count: 1,
            }
          })
          const { data: insertedParts } = await authed
            .from('parts')
            .insert(partRows)
            .select('id, name')

          for (const p of insertedParts ?? []) {
            partIdByName.set(p.name, p.id)
          }
        } catch {
          /* tabla opcional o política distinta */
        }

        // E) Insertar registro de score MusicXML en public.scores
        const { data: score, error: scoreErr } = await authed
          .from('scores')
          .insert({
            work_version_id: version.id,
            owner_id: user.id,
            file_path: storagePath,
            file_type: 'musicxml',
            page_count: 1,
            status: 'ready',
            omr_engine: 'musicxml',
          })
          .select('id')
          .single()

        if (scoreErr || !score) {
          throw new Error(scoreErr?.message || `No se pudo registrar el archivo de ${starter.title}.`)
        }

        // F) Insertar página en public.score_pages (image_path vacío para render digital OSMD sin facsímil roto)
        const { data: scorePage, error: pageErr } = await authed
          .from('score_pages')
          .insert({
            score_id: score.id,
            page_number: 1,
            image_path: '',
            width_px: null,
            height_px: null,
          })
          .select('id')
          .single()

        if (pageErr || !scorePage) {
          throw new Error(pageErr?.message || `No se pudo crear la página de ${starter.title}.`)
        }

        // G) Insertar sistemas normalizados (0..1) por instrumento en public.score_systems
        const systemRows = starter.systems.map((sys) => ({
          score_page_id: scorePage.id,
          instrument_id: instrumentIdByCode.get(sys.instrumentCode) ?? null,
          system_order: sys.systemOrder,
          measure_start: sys.measureStart,
          measure_count: sys.measureCount,
          bbox_x: sys.bboxX,
          bbox_y: sys.bboxY,
          bbox_w: sys.bboxW,
          bbox_h: sys.bboxH,
          confidence: 1.0,
          detection_source: 'musicxml',
          is_manually_corrected: true,
        }))

        const { data: insertedSystems, error: sysErr } = await authed
          .from('score_systems')
          .insert(systemRows)
          .select('id, system_order, measure_start, measure_count, bbox_x, bbox_y, bbox_w, bbox_h')

        if (sysErr) {
          throw new Error(`No se pudieron guardar los pentagramas de ${starter.title}: ${sysErr.message}`)
        }

        // H) Registrar staves y measures en tablas auxiliares (best-effort)
        if (insertedSystems && insertedSystems.length > 0) {
          try {
            const staveRows = insertedSystems.map((row, idx) => {
              const sourceSys = starter.systems[idx]
              return {
                score_system_id: row.id,
                part_id: sourceSys ? partIdByName.get(sourceSys.instrument) ?? null : null,
                staff_order: (idx % Math.max(1, starter.instruments.length)) + 1,
                bbox_x: Number(row.bbox_x ?? 0.04),
                bbox_y: Number(row.bbox_y ?? 0.08),
                bbox_w: Number(row.bbox_w ?? 0.92),
                bbox_h: Number(row.bbox_h ?? 0.06),
              }
            })
            await authed.from('score_staves').insert(staveRows)

            const measureRows: Array<{
              score_system_id: string
              measure_number: number
              x_start: number
              x_end: number
            }> = []
            for (const row of insertedSystems) {
              const count = Math.max(1, row.measure_count)
              const width = Number(row.bbox_w ?? 0.92) / count
              const startX = Number(row.bbox_x ?? 0.04)
              for (let i = 0; i < count; i++) {
                measureRows.push({
                  score_system_id: row.id,
                  measure_number: row.measure_start + i,
                  x_start: Number((startX + i * width).toFixed(4)),
                  x_end: Number((startX + (i + 1) * width).toFixed(4)),
                })
              }
            }
            if (measureRows.length > 0) {
              await authed.from('score_measures').insert(measureRows)
            }
          } catch {
            /* best effort */
          }
        }

        seeded.push({
          slug: starter.slug,
          workId: work.id,
          versionId: version.id,
          title: work.title,
          alreadyExisted: false,
        })
      } catch (workCreateErr: any) {
        // Rollback best-effort para esta obra si algo falló a mitad
        if (createdWorkId) {
          try {
            await authed.from('works').delete().eq('id', createdWorkId)
          } catch {
            /* ignore */
          }
        }
        if (uploadedPath) {
          try {
            const { error: rmErr } = await authed.storage.from('scores').remove([uploadedPath])
            if (rmErr) {
              await getServiceClient().storage.from('scores').remove([uploadedPath])
            }
          } catch {
            /* ignore */
          }
        }
        throw workCreateErr
      }
    }

    return NextResponse.json({
      ok: true,
      seeded,
    })
  } catch (err: any) {
    return NextResponse.json(
      { ok: false, error: err?.message || 'Error inesperado al importar obras de práctica.' },
      { status: 500 }
    )
  }
}
