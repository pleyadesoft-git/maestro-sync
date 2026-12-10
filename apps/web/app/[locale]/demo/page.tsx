import crypto from 'crypto'
import { redirect } from 'next/navigation'

export const dynamic = 'force-dynamic'

const DEMO_CODE_ALPHABET = 'ABCDEFGHJKLMNPQRSTUVWXYZ23456789'

function generateEphemeralDemoId(): string {
  const bytes = crypto.randomBytes(4)
  let suffix = ''
  for (let i = 0; i < 4; i++) {
    suffix += DEMO_CODE_ALPHABET[bytes[i] % DEMO_CODE_ALPHABET.length]
  }
  return `DEMO-${suffix}`
}

export default async function DemoEntryPage({
  params,
  searchParams,
}: {
  params: Promise<{ locale: string }>
  searchParams: Promise<{ role?: string }>
}) {
  const { locale } = await params
  const resolvedSearch = await searchParams
  const safeLocale = locale === 'en' ? 'en' : 'es'
  const demoId = generateEphemeralDemoId()
  const roleQuery = resolvedSearch?.role === 'performer' ? '?role=performer' : ''

  redirect(`/${safeLocale}/demo/${demoId}${roleQuery}`)
}
