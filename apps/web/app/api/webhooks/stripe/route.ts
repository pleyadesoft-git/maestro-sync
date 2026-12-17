import { NextResponse } from 'next/server'
import type Stripe from 'stripe'
import { getStripeServerInstance } from '@music-flow/stripe'
import { createServiceRoleClient } from '@music-flow/supabase/server'
import type { Database } from '@music-flow/supabase'

type SubscriptionStatus =
  Database['public']['Tables']['subscriptions']['Row']['status']

// Stripe expone estados que no existen en el modelo local: se normalizan aquí.
function normalizeSubscriptionStatus(status: string): SubscriptionStatus {
  switch (status) {
    case 'trialing':
    case 'active':
    case 'past_due':
    case 'incomplete':
    case 'canceled':
      return status
    case 'unpaid':
      return 'past_due'
    case 'incomplete_expired':
    case 'paused':
      return 'canceled'
    default:
      return 'canceled'
  }
}

function customerIdOf(customer: string | Stripe.Customer | Stripe.DeletedCustomer): string | null {
  if (typeof customer === 'string') return customer
  return customer?.id ?? null
}

function extractInvoiceSubscriptionId(invoice: any): string | null {
  if (typeof invoice?.subscription === 'string') return invoice.subscription
  if (invoice?.subscription?.id) return invoice.subscription.id
  const parentSub = invoice?.parent?.subscription_details?.subscription
  if (typeof parentSub === 'string') return parentSub
  if (parentSub?.id) return parentSub.id
  return null
}

