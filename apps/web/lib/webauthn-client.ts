import {
  startRegistration,
  startAuthentication,
  browserSupportsWebAuthn,
  browserSupportsWebAuthnAutofill,
  WebAuthnAbortService,
} from '@simplewebauthn/browser'
import { createBrowserClient } from '@music-flow/supabase'

export interface WebAuthnAuthResult {
  ok: boolean
  user?: { id: string; email?: string }
  error?: string
  cancelled?: boolean
}

/**
 * Comprueba si el navegador actual soporta WebAuthn / Passkeys.
 */
export function isWebAuthnSupported(): boolean {
  if (typeof window === 'undefined') return false
  return browserSupportsWebAuthn()
}

/**
 * Comprueba si el dispositivo cuenta con un autenticador biométrico local
 * (Face ID, Touch ID, Windows Hello).
 */
export async function isPlatformAuthenticatorAvailable(): Promise<boolean> {
  if (typeof window === 'undefined' || !window.PublicKeyCredential) return false
  if (typeof window.PublicKeyCredential.isUserVerifyingPlatformAuthenticatorAvailable !== 'function') {
    return false
  }
  try {
    return await window.PublicKeyCredential.isUserVerifyingPlatformAuthenticatorAvailable()
  } catch {
    return false
  }
}

/**
 * Comprueba si el navegador soporta Conditional UI (autorrelleno de Passkeys
 * en la barra del teclado en iOS/iPadOS/macOS Safari y Chrome).
 */
export async function isConditionalMediationAvailable(): Promise<boolean> {
  if (typeof window === 'undefined' || !window.PublicKeyCredential) return false
  try {
    const pkc = window.PublicKeyCredential as unknown as {
      getClientCapabilities?: () => Promise<Record<string, boolean>>
    }
    if (typeof pkc.getClientCapabilities === 'function') {
      const capabilities = await pkc.getClientCapabilities()
      if (typeof capabilities?.conditionalGet === 'boolean') {
        return capabilities.conditionalGet
      }
    }
    return await browserSupportsWebAuthnAutofill()
  } catch {
    return false
  }
}

/**
 * Cancela cualquier ceremonia WebAuthn en curso (incluyendo Conditional UI en espera).
 */
export function abortConditionalPasskeyAutofill(): void {
  try {
    WebAuthnAbortService.cancelCeremony()
  } catch {
    // Ignore abort errors
  }
}

/**
 * Notifica al gestor de contraseñas / iCloud Keychain si una credencial ya no existe
 * en el servidor (WebAuthn Signal API con feature-detection).
 */
async function signalUnknownCredentialSafe(
  rpId: string | undefined,
  credentialId: string | undefined
): Promise<void> {
  if (typeof window === 'undefined' || !rpId || !credentialId) return
  try {
    const pkc = window.PublicKeyCredential as unknown as {
      signalUnknownCredential?: (opts: { rpId: string; credentialId: string }) => Promise<void>
    }
    if (typeof pkc?.signalUnknownCredential === 'function') {
      await pkc.signalUnknownCredential({ rpId, credentialId })
    }
  } catch {
    // Progressive enhancement: ignore unsupported or rejected signal calls
  }
}

/**
 * Registro de nueva cuenta o vinculación de Passkey / Biometría.
 */
function isEnglishLocale(): boolean {
  return (
    typeof document !== 'undefined' &&
    document.documentElement.lang.toLowerCase().startsWith('en')
  )
}

