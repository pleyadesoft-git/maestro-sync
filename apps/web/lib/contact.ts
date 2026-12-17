import { z } from 'zod'

export interface CountryDialOption {
  iso: string
  flag: string
  nameEs: string
  nameEn: string
  dialCode: string
}

/**
 * Most common countries and their international dialing codes (ladas),
 * prioritized for Spanish- and English-speaking musicians & ensembles.
 */
export const COUNTRY_DIAL_OPTIONS: readonly CountryDialOption[] = [
  { iso: 'MX', flag: '🇲🇽', nameEs: 'México', nameEn: 'Mexico', dialCode: '+52' },
  { iso: 'US', flag: '🇺🇸', nameEs: 'Estados Unidos', nameEn: 'United States', dialCode: '+1' },
  { iso: 'ES', flag: '🇪🇸', nameEs: 'España', nameEn: 'Spain', dialCode: '+34' },
  { iso: 'CO', flag: '🇨🇴', nameEs: 'Colombia', nameEn: 'Colombia', dialCode: '+57' },
  { iso: 'AR', flag: '🇦🇷', nameEs: 'Argentina', nameEn: 'Argentina', dialCode: '+54' },
  { iso: 'CL', flag: '🇨🇱', nameEs: 'Chile', nameEn: 'Chile', dialCode: '+56' },
  { iso: 'PE', flag: '🇵🇪', nameEs: 'Perú', nameEn: 'Peru', dialCode: '+51' },
  { iso: 'EC', flag: '🇪🇨', nameEs: 'Ecuador', nameEn: 'Ecuador', dialCode: '+593' },
  { iso: 'VE', flag: '🇻🇪', nameEs: 'Venezuela', nameEn: 'Venezuela', dialCode: '+58' },
  { iso: 'GT', flag: '🇬🇹', nameEs: 'Guatemala', nameEn: 'Guatemala', dialCode: '+502' },
  { iso: 'CR', flag: '🇨🇷', nameEs: 'Costa Rica', nameEn: 'Costa Rica', dialCode: '+506' },
  { iso: 'PA', flag: '🇵🇦', nameEs: 'Panamá', nameEn: 'Panama', dialCode: '+507' },
  { iso: 'DO', flag: '🇩🇴', nameEs: 'República Dominicana', nameEn: 'Dominican Republic', dialCode: '+1-809' },
  { iso: 'PR', flag: '🇵🇷', nameEs: 'Puerto Rico', nameEn: 'Puerto Rico', dialCode: '+1-787' },
  { iso: 'UY', flag: '🇺🇾', nameEs: 'Uruguay', nameEn: 'Uruguay', dialCode: '+598' },
  { iso: 'PY', flag: '🇵🇾', nameEs: 'Paraguay', nameEn: 'Paraguay', dialCode: '+595' },
  { iso: 'BO', flag: '🇧🇴', nameEs: 'Bolivia', nameEn: 'Bolivia', dialCode: '+591' },
  { iso: 'HN', flag: '🇭🇳', nameEs: 'Honduras', nameEn: 'Honduras', dialCode: '+504' },
  { iso: 'SV', flag: '🇸🇻', nameEs: 'El Salvador', nameEn: 'El Salvador', dialCode: '+503' },
  { iso: 'NI', flag: '🇳🇮', nameEs: 'Nicaragua', nameEn: 'Nicaragua', dialCode: '+505' },
  { iso: 'CU', flag: '🇨🇺', nameEs: 'Cuba', nameEn: 'Cuba', dialCode: '+53' },
  { iso: 'BR', flag: '🇧🇷', nameEs: 'Brasil', nameEn: 'Brazil', dialCode: '+55' },
  { iso: 'CA', flag: '🇨🇦', nameEs: 'Canadá', nameEn: 'Canada', dialCode: '+1' },
  { iso: 'GB', flag: '🇬🇧', nameEs: 'Reino Unido', nameEn: 'United Kingdom', dialCode: '+44' },
  { iso: 'FR', flag: '🇫🇷', nameEs: 'Francia', nameEn: 'France', dialCode: '+33' },
  { iso: 'DE', flag: '🇩🇪', nameEs: 'Alemania', nameEn: 'Germany', dialCode: '+49' },
  { iso: 'IT', flag: '🇮🇹', nameEs: 'Italia', nameEn: 'Italy', dialCode: '+39' },
  { iso: 'PT', flag: '🇵🇹', nameEs: 'Portugal', nameEn: 'Portugal', dialCode: '+351' },
  { iso: 'CH', flag: '🇨🇭', nameEs: 'Suiza', nameEn: 'Switzerland', dialCode: '+41' },
  { iso: 'AT', flag: '🇦🇹', nameEs: 'Austria', nameEn: 'Austria', dialCode: '+43' },
  { iso: 'NL', flag: '🇳🇱', nameEs: 'Países Bajos', nameEn: 'Netherlands', dialCode: '+31' },
  { iso: 'AU', flag: '🇦🇺', nameEs: 'Australia', nameEn: 'Australia', dialCode: '+61' },
  { iso: 'JP', flag: '🇯🇵', nameEs: 'Japón', nameEn: 'Japan', dialCode: '+81' },
] as const

