'use client'

import React, { useEffect, useState } from 'react'
import Link from 'next/link'
import { useRouter, useSearchParams } from 'next/navigation'
import { useTranslations } from 'next-intl'
import { Button, Card, CardHeader, CardTitle, CardDescription, Input } from '@music-flow/ui'
import { createBrowserClient } from '@music-flow/supabase'
import {
  ArrowLeft,
  AlertCircle,
  CheckCircle2,
  KeyRound,
  Lock,
  Loader2,
  ArrowRight,
} from 'lucide-react'
import LanguageSwitcher from '../../../components/LanguageSwitcher'

type RecoveryPhase = 'verifying' | 'ready' | 'success' | 'invalid'

function ResetPasswordContent({
  params,
}: {
  params: Promise<{ locale: string }>
}) {
  const { locale } = React.use(params)
  const tCommon = useTranslations('common')
  const tLogin = useTranslations('loginPage')
  const t = useTranslations('resetPassword')
  const router = useRouter()
  const searchParams = useSearchParams()

  const [phase, setPhase] = useState<RecoveryPhase>('verifying')
  const [newPassword, setNewPassword] = useState('')
  const [confirmPassword, setConfirmPassword] = useState('')
  const [confirmError, setConfirmError] = useState<string | null>(null)
  const [errorMessage, setErrorMessage] = useState<string | null>(null)
  const [submitting, setSubmitting] = useState(false)

  useEffect(() => {
    let cancelled = false
    const supabase = createBrowserClient()

    const { data: authListener } = supabase.auth.onAuthStateChange((event, session) => {
      if (cancelled) return
      if (event === 'PASSWORD_RECOVERY' || (event === 'SIGNED_IN' && session?.user)) {
        setPhase('ready')
      }
    })

    const establishRecoverySession = async () => {
      try {
        const code = searchParams.get('code')
        const tokenHash = searchParams.get('token_hash')
        const type = searchParams.get('type')

        if (code) {
          const { error } = await supabase.auth.exchangeCodeForSession(code)
          if (cancelled) return
          if (error) {
            setErrorMessage(t('invalidLinkDesc'))
            setPhase('invalid')
            return
          }
          setPhase('ready')
          return
        }

        if (tokenHash && type === 'recovery') {
          const { error } = await supabase.auth.verifyOtp({
            token_hash: tokenHash,
            type: 'recovery',
          })
          if (cancelled) return
          if (error) {
            setErrorMessage(t('invalidLinkDesc'))
            setPhase('invalid')
            return
          }
          setPhase('ready')
          return
        }

        // Handle implicit hash fragments (#access_token=...&type=recovery) or existing session
        const { data: sessionData } = await supabase.auth.getSession()
        if (cancelled) return
        if (sessionData.session?.user) {
          setPhase('ready')
          return
        }

        // Wait briefly in case Supabase client is still processing URL hash tokens
        await new Promise((resolve) => setTimeout(resolve, 600))
        if (cancelled) return
        const { data: retrySession } = await supabase.auth.getSession()
        if (cancelled) return
        if (retrySession.session?.user) {
          setPhase('ready')
          return
        }

        setErrorMessage(t('invalidLinkDesc'))
        setPhase('invalid')
      } catch {
        if (!cancelled) {
          setErrorMessage(t('invalidLinkDesc'))
          setPhase('invalid')
        }
      }
    }

    void establishRecoverySession()

    return () => {
      cancelled = true
      authListener.subscription.unsubscribe()
    }
  }, [searchParams, t])

  const handleUpdatePassword = async (e: React.FormEvent<HTMLFormElement>) => {
    e.preventDefault()
    setErrorMessage(null)
    setConfirmError(null)

    const form = e.currentTarget
    if (!form.checkValidity()) {
      const firstInvalid = form.querySelector(':invalid') as HTMLElement | null
      if (firstInvalid) {
        firstInvalid.focus()
        firstInvalid.setAttribute('aria-invalid', 'true')
      }
      return
    }

    if (newPassword.length < 6) {
      setErrorMessage(tLogin('errPasswordShort'))
      return
    }

    if (newPassword !== confirmPassword) {
      setConfirmError(t('mismatchError'))
      return
    }

    setSubmitting(true)
    try {
      const supabase = createBrowserClient()
      const { error } = await supabase.auth.updateUser({
        password: newPassword,
      })

      if (error) {
        const msg = (error.message || '').toLowerCase()
        if (msg.includes('same password') || msg.includes('different from the old')) {
          setErrorMessage(t('samePasswordError'))
        } else if (msg.includes('password should be at least') || msg.includes('too short')) {
          setErrorMessage(tLogin('errPasswordShort'))
        } else {
          setErrorMessage(error.message || t('updateError'))
        }
        return
      }

      setPhase('success')
      setTimeout(() => {
        router.push(`/${locale}/library`)
      }, 2200)
    } catch (err: any) {
      setErrorMessage(err?.message || t('updateError'))
    } finally {
      setSubmitting(false)
    }
  }

  return (
    <main className="min-h-screen bg-slate-950 flex flex-col items-center justify-center p-6 py-12 relative">
      <Link
        href={`/${locale}/login`}
        className="absolute top-6 left-6 flex items-center gap-2 text-sm text-slate-400 hover:text-amber-400 transition-colors"
      >
        <ArrowLeft className="w-4 h-4" />
        <span>{tLogin('backToLogin')}</span>
      </Link>

      <div className="absolute top-5 right-6">
        <LanguageSwitcher />
      </div>

      <div className="w-full max-w-md">
        <div className="flex items-center justify-center gap-3 mb-6">
          {/* eslint-disable-next-line @next/next/no-img-element */}
          <img
            src="/icons/icon-192x192.png"
            alt={tCommon('logoAlt')}
            className="w-11 h-11 rounded-xl border border-amber-500/30 shadow-lg shadow-amber-950/30"
          />
          <span className="text-2xl font-extrabold text-slate-100 tracking-tight">
            Maestro<span className="text-amber-500">Sync</span>
          </span>
        </div>

        <Card className="border-amber-500/20 shadow-2xl shadow-amber-950/20">
          {phase === 'verifying' && (
            <div className="py-6 text-center space-y-4">
              <div className="mx-auto w-14 h-14 rounded-2xl bg-amber-500/10 border border-amber-500/30 flex items-center justify-center text-amber-400">
                <Loader2 className="w-7 h-7 animate-spin" />
              </div>
              <CardTitle className="text-xl">{t('verifyingTitle')}</CardTitle>
              <CardDescription>{t('verifyingDesc')}</CardDescription>
            </div>
          )}

          {phase === 'invalid' && (
            <div className="py-4 text-center space-y-5">
              <div className="mx-auto w-14 h-14 rounded-2xl bg-rose-500/10 border border-rose-500/30 flex items-center justify-center text-rose-400">
                <AlertCircle className="w-7 h-7" />
              </div>
              <div className="space-y-1.5">
                <CardTitle className="text-xl">{t('invalidLinkTitle')}</CardTitle>
                <CardDescription>{errorMessage || t('invalidLinkDesc')}</CardDescription>
              </div>
              <div className="space-y-2.5 pt-2">
                <Button
                  type="button"
                  variant="primary"
                  className="w-full h-11 text-sm font-semibold"
                  onClick={() => router.push(`/${locale}/login?mode=forgot`)}
                >
                  {t('requestNewLink')}
                </Button>
                <Button
                  type="button"
                  variant="outline"
                  className="w-full h-11 text-sm"
                  onClick={() => router.push(`/${locale}/login`)}
                >
                  {tLogin('backToLogin')}
                </Button>
              </div>
            </div>
          )}

          {phase === 'success' && (
            <div className="py-4 text-center space-y-5">
              <div className="mx-auto w-14 h-14 rounded-2xl bg-emerald-500/10 border border-emerald-500/30 flex items-center justify-center text-emerald-400">
                <CheckCircle2 className="w-7 h-7" />
              </div>
              <div className="space-y-1.5">
                <CardTitle className="text-xl">{t('successTitle')}</CardTitle>
                <CardDescription>{t('successDesc')}</CardDescription>
              </div>
              <Button
                type="button"
                variant="primary"
                className="w-full h-11 text-sm font-semibold flex items-center justify-center gap-2"
                onClick={() => router.push(`/${locale}/library`)}
              >
                <span>{t('goToLibrary')}</span>
                <ArrowRight className="w-4 h-4" />
              </Button>
            </div>
          )}

          {phase === 'ready' && (
            <>
              <CardHeader className="text-center">
                <div className="mx-auto w-12 h-12 rounded-xl bg-amber-500/10 border border-amber-500/30 flex items-center justify-center text-amber-400 mb-3">
                  <KeyRound className="w-6 h-6" />
                </div>
                <CardTitle className="text-2xl">{t('title')}</CardTitle>
                <CardDescription>{t('description')}</CardDescription>
              </CardHeader>

              {errorMessage && (
                <div
                  role="alert"
                  className="mb-4 flex items-start gap-2 rounded-xl border border-rose-500/30 bg-rose-500/10 px-3.5 py-2.5 text-xs text-rose-300"
                >
                  <AlertCircle className="w-4 h-4 mt-0.5 shrink-0" />
                  <span>{errorMessage}</span>
                </div>
              )}

              <form noValidate onSubmit={handleUpdatePassword} className="space-y-4">
                <Input
                  label={t('newPasswordLabel')}
                  type="password"
                  required
                  minLength={6}
                  autoComplete="new-password"
                  placeholder="••••••••"
                  value={newPassword}
                  onChange={(e) => {
                    setNewPassword(e.target.value)
                    if (confirmError) setConfirmError(null)
                    if (errorMessage) setErrorMessage(null)
                  }}
                  leftIcon={<Lock className="w-4 h-4" />}
                  helperText={tLogin('passwordMinHelper')}
                  showPasswordLabel={tLogin('showPassword')}
                  hidePasswordLabel={tLogin('hidePassword')}
                  passwordToggleWarning={tLogin('passwordToggleWarning')}
                />

                <Input
                  label={t('confirmPasswordLabel')}
                  type="password"
                  required
                  minLength={6}
                  autoComplete="new-password"
                  placeholder="••••••••"
                  value={confirmPassword}
                  errorMessage={confirmError || undefined}
                  onChange={(e) => {
                    setConfirmPassword(e.target.value)
                    if (confirmError) setConfirmError(null)
                    if (errorMessage) setErrorMessage(null)
                  }}
                  leftIcon={<Lock className="w-4 h-4" />}
                  showPasswordLabel={tLogin('showPassword')}
                  hidePasswordLabel={tLogin('hidePassword')}
                  passwordToggleWarning={tLogin('passwordToggleWarning')}
                />

                <Button
                  type="submit"
                  variant="primary"
                  className="w-full mt-2 h-12 text-sm font-semibold"
                  disabled={submitting}
                >
                  {submitting ? t('updatingBtn') : t('updateBtn')}
                </Button>
              </form>
            </>
          )}
        </Card>
      </div>
    </main>
  )
}

export default function ResetPasswordPage(props: {
  params: Promise<{ locale: string }>
}) {
  return (
    <React.Suspense
      fallback={
        <main className="min-h-screen bg-slate-950 flex items-center justify-center">
          <Loader2 className="w-8 h-8 text-amber-400 animate-spin" />
        </main>
      }
    >
      <ResetPasswordContent {...props} />
    </React.Suspense>
  )
}
