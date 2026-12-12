import { NextRequest, NextResponse } from 'next/server'
import { createServiceRoleClient, isSuperAdminEmail } from '@music-flow/supabase/server'

export async function POST(req: NextRequest) {
  try {
    const authHeader = req.headers.get('Authorization')
    const token = authHeader?.replace(/^Bearer\s+/i, '').trim()
    if (!token) {
      return NextResponse.json({ ok: false, error: 'No autorizado' }, { status: 401 })
    }

    const supabase = createServiceRoleClient()
    const {
      data: { user },
      error: authError,
    } = await supabase.auth.getUser(token)

    if (authError || !user) {
      return NextResponse.json({ ok: false, error: 'Sesión inválida' }, { status: 401 })
    }

    const { data: existing } = await supabase
      .from('profiles')
      .select('*')
      .eq('id', user.id)
      .maybeSingle()

    const isSuper = isSuperAdminEmail(user.email)
    const googleIdentity = Array.isArray(user.identities)
      ? user.identities.find((id) => id.provider === 'google')
      : null
    const oauthAvatarCandidate =
      user.user_metadata?.avatar_url ||
      user.user_metadata?.picture ||
      googleIdentity?.identity_data?.avatar_url ||
      googleIdentity?.identity_data?.picture ||
      null
    const oauthAvatarUrl =
      typeof oauthAvatarCandidate === 'string' && /^https?:\/\//i.test(oauthAvatarCandidate.trim())
        ? oauthAvatarCandidate.trim()
        : null

    if (existing) {
      const updates: { is_platform_admin?: boolean; avatar_url?: string | null } = {}
      if (isSuper && !existing.is_platform_admin) {
        updates.is_platform_admin = true
        existing.is_platform_admin = true
      }
      if (oauthAvatarUrl && existing.avatar_url !== oauthAvatarUrl) {
        updates.avatar_url = oauthAvatarUrl
        existing.avatar_url = oauthAvatarUrl
      }
      if (Object.keys(updates).length > 0) {
        await supabase.from('profiles').update(updates).eq('id', user.id)
      }
      return NextResponse.json({ ok: true, profile: existing })
    }

    const defaultName =
      user.user_metadata?.full_name ||
      user.user_metadata?.name ||
      user.email?.split('@')[0] ||
      'Usuario'

    const { data: created, error: createError } = await supabase
      .from('profiles')
      .upsert({
        id: user.id,
        full_name: defaultName,
        avatar_url: oauthAvatarUrl,
        preferred_language: 'es',
        is_platform_admin: isSuper,
      })
      .select('*')
      .single()

    if (createError) {
      return NextResponse.json({ ok: false, error: createError.message }, { status: 500 })
    }

    return NextResponse.json({ ok: true, profile: created })
  } catch (err: any) {
    return NextResponse.json(
      { ok: false, error: err?.message || 'Error al sincronizar perfil' },
      { status: 500 }
    )
  }
}