async function syncSubscription(
  supabase: ReturnType<typeof createServiceRoleClient>,
  subscription: Stripe.Subscription,
  context: {
    userId?: string | null
    organizationId?: string | null
    ensembleType?: string | null
    ensembleName?: string | null
    maxMembers?: number | null
    allowOrgProvisioning?: boolean
  } = {}
): Promise<{ persisted: boolean; created: boolean }> {
  const item = subscription.items?.data?.[0]
  const priceId: string | undefined = item?.price?.id
  const metadata = subscription.metadata ?? {}
  const resolvedUserId = context.userId ?? metadata.user_id ?? null

  // Reutilizar organization_id si esta suscripción ya fue sincronizada anteriormente (idempotencia)
  let organizationId: string | null =
    (context.organizationId || metadata.organization_id || '').trim() || null

  const { data: existingSub } = await supabase
    .from('subscriptions')
    .select('id, organization_id')
    .eq('stripe_subscription_id', subscription.id)
    .maybeSingle()

  const alreadyExists = Boolean(existingSub?.id)

  if (!organizationId && existingSub?.organization_id) {
    organizationId = existingSub.organization_id
  }

  // Provisionar la organización únicamente desde checkout.session.completed (evita race condition
  // con customer.subscription.created que Stripe dispara casi en simultáneo)
  const ensembleType = context.ensembleType || metadata.ensemble_type || null
  const normalizedStatus = normalizeSubscriptionStatus(subscription.status)
  if (!organizationId && ensembleType && !context.allowOrgProvisioning) {
    return { persisted: false, created: false }
  }

  if (
    !organizationId &&
    ensembleType &&
    context.allowOrgProvisioning &&
    resolvedUserId &&
    (normalizedStatus === 'active' || normalizedStatus === 'trialing')
  ) {
    const orgName =
      (context.ensembleName || metadata.ensemble_name || '').trim() ||
      (ensembleType === 'band' ? 'Mi Banda' : 'Mi Orquesta')
    const parsedMaxMembers =
      context.maxMembers !== undefined
        ? context.maxMembers
        : metadata.max_members
          ? Number.parseInt(metadata.max_members, 10)
          : null
    const inviteCode = Math.random().toString(36).substring(2, 8).toUpperCase()

    const { data: org, error: orgErr } = await (supabase as any)
      .from('organizations')
      .insert({
        owner_user_id: resolvedUserId,
        name: orgName,
        ensemble_type: ensembleType,
        max_members: Number.isFinite(parsedMaxMembers) ? parsedMaxMembers : null,
        invite_code: inviteCode,
      })
      .select('id')
      .single()

    if (orgErr || !org) {
      throw new Error(orgErr?.message || 'No se pudo crear el ensamble tras completar el pago.')
    }
    organizationId = org.id

    await (supabase as any).from('organization_members').insert({
      organization_id: org.id,
      user_id: resolvedUserId,
      role: 'director',
    })
  }

  const ownerUserId = organizationId ? null : resolvedUserId

  // 1) Resolver el plan local a partir del Price de Stripe
  let planId: string | null = null
  if (priceId) {
    const { data: byPrice } = await supabase
      .from('plans')
      .select('id')
      .eq('stripe_price_id', priceId)
      .maybeSingle()
    planId = byPrice?.id ?? null
  }
  if (!planId && metadata.plan_code) {
    const { data: byCode } = await supabase
      .from('plans')
      .select('id')
      .eq('code', metadata.plan_code)
      .maybeSingle()
    planId = byCode?.id ?? null
  }

  if (!planId) {
    console.warn(
      `[stripe-webhook] No se encontró plan para price=${priceId ?? 'n/a'} / plan_code=${metadata.plan_code ?? 'n/a'}`
    )
    return { persisted: false, created: false }
  }

  if (!ownerUserId && !organizationId) {
    console.warn(
      `[stripe-webhook] Suscripción ${subscription.id} sin user_id/organization_id en metadata; no se persiste.`
    )
    return { persisted: false, created: false }
  }

  // 2) `current_period_end` vive en el item de suscripción en esta versión de la API
  const periodEndSeconds: number | undefined =
    (item as { current_period_end?: number } | undefined)?.current_period_end ??
    (subscription as unknown as { current_period_end?: number }).current_period_end

  // 3) Identificar item de asiento adicional ($3/músico) en bandas y orquestas
  let seatQuantity = 0
  let stripeSeatItemId: string | null = null
  for (const it of subscription.items?.data ?? []) {
    if (it.id !== item?.id) {
      seatQuantity = it.quantity ?? 0
      stripeSeatItemId = it.id
      break
    }
  }

  const row = {
    plan_id: planId,
    owner_user_id: ownerUserId,
    organization_id: organizationId,
    stripe_customer_id: customerIdOf(subscription.customer),
    stripe_subscription_id: subscription.id,
    status: normalizedStatus,
    current_period_end: periodEndSeconds
      ? new Date(periodEndSeconds * 1000).toISOString()
      : null,
    cancel_at_period_end: subscription.cancel_at_period_end ?? false,
    seat_quantity: seatQuantity,
    stripe_seat_item_id: stripeSeatItemId,
  }

  const { error } = await supabase
    .from('subscriptions')
    .upsert(row, { onConflict: 'stripe_subscription_id' })

  if (error) {
    console.error(`[stripe-webhook] Error guardando suscripción ${subscription.id}:`, error.message)
    throw new Error(error.message)
  }

  return { persisted: true, created: !alreadyExists }
}

async function notifyAdmin(
  supabase: ReturnType<typeof createServiceRoleClient>,
  type: string,
  payload: Record<string, unknown>
) {
  const { error } = await supabase.from('admin_notifications').insert({
    type,
    payload: payload as Database['public']['Tables']['admin_notifications']['Insert']['payload'],
  })
  if (error) console.error(`[stripe-webhook] No se pudo crear la notificación (${type}):`, error.message)
}

