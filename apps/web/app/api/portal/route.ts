import { NextRequest, NextResponse } from 'next/server'
import { getStripeServerInstance } from '@music-flow/stripe'
import { createServiceRoleClient } from '@music-flow/supabase/server'
import { getPublicOrigin } from '@music-flow/supabase'

export async function POST(req: NextRequest) {
  try {
    const authHeader = req.headers.get('Authorization')
    const token = authHeader?.replace(/^Bearer\s+/i, '').trim()
    if (!token) {
      return NextResponse.json({ ok: false, error: 'Debes iniciar sesión.' }, { status: 401 })
    }

    const supabase = createServiceRoleClient()
    const { data: { user }, error: authErr } = await supabase.auth.getUser(token)
    if (authErr || !user) {
      return NextResponse.json({ ok: false, error: 'Sesión no válida o expirada.' }, { status: 401 })
    }

    let stripeCustomerId: string | null = null

    const { data: individualSub } = await supabase
      .from('subscriptions')
      .select('stripe_customer_id')
      .eq('owner_user_id', user.id)
      .not('stripe_customer_id', 'is', null)
      .order('created_at', { ascending: false })
      .limit(1)
      .maybeSingle()

    if (individualSub?.stripe_customer_id) {
      stripeCustomerId = individualSub.stripe_customer_id
    } else {
      const { data: ownedOrgs } = await supabase
        .from('organizations')
        .select('id')
        .eq('owner_user_id', user.id)

      const orgIds = (ownedOrgs ?? []).map((o) => o.id)
      if (orgIds.length > 0) {
        const { data: orgSub } = await supabase
          .from('subscriptions')
          .select('stripe_customer_id')
          .in('organization_id', orgIds)
          .not('stripe_customer_id', 'is', null)
          .order('created_at', { ascending: false })
          .limit(1)
          .maybeSingle()

        if (orgSub?.stripe_customer_id) {
          stripeCustomerId = orgSub.stripe_customer_id
        }
      }
    }

    if (!stripeCustomerId) {
      return NextResponse.json(
        { ok: false, error: 'No tienes una suscripción activa con portal de facturación.' },
        { status: 404 }
      )
    }

    const origin = getPublicOrigin(req, 3002)
    const cookieLocale = req.cookies.get('NEXT_LOCALE')?.value
    const locale = cookieLocale === 'en' ? 'en' : 'es'
    const stripe = getStripeServerInstance()

    const portalSession = await stripe.billingPortal.sessions.create({
      customer: stripeCustomerId,
      return_url: `${origin}/${locale}/library`,
    })

    return NextResponse.json({ ok: true, url: portalSession.url })
  } catch (err: any) {
    return NextResponse.json({ ok: false, error: err?.message || 'Error abriendo portal.' }, { status: 500 })
  }
}
