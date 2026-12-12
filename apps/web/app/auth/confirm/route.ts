import { type EmailOtpType } from '@supabase/supabase-js'
import { type NextRequest, NextResponse } from 'next/server'
import { createServiceRoleClient, isSuperAdminEmail } from '@music-flow/supabase/server'
import { getPublicOrigin, resolveSafeRedirectUrl } from '@music-flow/supabase'
import { createClient } from '@supabase/supabase-js'

export async function GET(request: NextRequest) {
  const publicOrigin = getPublicOrigin(request, 3002)
  const { searchParams } = new URL(request.url)
  const cookieLocale = request.cookies.get('NEXT_LOCALE')?.value
  const locale = cookieLocale === 'en' ? 'en' : 'es'
  const token_hash = searchParams.get('token_hash')
  const type = searchParams.get('type') as EmailOtpType | null
  const code = searchParams.get('code')
  const next = searchParams.get('next') ?? `/${locale}/library`

  const supabaseUrl = process.env.NEXT_PUBLIC_SUPABASE_URL || process.env.SUPABASE_URL
  const supabaseAnonKey =
    process.env.NEXT_PUBLIC_SUPABASE_ANON_KEY ||
    process.env.NEXT_PUBLIC_SUPABASE_PUBLISHABLE_KEY ||
    process.env.SUPABASE_PUBLISHABLE_KEY

  if (!supabaseUrl || !supabaseAnonKey) {
    return NextResponse.redirect(`${publicOrigin}/${locale}/login?error=missing_env`)
  }

  const supabase = createClient(supabaseUrl, supabaseAnonKey)
  let authedUser: any = null

  if (token_hash && type) {
    const { data, error } = await supabase.auth.verifyOtp({
      type,
      token_hash,
    })
    if (!error && data.user) {
      authedUser = data.user
    } else {
      const loginUrl = new URL(`/${locale}/login`, publicOrigin)
      loginUrl.searchParams.set('error', 'token_expired')
      if (error?.message) {
        loginUrl.searchParams.set('details', error.message)
      }
      return NextResponse.redirect(loginUrl.toString())
    }
  } else if (code) {
    const { data, error } = await supabase.auth.exchangeCodeForSession(code)
    if (!error && data.user) {
      authedUser = data.user
    } else {
      const loginUrl = new URL(`/${locale}/login`, publicOrigin)
      loginUrl.searchParams.set('error', 'oauth_error')
      if (error?.message) {
        loginUrl.searchParams.set('details', error.message)
      }
      return NextResponse.redirect(loginUrl.toString())
    }
  }

  if (authedUser) {
    try {
      const admin = createServiceRoleClient()
      const defaultName =
        authedUser.user_metadata?.full_name ||
        authedUser.user_metadata?.name ||
        authedUser.email?.split('@')[0] ||
        (locale === 'en' ? 'User' : 'Usuario')

      const isSuper = isSuperAdminEmail(authedUser.email)
      const googleIdentity = Array.isArray(authedUser.identities)
        ? authedUser.identities.find((id: any) => id?.provider === 'google')
        : null
      const oauthAvatarCandidate =
        authedUser.user_metadata?.avatar_url ||
        authedUser.user_metadata?.picture ||
        googleIdentity?.identity_data?.avatar_url ||
        googleIdentity?.identity_data?.picture ||
        null
      const oauthAvatarUrl =
        typeof oauthAvatarCandidate === 'string' && /^https?:\/\//i.test(oauthAvatarCandidate.trim())
          ? oauthAvatarCandidate.trim()
          : null

      const { data: existingProfile } = await admin
        .from('profiles')
        .select('is_platform_admin, avatar_url')
        .eq('id', authedUser.id)
        .maybeSingle()

      if (!existingProfile) {
        await admin.from('profiles').insert({
          id: authedUser.id,
          full_name: defaultName,
          avatar_url: oauthAvatarUrl,
          preferred_language: locale,
          is_platform_admin: isSuper,
        })
      } else {
        const updates: { is_platform_admin?: boolean; avatar_url?: string | null } = {}
        if (isSuper && !existingProfile.is_platform_admin) {
          updates.is_platform_admin = true
        }
        if (oauthAvatarUrl && existingProfile.avatar_url !== oauthAvatarUrl) {
          updates.avatar_url = oauthAvatarUrl
        }
        if (Object.keys(updates).length > 0) {
          await admin.from('profiles').update(updates).eq('id', authedUser.id)
        }
      }
    } catch {
      /* fallback silencioso */
    }

    const targetUrl = resolveSafeRedirectUrl(next, publicOrigin, `/${locale}/library`)
    targetUrl.searchParams.set('confirmed', 'true')
    return NextResponse.redirect(targetUrl.toString())
  }

  // Si no hay token_hash ni code, redirigir a login
  return NextResponse.redirect(`${publicOrigin}/${locale}/login`)
}
