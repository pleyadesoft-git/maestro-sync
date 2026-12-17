import { NextResponse } from 'next/server'
import nodemailer from 'nodemailer'
import { createFeedbackSchema, getCountryByIso } from '@/lib/contact'

export const runtime = 'nodejs'

function escapeHtml(value: string): string {
  return value
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
    .replace(/'/g, '&#39;')
}

function getSafeAppUrl(req: Request, locale: 'es' | 'en'): string | null {
  const originHeader = req.headers.get('origin')
  if (originHeader && /^https?:\/\//i.test(originHeader)) {
    return `${originHeader.replace(/\/+$/, '')}/${locale}`
  }
  const referer = req.headers.get('referer')
  if (referer && /^https?:\/\//i.test(referer)) {
    try {
      const url = new URL(referer)
      return `${url.origin}/${locale}`
    } catch {
      return null
    }
  }
  return null
}

function buildAutoReplyEmail(params: {
  fullName: string
  message: string
  locale: 'es' | 'en'
  appUrl: string | null
}) {
  const { fullName, message, locale, appUrl } = params
  const isEn = locale === 'en'
  const firstName = fullName.trim().split(/\s+/)[0] || fullName.trim()
  const safeFirstName = escapeHtml(firstName)
  const safeMessage = escapeHtml(message)
  const safeAppUrl = appUrl ? escapeHtml(appUrl) : null

  const copy = isEn
    ? {
        subject: 'Thank you for contacting MaestroSync!',
        preheader: 'We received your message and will get back to you soon.',
        badge: 'Synchronized Reading • Stand-Ready',
        heading: `Thank you for reaching out, ${safeFirstName}!`,
        intro:
          'We have received your message successfully. Thank you for taking the time to contact MaestroSync.',
        followUp:
          'Our team is already reviewing your inquiry and we will get back to you very soon by replying to this email.',
        summaryLabel: 'Your message',
        ctaLabel: 'Return to MaestroSync',
        replyHint:
          'Need to add more details? Simply reply directly to this email and it will reach our team.',
        signOff: 'Warm musical regards,',
        team: 'The MaestroSync Team',
        tagline: 'Synchronized sheet music reading for orchestras, bands, and ensembles.',
      }
    : {
        subject: '¡Gracias por contactar a MaestroSync!',
        preheader: 'Hemos recibido tu mensaje y pronto estaremos respondiendo.',
        badge: 'Lectura Sincronizada • Stand-Ready',
        heading: `¡Gracias por contactarnos, ${safeFirstName}!`,
        intro:
          'Hemos recibido tu mensaje correctamente. Muchas gracias por tomarte el tiempo de escribirle a MaestroSync.',
        followUp:
          'Nuestro equipo revisará tus comentarios y muy pronto nos pondremos en contacto contigo respondiendo a este correo.',
        summaryLabel: 'Resumen de tu mensaje',
        ctaLabel: 'Volver a MaestroSync',
        replyHint:
          '¿Deseas agregar algún detalle adicional? Solo responde directamente a este correo y llegará a nuestro equipo.',
        signOff: 'Con aprecio musical,',
        team: 'El equipo de MaestroSync',
        tagline: 'Lectura sincronizada de partituras para orquestas, bandas y agrupaciones.',
      }

  const text = [
    isEn ? `Hello ${firstName},` : `Hola ${firstName},`,
    '',
    copy.intro,
    copy.followUp,
    '',
    `${copy.summaryLabel}:`,
    `"${message}"`,
    '',
    copy.replyHint,
    ...(appUrl ? ['', `${copy.ctaLabel}: ${appUrl}`] : []),
    '',
    copy.signOff,
    copy.team,
    `MaestroSync — ${copy.tagline}`,
  ].join('\n')

  const html = `<!DOCTYPE html>
<html lang="${locale}">
  <head>
    <meta charset="utf-8" />
    <meta name="viewport" content="width=device-width, initial-scale=1.0" />
    <title>${escapeHtml(copy.subject)}</title>
  </head>
  <body style="margin: 0; padding: 0; background-color: #020617; color: #e2e8f0; font-family: -apple-system, BlinkMacSystemFont, 'Segoe UI', Roboto, Helvetica, Arial, sans-serif; -webkit-font-smoothing: antialiased;">
    <!-- Preheader -->
    <div style="display: none; max-height: 0; overflow: hidden; opacity: 0; mso-hide: all;">
      ${escapeHtml(copy.preheader)}
    </div>

    <table role="presentation" width="100%" cellspacing="0" cellpadding="0" border="0" style="background-color: #020617; padding: 32px 16px;">
      <tr>
        <td align="center">
          <table role="presentation" width="100%" cellspacing="0" cellpadding="0" border="0" style="max-width: 600px; background-color: #0b0f17; border: 1px solid #1e293b; border-radius: 20px; overflow: hidden;">
            <!-- Amber Top Accent Bar -->
            <tr>
              <td style="height: 4px; background: linear-gradient(90deg, #d97706 0%, #f59e0b 50%, #fbbf24 100%); background-color: #f59e0b; font-size: 0; line-height: 0;">
                &nbsp;
              </td>
            </tr>

            <!-- Header / Brand -->
            <tr>
              <td style="padding: 32px 32px 20px; border-bottom: 1px solid #1e293b; text-align: center;">
                <div style="display: inline-block; padding: 5px 14px; border-radius: 999px; background-color: rgba(245, 158, 11, 0.14); border: 1px solid rgba(245, 158, 11, 0.35); color: #fbbf24; font-size: 11px; font-weight: 700; letter-spacing: 0.08em; text-transform: uppercase; margin-bottom: 16px;">
                  ${escapeHtml(copy.badge)}
                </div>
                <div style="font-size: 30px; font-weight: 800; letter-spacing: -0.02em; color: #f8fafc; line-height: 1.15;">
                  Maestro<span style="color: #f59e0b;">Sync</span>
                </div>
              </td>
            </tr>

            <!-- Main Content -->
            <tr>
              <td style="padding: 32px;">
                <h1 style="margin: 0 0 16px; font-size: 22px; font-weight: 800; color: #f8fafc; letter-spacing: -0.01em; line-height: 1.3;">
                  ${copy.heading}
                </h1>

                <p style="margin: 0 0 14px; font-size: 15px; line-height: 1.65; color: #cbd5e1;">
                  ${escapeHtml(copy.intro)}
                </p>

                <p style="margin: 0 0 24px; font-size: 15px; line-height: 1.65; color: #cbd5e1;">
                  ${escapeHtml(copy.followUp)}
                </p>

                <!-- Visitor Message Summary Card -->
                <table role="presentation" width="100%" cellspacing="0" cellpadding="0" border="0" style="background-color: #0f172a; border: 1px solid #334155; border-left: 4px solid #f59e0b; border-radius: 12px; margin-bottom: 24px;">
                  <tr>
                    <td style="padding: 18px 20px;">
                      <p style="margin: 0 0 8px; font-size: 11px; font-weight: 700; text-transform: uppercase; letter-spacing: 0.08em; color: #fbbf24;">
                        ${escapeHtml(copy.summaryLabel)}
                      </p>
                      <p style="margin: 0; font-size: 14px; line-height: 1.65; color: #f1f5f9; white-space: pre-wrap;">${safeMessage}</p>
                    </td>
                  </tr>
                </table>

                ${
                  safeAppUrl
                    ? `<table role="presentation" width="100%" cellspacing="0" cellpadding="0" border="0" style="margin-bottom: 24px;">
                  <tr>
                    <td align="center">
                      <a href="${safeAppUrl}" style="display: inline-block; padding: 13px 26px; background-color: #f59e0b; color: #020617; font-size: 14px; font-weight: 700; text-decoration: none; border-radius: 12px;">
                        ${escapeHtml(copy.ctaLabel)}
                      </a>
                    </td>
                  </tr>
                </table>`
                    : ''
                }

                <p style="margin: 0 0 24px; font-size: 13px; line-height: 1.6; color: #94a3b8;">
                  ${escapeHtml(copy.replyHint)}
                </p>

                <p style="margin: 0; font-size: 14px; line-height: 1.6; color: #e2e8f0;">
                  ${escapeHtml(copy.signOff)}<br />
                  <strong style="color: #fbbf24;">${escapeHtml(copy.team)}</strong>
                </p>
              </td>
            </tr>

            <!-- Footer -->
            <tr>
              <td style="padding: 20px 32px; background-color: #0f172a; border-top: 1px solid #1e293b; text-align: center;">
                <p style="margin: 0; font-size: 12px; line-height: 1.5; color: #64748b;">
                  MaestroSync &bull; ${escapeHtml(copy.tagline)}
                </p>
              </td>
            </tr>
          </table>
        </td>
      </tr>
    </table>
  </body>
</html>`

  return {
    subject: copy.subject,
    text,
    html,
  }
}

export async function POST(req: Request) {
  try {
    const body = await req.json().catch(() => null)
    if (!body || typeof body !== 'object') {
      return NextResponse.json(
        { ok: false, error: 'Solicitud inválida.' },
        { status: 400 }
      )
    }

    const schema = createFeedbackSchema()
    const parsed = schema.safeParse(body)

    if (!parsed.success) {
      const fieldErrors: Record<string, string> = {}
      for (const issue of parsed.error.issues) {
        const key = String(issue.path[0] ?? 'form')
        if (!fieldErrors[key]) {
          fieldErrors[key] = issue.message
        }
      }
      return NextResponse.json(
        {
          ok: false,
          error: 'Por favor revisa los campos del formulario.',
          fieldErrors,
        },
        { status: 400 }
      )
    }

    const data = parsed.data

    // Honeypot check: silently succeed without sending email
    if (data.website && data.website.trim().length > 0) {
      return NextResponse.json({ ok: true })
    }

    const smtpHost = process.env.SMTP_HOST || 'smtp.gmail.com'
    const smtpPort = Number(process.env.SMTP_PORT || '465')
    const smtpUser = process.env.SMTP_USER
    const smtpPass = process.env.SMTP_PASS
    const recipientsRaw =
      process.env.CONTACT_RECIPIENTS || 'operez2000@gmail.com,pleyadesoft@gmail.com'
    const recipients = recipientsRaw
      .split(',')
      .map((r) => r.trim())
      .filter(Boolean)

    if (!smtpUser || !smtpPass) {
      console.error('[api/contact] Missing SMTP_USER or SMTP_PASS environment variables')
      return NextResponse.json(
        { ok: false, error: 'El servicio de correo no está configurado en el servidor.' },
        { status: 500 }
      )
    }

    const countryMatch = getCountryByIso(data.country)
    const countryDisplay = countryMatch
      ? `${countryMatch.flag} ${countryMatch.nameEs} (${countryMatch.iso})`
      : data.country
        ? data.country
        : 'No especificado'

    const fullPhone = data.phoneNumber
      ? `${data.phoneDialCode ? `${data.phoneDialCode} ` : ''}${data.phoneNumber}`.trim()
      : 'No especificado'

    const timestamp = new Date().toLocaleString('es-MX', {
      dateStyle: 'full',
      timeStyle: 'short',
      timeZone: 'America/Mexico_City',
    })

    const transporter = nodemailer.createTransport({
      host: smtpHost,
      port: smtpPort,
      secure: smtpPort === 465,
      auth: {
        user: smtpUser,
        pass: smtpPass,
      },
    })

    const subject = `[MaestroSync] Nuevo comentario de ${data.fullName}`

    const textBody = [
      'Nuevo mensaje recibido desde el inicio de MaestroSync',
      '======================================================',
      `Nombre y Apellidos: ${data.fullName}`,
      `Email: ${data.email}`,
      `País: ${countryDisplay}`,
      `Teléfono: ${fullPhone}`,
      `Idioma de la web: ${data.locale}`,
      `Fecha: ${timestamp}`,
      '',
      'Mensaje:',
      data.message,
      '',
      '---',
      'Puedes responder directamente a este correo para dar seguimiento al visitante.',
    ].join('\n')

    const htmlBody = `
      <div style="font-family: -apple-system, BlinkMacSystemFont, 'Segoe UI', Roboto, sans-serif; background-color: #0b0f17; color: #e2e8f0; padding: 28px; border-radius: 16px; max-width: 620px; margin: 0 auto; border: 1px solid #1e293b;">
        <div style="border-bottom: 1px solid #1e293b; padding-bottom: 16px; margin-bottom: 20px;">
          <span style="display: inline-block; background-color: rgba(245, 158, 11, 0.15); color: #fbbf24; border: 1px solid rgba(245, 158, 11, 0.35); padding: 4px 12px; border-radius: 999px; font-size: 12px; font-weight: 700; letter-spacing: 0.04em; text-transform: uppercase;">
            MaestroSync • Nuevo Comentario
          </span>
          <h1 style="margin: 12px 0 4px; font-size: 20px; color: #f8fafc;">
            Nuevo mensaje para dar seguimiento
          </h1>
          <p style="margin: 0; font-size: 13px; color: #94a3b8;">
            Recibido el ${escapeHtml(timestamp)}
          </p>
        </div>

        <table style="width: 100%; border-collapse: collapse; margin-bottom: 20px; font-size: 14px;">
          <tr>
            <td style="padding: 8px 0; color: #94a3b8; width: 150px; vertical-align: top;">Nombre y Apellidos:</td>
            <td style="padding: 8px 0; color: #f8fafc; font-weight: 600;">${escapeHtml(data.fullName)}</td>
          </tr>
          <tr>
            <td style="padding: 8px 0; color: #94a3b8; vertical-align: top;">Correo electrónico:</td>
            <td style="padding: 8px 0;">
              <a href="mailto:${escapeHtml(data.email)}" style="color: #fbbf24; text-decoration: none; font-weight: 600;">${escapeHtml(data.email)}</a>
            </td>
          </tr>
          <tr>
            <td style="padding: 8px 0; color: #94a3b8; vertical-align: top;">País:</td>
            <td style="padding: 8px 0; color: #e2e8f0;">${escapeHtml(countryDisplay)}</td>
          </tr>
          <tr>
            <td style="padding: 8px 0; color: #94a3b8; vertical-align: top;">Teléfono:</td>
            <td style="padding: 8px 0; color: #e2e8f0;">${escapeHtml(fullPhone)}</td>
          </tr>
        </table>

        <div style="background-color: #0f172a; border: 1px solid #334155; border-left: 4px solid #f59e0b; border-radius: 12px; padding: 16px; margin-bottom: 20px;">
          <p style="margin: 0 0 8px; font-size: 12px; font-weight: 700; text-transform: uppercase; letter-spacing: 0.05em; color: #fbbf24;">
            Mensaje del visitante
          </p>
          <p style="margin: 0; font-size: 14px; line-height: 1.65; color: #f1f5f9; white-space: pre-wrap;">${escapeHtml(data.message)}</p>
        </div>

        <p style="margin: 0; font-size: 12px; color: #64748b;">
          Tip: Responde directamente a este correo para escribirle a <strong style="color: #cbd5e1;">${escapeHtml(data.email)}</strong>.
        </p>
      </div>
    `

    await transporter.sendMail({
      from: `MaestroSync <${smtpUser}>`,
      to: recipients.join(', '),
      replyTo: `${data.fullName} <${data.email}>`,
      subject,
      text: textBody,
      html: htmlBody,
    })

    // Send localized auto-reply confirmation email to the visitor
    const autoReply = buildAutoReplyEmail({
      fullName: data.fullName,
      message: data.message,
      locale: data.locale,
      appUrl: getSafeAppUrl(req, data.locale),
    })

    try {
      await transporter.sendMail({
        from: `MaestroSync <${smtpUser}>`,
        to: `${data.fullName} <${data.email}>`,
        replyTo: `MaestroSync <${smtpUser}>`,
        subject: autoReply.subject,
        text: autoReply.text,
        html: autoReply.html,
        headers: {
          'Auto-Submitted': 'auto-replied',
        },
      })
    } catch (autoReplyError) {
      // Log auto-reply failure without blocking the confirmed admin notification
      console.error('[api/contact] Error sending visitor auto-reply:', autoReplyError)
    }

    return NextResponse.json({ ok: true })
  } catch (error) {
    console.error('[api/contact] Error sending feedback email:', error)
    return NextResponse.json(
      { ok: false, error: 'No se pudo enviar el mensaje en este momento. Inténtalo de nuevo.' },
      { status: 500 }
    )
  }
}
