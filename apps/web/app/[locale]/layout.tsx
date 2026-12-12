import '../globals.css'
import React from 'react'
import type { Metadata, Viewport } from 'next'
import Script from 'next/script'
import { NextIntlClientProvider } from 'next-intl'
import { messages } from '@music-flow/i18n'
import PWAUpdateNotification from '../components/PWAUpdateNotification'
import PWAInstallPrompt from '../components/PWAInstallPrompt'
import UserAvatarMenu from '../components/UserAvatarMenu'

export const viewport: Viewport = {
  themeColor: '#0f172a',
  width: 'device-width',
  initialScale: 1,
  maximumScale: 1,
  userScalable: false,
}

export async function generateMetadata({
  params,
}: {
  params: Promise<{ locale: string }>
}): Promise<Metadata> {
  const { locale } = await params
  const currentMessages = messages[locale as 'es' | 'en'] || messages.es

  return {
    title: currentMessages.metadata.title,
    description: currentMessages.metadata.description,
    manifest: '/manifest.json',
    applicationName: 'MaestroSync',
    appleWebApp: {
      capable: true,
      statusBarStyle: 'black-translucent',
      title: 'MaestroSync',
    },
    formatDetection: {
      telephone: false,
    },
    icons: {
      icon: '/favicon.ico',
      apple: '/icons/apple-touch-icon.png',
    },
    other: {
      'mobile-web-app-capable': 'yes',
    },
  }
}

export default async function RootLayout({
  children,
  params,
}: {
  children: React.ReactNode
  params: Promise<{ locale: string }>
}) {
  const { locale } = await params
  const currentMessages = messages[locale as 'es' | 'en'] || messages.es

  return (
    <html lang={locale} className="dark" suppressHydrationWarning>
      <body
        className="min-h-screen bg-slate-950 text-slate-100 selection:bg-amber-500 selection:text-slate-950 antialiased"
        suppressHydrationWarning
      >
        <Script id="pwa-beforeinstallprompt" strategy="beforeInteractive">
          {`window.addEventListener('beforeinstallprompt',function(e){e.preventDefault();window.__deferredInstallPrompt=e;});`}
        </Script>
        <NextIntlClientProvider locale={locale} messages={currentMessages}>
          {children}
          <UserAvatarMenu />
          <PWAInstallPrompt />
          <PWAUpdateNotification />
        </NextIntlClientProvider>
      </body>
    </html>
  )
}
