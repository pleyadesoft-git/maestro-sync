'use client'

import React, { useMemo, useState, useSyncExternalStore } from 'react'
import Link from 'next/link'
import { Button, Card, QrCode } from '@music-flow/ui'
import {
  Sparkles,
  Play,
  ExternalLink,
  RefreshCw,
  QrCode as QrCodeIcon,
  Tablet,
  Smartphone,
  Laptop,
  Church,
  GraduationCap,
  Music2,
  CheckCircle2,
  ArrowRight,
  Radio,
} from 'lucide-react'

const DEMO_ALPHABET = 'ABCDEFGHJKLMNPQRSTUVWXYZ23456789'

let initialClientDemoId: string | null = null

function createClientDemoId(): string {
  let suffix = ''
  if (typeof window !== 'undefined' && window.crypto?.getRandomValues) {
    const arr = new Uint8Array(4)
    window.crypto.getRandomValues(arr)
    for (let i = 0; i < 4; i++) {
      suffix += DEMO_ALPHABET[arr[i] % DEMO_ALPHABET.length]
    }
  } else {
    for (let i = 0; i < 4; i++) {
      suffix += DEMO_ALPHABET[Math.floor(Math.random() * DEMO_ALPHABET.length)]
    }
  }
  return `DEMO-${suffix}`
}

function getInitialClientDemoId(): string {
  if (!initialClientDemoId) {
    initialClientDemoId = createClientDemoId()
  }
  return initialClientDemoId
}

const emptySubscribe = () => () => {}

export interface LiveDemoSectionProps {
  locale: string
}