export async function performWebAuthnRegister(params: {
  email: string
  fullName?: string
}): Promise<WebAuthnAuthResult> {
  const isEn = isEnglishLocale()
  if (!isWebAuthnSupported()) {
    return {
      ok: false,
      error: isEn
        ? 'Your browser does not support Passkeys or WebAuthn.'
        : 'Tu navegador no soporta Passkeys o WebAuthn.',
    }
  }

  const supabase = createBrowserClient()

  try {
    // 1. Obtener opciones del servidor
    const resOptions = await fetch('/api/auth/webauthn/register-options', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        email: params.email,
        fullName: params.fullName,
      }),
    })

    const dataOptions = await resOptions.json()
    if (!resOptions.ok || !dataOptions.ok) {
      return {
        ok: false,
        error:
          dataOptions.error ||
          (isEn
            ? 'Could not generate Passkey options.'
            : 'No se pudieron generar las opciones de Passkey.'),
      }
    }

    // 2. Invocar la ceremonia nativa del navegador (Touch ID / Face ID)
    let registrationResponse: any
    const ceremonyStartedAt = Date.now()
    try {
      registrationResponse = await startRegistration({
        optionsJSON: dataOptions.options,
      })
    } catch (err: any) {
      const msg = err?.message?.toLowerCase() || ''
      const elapsedMs = Date.now() - ceremonyStartedAt
      const isExplicitTimeout =
        err?.name === 'TimeoutError' ||
        ((msg.includes('timeout') || msg.includes('timed out')) &&
          !msg.includes('either timed out or was not allowed'))
      const isProlongedNotAllowed =
        err?.name === 'NotAllowedError' && elapsedMs >= 25000

      if (isExplicitTimeout || isProlongedNotAllowed) {
        return {
          ok: false,
          error: isEn
            ? 'Timed out. If using a QR code with your phone, make sure Bluetooth is enabled on both devices and keep them close.'
            : 'Tiempo de espera agotado. Si usas el código QR con tu móvil, verifica que Bluetooth esté activado (y con permiso para tu navegador en macOS) y mantén ambos dispositivos cerca.',
        }
      }
      if (
        err?.name === 'NotAllowedError' ||
        err?.name === 'AbortError' ||
        msg.includes('cancel')
      ) {
        return { ok: false, cancelled: true }
      }
      return {
        ok: false,
        error:
          err?.message ||
          (isEn
            ? 'Error during device biometric verification.'
            : 'Error durante la verificación biométrica del dispositivo.'),
      }
    }

    // 3. Enviar attestation al servidor para verificar y guardar
    let resVerify: Response
    try {
      resVerify = await fetch('/api/auth/webauthn/register-verify', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          response: registrationResponse,
          email: params.email,
          fullName: params.fullName,
        }),
      })
    } catch (verifyNetworkErr: any) {
      await signalUnknownCredentialSafe(dataOptions.options?.rp?.id, registrationResponse?.id)
      return {
        ok: false,
        error:
          verifyNetworkErr?.message ||
          (isEn
            ? 'Network error while verifying Passkey registration.'
            : 'Error de red al verificar el registro de la Passkey.'),
      }
    }

    const dataVerify = await resVerify.json()
    if (!resVerify.ok || !dataVerify.ok) {
      await signalUnknownCredentialSafe(dataOptions.options?.rp?.id, registrationResponse?.id)
      return {
        ok: false,
        error:
          dataVerify.error ||
          (isEn
            ? 'Passkey registration verification failed.'
            : 'Falló la verificación del registro de Passkey.'),
      }
    }

    // 4. Intercambiar token_hash para establecer sesión real en Supabase Browser Client
    const { token_hash, user } = dataVerify
    const { error: otpError } = await supabase.auth.verifyOtp({
      token_hash,
      type: 'magiclink',
    })

    if (otpError) {
      return {
        ok: false,
        error:
          (isEn
            ? 'Passkey registered, but sign-in failed: '
            : 'Passkey registrada, pero falló el inicio de sesión: ') +
          otpError.message,
      }
    }

    return {
      ok: true,
      user,
    }
  } catch (err: any) {
    return {
      ok: false,
      error:
        err?.message ||
        (isEn
          ? 'Unexpected error during Passkey registration.'
          : 'Error inesperado durante el registro con Passkey.'),
    }
  }
}

/**
 * Autenticación e inicio de sesión en un toque con Passkey / Biometría.
 */