export function getCountryByIso(iso?: string): CountryDialOption | undefined {
  if (!iso) return undefined
  return COUNTRY_DIAL_OPTIONS.find((c) => c.iso === iso.toUpperCase())
}

export interface FeedbackValidationMessages {
  fullNameRequired: string
  fullNameMin: string
  fullNameMax: string
  emailRequired: string
  emailInvalid: string
  phoneInvalid: string
  messageRequired: string
  messageMin: string
  messageMax: string
}

export const DEFAULT_FEEDBACK_MESSAGES: FeedbackValidationMessages = {
  fullNameRequired: 'Ingresa tu nombre y apellidos.',
  fullNameMin: 'El nombre debe tener al menos 2 caracteres.',
  fullNameMax: 'El nombre no puede exceder los 120 caracteres.',
  emailRequired: 'Ingresa tu correo electrónico.',
  emailInvalid: 'Introduce un correo electrónico válido (ej. musico@orquesta.com).',
  phoneInvalid: 'Introduce un número de teléfono válido (6 a 15 dígitos).',
  messageRequired: 'Escribe tu comentario o mensaje.',
  messageMin: 'El mensaje debe tener al menos 10 caracteres.',
  messageMax: 'El mensaje no puede exceder los 2000 caracteres.',
}

export function createFeedbackSchema(
  messages: FeedbackValidationMessages = DEFAULT_FEEDBACK_MESSAGES
) {
  return z.object({
    fullName: z
      .string()
      .trim()
      .min(1, messages.fullNameRequired)
      .min(2, messages.fullNameMin)
      .max(120, messages.fullNameMax),
    email: z
      .string()
      .trim()
      .min(1, messages.emailRequired)
      .email(messages.emailInvalid)
      .max(160, messages.emailInvalid),
    country: z.string().trim().max(60).optional().default(''),
    phoneDialCode: z.string().trim().max(16).optional().default(''),
    phoneNumber: z
      .string()
      .trim()
      .optional()
      .default('')
      .refine(
        (val) => {
          if (!val) return true
          if (!/^[\d\s\-().+]{6,22}$/.test(val)) return false
          const digits = val.replace(/\D/g, '')
          return digits.length >= 6 && digits.length <= 15
        },
        { message: messages.phoneInvalid }
      ),
    message: z
      .string()
      .trim()
      .min(1, messages.messageRequired)
      .min(10, messages.messageMin)
      .max(2000, messages.messageMax),
    locale: z.enum(['es', 'en']).optional().default('es'),
    // Honeypot anti-spam field
    website: z.string().optional().default(''),
  })
}

export type FeedbackFormInput = z.input<ReturnType<typeof createFeedbackSchema>>
export type FeedbackFormData = z.output<ReturnType<typeof createFeedbackSchema>>