export default function LiveDemoSection({ locale }: LiveDemoSectionProps) {
  const isEn = locale === 'en'
  const hydratedDemoId = useSyncExternalStore(emptySubscribe, getInitialClientDemoId, () => null)
  const origin = useSyncExternalStore(
    emptySubscribe,
    () => window.location.origin,
    () => ''
  )
  const [customDemoId, setCustomDemoId] = useState<string | null>(null)
  const demoId = customDemoId ?? hydratedDemoId

  const directorHref = demoId ? `/${locale}/demo/${demoId}` : `/${locale}/demo`
  const performerPath = demoId
    ? `/${locale}/demo/${demoId}?role=performer`
    : `/${locale}/demo?role=performer`
  const performerFullUrl = useMemo(() => {
    if (!origin || !demoId) return ''
    return `${origin}/${locale}/demo/${demoId}?role=performer`
  }, [origin, locale, demoId])

  const copy = useMemo(
    () =>
      isEn
        ? {
            liveBadge: 'Interactive Live Demo • No signup required',
            demoTitle: 'Try it in 30 seconds — no account needed',
            demoSubtitle:
              'Launch an ephemeral Director stand on this screen, scan the QR with your phone or tablet, and press Play to feel zero-drift real-time sync.',
            step1: '1. Scan QR on phone/tablet (Performer stand)',
            step2: '2. Open Director Room here & press Play',
            step3: '3. Watch both screens advance in lockstep',
            openDirectorCta: 'Launch Instant Demo Room',
            openSecondScreenCta: 'Open 2nd screen (Performer)',
            qrCardLabel: 'Instant Performer QR',
            qrCaption: 'Scan with your phone camera to join this exact demo room',
            qrLoading: 'Generating ephemeral room...',
            refreshRoomAria: 'Generate new demo room code',
            roomLabel: 'Demo room',
            b2bBadge: 'Built for Ensembles • Stand-Ready',
            b2bTitle: 'One platform for iPad, Android & Laptops',
            b2bSubtitle:
              'No proprietary hardware or iPad-only lock-in. Runs in any browser or offline PWA with high-contrast dark mode designed for dim stages.',
            devicesBadge: 'iPad + Android + Laptop',
            savingsHighlightLabel: 'Band Plan ($65/mo • up to 20 musicians)',
            savingsHighlightPrice: 'From $3.25 / musician',
            savingsHighlightSub:
              '7-day free trial included • Orchestra Plan $95/mo for unlimited stands',
            viewPlansCta: 'See plans & annual -15%',
            startTrialCta: 'Start 7-day free trial',
            useCases: [
              {
                id: 'worship',
                icon: Church,
                tag: 'Churches & Worship',
                title: 'Worship Teams & Ministries',
                description:
                  'Keep vocals, keys, strings and rhythm section aligned across mixed iPads and Android tablets. Instant tempo & section jumps without paper binders.',
                bullets: [
                  'Works on every musician’s own device',
                  'From $3.25/mo per musician on Band plan',
                  'Zero stage glare with Stand-Ready dark UI',
                ],
              },
              {
                id: 'schools',
                icon: GraduationCap,
                tag: 'Schools & Conservatories',
                title: 'Music Schools & Classrooms',
                description:
                  'Students join rehearsals by scanning a QR code—no costly hardware required. Each student sees only their own staff highlighted while the teacher leads tempo live.',
                bullets: [
                  'Per-instrument staff isolation & highlight',
                  'Live BPM control for slow-practice sections',
                  'Share arrangements across classes in 1 click',
                ],
              },
              {
                id: 'ensembles',
                icon: Music2,
                tag: 'Bands & Orchestras',
                title: 'Bands, Chamber & Orchestras',
                description:
                  'Millisecond-accurate synchronization across 2 to 100+ music stands using timestamp-anchored requestAnimationFrame—zero cumulative drift during long performances.',
                bullets: [
                  'Director seeks to any measure instantly',
                  'Bluetooth pedal & keyboard shortcuts ready',
                  'Orchestra plan ($95/mo) for unlimited musicians',
                ],
              },
            ],
          }
        : {
            liveBadge: 'Demo Interactiva en Vivo • Sin registro',
            demoTitle: 'Pruébalo en 30 segundos sin registrarte',
            demoSubtitle:
              'Abre el atril de Director en esta pantalla, escanea el QR con tu teléfono o tablet y presiona Play para ver la sincronización milimétrica en vivo.',
            step1: '1. Escanea el QR con tu teléfono/tablet (Atril Ejecutante)',
            step2: '2. Abre la Sala Director aquí y presiona Play',
            step3: '3. Mira ambas pantallas avanzar al unísono sin drift',
            openDirectorCta: 'Abrir Sala Demo Instantánea',
            openSecondScreenCta: 'Abrir 2da pantalla (Ejecutante)',
            qrCardLabel: 'QR Directo de Ejecutante',
            qrCaption: 'Escanea con la cámara de tu teléfono para unirte a esta misma sala',
            qrLoading: 'Generando sala efímera...',
            refreshRoomAria: 'Generar nuevo código de sala demo',
            roomLabel: 'Sala demo',
            b2bBadge: 'Diseñado para Ensambles • Stand-Ready',
            b2bTitle: 'Funciona en iPad, Android y Laptop sin límites',
            b2bSubtitle:
              'Sin depender de ecosistemas cerrados ni comprar iPads para todos. Corre en cualquier navegador o PWA offline con contraste oscuro para escenario.',
            devicesBadge: 'iPad + Android + Laptop',
            savingsHighlightLabel: 'Plan Band ($65/mes • hasta 20 músicos)',
            savingsHighlightPrice: 'Desde $3.25 por músico',
            savingsHighlightSub:
              'Prueba gratuita de 7 días incluida • Plan Orchestra $95/mes ilimitado',
            viewPlansCta: 'Ver planes y ahorro anual -15%',
            startTrialCta: 'Probar gratis 7 días',
            useCases: [
              {
                id: 'worship',
                icon: Church,
                tag: 'Iglesias / Worship',
                title: 'Ministerios de Alabanza',
                description:
                  'Sincroniza voces, teclados, cuerdas y banda aunque mezclen iPads y tablets Android. Cambios de tempo y saltos de compás en vivo sin carpetas de papel.',
                bullets: [
                  'Cada músico usa su propia tablet o celular',
                  'Desde $3.25/mes por músico con el plan Band',
                  'Modo oscuro Stand-Ready que no encandila en altar',
                ],
              },
              {
                id: 'schools',
                icon: GraduationCap,
                tag: 'Escuelas / Conservatorios',
                title: 'Escuelas y Conservatorios',
                description:
                  'Los alumnos entran al ensayo escaneando un QR desde cualquier tablet o laptop. Cada estudiante ve resaltado exclusivamente su pentagrama mientras el maestro marca el tempo.',
                bullets: [
                  'Resaltado exclusivo del instrumento seleccionado',
                  'Control de BPM en vivo para estudiar pasajes lentos',
                  'Comparte partituras y arreglos con todo el grupo',
                ],
              },
              {
                id: 'ensembles',
                icon: Music2,
                tag: 'Bandas y Orquestas',
                title: 'Bandas, Ensambles y Orquestas',
                description:
                  'Sincronización milimétrica sin drift de 2 a más de 100 atriles con cálculo temporal y requestAnimationFrame. El director salta de compás y toda la orquesta lo sigue.',
                bullets: [
                  'Salto instantáneo a cualquier compás de ensayo',
                  'Compatible con pedales Bluetooth y teclado',
                  'Plan Orchestra ($95/mes) para músicos ilimitados',
                ],
              },
            ],
          },
    [isEn]
  )

  return (
    <section
      aria-label={copy.demoTitle}
      className="w-full max-w-5xl mt-14 space-y-12 relative z-10"
    >
      {/* 1. Instant Live Demo Hero Block with Direct QR */}
      <Card
        glow
        className="relative overflow-hidden border-amber-500/30 bg-gradient-to-br from-slate-900/95 via-[#0f172a] to-slate-950 p-6 sm:p-8 shadow-2xl shadow-amber-950/20"
      >
        {/* Subtle ambient accent */}
        <div
          aria-hidden="true"
          className="pointer-events-none absolute -top-24 -right-24 w-72 h-72 rounded-full bg-amber-500/10 blur-3xl"
        />

        <div className="relative grid grid-cols-1 lg:grid-cols-[1fr_270px] gap-8 items-center">
          {/* Left Copy & CTAs */}
          <div className="space-y-5">
            <div className="inline-flex items-center gap-2 px-3.5 py-1.5 rounded-full bg-amber-500/15 border border-amber-500/35 text-amber-300 text-xs font-semibold tracking-wide">
              <Radio className="w-3.5 h-3.5 text-amber-400 animate-pulse" aria-hidden="true" />
              <span>{copy.liveBadge}</span>
            </div>

            <div className="space-y-2.5">
              <h2 className="text-2xl sm:text-3xl font-extrabold text-slate-50 tracking-tight leading-tight">
                {copy.demoTitle}
              </h2>
              <p className="text-sm sm:text-base text-slate-300 leading-relaxed max-w-2xl">
                {copy.demoSubtitle}
              </p>
            </div>

            {/* 3 Quick Steps */}
            <ul className="grid grid-cols-1 sm:grid-cols-3 gap-2.5 text-xs text-slate-300">
              {[copy.step1, copy.step2, copy.step3].map((step) => (
                <li
                  key={step}
                  className="flex items-start gap-2 rounded-xl bg-slate-950/70 border border-slate-800/90 px-3 py-2.5"
                >
                  <Sparkles className="w-3.5 h-3.5 text-amber-400 shrink-0 mt-0.5" aria-hidden="true" />
                  <span className="leading-snug">{step}</span>
                </li>
              ))}
            </ul>

            {/* Action Buttons (>= 48px touch targets) */}
            <div className="flex flex-wrap items-center gap-3 pt-1">
              <Button asChild variant="primary" className="min-h-12 px-6 text-sm sm:text-base font-bold">
                <Link href={directorHref}>
                  <Play className="w-4 h-4 fill-current" aria-hidden="true" />
                  <span>{copy.openDirectorCta}</span>
                </Link>
              </Button>

              <Button asChild variant="outline" className="min-h-12 px-5 text-sm border-slate-700 hover:border-amber-500/50">
                <a href={performerPath} target="_blank" rel="noopener noreferrer">
                  <ExternalLink className="w-4 h-4 text-amber-400" aria-hidden="true" />
                  <span>{copy.openSecondScreenCta}</span>
                </a>
              </Button>
            </div>
          </div>

          {/* Right Direct QR Card */}
          <div className="flex flex-col items-center justify-center rounded-2xl bg-slate-950/85 border border-slate-800 p-5 text-center space-y-3">
            <div className="flex items-center justify-between w-full gap-2 text-xs">
              <span className="inline-flex items-center gap-1.5 font-semibold text-amber-400">
                <QrCodeIcon className="w-3.5 h-3.5" aria-hidden="true" />
                {copy.qrCardLabel}
              </span>
              {demoId && (
                <button
                  type="button"
                  onClick={() => setCustomDemoId(createClientDemoId())}
                  aria-label={copy.refreshRoomAria}
                  title={copy.refreshRoomAria}
                  className="p-1.5 rounded-lg text-slate-400 hover:text-amber-400 hover:bg-slate-800 transition-colors cursor-pointer"
                >
                  <RefreshCw className="w-3.5 h-3.5" aria-hidden="true" />
                </button>
              )}
            </div>

            <div className="bg-white p-2.5 rounded-2xl shadow-lg shadow-black/40">
              {performerFullUrl ? (
                <QrCode
                  value={performerFullUrl}
                  size={168}
                  label={`${copy.qrCardLabel}: ${demoId}`}
                />
              ) : (
                <div className="w-[168px] h-[168px] rounded-xl bg-slate-100 flex items-center justify-center text-xs text-slate-500 px-3">
                  {copy.qrLoading}
                </div>
              )}
            </div>

            <div className="space-y-1">
              <div className="inline-flex items-center gap-1.5 px-2.5 py-0.5 rounded-full bg-amber-500/15 border border-amber-500/30 text-[11px] font-mono font-bold text-amber-300">
                <span>{copy.roomLabel}:</span>
                <span>{demoId ?? 'DEMO-....'}</span>
              </div>
              <p className="text-[11px] text-slate-400 leading-snug max-w-[220px]">
                {copy.qrCaption}
              </p>
            </div>
          </div>
        </div>
      </Card>

      {/* 2. B2B Value Proposition & Cross-Platform Cost Savings */}
      <div className="space-y-6">
        <div className="text-center max-w-3xl mx-auto space-y-3">
          <div className="inline-flex flex-wrap items-center justify-center gap-2">
            <span className="inline-flex items-center gap-1.5 px-3 py-1 rounded-full bg-slate-900 border border-slate-800 text-xs font-semibold text-amber-400">
              {copy.b2bBadge}
            </span>
            <span className="inline-flex items-center gap-1.5 px-3 py-1 rounded-full bg-slate-900 border border-slate-800 text-xs font-medium text-slate-300">
              <Tablet className="w-3.5 h-3.5 text-amber-400" aria-hidden="true" />
              <Smartphone className="w-3.5 h-3.5 text-amber-400" aria-hidden="true" />
              <Laptop className="w-3.5 h-3.5 text-amber-400" aria-hidden="true" />
              <span>{copy.devicesBadge}</span>
            </span>
          </div>

          <h2 className="text-2xl sm:text-3xl font-extrabold text-slate-100 tracking-tight">
            {copy.b2bTitle}
          </h2>
          <p className="text-sm sm:text-base text-slate-400 leading-relaxed">
            {copy.b2bSubtitle}
          </p>
        </div>

        {/* 3 B2B Use-Case Cards */}
        <div className="grid grid-cols-1 md:grid-cols-3 gap-5">
          {copy.useCases.map((item) => {
            const Icon = item.icon
            return (
              <Card
                key={item.id}
                className="flex flex-col justify-between border-slate-800/90 bg-slate-900/70 hover:border-amber-500/35 transition-colors p-6"
              >
                <div className="space-y-4">
                  <div className="flex items-center justify-between gap-2">
                    <div className="w-11 h-11 rounded-xl bg-amber-500/15 border border-amber-500/30 flex items-center justify-center text-amber-400">
                      <Icon className="w-5 h-5" aria-hidden="true" />
                    </div>
                    <span className="px-2.5 py-1 rounded-full bg-slate-950 border border-slate-800 text-[11px] font-semibold text-slate-300">
                      {item.tag}
                    </span>
                  </div>

                  <div className="space-y-2">
                    <h3 className="text-lg font-bold text-slate-100">{item.title}</h3>
                    <p className="text-sm text-slate-400 leading-relaxed">{item.description}</p>
                  </div>
                </div>

                <ul className="mt-5 pt-4 border-t border-slate-800/80 space-y-2">
                  {item.bullets.map((bullet) => (
                    <li
                      key={bullet}
                      className="flex items-start gap-2 text-xs text-slate-300"
                    >
                      <CheckCircle2
                        className="w-3.5 h-3.5 text-amber-400 shrink-0 mt-0.5"
                        aria-hidden="true"
                      />
                      <span>{bullet}</span>
                    </li>
                  ))}
                </ul>
              </Card>
            )
          })}
        </div>

        {/* Cost-Per-Musician B2B Highlight Banner */}
        <div className="rounded-2xl border border-amber-500/30 bg-gradient-to-r from-amber-500/10 via-slate-900/90 to-slate-900/90 p-5 sm:p-6 flex flex-col md:flex-row items-start md:items-center justify-between gap-5">
          <div className="space-y-1">
            <p className="text-xs font-semibold uppercase tracking-wider text-amber-400">
              {copy.savingsHighlightLabel}
            </p>
            <div className="flex flex-wrap items-baseline gap-2.5">
              <span className="text-2xl sm:text-3xl font-extrabold text-slate-50">
                {copy.savingsHighlightPrice}
              </span>
              <span className="text-xs sm:text-sm text-slate-400">
                {copy.savingsHighlightSub}
              </span>
            </div>
          </div>

          <div className="flex flex-wrap items-center gap-3 shrink-0">
            <Button asChild variant="outline" className="min-h-12 border-slate-700 hover:border-amber-500/50">
              <Link href={`/${locale}/pricing`}>
                <span>{copy.viewPlansCta}</span>
              </Link>
            </Button>
            <Button asChild variant="primary" className="min-h-12 font-bold">
              <Link href={`/${locale}/login?mode=register`}>
                <span>{copy.startTrialCta}</span>
                <ArrowRight className="w-4 h-4" aria-hidden="true" />
              </Link>
            </Button>
          </div>
        </div>
      </div>
    </section>
  )
}
