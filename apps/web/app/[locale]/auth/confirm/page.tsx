'use client'

import React, { useEffect, useState } from 'react'
import { useRouter, useSearchParams } from 'next/navigation'
import Link from 'next/link'
import { useTranslations } from 'next-intl'
import { Button, Card, CardHeader, CardTitle, CardDescription } from '@music-flow/ui'
import { createBrowserClient } from '@music-flow/supabase'
import { useAuthStore } from '@music-flow/stores'
import { CheckCircle2, AlertCircle, Loader2, ArrowRight } from 'lucide-react'
import LanguageSwitcher from '../../../components/LanguageSwitcher'

export default function ConfirmPage({ params }: { params: Promise<{ locale: string }> }) {
  const { locale } = React.use(params)
  const t = useTranslations('authConfirm')
  const router = useRouter()
  const searchParams = useSearchParams()
  const { setAuth } = useAuthStore()

  const [status, setStatus] = useState<'verifying' | 'success' | 'error'>('verifying')
  const [errorMessage, setErrorMessage] = useState<string | null>(null)

  useEffect(() => {
    let cancelled = false
    const supabase = createBrowserClient()

    const checkConfirmation = async () => {
      // 1. Verificar si Supabase devolvió error explícito en la URL
      const urlErrorDesc = searchParams.get('error_description') || searchParams.get('error')
      if (urlErrorDesc) {
        setStatus('error')
        setErrorMessage(urlErrorDesc)
        return
      }

      // 2. Resolver ruta de destino segura (`next`)
      const tokenHash = searchParams.get('token_hash')
      const type = searchParams.get('type') as any
      const code = searchParams.get('code')
      const rawNext = searchParams.get('next')
      let next = `/${locale}/library`
      if (rawNext) {
        if (rawNext.startsWith('/') && !rawNext.startsWith('//')) {
          next = rawNext
        } else {
          try {
            const parsed = new URL(rawNext)
            next = `${parsed.pathname}${parsed.search}`
          } catch {
            next = `/${locale}/library`
          }
        }
      }

      const syncProfileAndFinish = async (userId: string, userEmail?: string) => {
        let profile = null
        try {
          const { data: sessionData } = await supabase.auth.getSession()
          const token = sessionData.session?.access_token
          if (token) {
            const res = await fetch('/api/auth/profile', {
              method: 'POST',
              headers: { Authorization: `Bearer ${token}` },
            })
            const json = await res.json().catch(() => null)
            if (json?.ok && json.profile) {
              profile = json.profile
            }
          }
        } catch {
          /* ignore */
        }

        if (cancelled) return
        setAuth({ id: userId, email: userEmail }, profile)
        setStatus('success')
        setTimeout(() => {
          router.push(next)
        }, 1200)
      }

      // 3. Flujo OTP por token_hash (confirmación de correo / magic link / recovery)
      if (tokenHash && type) {
        const { data, error } = await supabase.auth.verifyOtp({
          token_hash: tokenHash,
          type,
        })

        if (cancelled) return

        if (error) {
          setStatus('error')
          setErrorMessage(error.message)
          return
        }

        if (data.user) {
          if (type === 'recovery') {
            router.replace(`/${locale}/auth/reset-password`)
            return
          }
          await syncProfileAndFinish(data.user.id, data.user.email)
          return
        }
      }

      // 4. Flujo PKCE por ?code=... (confirmación de registro o OAuth)
      if (code) {
        const { data, error } = await supabase.auth.exchangeCodeForSession(code)

        if (cancelled) return

        if (error) {
          setStatus('error')
          setErrorMessage(error.message)
          return
        }

        if (data.user) {
          if (type === 'recovery') {
            router.replace(`/${locale}/auth/reset-password`)
            return
          }
          await syncProfileAndFinish(data.user.id, data.user.email)
          return
        }
      }

      // 5. Si ya hay una sesión activa en Supabase (por hash #access_token o auto-detección)
      const { data: sessionData } = await supabase.auth.getSession()
      if (sessionData.session?.user) {
        await syncProfileAndFinish(
          sessionData.session.user.id,
          sessionData.session.user.email
        )
        return
      }

      // 6. Si no hay parámetros ni sesión
      setStatus('error')
      setErrorMessage(t('invalidLink'))
    }

    checkConfirmation()

    return () => {
      cancelled = true
    }
  }, [locale, router, searchParams, setAuth, t])

  return (
    <main className="min-h-screen bg-slate-950 flex flex-col items-center justify-center p-6 relative">
      <div className="absolute top-6 right-6">
        <LanguageSwitcher />
      </div>
      <Card className="max-w-md w-full border-amber-500/20 text-center">
        <CardHeader className="text-center">
          <div className="mx-auto w-14 h-14 rounded-2xl bg-amber-500/10 border border-amber-500/30 flex items-center justify-center text-amber-400 mb-3">
            {status === 'verifying' && <Loader2 className="w-7 h-7 animate-spin" />}
            {status === 'success' && <CheckCircle2 className="w-7 h-7 text-emerald-400" />}
            {status === 'error' && <AlertCircle className="w-7 h-7 text-rose-400" />}
          </div>

          <CardTitle className="text-2xl">
            {status === 'verifying' && t('verifyingTitle')}
            {status === 'success' && t('successTitle')}
            {status === 'error' && t('errorTitle')}
          </CardTitle>

          <CardDescription>
            {status === 'verifying' && t('verifyingDesc')}
            {status === 'success' && t('successDesc')}
            {status === 'error' && (errorMessage || t('errorFallbackDesc'))}
          </CardDescription>
        </CardHeader>

        <div className="mt-6 flex flex-col gap-3">
          {status === 'success' && (
            <Button
              onClick={() => router.push(`/${locale}/library`)}
              variant="primary"
              className="w-full"
            >
              <span>{t('goToLibrary')}</span>
              <ArrowRight className="w-4 h-4 ml-2" />
            </Button>
          )}

          {status === 'error' && (
            <Button asChild variant="primary" className="w-full">
              <Link href={`/${locale}/login`}>
                <span>{t('backToLogin')}</span>
              </Link>
            </Button>
          )}
        </div>
      </Card>
    </main>
  )
}
