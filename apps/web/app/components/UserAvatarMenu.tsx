'use client'

import React, { useCallback, useEffect, useId, useRef, useState, useSyncExternalStore } from 'react'
import Link from 'next/link'
import { usePathname, useRouter } from 'next/navigation'
import { useLocale, useTranslations } from 'next-intl'
import type { User as SupabaseUser } from '@supabase/supabase-js'
import { createBrowserClient, type Database } from '@music-flow/supabase'
import { useAuthStore } from '@music-flow/stores'
import { locales, type Locale } from '@music-flow/i18n'
import {
  User,
  BookOpen,
  CreditCard,
  LogOut,
  Upload,
  Radio,
  Fingerprint,
  Download,
  Globe,
  Check,
  Loader2,
  Sparkles,
} from 'lucide-react'
import SubscriptionModal from './SubscriptionModal'
import { performWebAuthnRegister, isWebAuthnSupported } from '../../lib/webauthn-client'

type Profile = Database['public']['Tables']['profiles']['Row']

interface PlanSummary {
  label: string
  badgeTone: 'amber' | 'emerald' | 'sky' | 'slate'
}

function extractOAuthAvatarUrl(user: SupabaseUser | null | undefined): string | null {
  if (!user) return null
  const meta = user.user_metadata as Record<string, unknown> | undefined
  const identities = Array.isArray(user.identities) ? user.identities : []
  const googleIdentity = identities.find((id) => id.provider === 'google')

  const candidates: unknown[] = [
    meta?.avatar_url,
    meta?.picture,
    googleIdentity?.identity_data?.avatar_url,
    googleIdentity?.identity_data?.picture,
    ...identities.flatMap((id) => [id.identity_data?.avatar_url, id.identity_data?.picture]),
  ]

  for (const candidate of candidates) {
    if (typeof candidate === 'string') {
      const trimmed = candidate.trim()
      if (/^https?:\/\//i.test(trimmed)) {
        return trimmed
      }
    }
  }
  return null
}

function subscribeStandalone(callback: () => void) {
  if (typeof window === 'undefined') return () => {}
  const mql = window.matchMedia('(display-mode: standalone)')
  mql.addEventListener('change', callback)
  window.addEventListener('appinstalled', callback)
  return () => {
    mql.removeEventListener('change', callback)
    window.removeEventListener('appinstalled', callback)
  }
}

function getStandaloneSnapshot() {
  if (typeof window === 'undefined') return true
  return (
    window.matchMedia('(display-mode: standalone)').matches ||
    (navigator as unknown as { standalone?: boolean }).standalone === true ||
    document.referrer.includes('android-app://')
  )
}

function getStandaloneServerSnapshot() {
  return true
}

function subscribeNoop() {
  return () => {}
}

