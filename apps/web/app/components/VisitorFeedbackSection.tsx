'use client'

import React, { useEffect, useId, useMemo, useRef, useState } from 'react'
import { useTranslations } from 'next-intl'
import { Button, Input } from '@music-flow/ui'
import {
  AlertCircle,
  CheckCircle2,
  ChevronDown,
  Globe,
  Loader2,
  Mail,
  MessageSquareText,
  Phone,
  Send,
  User,
  X,
} from 'lucide-react'
import {
  COUNTRY_DIAL_OPTIONS,
  createFeedbackSchema,
  getCountryByIso,
} from '@/lib/contact'

type FieldName = 'fullName' | 'email' | 'country' | 'phoneDialCode' | 'phoneNumber' | 'message'

interface FormState {
  fullName: string
  email: string
  country: string
  phoneDialCode: string
  phoneNumber: string
  message: string
  website: string
}

const INITIAL_FORM_STATE: FormState = {
  fullName: '',
  email: '',
  country: '',
  phoneDialCode: '+52',
  phoneNumber: '',
  message: '',
  website: '',
}

export interface VisitorFeedbackSectionProps {
  locale: string
  defaultEmail?: string | null
}

export default function VisitorFeedbackSection({
  locale,
  defaultEmail,
}: VisitorFeedbackSectionProps) {
  const t = useTranslations('feedback')
  const isEn = locale === 'en'

  const dialogId = useId()
  const titleId = `${dialogId}-title`
  const countryId = `${dialogId}-country`
  const dialCodeId = `${dialogId}-dial-code`
  const phoneId = `${dialogId}-phone`
  const phoneHelperId = `${dialogId}-phone-helper`
  const phoneErrorId = `${dialogId}-phone-error`
  const messageId = `${dialogId}-message`
  const messageErrorId = `${dialogId}-message-error`

  const dialogRef = useRef<HTMLDialogElement | null>(null)
  const fullNameInputRef = useRef<HTMLInputElement | null>(null)
  const emailInputRef = useRef<HTMLInputElement | null>(null)
  const phoneInputRef = useRef<HTMLInputElement | null>(null)
  const messageTextareaRef = useRef<HTMLTextAreaElement | null>(null)

  const [form, setForm] = useState<FormState>({
    ...INITIAL_FORM_STATE,
    email: defaultEmail ?? '',
  })
  const [fieldErrors, setFieldErrors] = useState<Partial<Record<FieldName, string>>>({})
  const [submitError, setSubmitError] = useState<string | null>(null)
  const [submitting, setSubmitting] = useState(false)
  const [submittedThankYou, setSubmittedThankYou] = useState(false)

  // Safari fallback for light-dismiss when `closedby="any"` is not supported natively
  useEffect(() => {
    const dialog = dialogRef.current
    if (!dialog || typeof HTMLDialogElement === 'undefined') return
    if ('closedBy' in HTMLDialogElement.prototype) return

    const isOutside = (e: PointerEvent) => {
      const r = dialog.getBoundingClientRect()
      return e.clientX < r.left || e.clientX > r.right || e.clientY < r.top || e.clientY > r.bottom
    }

    let pressedOutside = false
    const onPointerDown = (e: PointerEvent) => {
      pressedOutside = isOutside(e)
    }
    const onPointerUp = (e: PointerEvent) => {
      if (pressedOutside && isOutside(e)) {
        dialog.close()
      }
      pressedOutside = false
    }

    dialog.addEventListener('pointerdown', onPointerDown)
    dialog.addEventListener('pointerup', onPointerUp)
    return () => {
      dialog.removeEventListener('pointerdown', onPointerDown)
      dialog.removeEventListener('pointerup', onPointerUp)
    }
  }, [])

  const schema = useMemo(
    () =>
      createFeedbackSchema({
        fullNameRequired: t('errFullNameRequired'),
        fullNameMin: t('errFullNameMin'),
        fullNameMax: t('errFullNameMax'),
        emailRequired: t('errEmailRequired'),
        emailInvalid: t('errEmailInvalid'),
        phoneInvalid: t('errPhoneInvalid'),
        messageRequired: t('errMessageRequired'),
        messageMin: t('errMessageMin'),
        messageMax: t('errMessageMax'),
      }),
    [t]
  )

  const openModal = () => {
    setSubmitError(null)
    setFieldErrors({})
    if (defaultEmail) {
      setForm((prev) => (prev.email ? prev : { ...prev, email: defaultEmail }))
    }
    const dialog = dialogRef.current
    if (dialog && !dialog.open) {
      dialog.showModal()
    }
  }

  const closeModal = () => {
    const dialog = dialogRef.current
    if (dialog?.open) {
      dialog.close()
    }
  }

  const validateSingleField = (name: FieldName, nextForm: FormState) => {
    const parsed = schema.safeParse({
      ...nextForm,
      locale: isEn ? 'en' : 'es',
    })
    if (parsed.success) {
      setFieldErrors((prev) => {
        if (!prev[name]) return prev
        const copy = { ...prev }
        delete copy[name]
        return copy
      })
      return
    }
    const issue = parsed.error.issues.find((i) => i.path[0] === name)
    setFieldErrors((prev) => {
      if (!issue) {
        if (!prev[name]) return prev
        const copy = { ...prev }
        delete copy[name]
        return copy
      }
      return { ...prev, [name]: issue.message }
    })
  }

  const handleFieldChange = (name: FieldName, value: string) => {
    setForm((prev) => {
      const next = { ...prev, [name]: value }
      if (fieldErrors[name]) {
        validateSingleField(name, next)
      }
      return next
    })
    if (submitError) setSubmitError(null)
  }

  const handleCountryChange = (iso: string) => {
    const matched = getCountryByIso(iso)
    setForm((prev) => ({
      ...prev,
      country: iso,
      phoneDialCode: matched ? matched.dialCode : prev.phoneDialCode,
    }))
    if (submitError) setSubmitError(null)
  }

  const handleDialCodeChange = (dialValue: string) => {
    // dialValue format: "ISO|DIAL" (e.g. "MX|+52") so duplicate codes like US/CA (+1) remain distinct
    const [iso, dialCode] = dialValue.split('|')
    setForm((prev) => ({
      ...prev,
      phoneDialCode: dialCode || '',
      country: prev.country || (iso && iso !== 'OTHER' ? iso : prev.country),
    }))
    if (submitError) setSubmitError(null)
  }

  const selectedDialSelectValue = useMemo(() => {
    // Prefer the option matching the selected country if its dialCode matches
    const byCountry = getCountryByIso(form.country)
    if (byCountry && byCountry.dialCode === form.phoneDialCode) {
      return `${byCountry.iso}|${byCountry.dialCode}`
    }
    const byDial = COUNTRY_DIAL_OPTIONS.find((c) => c.dialCode === form.phoneDialCode)
    if (byDial) {
      return `${byDial.iso}|${byDial.dialCode}`
    }
    return 'OTHER|'
  }, [form.country, form.phoneDialCode])

  const focusFirstError = (errors: Partial<Record<FieldName, string>>) => {
    if (errors.fullName) {
      fullNameInputRef.current?.focus()
    } else if (errors.email) {
      emailInputRef.current?.focus()
    } else if (errors.phoneNumber) {
      phoneInputRef.current?.focus()
    } else if (errors.message) {
      messageTextareaRef.current?.focus()
    }
  }

  const handleSubmit = async (e: React.FormEvent<HTMLFormElement>) => {
    e.preventDefault()
    if (submitting) return
    setSubmitError(null)

    const payload = {
      ...form,
      locale: isEn ? ('en' as const) : ('es' as const),
    }

    const parsed = schema.safeParse(payload)
    if (!parsed.success) {
      const nextErrors: Partial<Record<FieldName, string>> = {}
      for (const issue of parsed.error.issues) {
        const key = issue.path[0] as FieldName | undefined
        if (key && !nextErrors[key]) {
          nextErrors[key] = issue.message
        }
      }
      setFieldErrors(nextErrors)
      focusFirstError(nextErrors)
      return
    }

    setSubmitting(true)
    try {
      const res = await fetch('/api/contact', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify(parsed.data),
      })
      const json = await res.json().catch(() => null)

      if (!res.ok || !json?.ok) {
        if (json?.fieldErrors && typeof json.fieldErrors === 'object') {
          setFieldErrors(json.fieldErrors)
          focusFirstError(json.fieldErrors)
        }
        setSubmitError(json?.error || t('submitError'))
        return
      }

      // Close modal, reset fields, and show thank-you confirmation
      closeModal()
      setForm({
        ...INITIAL_FORM_STATE,
        email: defaultEmail ?? '',
      })
      setFieldErrors({})
      setSubmitError(null)
      setSubmittedThankYou(true)
    } catch {
      setSubmitError(t('submitError'))
    } finally {
      setSubmitting(false)
    }
  }

  return (
    <div className="w-full max-w-4xl mb-8 relative z-10">
      {submittedThankYou ? (
        <div
          role="status"
          aria-live="polite"
          className="flex flex-col sm:flex-row items-start sm:items-center justify-between gap-4 rounded-2xl border border-emerald-500/40 bg-emerald-950/30 px-5 py-4 shadow-lg shadow-emerald-950/30"
        >
          <div className="flex items-start gap-3">
            <div className="w-10 h-10 rounded-xl bg-emerald-500/20 border border-emerald-500/40 flex items-center justify-center text-emerald-400 shrink-0 mt-0.5">
              <CheckCircle2 className="w-5 h-5" aria-hidden="true" />
            </div>
            <div className="space-y-1">
              <p className="text-sm sm:text-base font-bold text-emerald-200">
                {t('thankYouTitle')}
              </p>
              <p className="text-xs sm:text-sm text-slate-300 leading-relaxed">
                {t('thankYouBody')}
              </p>
            </div>
          </div>
          <div className="flex items-center gap-2 shrink-0 self-end sm:self-center">
            <button
              type="button"
              onClick={() => {
                setSubmittedThankYou(false)
                openModal()
              }}
              className="min-h-10 px-3.5 py-2 rounded-xl border border-emerald-500/35 bg-emerald-500/10 hover:bg-emerald-500/20 text-xs font-semibold text-emerald-300 transition-colors cursor-pointer"
            >
              {t('sendAnotherBtn')}
            </button>
            <button
              type="button"
              onClick={() => setSubmittedThankYou(false)}
              aria-label={t('dismissThankYouAria')}
              className="min-h-10 min-w-10 flex items-center justify-center rounded-xl text-slate-400 hover:text-slate-100 hover:bg-slate-800/80 transition-colors cursor-pointer"
            >
              <X className="w-4 h-4" aria-hidden="true" />
            </button>
          </div>
        </div>
      ) : (
        <div className="flex flex-col sm:flex-row items-start sm:items-center justify-between gap-4 rounded-2xl border border-slate-800 bg-slate-900/80 hover:border-amber-500/35 px-5 py-3.5 transition-colors shadow-lg shadow-black/25">
          <div className="flex items-center gap-3">
            <div className="w-10 h-10 rounded-xl bg-amber-500/15 border border-amber-500/30 flex items-center justify-center text-amber-400 shrink-0">
              <MessageSquareText className="w-5 h-5" aria-hidden="true" />
            </div>
            <p className="text-xs sm:text-sm text-slate-300 leading-snug">
              {t('bannerPrompt')}
            </p>
          </div>
          <Button
            type="button"
            variant="outline"
            onClick={openModal}
            className="min-h-11 shrink-0 w-full sm:w-auto border-amber-500/40 bg-amber-500/10 text-amber-300 hover:bg-amber-500/20 hover:text-amber-200 hover:border-amber-400"
          >
            <MessageSquareText className="w-4 h-4" aria-hidden="true" />
            <span>{t('bannerCta')}</span>
          </Button>
        </div>
      )}

      {/* Native <dialog> Modal for Visitor Comments */}
      <dialog
        ref={dialogRef}
        id={dialogId}
        aria-labelledby={titleId}
        {...({ closedby: 'any' } as Record<string, string>)}
        className="m-auto w-[min(94vw,36rem)] max-h-[90dvh] rounded-2xl border border-slate-800 bg-[#0f172a] text-slate-100 p-0 shadow-2xl shadow-black/70 overflow-y-auto"
      >
        <div className="p-5 sm:p-6 space-y-5">
          {/* Header */}
          <div className="flex items-start justify-between gap-4 border-b border-slate-800 pb-4">
            <div className="space-y-1.5">
              <span className="inline-flex items-center gap-1.5 px-2.5 py-0.5 rounded-full bg-amber-500/15 border border-amber-500/30 text-[11px] font-semibold uppercase tracking-wider text-amber-400">
                <MessageSquareText className="w-3 h-3" aria-hidden="true" />
                {t('modalBadge')}
              </span>
              <h1 id={titleId} className="text-xl sm:text-2xl font-extrabold text-slate-50 tracking-tight">
                {t('modalTitle')}
              </h1>
              <p className="text-xs sm:text-sm text-slate-400 leading-relaxed">
                {t('modalDesc')}
              </p>
            </div>
            <button
              type="button"
              onClick={closeModal}
              aria-label={t('closeAria')}
              className="min-h-11 min-w-11 flex items-center justify-center rounded-xl text-slate-400 hover:text-slate-100 hover:bg-slate-800 transition-colors cursor-pointer shrink-0"
            >
              <X className="w-5 h-5" aria-hidden="true" />
            </button>
          </div>

          {/* Form with Zod validation and modern CSS errors (no native browser tooltips) */}
          <form
            noValidate
            method="POST"
            action="/api/contact"
            aria-labelledby={titleId}
            onSubmit={handleSubmit}
            className="space-y-4"
          >
            {/* Honeypot anti-spam field */}
            <div className="sr-only" aria-hidden="true">
              <label htmlFor={`${dialogId}-website`}>Website</label>
              <input
                id={`${dialogId}-website`}
                name="website"
                type="text"
                tabIndex={-1}
                autoComplete="off"
                value={form.website}
                onChange={(e) => setForm((prev) => ({ ...prev, website: e.target.value }))}
              />
            </div>

            {/* Full Name (Required) */}
            <Input
              ref={fullNameInputRef}
              name="fullName"
              label={t('fullNameLabel')}
              placeholder={t('fullNamePlaceholder')}
              required
              autoFocus
              autoComplete="name"
              enterKeyHint="next"
              maxLength={120}
              leftIcon={<User className="w-4 h-4" aria-hidden="true" />}
              value={form.fullName}
              errorMessage={fieldErrors.fullName}
              onChange={(e) => handleFieldChange('fullName', e.target.value)}
              onBlur={() => validateSingleField('fullName', form)}
              className="h-12 text-base"
            />

            {/* Email (Required) */}
            <Input
              ref={emailInputRef}
              name="email"
              type="email"
              label={t('emailLabel')}
              placeholder={t('emailPlaceholder')}
              required
              autoComplete="email"
              autoCorrect="off"
              autoCapitalize="none"
              spellCheck={false}
              enterKeyHint="next"
              maxLength={160}
              leftIcon={<Mail className="w-4 h-4" aria-hidden="true" />}
              value={form.email}
              errorMessage={fieldErrors.email}
              onChange={(e) => handleFieldChange('email', e.target.value)}
              onBlur={() => validateSingleField('email', form)}
              className="h-12 text-base"
            />

            {/* Country (Optional) */}
            <div className="w-full space-y-1.5">
              <label
                htmlFor={countryId}
                className="block text-xs font-semibold text-slate-400 uppercase tracking-wider"
              >
                {t('countryLabel')}
              </label>
              <div className="relative flex items-center">
                <Globe
                  className="w-4 h-4 text-slate-500 absolute left-3.5 top-1/2 -translate-y-1/2 pointer-events-none"
                  aria-hidden="true"
                />
                <select
                  id={countryId}
                  name="country"
                  autoComplete="country"
                  value={form.country}
                  onChange={(e) => handleCountryChange(e.target.value)}
                  className="w-full h-12 pl-10 pr-10 rounded-xl bg-slate-950 border border-slate-800 text-slate-100 text-base appearance-none transition-all duration-150 focus:outline-none focus:border-amber-500 focus:ring-1 focus:ring-amber-500/50"
                >
                  <option value="">{t('countryPlaceholder')}</option>
                  {COUNTRY_DIAL_OPTIONS.map((c) => (
                    <option key={c.iso} value={c.iso}>
                      {c.flag} {isEn ? c.nameEn : c.nameEs} ({c.dialCode})
                    </option>
                  ))}
                  <option value="OTHER">{t('countryOther')}</option>
                </select>
                <ChevronDown
                  className="w-4 h-4 text-slate-400 absolute right-3.5 top-1/2 -translate-y-1/2 pointer-events-none"
                  aria-hidden="true"
                />
              </div>
            </div>

            {/* Phone with synced International Dialing Code (Optional) */}
            <div className="w-full space-y-1.5">
              <label
                htmlFor={phoneId}
                className={`block text-xs font-semibold uppercase tracking-wider transition-colors ${
                  fieldErrors.phoneNumber ? 'text-rose-400' : 'text-slate-400'
                }`}
              >
                {t('phoneLabel')}
              </label>
              <div className="grid grid-cols-1 sm:grid-cols-[12.5rem_1fr] gap-2.5">
                <div className="relative flex items-center">
                  <select
                    id={dialCodeId}
                    name="phoneDialCode"
                    aria-label={t('phoneDialCodeAria')}
                    value={selectedDialSelectValue}
                    onChange={(e) => handleDialCodeChange(e.target.value)}
                    className="w-full h-12 pl-3.5 pr-9 rounded-xl bg-slate-950 border border-slate-800 text-slate-100 text-sm font-medium appearance-none transition-all duration-150 focus:outline-none focus:border-amber-500 focus:ring-1 focus:ring-amber-500/50"
                  >
                    {COUNTRY_DIAL_OPTIONS.map((c) => (
                      <option key={`${c.iso}-${c.dialCode}`} value={`${c.iso}|${c.dialCode}`}>
                        {c.flag} {c.dialCode} · {isEn ? c.nameEn : c.nameEs}
                      </option>
                    ))}
                    <option value="OTHER|">{t('phoneDialCodePlaceholder')} (+)</option>
                  </select>
                  <ChevronDown
                    className="w-4 h-4 text-slate-400 absolute right-3 top-1/2 -translate-y-1/2 pointer-events-none"
                    aria-hidden="true"
                  />
                </div>

                <div className="relative flex items-center">
                  <Phone
                    className="w-4 h-4 text-slate-500 absolute left-3.5 top-1/2 -translate-y-1/2 pointer-events-none"
                    aria-hidden="true"
                  />
                  <input
                    ref={phoneInputRef}
                    id={phoneId}
                    name="phoneNumber"
                    type="tel"
                    inputMode="tel"
                    autoComplete="tel-national"
                    enterKeyHint="next"
                    placeholder={t('phoneNumberPlaceholder')}
                    maxLength={22}
                    value={form.phoneNumber}
                    aria-invalid={fieldErrors.phoneNumber ? 'true' : 'false'}
                    aria-describedby={fieldErrors.phoneNumber ? phoneErrorId : phoneHelperId}
                    onChange={(e) => handleFieldChange('phoneNumber', e.target.value)}
                    onBlur={() => {
                      if (form.phoneNumber.trim()) {
                        validateSingleField('phoneNumber', form)
                      }
                    }}
                    className={`w-full h-12 pl-10 pr-10 rounded-xl bg-slate-950 border text-slate-100 placeholder-slate-600 text-base transition-all duration-150 focus:outline-none ${
                      fieldErrors.phoneNumber
                        ? 'border-rose-500 bg-rose-950/15 focus:border-rose-500 focus:ring-1 focus:ring-rose-500/40 text-rose-100'
                        : 'border-slate-800 focus:border-amber-500 focus:ring-1 focus:ring-amber-500/50'
                    }`}
                  />
                  {fieldErrors.phoneNumber && (
                    <AlertCircle
                      aria-hidden="true"
                      className="w-4 h-4 text-rose-500 absolute right-3.5 top-1/2 -translate-y-1/2 pointer-events-none"
                    />
                  )}
                </div>
              </div>

              {fieldErrors.phoneNumber ? (
                <p
                  id={phoneErrorId}
                  role="alert"
                  className="flex items-center gap-1.5 text-xs font-medium text-rose-400"
                >
                  <AlertCircle className="w-3.5 h-3.5 text-rose-400 shrink-0" aria-hidden="true" />
                  <span>{fieldErrors.phoneNumber}</span>
                </p>
              ) : (
                <p id={phoneHelperId} className="text-xs text-slate-500">
                  {t('phoneHelper')}
                </p>
              )}
            </div>

            {/* Message (Required) */}
            <div className="w-full space-y-1.5">
              <div className="flex items-center justify-between gap-2">
                <label
                  htmlFor={messageId}
                  className={`block text-xs font-semibold uppercase tracking-wider transition-colors ${
                    fieldErrors.message ? 'text-rose-400' : 'text-slate-400'
                  }`}
                >
                  {t('messageLabel')}
                  <span className="text-amber-500 ml-1 font-bold" aria-hidden="true">
                    *
                  </span>
                </label>
                <span className="text-[11px] font-mono text-slate-500">
                  {t('messageCounter', { count: form.message.length })}
                </span>
              </div>
              <textarea
                ref={messageTextareaRef}
                id={messageId}
                name="message"
                required
                rows={4}
                maxLength={2000}
                placeholder={t('messagePlaceholder')}
                value={form.message}
                aria-invalid={fieldErrors.message ? 'true' : 'false'}
                aria-describedby={fieldErrors.message ? messageErrorId : undefined}
                onChange={(e) => handleFieldChange('message', e.target.value)}
                onBlur={() => validateSingleField('message', form)}
                className={`w-full px-4 py-3 rounded-xl bg-slate-950 border text-slate-100 placeholder-slate-600 text-base leading-relaxed resize-y min-h-[112px] transition-all duration-150 focus:outline-none ${
                  fieldErrors.message
                    ? 'border-rose-500 bg-rose-950/15 focus:border-rose-500 focus:ring-1 focus:ring-rose-500/40 text-rose-100'
                    : 'border-slate-800 focus:border-amber-500 focus:ring-1 focus:ring-amber-500/50'
                }`}
              />
              {fieldErrors.message && (
                <p
                  id={messageErrorId}
                  role="alert"
                  className="flex items-center gap-1.5 text-xs font-medium text-rose-400"
                >
                  <AlertCircle className="w-3.5 h-3.5 text-rose-400 shrink-0" aria-hidden="true" />
                  <span>{fieldErrors.message}</span>
                </p>
              )}
            </div>

            {/* Form-level error */}
            {submitError && (
              <div
                role="alert"
                className="flex items-start gap-2 rounded-xl border border-rose-500/40 bg-rose-950/30 px-3.5 py-2.5 text-xs sm:text-sm text-rose-300"
              >
                <AlertCircle className="w-4 h-4 text-rose-400 shrink-0 mt-0.5" aria-hidden="true" />
                <span>{submitError}</span>
              </div>
            )}

            {/* Actions */}
            <div className="flex flex-col-reverse sm:flex-row items-center justify-end gap-3 pt-2 border-t border-slate-800/80">
              <Button
                type="button"
                variant="outline"
                onClick={closeModal}
                disabled={submitting}
                className="min-h-12 w-full sm:w-auto"
              >
                {t('cancelBtn')}
              </Button>
              <Button
                type="submit"
                variant="primary"
                disabled={submitting}
                className="min-h-12 w-full sm:w-auto font-bold px-6"
              >
                {submitting ? (
                  <>
                    <Loader2 className="w-4 h-4 animate-spin" aria-hidden="true" />
                    <span>{t('submittingBtn')}</span>
                  </>
                ) : (
                  <>
                    <Send className="w-4 h-4" aria-hidden="true" />
                    <span>{t('submitBtn')}</span>
                  </>
                )}
              </Button>
            </div>
          </form>
        </div>
      </dialog>
    </div>
  )
}
