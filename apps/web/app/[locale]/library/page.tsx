'use client'

import React, { useEffect, useMemo, useState } from 'react'
import Link from 'next/link'
import { useRouter } from 'next/navigation'
import { useTranslations } from 'next-intl'
import { Button, Card, CardHeader, CardTitle, CardDescription, Input, STARTER_SCORES, type StarterScore, type StarterScoreCategory } from '@music-flow/ui'
import { createBrowserClient } from '@music-flow/supabase'
import { Search, Plus, Play, Filter, BookOpen, Clock, ArrowLeft, AlertCircle, Loader2, LogIn, FileText, Trash2, Fingerprint, CheckCircle2, CreditCard, Sparkles, Download, Music, X, Check } from 'lucide-react'
import { createRoomForVersion, fetchLatestVersion } from '../../../lib/rooms'
import { performWebAuthnRegister, isWebAuthnSupported } from '../../../lib/webauthn-client'
import LanguageSwitcher from '../../components/LanguageSwitcher'
import SubscriptionModal from '../../components/SubscriptionModal'

interface LibraryWork {
  id: string
  title: string
  composer: string | null
  catalog_reference: string | null
  key_signature: string | null
  time_signature: string | null
  default_tempo_bpm: number | null
  total_measures: number | null
}

export default function LibraryPage({ params }: { params: Promise<{ locale: string }> }) {
  const { locale } = React.use(params)
  const t = useTranslations('library')
  const tKeys = useTranslations('keySignatures')
  const tSub = useTranslations('subscription')
  const router = useRouter()
  const supabase = createBrowserClient()

  const [search, setSearch] = useState('')
  const [composerFilter, setComposerFilter] = useState('all')
  const [keyFilter, setKeyFilter] = useState('all')

  const [phase, setPhase] = useState<'loading' | 'ready'>('loading')
  const [isAnon, setIsAnon] = useState(false)
  const [loadError, setLoadError] = useState<string | null>(null)
  const [reloadKey, setReloadKey] = useState(0)
  const [works, setWorks] = useState<LibraryWork[]>([])
  const [startingWorkId, setStartingWorkId] = useState<string | null>(null)
  const [deletingWorkId, setDeletingWorkId] = useState<string | null>(null)
  const [actionError, setActionError] = useState<string | null>(null)
  const [passkeyStatus, setPasskeyStatus] = useState<string | null>(null)
  const [passkeyLoading, setPasskeyLoading] = useState(false)
  const [subModalOpen, setSubModalOpen] = useState(false)
  const [starterModalOpen, setStarterModalOpen] = useState(false)
  const [seedingSlug, setSeedingSlug] = useState<string | null>(null)
  const [seedingAndStartingSlug, setSeedingAndStartingSlug] = useState<string | null>(null)
  const [seedingAll, setSeedingAll] = useState(false)
  const [starterFeedback, setStarterFeedback] = useState<string | null>(null)

  const isEn = locale === 'en'
  const starterCopy = useMemo(
    () => ({
      sectionBadge: isEn ? '0-Friction Onboarding • Public Domain' : 'Inicio sin fricción • Dominio Público',
      sectionTitle: isEn
        ? 'Start in 10 seconds — Pre-synced Practice Scores'
        : 'Empieza en 10 segundos — Obras de Práctica Pre-sincronizadas',
      sectionSubtitle: isEn
        ? 'Multi-instrument MusicXML scores ready to open on your stand with live cursor and per-staff highlighting.'
        : 'Partituras MusicXML multi-instrumento listas para abrir en tu atril con cursor en vivo y resaltado por pentagrama.',
      importPackBtn: isEn ? 'Import Starter Pack (5)' : 'Importar paquete inicial (5)',
      importMissingBtn: isEn ? 'Import missing scores' : 'Importar obras faltantes',
      importingPack: isEn ? 'Importing pack…' : 'Importando paquete…',
      importOneBtn: isEn ? 'Import' : 'Importar',
      importingOne: isEn ? 'Importing…' : 'Importando…',
      loadAndStartBtn: isEn ? 'Load & Start Room' : 'Cargar e Iniciar Sala',
      startingBtn: isEn ? 'Opening room…' : 'Abriendo sala…',
      practiceScoresBtn: isEn ? 'Practice Scores' : 'Obras de Práctica',
      modalTitle: isEn ? 'Pre-synced Practice Scores' : 'Obras de Práctica Pre-sincronizadas',
      modalSubtitle: isEn
        ? 'Add public-domain MusicXML repertoire to your library in one click or launch a live rehearsal room right away.'
        : 'Agrega repertorio MusicXML de dominio público a tu biblioteca en un clic o inicia un ensayo sincronizado al instante.',
      alreadyInLibrary: isEn ? 'In library' : 'En tu biblioteca',
      closeModalAria: isEn ? 'Close practice scores modal' : 'Cerrar panel de obras de práctica',
      orUploadOwn: isEn ? 'Or upload your own PDF, image, or MusicXML' : 'O sube tu propia partitura en PDF, imagen o MusicXML',
      measuresShort: (n: number) => (isEn ? `${n} measures` : `${n} compases`),
      importedOneMsg: (title: string) =>
        isEn ? `“${title}” added to your library.` : `«${title}» se importó a tu biblioteca.`,
      importedManyMsg: (count: number) =>
        isEn
          ? `${count} practice score${count === 1 ? '' : 's'} ready in your library.`
          : `${count} ${count === 1 ? 'obra de práctica lista' : 'obras de práctica listas'} en tu biblioteca.`,
      allAlreadyImported: isEn
        ? 'All starter practice scores are already in your library.'
        : 'Todas las obras de práctica ya están en tu biblioteca.',
      importError: isEn
        ? 'Could not import the practice score. Please try again.'
        : 'No se pudo importar la obra de práctica. Inténtalo de nuevo.',
      categories: {
        classical: isEn ? 'Classical' : 'Clásica',
        worship: isEn ? 'Worship' : 'Worship',
        jazz: isEn ? 'Jazz / Band' : 'Jazz / Banda',
      } as Record<StarterScoreCategory, string>,
    }),
    [isEn]
  )

  useEffect(() => {
    if (!starterModalOpen) return
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key === 'Escape') setStarterModalOpen(false)
    }
    window.addEventListener('keydown', onKeyDown)
    return () => window.removeEventListener('keydown', onKeyDown)
  }, [starterModalOpen])

  const isStarterInLibrary = (starter: StarterScore) => {
    const refNorm = starter.catalogReference.trim().toLowerCase()
    const titleNorm = starter.title.trim().toLowerCase()
    const titleEnNorm = starter.titleEn.trim().toLowerCase()
    return works.some((w) => {
      const wRef = (w.catalog_reference || '').trim().toLowerCase()
      const wTitle = (w.title || '').trim().toLowerCase()
      return (refNorm && wRef === refNorm) || wTitle === titleNorm || wTitle === titleEnNorm
    })
  }

  const missingStarterSlugs = useMemo(
    () => STARTER_SCORES.filter((s) => !isStarterInLibrary(s)).map((s) => s.slug),
    // eslint-disable-next-line react-hooks/exhaustive-deps
    [works]
  )

  const callSeedStarterApi = async (payload: { slug?: string; slugs?: string[]; seedAll?: boolean }) => {
    const { data: sessionData } = await supabase.auth.getSession()
    const token = sessionData.session?.access_token
    if (!token) {
      router.push(`/${locale}/login?next=${encodeURIComponent(`/${locale}/library`)}`)
      return null
    }

    const res = await fetch('/api/scores/seed-starter', {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        Authorization: `Bearer ${token}`,
      },
      body: JSON.stringify(payload),
    })

    const json = await res.json()
    if (!res.ok || !json.ok) {
      throw new Error(json.error || starterCopy.importError)
    }
    return json.seeded as Array<{
      slug: string
      workId: string
      versionId: string
      title: string
      alreadyExisted: boolean
    }>
  }

  const handleImportStarter = async (starter: StarterScore) => {
    setActionError(null)
    setStarterFeedback(null)
    setSeedingSlug(starter.slug)
    try {
      const seeded = await callSeedStarterApi({ slug: starter.slug })
      if (!seeded) return
      setReloadKey((k) => k + 1)
      const label = isEn ? starter.titleEn : starter.title
      setStarterFeedback(starterCopy.importedOneMsg(label))
      setTimeout(() => setStarterFeedback(null), 5000)
    } catch (e: any) {
      setActionError(e?.message || starterCopy.importError)
    } finally {
      setSeedingSlug(null)
    }
  }

  const handleImportStarterPack = async (onlyMissing = false) => {
    setActionError(null)
    setStarterFeedback(null)
    const targetSlugs = onlyMissing ? missingStarterSlugs : STARTER_SCORES.map((s) => s.slug)
    if (targetSlugs.length === 0) {
      setStarterFeedback(starterCopy.allAlreadyImported)
      setTimeout(() => setStarterFeedback(null), 4000)
      return
    }
    setSeedingAll(true)
    try {
      const seeded = await callSeedStarterApi(onlyMissing ? { slugs: targetSlugs } : { seedAll: true })
      if (!seeded) return
      setReloadKey((k) => k + 1)
      setStarterFeedback(starterCopy.importedManyMsg(seeded.length))
      setTimeout(() => setStarterFeedback(null), 5000)
      if (starterModalOpen) setStarterModalOpen(false)
    } catch (e: any) {
      setActionError(e?.message || starterCopy.importError)
    } finally {
      setSeedingAll(false)
    }
  }

  const handleLoadAndStartStarter = async (starter: StarterScore) => {
    setActionError(null)
    setSeedingAndStartingSlug(starter.slug)
    try {
      const seeded = await callSeedStarterApi({ slug: starter.slug })
      if (!seeded || seeded.length === 0) return
      const item = seeded[0]
      const roomRes = await createRoomForVersion(supabase, item.versionId, starter.defaultTempoBpm)
      if (!roomRes.ok) {
        if (roomRes.kind === 'auth') {
          router.push(`/${locale}/login`)
          return
        }
        setActionError(roomRes.message)
        return
      }
      router.push(`/${locale}/session/${roomRes.roomCode}`)
    } catch (e: any) {
      setActionError(e?.message || t('startRoomError'))
    } finally {
      setSeedingAndStartingSlug(null)
    }
  }

  const categoryBadgeClass = (category: StarterScoreCategory) => {
    if (category === 'worship') return 'bg-sky-500/10 text-sky-300 border-sky-500/25'
    if (category === 'jazz') return 'bg-violet-500/10 text-violet-300 border-violet-500/25'
    return 'bg-amber-500/10 text-amber-300 border-amber-500/25'
  }

  useEffect(() => {
    let cancelled = false

    const loadWorks = async () => {
      const { data: authData } = await supabase.auth.getUser()
      if (cancelled) return
      if (!authData.user) {
        setIsAnon(true)
        router.replace(
          `/${locale}/login?next=${encodeURIComponent(`/${locale}/library`)}&reason=auth_required`
        )
        return
      }
      setIsAnon(false)

      const { data, error } = await supabase
        .from('works')
        .select('id, title, composer, catalog_reference, key_signature, time_signature, default_tempo_bpm, total_measures')
        .order('created_at', { ascending: false })

      if (cancelled) return
      if (error) {
        setLoadError(t('loadError', { error: error.message }))
      } else {
        setWorks((data ?? []) as LibraryWork[])
        setLoadError(null)
      }
      setPhase('ready')
    }

    void loadWorks()
    return () => {
      cancelled = true
    }
  }, [supabase, reloadKey, locale, router, t])

  const composers = useMemo(
    () => Array.from(new Set(works.map((w) => w.composer).filter((c): c is string => !!c))).sort(),
    [works]
  )
  const keys = useMemo(
    () => Array.from(new Set(works.map((w) => w.key_signature).filter((k): k is string => !!k))).sort(),
    [works]
  )

  const normalizeText = (text: string) =>
    text
      .normalize('NFD')
      .replace(/[\u0300-\u036f]/g, '')
      .toLowerCase()

  const filteredWorks = works.filter((work) => {
    const haystack = normalizeText(`${work.title} ${work.composer ?? ''} ${work.catalog_reference ?? ''}`)
    const matchesSearch = !search.trim() || haystack.includes(normalizeText(search))
    const matchesComposer = composerFilter === 'all' || work.composer === composerFilter
    const matchesKey = keyFilter === 'all' || work.key_signature === keyFilter
    return matchesSearch && matchesComposer && matchesKey
  })

  const handleStartSessionWithWork = async (work: LibraryWork) => {
    setActionError(null)
    setStartingWorkId(work.id)
    try {
      const version = await fetchLatestVersion(supabase, work.id)
      if (!version) {
        setActionError(t('noVersionsError', { title: work.title }))
        return
      }
      const result = await createRoomForVersion(supabase, version.id, work.default_tempo_bpm)
      if (!result.ok) {
        if (result.kind === 'auth') {
          router.push(`/${locale}/login`)
          return
        }
        setActionError(result.message)
        return
      }
      router.push(`/${locale}/session/${result.roomCode}`)
    } catch (e: any) {
      setActionError(e?.message || t('startRoomError'))
    } finally {
      setStartingWorkId(null)
    }
  }

  const handleDeleteWork = async (workId: string) => {
    if (!window.confirm(t('confirmDelete'))) {
      return
    }
    setActionError(null)
    setDeletingWorkId(workId)
    try {
      const { error } = await supabase.from('works').delete().eq('id', workId)
      if (error) throw new Error(error.message)
      setWorks((prev) => prev.filter((w) => w.id !== workId))
    } catch (e: any) {
      setActionError(e?.message || t('deleteError'))
    } finally {
      setDeletingWorkId(null)
    }
  }

  const handleLinkDevicePasskey = async () => {
    setActionError(null)
    setPasskeyStatus(null)
    setPasskeyLoading(true)

    try {
      const { data: authData } = await supabase.auth.getUser()
      if (!authData.user || !authData.user.email) {
        setActionError(t('passkeyAuthError'))
        return
      }

      const res = await performWebAuthnRegister({
        email: authData.user.email,
        fullName: authData.user.user_metadata?.full_name,
      })

      if (res.cancelled) {
        return
      }

      if (!res.ok) {
        setActionError(res.error || t('passkeyLinkError'))
        return
      }

      setPasskeyStatus(t('passkeyLinkedSuccess'))
      setTimeout(() => setPasskeyStatus(null), 5000)
    } catch (e: any) {
      setActionError(e?.message || t('passkeyError'))
    } finally {
      setPasskeyLoading(false)
    }
  }

  return (

    <main className="min-h-screen bg-slate-950 p-6 sm:p-10">
      <div className="max-w-6xl mx-auto">
        {/* Top Header */}
        <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-4 mb-8">
          <div className="flex items-center gap-3">
            <Link href={`/${locale}`} className="text-slate-400 hover:text-amber-400 transition-colors">
              <ArrowLeft className="w-5 h-5" />
            </Link>
            <div>
              <h1 className="text-2xl sm:text-3xl font-bold text-slate-100 flex items-center gap-2">
                <BookOpen className="w-7 h-7 text-amber-500" />
                {t('title')}
              </h1>
              <p className="text-sm text-slate-400">{t('subtitle')}</p>
            </div>
          </div>

          <div className="flex items-center gap-2.5 flex-wrap">
            <LanguageSwitcher />
            {!isAnon && phase === 'ready' && isWebAuthnSupported() && (
              <Button
                type="button"
                variant="secondary"
                size="md"
                onClick={handleLinkDevicePasskey}
                disabled={passkeyLoading}
                className="border-slate-800 hover:border-amber-500/40 text-xs sm:text-sm"
              >
                <Fingerprint className="w-4 h-4 mr-1.5 text-amber-400" />
                <span>{passkeyLoading ? t('activatingPasskey') : t('linkPasskey')}</span>
              </Button>
            )}

            {!isAnon && phase === 'ready' && works.length > 0 && (
              <Button
                type="button"
                variant="secondary"
                size="md"
                onClick={() => setStarterModalOpen(true)}
                className="border-amber-500/30 bg-amber-500/10 text-amber-300 hover:bg-amber-500/20 hover:border-amber-400/60 text-xs sm:text-sm"
              >
                <Sparkles className="w-4 h-4 mr-1.5 text-amber-400" />
                <span>{starterCopy.practiceScoresBtn}</span>
              </Button>
            )}

            {!isAnon && phase === 'ready' && (
              <Button
                type="button"
                variant="secondary"
                size="md"
                onClick={() => setSubModalOpen(true)}
                className="border-slate-800 hover:border-amber-500/40 text-xs sm:text-sm"
              >
                <CreditCard className="w-4 h-4 mr-1.5 text-amber-400" />
                <span>{tSub('mySubscription')}</span>
              </Button>
            )}

            <Button asChild variant="primary" size="md">
              <Link href={`/${locale}/upload`}>
                <Plus className="w-4 h-4 mr-1.5" />
                {t('uploadNew')}
              </Link>
            </Button>
          </div>
        </div>

        {passkeyStatus && (
          <div className="mb-6 flex items-center gap-2 rounded-xl border border-emerald-500/40 bg-emerald-950/20 px-4 py-3 text-sm text-emerald-300">
            <CheckCircle2 className="w-4 h-4 shrink-0 text-emerald-400" />
            <span>{passkeyStatus}</span>
          </div>
        )}

        {starterFeedback && (
          <div className="mb-6 flex items-center gap-2 rounded-xl border border-emerald-500/40 bg-emerald-950/20 px-4 py-3 text-sm text-emerald-300">
            <CheckCircle2 className="w-4 h-4 shrink-0 text-emerald-400" />
            <span>{starterFeedback}</span>
          </div>
        )}

        {actionError && (
          <div className="mb-6 flex items-start gap-2 rounded-xl border border-rose-500/40 bg-rose-950/20 px-4 py-3 text-sm text-rose-300">
            <AlertCircle className="w-4 h-4 mt-0.5 shrink-0" />
            <span>{actionError}</span>
          </div>
        )}

        {phase === 'loading' && (
          <div className="flex items-center justify-center gap-3 py-24 text-slate-400 text-sm">
            <Loader2 className="w-5 h-5 animate-spin text-amber-400" />
            <span>{t('loading')}</span>
          </div>
        )}

        {phase === 'ready' && isAnon && (
          <div className="py-20 flex flex-col items-center text-center gap-4">
            <div className="w-14 h-14 rounded-2xl bg-amber-500/10 border border-amber-500/30 flex items-center justify-center">
              <LogIn className="w-7 h-7 text-amber-400" />
            </div>
            <div className="space-y-1">
              <h2 className="text-lg font-bold text-slate-100">{t('loginPromptTitle')}</h2>
              <p className="text-sm text-slate-400 max-w-md">
                {t('loginPromptDesc')}
              </p>
            </div>
            <Button asChild variant="primary" size="md">
              <Link href={`/${locale}/login`}>{t('loginButton')}</Link>
            </Button>
          </div>
        )}

        {phase === 'ready' && !isAnon && loadError && (
          <div className="py-20 flex flex-col items-center text-center gap-4">
            <AlertCircle className="w-8 h-8 text-rose-400" />
            <p className="text-sm text-slate-400 max-w-md">{loadError}</p>
            <Button variant="outline" size="md" onClick={() => setReloadKey((k) => k + 1)}>
              {t('retry')}
            </Button>
          </div>
        )}

        {phase === 'ready' && !isAnon && !loadError && (
          <>
            {works.length === 0 ? (
              <div className="space-y-8 py-4">
                {/* Featured 0-Friction Onboarding: Pre-synced Starter Scores */}
                <section className="rounded-3xl border border-amber-500/30 bg-gradient-to-br from-slate-900 via-slate-900/95 to-amber-950/20 p-6 sm:p-8 shadow-2xl shadow-black/40">
                  <div className="flex flex-col lg:flex-row lg:items-center justify-between gap-4 mb-6">
                    <div className="space-y-2">
                      <span className="inline-flex items-center gap-1.5 px-3 py-1 rounded-full bg-amber-500/15 border border-amber-500/30 text-amber-300 text-xs font-semibold">
                        <Sparkles className="w-3.5 h-3.5" />
                        {starterCopy.sectionBadge}
                      </span>
                      <h2 className="text-xl sm:text-2xl font-bold text-slate-100">
                        {starterCopy.sectionTitle}
                      </h2>
                      <p className="text-sm text-slate-400 max-w-2xl">
                        {starterCopy.sectionSubtitle}
                      </p>
                    </div>

                    <div className="flex flex-wrap items-center gap-2.5 shrink-0">
                      <Button
                        type="button"
                        variant="primary"
                        size="md"
                        disabled={seedingAll || Boolean(seedingSlug) || Boolean(seedingAndStartingSlug)}
                        onClick={() => void handleImportStarterPack(false)}
                      >
                        {seedingAll ? (
                          <Loader2 className="w-4 h-4 mr-1.5 animate-spin" />
                        ) : (
                          <Download className="w-4 h-4 mr-1.5" />
                        )}
                        {seedingAll ? starterCopy.importingPack : starterCopy.importPackBtn}
                      </Button>
                    </div>
                  </div>

                  <div className="grid grid-cols-1 md:grid-cols-2 lg:grid-cols-3 gap-4">
                    {STARTER_SCORES.map((starter) => {
                      const isImportingThis = seedingSlug === starter.slug
                      const isStartingThis = seedingAndStartingSlug === starter.slug
                      const busy = seedingAll || Boolean(seedingSlug) || Boolean(seedingAndStartingSlug)

                      return (
                        <div
                          key={starter.slug}
                          className="rounded-2xl border border-slate-800 bg-slate-950/80 hover:border-amber-500/40 transition-all p-5 flex flex-col justify-between gap-4"
                        >
                          <div className="space-y-3">
                            <div className="flex items-center justify-between gap-2">
                              <span
                                className={`px-2.5 py-0.5 rounded-full border text-[11px] font-semibold ${categoryBadgeClass(starter.category)}`}
                              >
                                {starterCopy.categories[starter.category]}
                              </span>
                              <span className="text-xs text-slate-400 font-mono flex items-center gap-1">
                                <Clock className="w-3 h-3 text-amber-400/80" />
                                {starter.timeSignature} • {starter.defaultTempoBpm} BPM
                              </span>
                            </div>

                            <div>
                              <h3 className="text-base font-bold text-slate-100 leading-snug">
                                {isEn ? starter.titleEn : starter.title}
                              </h3>
                              <p className="text-xs text-slate-400 font-medium mt-0.5">
                                {starter.composer} • {starter.catalogReference}
                              </p>
                            </div>

                            <p className="text-xs text-slate-400 leading-relaxed">
                              {isEn ? starter.descriptionEn : starter.descriptionEs}
                            </p>

                            <div className="flex flex-wrap gap-1.5">
                              {starter.instruments.map((inst) => (
                                <span
                                  key={inst}
                                  className="inline-flex items-center gap-1 px-2 py-0.5 rounded-md bg-slate-900 border border-slate-800 text-[11px] text-slate-300"
                                >
                                  <Music className="w-2.5 h-2.5 text-amber-400/80" />
                                  {inst}
                                </span>
                              ))}
                            </div>
                          </div>

                          <div className="pt-3 border-t border-slate-800/80 space-y-2.5">
                            <div className="flex items-center justify-between text-[11px] text-slate-500 font-mono">
                              <span>
                                {tKeys.has(starter.keySignature)
                                  ? tKeys(starter.keySignature)
                                  : starter.keySignature}
                              </span>
                              <span>{starterCopy.measuresShort(starter.totalMeasures)}</span>
                            </div>

                            <div className="grid grid-cols-2 gap-2">
                              <Button
                                type="button"
                                variant="secondary"
                                size="sm"
                                disabled={busy}
                                onClick={() => void handleImportStarter(starter)}
                                className="w-full min-h-[40px] text-xs"
                              >
                                {isImportingThis ? (
                                  <Loader2 className="w-3.5 h-3.5 mr-1 animate-spin" />
                                ) : (
                                  <Download className="w-3.5 h-3.5 mr-1" />
                                )}
                                {isImportingThis ? starterCopy.importingOne : starterCopy.importOneBtn}
                              </Button>

                              <Button
                                type="button"
                                variant="primary"
                                size="sm"
                                disabled={busy}
                                onClick={() => void handleLoadAndStartStarter(starter)}
                                className="w-full min-h-[40px] text-xs"
                              >
                                {isStartingThis ? (
                                  <Loader2 className="w-3.5 h-3.5 mr-1 animate-spin" />
                                ) : (
                                  <Play className="w-3.5 h-3.5 mr-1" />
                                )}
                                {isStartingThis ? starterCopy.startingBtn : starterCopy.loadAndStartBtn}
                              </Button>
                            </div>
                          </div>
                        </div>
                      )
                    })}
                  </div>
                </section>

                {/* Own Score Upload CTA */}
                <div className="rounded-2xl border border-slate-800 bg-slate-900/50 p-6 sm:p-8 flex flex-col sm:flex-row items-center justify-between gap-4">
                  <div className="flex items-center gap-4 text-center sm:text-left flex-col sm:flex-row">
                    <div className="w-12 h-12 rounded-2xl bg-slate-800 border border-slate-700 flex items-center justify-center shrink-0">
                      <FileText className="w-6 h-6 text-amber-400" />
                    </div>
                    <div className="space-y-1">
                      <h3 className="text-base font-bold text-slate-100">{t('emptyTitle')}</h3>
                      <p className="text-xs sm:text-sm text-slate-400 max-w-lg">
                        {starterCopy.orUploadOwn} — {t('emptyDesc')}
                      </p>
                    </div>
                  </div>
                  <Button asChild variant="outline" size="md" className="shrink-0">
                    <Link href={`/${locale}/upload`}>
                      <Plus className="w-4 h-4 mr-1.5" />
                      {t('uploadFirst')}
                    </Link>
                  </Button>
                </div>
              </div>
            ) : (
              <>
                {/* Filters & Search */}
                <div className="grid grid-cols-1 sm:grid-cols-3 gap-4 mb-8">
                  <div className="sm:col-span-1">
                    <Input
                      type="text"
                      placeholder={t('searchPlaceholder')}
                      value={search}
                      onChange={(e) => setSearch(e.target.value)}
                      leftIcon={<Search className="w-4 h-4" />}
                    />
                  </div>

                  <div className="relative">
                    <Filter className="w-4 h-4 text-slate-500 absolute left-3.5 top-3.5" />
                    <select
                      value={composerFilter}
                      onChange={(e) => setComposerFilter(e.target.value)}
                      aria-label={t('filterComposerAria')}
                      className="w-full h-11 pl-10 pr-4 rounded-xl bg-slate-900 border border-slate-800 text-slate-100 focus:outline-none focus:border-amber-500 text-sm appearance-none"
                    >
                      <option value="all">{t('allComposers')}</option>
                      {composers.map((c) => (
                        <option key={c} value={c}>
                          {c}
                        </option>
                      ))}
                    </select>
                  </div>

                  <div className="relative">
                    <Filter className="w-4 h-4 text-slate-500 absolute left-3.5 top-3.5" />
                    <select
                      value={keyFilter}
                      onChange={(e) => setKeyFilter(e.target.value)}
                      aria-label={t('filterKeyAria')}
                      className="w-full h-11 pl-10 pr-4 rounded-xl bg-slate-900 border border-slate-800 text-slate-100 focus:outline-none focus:border-amber-500 text-sm appearance-none"
                    >
                      <option value="all">{t('allKeys')}</option>
                      {keys.map((k) => (
                        <option key={k} value={k}>
                          {tKeys.has(k) ? tKeys(k) : k}
                        </option>
                      ))}
                    </select>
                  </div>
                </div>

                {/* Work Grid */}
                <div className="grid grid-cols-1 md:grid-cols-2 lg:grid-cols-3 gap-6">
                  {filteredWorks.map((work) => (
                    <Card key={work.id} className="flex flex-col justify-between hover:border-amber-500/40 transition-all group">
                      <CardHeader>
                        <div className="flex items-center justify-between mb-2 gap-2">
                          <span className="px-2.5 py-0.5 rounded-full bg-amber-500/10 text-amber-400 text-xs font-semibold border border-amber-500/20 truncate">
                            {work.catalog_reference ||
                              (work.key_signature && tKeys.has(work.key_signature)
                                ? tKeys(work.key_signature)
                                : work.key_signature) ||
                              t('workFallbackBadge')}
                          </span>
                          <span className="text-xs text-slate-500 flex items-center gap-1 shrink-0">
                            <Clock className="w-3 h-3" />
                            {[work.time_signature, work.default_tempo_bpm ? `${work.default_tempo_bpm} BPM` : null]
                              .filter(Boolean)
                              .join(' • ') || '—'}
                          </span>
                        </div>
                        <CardTitle className="text-lg group-hover:text-amber-400 transition-colors">{work.title}</CardTitle>
                        <CardDescription className="text-slate-400 font-medium">{work.composer || t('unknownComposer')}</CardDescription>
                      </CardHeader>

                      <div className="pt-4 border-t border-slate-800/80 flex items-center justify-between gap-3">
                        <span className="text-xs text-slate-500 font-mono">
                          {work.total_measures ? t('measuresCount', { count: work.total_measures }) : t('measuresUndefined')}
                        </span>
                        <div className="flex items-center gap-2">
                          <Link
                            href={`/${locale}/library/${work.id}`}
                            title={t('editMetadataTitle')}
                            className="p-2 rounded-xl text-slate-400 hover:text-amber-400 hover:bg-slate-850 transition-colors"
                          >
                            <FileText className="w-4 h-4" />
                          </Link>
                          <button
                            type="button"
                            onClick={() => void handleDeleteWork(work.id)}
                            disabled={deletingWorkId === work.id}
                            title={t('deleteWorkTitle')}
                            className="p-2 rounded-xl text-slate-500 hover:text-rose-400 hover:bg-rose-950/20 transition-colors"
                          >
                            {deletingWorkId === work.id ? (
                              <Loader2 className="w-4 h-4 animate-spin text-rose-400" />
                            ) : (
                              <Trash2 className="w-4 h-4" />
                            )}
                          </button>
                          <Button
                            onClick={() => void handleStartSessionWithWork(work)}
                            variant="primary"
                            size="sm"
                            disabled={startingWorkId === work.id}
                          >
                            {startingWorkId === work.id ? (
                              <Loader2 className="w-3.5 h-3.5 mr-1 animate-spin" />
                            ) : (
                              <Play className="w-3.5 h-3.5 mr-1" />
                            )}
                            {t('startRoom')}
                          </Button>
                        </div>
                      </div>

                    </Card>
                  ))}
                </div>

                {filteredWorks.length === 0 && (
                  <p className="text-center text-sm text-slate-500 py-10">
                    {t('noMatches')}
                  </p>
                )}
              </>
            )}
          </>
        )}

        {starterModalOpen && (
          <div
            role="dialog"
            aria-modal="true"
            aria-labelledby="starter-scores-modal-title"
            className="fixed inset-0 z-50 flex items-center justify-center bg-slate-950/80 backdrop-blur-sm p-4"
            onClick={() => setStarterModalOpen(false)}
          >
            <div
              className="w-full max-w-4xl max-h-[88vh] overflow-y-auto rounded-3xl border border-amber-500/30 bg-slate-900 p-6 sm:p-7 shadow-2xl"
              onClick={(e) => e.stopPropagation()}
            >
              <div className="flex items-start justify-between gap-4 pb-4 border-b border-slate-800">
                <div className="space-y-1">
                  <span className="inline-flex items-center gap-1.5 px-2.5 py-0.5 rounded-full bg-amber-500/15 border border-amber-500/30 text-amber-300 text-[11px] font-semibold">
                    <Sparkles className="w-3 h-3" />
                    {starterCopy.sectionBadge}
                  </span>
                  <h2 id="starter-scores-modal-title" className="text-xl font-bold text-slate-100">
                    {starterCopy.modalTitle}
                  </h2>
                  <p className="text-xs sm:text-sm text-slate-400">
                    {starterCopy.modalSubtitle}
                  </p>
                </div>

                <button
                  type="button"
                  onClick={() => setStarterModalOpen(false)}
                  aria-label={starterCopy.closeModalAria}
                  className="p-2 rounded-xl text-slate-400 hover:text-slate-100 hover:bg-slate-800 transition-colors shrink-0"
                >
                  <X className="w-5 h-5" />
                </button>
              </div>

              {missingStarterSlugs.length > 0 && (
                <div className="mt-4 flex flex-wrap items-center justify-between gap-3 rounded-2xl border border-slate-800 bg-slate-950/70 px-4 py-3">
                  <span className="text-xs text-slate-300">
                    {isEn
                      ? `${missingStarterSlugs.length} practice score${missingStarterSlugs.length === 1 ? '' : 's'} available to add.`
                      : `${missingStarterSlugs.length} ${missingStarterSlugs.length === 1 ? 'obra de práctica disponible' : 'obras de práctica disponibles'} para importar.`}
                  </span>
                  <Button
                    type="button"
                    variant="primary"
                    size="sm"
                    disabled={seedingAll || Boolean(seedingSlug) || Boolean(seedingAndStartingSlug)}
                    onClick={() => void handleImportStarterPack(true)}
                  >
                    {seedingAll ? (
                      <Loader2 className="w-3.5 h-3.5 mr-1.5 animate-spin" />
                    ) : (
                      <Download className="w-3.5 h-3.5 mr-1.5" />
                    )}
                    {seedingAll ? starterCopy.importingPack : starterCopy.importMissingBtn}
                  </Button>
                </div>
              )}

              <div className="mt-5 grid grid-cols-1 md:grid-cols-2 gap-4">
                {STARTER_SCORES.map((starter) => {
                  const alreadyOwned = isStarterInLibrary(starter)
                  const isImportingThis = seedingSlug === starter.slug
                  const isStartingThis = seedingAndStartingSlug === starter.slug
                  const busy = seedingAll || Boolean(seedingSlug) || Boolean(seedingAndStartingSlug)

                  return (
                    <div
                      key={starter.slug}
                      className="rounded-2xl border border-slate-800 bg-slate-950/80 p-4 flex flex-col justify-between gap-3"
                    >
                      <div className="space-y-2">
                        <div className="flex items-center justify-between gap-2">
                          <div className="flex items-center gap-1.5">
                            <span
                              className={`px-2 py-0.5 rounded-full border text-[11px] font-semibold ${categoryBadgeClass(starter.category)}`}
                            >
                              {starterCopy.categories[starter.category]}
                            </span>
                            {alreadyOwned && (
                              <span className="inline-flex items-center gap-1 px-2 py-0.5 rounded-full bg-emerald-500/15 border border-emerald-500/30 text-emerald-300 text-[11px] font-semibold">
                                <Check className="w-3 h-3" />
                                {starterCopy.alreadyInLibrary}
                              </span>
                            )}
                          </div>
                          <span className="text-[11px] text-slate-400 font-mono">
                            {starter.timeSignature} • {starter.defaultTempoBpm} BPM
                          </span>
                        </div>

                        <div>
                          <h3 className="text-sm font-bold text-slate-100">
                            {isEn ? starter.titleEn : starter.title}
                          </h3>
                          <p className="text-xs text-slate-400">
                            {starter.composer} • {starter.catalogReference} • {starterCopy.measuresShort(starter.totalMeasures)}
                          </p>
                        </div>

                        <div className="flex flex-wrap gap-1">
                          {starter.instruments.map((inst) => (
                            <span
                              key={inst}
                              className="px-2 py-0.5 rounded bg-slate-900 border border-slate-800 text-[10px] text-slate-300"
                            >
                              {inst}
                            </span>
                          ))}
                        </div>
                      </div>

                      <div className="flex items-center gap-2 pt-2 border-t border-slate-800/80">
                        {!alreadyOwned && (
                          <Button
                            type="button"
                            variant="secondary"
                            size="sm"
                            disabled={busy}
                            onClick={() => void handleImportStarter(starter)}
                            className="flex-1 min-h-[38px] text-xs"
                          >
                            {isImportingThis ? (
                              <Loader2 className="w-3.5 h-3.5 mr-1 animate-spin" />
                            ) : (
                              <Download className="w-3.5 h-3.5 mr-1" />
                            )}
                            {isImportingThis ? starterCopy.importingOne : starterCopy.importOneBtn}
                          </Button>
                        )}
                        <Button
                          type="button"
                          variant="primary"
                          size="sm"
                          disabled={busy}
                          onClick={() => void handleLoadAndStartStarter(starter)}
                          className="flex-1 min-h-[38px] text-xs"
                        >
                          {isStartingThis ? (
                            <Loader2 className="w-3.5 h-3.5 mr-1 animate-spin" />
                          ) : (
                            <Play className="w-3.5 h-3.5 mr-1" />
                          )}
                          {isStartingThis ? starterCopy.startingBtn : starterCopy.loadAndStartBtn}
                        </Button>
                      </div>
                    </div>
                  )
                })}
              </div>
            </div>
          </div>
        )}

        <SubscriptionModal
          isOpen={subModalOpen}
          onClose={() => setSubModalOpen(false)}
          locale={locale}
        />
      </div>
    </main>
  )
}