export async function performWebAuthnLogin(params?: {
  email?: string
}): Promise<WebAuthnAuthResult> {
  const isEn = isEnglishLocale()
  if (!isWebAuthnSupported()) {
    return {
      ok: false,
      error: isEn
        ? 'Your browser does not support Passkeys or WebAuthn.'
        : 'Tu navegador no soporta Passkeys o WebAuthn.',
    }
  }

  const supabase = createBrowserClient()

  try {
    // 1. Obtener opciones del servidor
    const resOptions = await fetch('/api/auth/webauthn/login-options', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        email: params?.email,
      }),
    })

    const dataOptions = await resOptions.json()
    if (!resOptions.ok || !dataOptions.ok) {
      return {
        ok: false,
        error:
          dataOptions.error ||
          (isEn
            ? 'Could not fetch Passkey sign-in options.'
            : 'No se pudieron obtener las opciones de inicio con Passkey.'),
      }
    }

    // 2. Invocar Touch ID / Face ID / Selector de Passkeys
    let authenticationResponse: any
    const ceremonyStartedAt = Date.now()
    try {
      authenticationResponse = await startAuthentication({
        optionsJSON: dataOptions.options,
      })
    } catch (err: any) {
      const msg = err?.message?.toLowerCase() || ''
      const elapsedMs = Date.now() - ceremonyStartedAt
      const isExplicitTimeout =
        err?.name === 'TimeoutError' ||
        ((msg.includes('timeout') || msg.includes('timed out')) &&
          !msg.includes('either timed out or was not allowed'))
      const isProlongedNotAllowed =
        err?.name === 'NotAllowedError' && elapsedMs >= 25000

      if (isExplicitTimeout || isProlongedNotAllowed) {
        return {
          ok: false,
          error: isEn
            ? 'Timed out. If using a QR code with your phone, make sure Bluetooth is enabled on both devices and keep them close.'
            : 'Tiempo de espera agotado. Si usas el código QR con tu móvil, verifica que Bluetooth esté activado (y con permiso para tu navegador en macOS) y mantén ambos dispositivos cerca.',
        }
      }
      if (
        err?.name === 'NotAllowedError' ||
        err?.name === 'AbortError' ||
        msg.includes('cancel')
      ) {
        return { ok: false, cancelled: true }
      }
      return {
        ok: false,
        error:
          err?.message ||
          (isEn
            ? 'Biometrics cancelled or not recognized.'
            : 'Biometría cancelada o no reconocida.'),
      }
    }

    // 3. Enviar assertion al servidor para validar y firmar sesión
    const resVerify = await fetch('/api/auth/webauthn/login-verify', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        response: authenticationResponse,
      }),
    })

    const dataVerify = await resVerify.json()
    if (!resVerify.ok || !dataVerify.ok) {
      if (resVerify.status === 404) {
        await signalUnknownCredentialSafe(dataOptions.options?.rpId, authenticationResponse?.id)
      }
      return {
        ok: false,
        error:
          dataVerify.error ||
          (isEn
            ? 'Could not authenticate Passkey.'
            : 'No se pudo autenticar la Passkey.'),
      }
    }

    // 4. Intercambiar token_hash con Supabase Browser Client
    const { token_hash, user } = dataVerify
    const { error: otpError } = await supabase.auth.verifyOtp({
      token_hash,
      type: 'magiclink',
    })

    if (otpError) {
      return {
        ok: false,
        error:
          (isEn
            ? 'Passkey confirmed but session failed: '
            : 'Passkey confirmada pero falló la sesión: ') + otpError.message,
      }
    }

    return {
      ok: true,
      user,
    }
  } catch (err: any) {
    return {
      ok: false,
      error:
        err?.message ||
        (isEn
          ? 'Unexpected error signing in with Passkey.'
          : 'Error inesperado al iniciar sesión con Passkey.'),
    }
  }
}

/**
 * Inicia Conditional UI (autorrelleno de Passkeys en el campo de correo).
 * Muestra Face ID / Touch ID en la barra de sugerencias de Safari/iOS/macOS
 * sin abrir un diálogo bloqueante.
 */
export async function startConditionalPasskeyAutofill(): Promise<WebAuthnAuthResult | null> {
  const supported = await isConditionalMediationAvailable()
  if (!supported) return null

  const isEn = isEnglishLocale()
  const supabase = createBrowserClient()

  try {
    const resOptions = await fetch('/api/auth/webauthn/login-options', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({}),
    })
    const dataOptions = await resOptions.json()
    if (!resOptions.ok || !dataOptions.ok || !dataOptions.options) {
      return null
    }

    let authenticationResponse: any
    try {
      authenticationResponse = await startAuthentication({
        optionsJSON: dataOptions.options,
        useBrowserAutofill: true,
      })
    } catch (err: any) {
      // AbortError / NotAllowedError son esperados al cambiar de vista o pulsar el botón explícito
      if (err?.name === 'AbortError' || err?.name === 'NotAllowedError') {
        return { ok: false, cancelled: true }
      }
      return null
    }

    const resVerify = await fetch('/api/auth/webauthn/login-verify', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        response: authenticationResponse,
      }),
    })

    const dataVerify = await resVerify.json()
    if (!resVerify.ok || !dataVerify.ok) {
      if (resVerify.status === 404) {
        await signalUnknownCredentialSafe(dataOptions.options?.rpId, authenticationResponse?.id)
      }
      return {
        ok: false,
        error:
          dataVerify.error ||
          (isEn ? 'Could not authenticate Passkey.' : 'No se pudo autenticar la Passkey.'),
      }
    }

    const { token_hash, user } = dataVerify
    const { error: otpError } = await supabase.auth.verifyOtp({
      token_hash,
      type: 'magiclink',
    })

    if (otpError) {
      return {
        ok: false,
        error:
          (isEn
            ? 'Passkey confirmed but session failed: '
            : 'Passkey confirmada pero falló la sesión: ') + otpError.message,
      }
    }

    return { ok: true, user }
  } catch {
    return null
  }
}