export default function UserAvatarMenu() {
  const locale = useLocale() as Locale
  const t = useTranslations('userMenu')
  const pathname = usePathname()
  const router = useRouter()
  const supabase = createBrowserClient()

  const baseId = useId()
  const triggerId = `user-avatar-trigger-${baseId}`
  const menuId = `user-avatar-menu-${baseId}`

  const triggerRef = useRef<HTMLButtonElement>(null)
  const popoverRef = useRef<HTMLDivElement>(null)
  const focusgroupRef = useRef<HTMLDivElement>(null)
  const enterOnOpenRef = useRef<'first' | 'last' | null>(null)
  const pointerPressedRef = useRef(false)

  const [authUser, setAuthUser] = useState<SupabaseUser | null>(null)
  const [profile, setProfile] = useState<Profile | null>(null)
  const [imgError, setImgError] = useState(false)
  const [isOpen, setIsOpen] = useState(false)
  const [subModalOpen, setSubModalOpen] = useState(false)
  const [planSummary, setPlanSummary] = useState<PlanSummary | null>(null)
  const [signingOut, setSigningOut] = useState(false)
  const [passkeyLoading, setPasskeyLoading] = useState(false)
  const [passkeyDone, setPasskeyDone] = useState(false)

  const isStandalone = useSyncExternalStore(
    subscribeStandalone,
    getStandaloneSnapshot,
    getStandaloneServerSnapshot
  )

  const webAuthnSupported = useSyncExternalStore(
    subscribeNoop,
    () => isWebAuthnSupported(),
    () => false
  )

  const fetchPlanSummary = useCallback(async () => {
    try {
      const { data: sessionData } = await supabase.auth.getSession()
      const token = sessionData.session?.access_token
      if (!token) return

      const res = await fetch('/api/subscription/status', {
        headers: { Authorization: `Bearer ${token}` },
      })
      const json = await res.json()
      if (!res.ok || !json.ok) return

      if (json.subscription?.isActive) {
        const rawName = String(json.subscription.planName || 'Pro')
        const shortName = rawName.replace(/\s*\([^)]*\)\s*/g, '').trim() || rawName
        setPlanSummary({
          label: json.isCourtesy ? `${shortName} · ${t('planCourtesy')}` : shortName,
          badgeTone: json.isCourtesy ? 'amber' : 'emerald',
        })
      } else if (json.isTrialActive && typeof json.trialDaysLeft === 'number') {
        setPlanSummary({
          label: t('planFreeTrial', { days: json.trialDaysLeft }),
          badgeTone: 'sky',
        })
      } else {
        setPlanSummary({
          label: t('planFree'),
          badgeTone: 'slate',
        })
      }
    } catch {
      // Non-blocking plan badge fetch
    }
  }, [supabase, t])

  // Hydrate authenticated user, profile, Google OAuth avatar, and Zustand store
  useEffect(() => {
    let mounted = true

    const syncSessionUser = async (user: SupabaseUser | null) => {
      if (!mounted) return
      if (!user) {
        setAuthUser(null)
        setProfile(null)
        setPlanSummary(null)
        setImgError(false)
        useAuthStore.getState().setAuth(null, null)
        return
      }

      setAuthUser(user)
      setImgError(false)

      const oauthAvatar = extractOAuthAvatarUrl(user)

      const { data: profileRow } = await supabase
        .from('profiles')
        .select('*')
        .eq('id', user.id)
        .maybeSingle()

      if (!mounted) return

      let resolvedProfile = profileRow
      if (resolvedProfile && oauthAvatar && resolvedProfile.avatar_url !== oauthAvatar) {
        resolvedProfile = { ...resolvedProfile, avatar_url: oauthAvatar }
        void supabase
          .from('profiles')
          .update({ avatar_url: oauthAvatar })
          .eq('id', user.id)
      }

      setProfile(resolvedProfile)
      useAuthStore.getState().setAuth({ id: user.id, email: user.email }, resolvedProfile)
    }

    void supabase.auth.getSession().then(({ data }) => {
      void syncSessionUser(data.session?.user ?? null)
    })

    const {
      data: { subscription },
    } = supabase.auth.onAuthStateChange((_event, session) => {
      void syncSessionUser(session?.user ?? null)
    })

    return () => {
      mounted = false
      subscription.unsubscribe()
    }
  }, [supabase])

  // Fetch plan summary once authenticated
  useEffect(() => {
    if (!authUser) return
    let cancelled = false
    void (async () => {
      try {
        const { data: sessionData } = await supabase.auth.getSession()
        const token = sessionData.session?.access_token
        if (!token || cancelled) return

        const res = await fetch('/api/subscription/status', {
          headers: { Authorization: `Bearer ${token}` },
        })
        const json = await res.json()
        if (cancelled || !res.ok || !json.ok) return

        if (json.subscription?.isActive) {
          const rawName = String(json.subscription.planName || 'Pro')
          const shortName = rawName.replace(/\s*\([^)]*\)\s*/g, '').trim() || rawName
          setPlanSummary({
            label: json.isCourtesy ? `${shortName} · ${t('planCourtesy')}` : shortName,
            badgeTone: json.isCourtesy ? 'amber' : 'emerald',
          })
        } else if (json.isTrialActive && typeof json.trialDaysLeft === 'number') {
          setPlanSummary({
            label: t('planFreeTrial', { days: json.trialDaysLeft }),
            badgeTone: 'sky',
          })
        } else {
          setPlanSummary({
            label: t('planFree'),
            badgeTone: 'slate',
          })
        }
      } catch {
        // Non-blocking plan badge fetch
      }
    })()
    return () => {
      cancelled = true
    }
  }, [authUser, supabase, t])

  const closeMenu = useCallback((restoreFocus = false) => {
    const popoverEl = popoverRef.current
    if (!popoverEl) return
    const supportsPopover = Object.hasOwn(HTMLElement.prototype, 'popover')
    if (supportsPopover) {
      if (popoverEl.matches(':popover-open')) {
        popoverEl.hidePopover()
      }
    } else {
      popoverEl.removeAttribute('data-fallback-open')
      setIsOpen(false)
    }
    if (restoreFocus) {
      triggerRef.current?.focus()
    }
  }, [])

  const openMenu = useCallback((enterDirection: 'first' | 'last' | null = null) => {
    const popoverEl = popoverRef.current
    if (!popoverEl) return
    enterOnOpenRef.current = enterDirection
    const supportsPopover = Object.hasOwn(HTMLElement.prototype, 'popover')
    if (supportsPopover) {
      if (!popoverEl.matches(':popover-open')) {
        triggerRef.current?.click()
      } else if (enterDirection) {
        const items = getFocusableItems(focusgroupRef.current)
        if (items.length > 0) {
          const target = enterDirection === 'last' ? items[items.length - 1] : items[0]
          target.focus({ preventScroll: true })
        }
        enterOnOpenRef.current = null
      }
    } else {
      popoverEl.setAttribute('data-fallback-open', 'true')
      setIsOpen(true)
      if (enterDirection) {
        const items = getFocusableItems(focusgroupRef.current)
        if (items.length > 0) {
          const target = enterDirection === 'last' ? items[items.length - 1] : items[0]
          target.focus({ preventScroll: true })
        }
      }
      enterOnOpenRef.current = null
    }
  }, [])

  // Wire Popover toggle event, Invoker fallback, Focusgroup fallback, and outside focus close
  useEffect(() => {
    const triggerEl = triggerRef.current
    const popoverEl = popoverRef.current
    const groupEl = focusgroupRef.current
    if (!triggerEl || !popoverEl || !groupEl) return

    const supportsPopover = Object.hasOwn(HTMLElement.prototype, 'popover')
    const supportsInvoker = 'commandForElement' in HTMLButtonElement.prototype
    const supportsFocusgroup = 'focusGroup' in HTMLElement.prototype

    // Invoker fallback for browsers supporting popover but not commandfor
    if (supportsPopover && !supportsInvoker) {
      triggerEl.setAttribute('popovertarget', menuId)
    }

    // Focusgroup fallback (ARIA roles + ArrowUp/Down/Home/End) when native focusgroup is unavailable
    const cleanups: Array<() => void> = []
    if (!supportsFocusgroup) {
      groupEl.setAttribute('role', 'menu')
      groupEl.querySelectorAll('button:not([role]), a:not([role])').forEach((item) => {
        item.setAttribute('role', 'menuitem')
      })

      const onGroupKeyDown = (event: KeyboardEvent) => {
        if (!['ArrowDown', 'ArrowUp', 'Home', 'End'].includes(event.key)) return
        const items = getFocusableItems(groupEl)
        const current = items.indexOf(document.activeElement as HTMLElement)
        if (current < 0) return
        const next =
          event.key === 'Home'
            ? 0
            : event.key === 'End'
              ? items.length - 1
              : (current + (event.key === 'ArrowUp' ? -1 : 1) + items.length) % items.length
        event.preventDefault()
        event.stopImmediatePropagation()
        items[next].focus({ preventScroll: true })
      }
      groupEl.addEventListener('keydown', onGroupKeyDown, true)
      cleanups.push(() => groupEl.removeEventListener('keydown', onGroupKeyDown, true))
    }

    // Tab exits the menu cleanly; Escape restores focus to trigger
    const onPopoverKeyDown = (event: KeyboardEvent) => {
      if (event.key === 'Tab') {
        closeMenu(false)
      } else if (event.key === 'Escape') {
        event.preventDefault()
        closeMenu(true)
      }
    }
    popoverEl.addEventListener('keydown', onPopoverKeyDown)
    cleanups.push(() => popoverEl.removeEventListener('keydown', onPopoverKeyDown))

    // Native Popover toggle event
    if (supportsPopover) {
      const onToggle = (event: Event) => {
        const toggleEvent = event as ToggleEvent
        const opening = toggleEvent.newState === 'open'
        setIsOpen(opening)

        if (opening) {
          const enterDir =
            enterOnOpenRef.current ?? (pointerPressedRef.current ? null : 'first')
          enterOnOpenRef.current = null
          pointerPressedRef.current = false

          if (enterDir) {
            const items = getFocusableItems(groupEl)
            if (items.length > 0) {
              const target = enterDir === 'last' ? items[items.length - 1] : items[0]
              target.focus({ preventScroll: true })
            }
          }
        }
      }
      popoverEl.addEventListener('toggle', onToggle)
      cleanups.push(() => popoverEl.removeEventListener('toggle', onToggle))
    } else {
      // Manual click & outside-click fallback for very old browsers without Popover API
      const onTriggerClick = () => {
        const currentlyOpen = popoverEl.getAttribute('data-fallback-open') === 'true'
        if (currentlyOpen) {
          closeMenu(false)
        } else {
          openMenu(pointerPressedRef.current ? null : 'first')
          pointerPressedRef.current = false
        }
      }
      const onDocPointerDown = (event: PointerEvent) => {
        const target = event.target as Node | null
        if (!target) return
        if (!popoverEl.contains(target) && !triggerEl.contains(target)) {
          closeMenu(false)
        }
      }
      triggerEl.addEventListener('click', onTriggerClick)
      document.addEventListener('pointerdown', onDocPointerDown)
      cleanups.push(() => {
        triggerEl.removeEventListener('click', onTriggerClick)
        document.removeEventListener('pointerdown', onDocPointerDown)
      })
    }

    // Close menu if focus lands outside the menu & trigger
    const onDocFocusIn = (event: FocusEvent) => {
      const target = event.target as Node | null
      if (!target) return
      const isMenuOpen = supportsPopover
        ? popoverEl.matches(':popover-open')
        : popoverEl.getAttribute('data-fallback-open') === 'true'
      if (isMenuOpen && !popoverEl.contains(target) && !triggerEl.contains(target)) {
        closeMenu(false)
      }
    }
    document.addEventListener('focusin', onDocFocusIn)
    cleanups.push(() => document.removeEventListener('focusin', onDocFocusIn))

    return () => {
      for (const cleanup of cleanups) cleanup()
    }
  }, [authUser, menuId, closeMenu, openMenu])

  // Close popover on route change (external DOM sync; toggle event updates React state)
  useEffect(() => {
    const popoverEl = popoverRef.current
    if (!popoverEl) return
    if (Object.hasOwn(HTMLElement.prototype, 'popover')) {
      if (popoverEl.matches(':popover-open')) {
        popoverEl.hidePopover()
      }
    } else {
      popoverEl.removeAttribute('data-fallback-open')
    }
  }, [pathname])

  const handleTriggerKeyDown = (event: React.KeyboardEvent<HTMLButtonElement>) => {
    if (event.key === 'ArrowDown') {
      event.preventDefault()
      openMenu('first')
    } else if (event.key === 'ArrowUp') {
      event.preventDefault()
      openMenu('last')
    }
  }

  const handleItemPointerMove = (event: React.PointerEvent<HTMLElement>) => {
    const item = event.currentTarget
    const hit = document.elementFromPoint(event.clientX, event.clientY)
    if (hit && item.contains(hit) && document.activeElement !== item) {
      item.focus({ preventScroll: true })
    }
  }

  const handleOpenPlan = () => {
    closeMenu(false)
    setSubModalOpen(true)
  }

  const handleEnablePasskey = async () => {
    if (!authUser?.email || passkeyLoading) return
    setPasskeyLoading(true)
    try {
      const result = await performWebAuthnRegister({
        email: authUser.email,
        fullName: profile?.full_name || undefined,
      })
      if (result.ok) {
        setPasskeyDone(true)
        setTimeout(() => {
          setPasskeyDone(false)
          closeMenu(false)
        }, 1200)
      }
    } catch {
      // Ignore cancelled or failed registration
    } finally {
      setPasskeyLoading(false)
    }
  }

  const handleInstallPwa = () => {
    closeMenu(false)
    if (typeof window !== 'undefined') {
      window.dispatchEvent(new Event('open-pwa-install'))
    }
  }

  const handleSwitchLanguage = () => {
    const nextLocale: Locale = locale === 'es' ? 'en' : 'es'
    closeMenu(false)

    try {
      document.cookie = `NEXT_LOCALE=${nextLocale}; path=/; max-age=31536000; samesite=lax`
      window.localStorage.setItem('maestro_preferred_locale', nextLocale)
    } catch {
      // Ignore storage errors
    }

    useAuthStore.getState().setLanguage(nextLocale)

    if (authUser) {
      void supabase
        .from('profiles')
        .update({ preferred_language: nextLocale })
        .eq('id', authUser.id)
    }

    const localePrefixRegex = new RegExp(`^/(${locales.join('|')})(?=/|$)`)
    const pathWithoutLocale = pathname ? pathname.replace(localePrefixRegex, '') : ''
    const search = typeof window !== 'undefined' ? window.location.search : ''
    const hash = typeof window !== 'undefined' ? window.location.hash : ''
    router.replace(`/${nextLocale}${pathWithoutLocale || ''}${search}${hash}`)
    router.refresh()
  }

  const handleSignOut = async () => {
    if (signingOut) return
    setSigningOut(true)
    try {
      await supabase.auth.signOut()
      useAuthStore.getState().setAuth(null, null)
      setAuthUser(null)
      setProfile(null)
      closeMenu(false)
      router.push(`/${locale}/login`)
      router.refresh()
    } finally {
      setSigningOut(false)
    }
  }

  // Only show avatar menu when user is authenticated
  if (!authUser) {
    return null
  }

  const oauthAvatarUrl = extractOAuthAvatarUrl(authUser)
  const avatarUrl = oauthAvatarUrl || profile?.avatar_url || null
  const showImage = Boolean(avatarUrl && !imgError)
  const displayName =
    profile?.full_name?.trim() ||
    (typeof authUser.user_metadata?.full_name === 'string' && authUser.user_metadata.full_name.trim()) ||
    (typeof authUser.user_metadata?.name === 'string' && authUser.user_metadata.name.trim()) ||
    authUser.email?.split('@')[0] ||
    t('musicianFallback')

  const isOnLibrary = pathname === `/${locale}/library`
  const isOnUpload = pathname === `/${locale}/upload`

  const planBadgeClasses =
    planSummary?.badgeTone === 'emerald'
      ? 'bg-emerald-500/15 text-emerald-300 border-emerald-500/30'
      : planSummary?.badgeTone === 'amber'
        ? 'bg-amber-500/15 text-amber-300 border-amber-500/30'
        : planSummary?.badgeTone === 'sky'
          ? 'bg-sky-500/15 text-sky-300 border-sky-500/30'
          : 'bg-slate-800 text-slate-300 border-slate-700'

  const menuItemClass =
    'w-full flex items-center gap-3 rounded-xl px-3 py-2.5 text-sm font-medium text-slate-200 transition-colors hover:bg-slate-800/90 hover:text-amber-300 focus-visible:outline-none focus-visible:bg-slate-800 focus-visible:text-amber-300 focus-visible:ring-1 focus-visible:ring-amber-400/60 cursor-pointer text-left'

  return (
    <>
      {/* Trigger: Bottom-left Stand-Ready Musician Avatar (48x48px min touch target) */}
      <button
        ref={triggerRef}
        id={triggerId}
        type="button"
        aria-haspopup="menu"
        aria-expanded={isOpen}
        aria-label={t('openMenuAria')}
        onPointerDown={() => {
          pointerPressedRef.current = true
        }}
        onKeyDown={handleTriggerKeyDown}
        {...({ commandfor: menuId, command: 'toggle-popover' } as Record<string, string>)}
        className={`fixed bottom-5 left-5 z-40 flex h-12 w-12 items-center justify-center overflow-hidden rounded-full border-2 bg-slate-900/95 shadow-2xl shadow-black/70 backdrop-blur-md transition-all cursor-pointer touch-manipulation focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-amber-400 focus-visible:ring-offset-2 focus-visible:ring-offset-slate-950 ${
          isOpen
            ? 'border-amber-400 ring-2 ring-amber-400/35 scale-105'
            : 'border-slate-700/90 hover:border-amber-400/80 hover:scale-105 active:scale-95'
        }`}
      >
        {showImage ? (
          /* eslint-disable-next-line @next/next/no-img-element */
          <img
            src={avatarUrl!}
            alt={t('avatarAlt', { name: displayName })}
            referrerPolicy="no-referrer"
            onError={() => setImgError(true)}
            className="h-full w-full object-cover"
          />
        ) : (
          <User className="h-5 w-5 text-amber-400" aria-hidden="true" />
        )}
      </button>

      {/* Popover immediately after its trigger (avoids implicit aria-details) */}
      <div
        ref={popoverRef}
        id={menuId}
        popover="auto"
        className="user-avatar-popover"
      >
        <div
          ref={focusgroupRef}
          {...({ focusgroup: 'menu nomemory' } as Record<string, string>)}
          aria-labelledby={triggerId}
          className="w-72 max-w-[calc(100vw-2.5rem)] rounded-2xl border border-slate-700/80 bg-slate-900/95 p-2 text-slate-100 shadow-2xl shadow-black/80 backdrop-blur-xl ring-1 ring-white/5"
        >
          {/* Non-interactive Musician Profile Header */}
          <div className="flex items-center gap-3 px-3 py-2.5">
            <div className="flex h-10 w-10 shrink-0 items-center justify-center overflow-hidden rounded-full border border-slate-700 bg-slate-950">
              {showImage ? (
                /* eslint-disable-next-line @next/next/no-img-element */
                <img
                  src={avatarUrl!}
                  alt=""
                  referrerPolicy="no-referrer"
                  onError={() => setImgError(true)}
                  className="h-full w-full object-cover"
                />
              ) : (
                <User className="h-5 w-5 text-amber-400" aria-hidden="true" />
              )}
            </div>
            <div className="min-w-0 flex-1">
              <p className="truncate text-sm font-semibold text-slate-100">
                {displayName}
              </p>
              {authUser.email && (
                <p className="truncate text-xs text-slate-400">
                  {authUser.email}
                </p>
              )}
            </div>
          </div>

          <hr aria-hidden="true" className="my-1.5 border-slate-800" />

          {/* 1) Go to Library (Required) */}
          <Link
            href={`/${locale}/library`}
            onClick={() => closeMenu(false)}
            onPointerMove={handleItemPointerMove}
            className={`${menuItemClass} ${isOnLibrary ? 'bg-amber-500/10 text-amber-300' : ''}`}
          >
            <BookOpen className="h-4 w-4 shrink-0 text-amber-400" aria-hidden="true" />
            <span className="flex-1 truncate">{t('goToLibrary')}</span>
          </Link>

          {/* Extra useful musician action: Upload Score */}
          <Link
            href={`/${locale}/upload`}
            onClick={() => closeMenu(false)}
            onPointerMove={handleItemPointerMove}
            className={`${menuItemClass} ${isOnUpload ? 'bg-amber-500/10 text-amber-300' : ''}`}
          >
            <Upload className="h-4 w-4 shrink-0 text-slate-400" aria-hidden="true" />
            <span className="flex-1 truncate">{t('uploadScore')}</span>
          </Link>

          {/* Extra useful musician action: Join a live room */}
          <Link
            href={`/${locale}`}
            onClick={() => closeMenu(false)}
            onPointerMove={handleItemPointerMove}
            className={menuItemClass}
          >
            <Radio className="h-4 w-4 shrink-0 text-slate-400" aria-hidden="true" />
            <span className="flex-1 truncate">{t('joinRoom')}</span>
          </Link>

          <hr aria-hidden="true" className="my-1.5 border-slate-800" />

          {/* 2) Show Plan (Required) */}
          <button
            type="button"
            onClick={handleOpenPlan}
            onPointerMove={handleItemPointerMove}
            className={menuItemClass}
          >
            <CreditCard className="h-4 w-4 shrink-0 text-amber-400" aria-hidden="true" />
            <span className="flex-1 truncate">{t('myPlan')}</span>
            {planSummary && (
              <span
                className={`inline-flex items-center gap-1 rounded-full border px-2 py-0.5 text-[10px] font-semibold ${planBadgeClasses}`}
              >
                <Sparkles className="h-2.5 w-2.5" aria-hidden="true" />
                {planSummary.label}
              </span>
            )}
          </button>

          {/* Extra useful musician action: Quick biometric stand login (Passkey) */}
          {webAuthnSupported && authUser.email && (
            <button
              type="button"
              onClick={handleEnablePasskey}
              onPointerMove={handleItemPointerMove}
              disabled={passkeyLoading}
              className={`${menuItemClass} disabled:opacity-60`}
            >
              {passkeyLoading ? (
                <Loader2 className="h-4 w-4 shrink-0 animate-spin text-amber-400" aria-hidden="true" />
              ) : passkeyDone ? (
                <Check className="h-4 w-4 shrink-0 text-emerald-400" aria-hidden="true" />
              ) : (
                <Fingerprint className="h-4 w-4 shrink-0 text-slate-400" aria-hidden="true" />
              )}
              <span className="flex-1 truncate">
                {passkeyLoading
                  ? t('passkeyRegistering')
                  : passkeyDone
                    ? t('passkeyActivated')
                    : t('enablePasskey')}
              </span>
            </button>
          )}

          {/* Extra useful musician action: Install PWA on music stand */}
          {!isStandalone && (
            <button
              type="button"
              onClick={handleInstallPwa}
              onPointerMove={handleItemPointerMove}
              className={menuItemClass}
            >
              <Download className="h-4 w-4 shrink-0 text-slate-400" aria-hidden="true" />
              <span className="flex-1 truncate">{t('installStandApp')}</span>
            </button>
          )}

          {/* Extra useful musician action: Quick Language Switch */}
          <button
            type="button"
            onClick={handleSwitchLanguage}
            onPointerMove={handleItemPointerMove}
            className={menuItemClass}
          >
            <Globe className="h-4 w-4 shrink-0 text-slate-400" aria-hidden="true" />
            <span className="flex-1 truncate">{t('switchLanguage')}</span>
            <span className="rounded-md bg-slate-800 px-1.5 py-0.5 text-[10px] font-bold uppercase text-slate-300">
              {locale === 'es' ? 'EN' : 'ES'}
            </span>
          </button>

          <hr aria-hidden="true" className="my-1.5 border-slate-800" />

          {/* 3) Sign Out (Required) */}
          <button
            type="button"
            onClick={handleSignOut}
            onPointerMove={handleItemPointerMove}
            disabled={signingOut}
            className="w-full flex items-center gap-3 rounded-xl px-3 py-2.5 text-sm font-medium text-rose-300 transition-colors hover:bg-rose-950/50 hover:text-rose-200 focus-visible:outline-none focus-visible:bg-rose-950/50 focus-visible:ring-1 focus-visible:ring-rose-400/60 cursor-pointer disabled:opacity-60 text-left"
          >
            {signingOut ? (
              <Loader2 className="h-4 w-4 shrink-0 animate-spin text-rose-400" aria-hidden="true" />
            ) : (
              <LogOut className="h-4 w-4 shrink-0 text-rose-400" aria-hidden="true" />
            )}
            <span className="flex-1 truncate">
              {signingOut ? t('signingOut') : t('signOut')}
            </span>
          </button>
        </div>
      </div>

      {/* Plan / Subscription Modal triggered from the menu */}
      <SubscriptionModal
        isOpen={subModalOpen}
        onClose={() => setSubModalOpen(false)}
        locale={locale}
        onSubscriptionChange={fetchPlanSummary}
      />
    </>
  )
}

function getFocusableItems(container: HTMLElement | null): HTMLElement[] {
  if (!container) return []
  return Array.from(container.querySelectorAll<HTMLElement>('a[href], button')).filter(
    (el) => !(el as HTMLButtonElement).disabled && el.getAttribute('aria-disabled') !== 'true'
  )
}