export async function POST(req: Request) {
  const body = await req.text()
  const signature = req.headers.get('stripe-signature') || ''
  const webhookSecret = process.env.STRIPE_WEBHOOK_SECRET || ''

  if (!webhookSecret) {
    return NextResponse.json({ error: 'STRIPE_WEBHOOK_SECRET no configurado' }, { status: 500 })
  }

  const stripe = getStripeServerInstance()
  let event: Stripe.Event
  try {
    event = stripe.webhooks.constructEvent(body, signature, webhookSecret)
  } catch (err: any) {
    console.error('[stripe-webhook] Firma inválida:', err?.message)
    return NextResponse.json({ error: 'invalid_signature' }, { status: 400 })
  }

  try {
    const supabase = createServiceRoleClient()

    switch (event.type) {
      case 'checkout.session.completed': {
        const session = event.data.object
        if (session.mode === 'subscription' && session.subscription) {
          const subscriptionId =
            typeof session.subscription === 'string' ? session.subscription : session.subscription.id
          const subscription = await stripe.subscriptions.retrieve(subscriptionId)
          const userId =
            session.client_reference_id ?? session.metadata?.user_id ?? null
          const maxMembersRaw = session.metadata?.max_members
          const { created } = await syncSubscription(supabase, subscription, {
            userId,
            organizationId: session.metadata?.organization_id ?? null,
            ensembleType: session.metadata?.ensemble_type ?? null,
            ensembleName: session.metadata?.ensemble_name ?? null,
            maxMembers: maxMembersRaw ? Number.parseInt(maxMembersRaw, 10) : undefined,
            allowOrgProvisioning: true,
          })
          if (created) {
            await notifyAdmin(supabase, 'new_subscription', {
              stripe_subscription_id: subscription.id,
              user_id: userId,
              status: subscription.status,
            })
          }
        }
        break
      }

      case 'customer.subscription.created':
      case 'customer.subscription.updated': {
        const subscription = event.data.object
        const { created } = await syncSubscription(supabase, subscription, {
          allowOrgProvisioning: false,
        })
        if (event.type === 'customer.subscription.created' && created) {
          await notifyAdmin(supabase, 'new_subscription', {
            stripe_subscription_id: subscription.id,
            status: subscription.status,
          })
        }
        break
      }

      case 'customer.subscription.deleted': {
        const subscription = event.data.object
        await syncSubscription(supabase, subscription, { allowOrgProvisioning: false })
        await notifyAdmin(supabase, 'cancellation', {
          stripe_subscription_id: subscription.id,
        })
        break
      }

      case 'invoice.payment_failed': {
        const invoice = event.data.object as any
        const subscriptionId = extractInvoiceSubscriptionId(invoice)
        if (subscriptionId) {
          const subscription = await stripe.subscriptions.retrieve(subscriptionId)
          await syncSubscription(supabase, subscription, { allowOrgProvisioning: false })
          await notifyAdmin(supabase, 'payment_failed', {
            stripe_subscription_id: subscriptionId,
            invoice_id: invoice.id,
            amount_due: invoice.amount_due,
            currency: invoice.currency,
          })
        }
        break
      }

      case 'invoice.upcoming': {
        const invoice = event.data.object as any
        const subscriptionId = extractInvoiceSubscriptionId(invoice)

        if (subscriptionId) {
          const { data: subRecord } = await (supabase as any)
            .from('subscriptions')
            .select('id, organization_id, stripe_seat_item_id')
            .eq('stripe_subscription_id', subscriptionId)
            .maybeSingle()

          if (subRecord?.organization_id && subRecord.stripe_seat_item_id) {
            const { data: billableSeats } = await supabase.rpc('ensemble_billable_seats', {
              p_org_id: subRecord.organization_id,
            })
            if (typeof billableSeats === 'number') {
              await stripe.subscriptionItems.update(subRecord.stripe_seat_item_id, {
                quantity: billableSeats,
                proration_behavior: 'none',
              })
            }
          }
        }
        break
      }

      default:
        // Eventos no manejados se acknowledge-ean para evitar reintentos infinitos
        break
    }

    return NextResponse.json({ received: true })
  } catch (error: any) {
    console.error('[stripe-webhook] Error procesando el evento:', error?.message)
    return NextResponse.json({ error: error?.message || 'webhook_error' }, { status: 500 })
  }
}
