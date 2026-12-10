import * as React from 'react'
import { AlertCircle, Eye, EyeOff } from 'lucide-react'
import { cn } from './utils'

export interface InputProps extends React.InputHTMLAttributes<HTMLInputElement> {
  label?: string
  helperText?: string
  errorMessage?: string
  leftIcon?: React.ReactNode
  rightIcon?: React.ReactNode
  containerClassName?: string
  enablePasswordToggle?: boolean
  showPasswordLabel?: string
  hidePasswordLabel?: string
  passwordToggleWarning?: string
}

function detectActiveLocale(explicitLocale?: string): 'es' | 'en' {
  const raw =
    explicitLocale ||
    (typeof document !== 'undefined' ? document.documentElement.lang : '') ||
    'es'
  return raw.toLowerCase().startsWith('en') ? 'en' : 'es'
}

function getFriendlyValidationMessage(
  validity: ValidityState,
  input: HTMLInputElement,
  label?: string,
  explicitLocale?: string,
  originalType?: string
): string {
  const lang = detectActiveLocale(explicitLocale)
  const isEn = lang === 'en'
  const fieldName = label?.trim() || (isEn ? 'This field' : 'Este campo')
  const effectiveType = originalType || input.type

  if (validity.valueMissing) {
    if (effectiveType === 'email') {
      return isEn ? 'Email address is required.' : 'El correo electrónico es requerido.'
    }
    if (effectiveType === 'password') {
      return isEn ? 'Password is required.' : 'La contraseña es requerida.'
    }
    return isEn ? `${fieldName} is required.` : `${fieldName} es requerido.`
  }
  if (validity.typeMismatch) {
    if (effectiveType === 'email') {
      return isEn
        ? 'Enter a valid email address (e.g. musician@orchestra.com).'
        : 'Ingresa un correo electrónico válido (ej. usuario@orquesta.com).'
    }
    if (effectiveType === 'url') {
      return isEn ? 'Enter a valid URL.' : 'Ingresa una URL válida.'
    }
    return isEn ? 'The entered format is not valid.' : 'El formato ingresado no es válido.'
  }
  if (validity.tooShort) {
    return isEn
      ? `${fieldName} must be at least ${input.minLength} characters.`
      : `${fieldName} debe tener al menos ${input.minLength} caracteres.`
  }
  if (validity.tooLong) {
    return isEn
      ? `${fieldName} cannot exceed ${input.maxLength} characters.`
      : `${fieldName} no puede exceder los ${input.maxLength} caracteres.`
  }
  if (validity.rangeUnderflow) {
    return isEn
      ? `The minimum allowed value is ${input.min}.`
      : `El valor mínimo permitido es ${input.min}.`
  }
  if (validity.rangeOverflow) {
    return isEn
      ? `The maximum allowed value is ${input.max}.`
      : `El valor máximo permitido es ${input.max}.`
  }
  if (validity.patternMismatch) {
    return isEn
      ? 'The format does not match the required pattern.'
      : 'El formato no coincide con el patrón requerido.'
  }
  if (validity.stepMismatch) {
    return isEn
      ? 'The value does not match the allowed increment.'
      : 'El valor no coincide con el incremento permitido.'
  }
  if (validity.badInput) {
    return isEn ? 'Please enter a valid value.' : 'Por favor ingresa un valor válido.'
  }
  return input.validationMessage || (isEn ? 'Invalid value.' : 'Valor no válido.')
}

export const Input = React.forwardRef<HTMLInputElement, InputProps>(
  (
    {
      className,
      label,
      helperText,
      errorMessage,
      leftIcon,
      rightIcon,
      containerClassName,
      enablePasswordToggle = true,
      showPasswordLabel,
      hidePasswordLabel,
      passwordToggleWarning,
      id,
      required,
      type = 'text',
      onBlur,
      onChange,
      onInput,
      onInvalid,
      ...props
    },
    ref
  ) => {
    const generatedId = React.useId()
    const inputId = id || generatedId
    const errorId = `${inputId}-error`
    const helperId = `${inputId}-helper`
    const toggleWarningId = `${inputId}-password-toggle-warning`
    const [touched, setTouched] = React.useState(false)
    const [internalError, setInternalError] = React.useState<string | null>(null)
    const [showPassword, setShowPassword] = React.useState(false)
    const inputRef = React.useRef<HTMLInputElement | null>(null)

    const isPasswordField = type === 'password'
    const hasPasswordToggle = isPasswordField && enablePasswordToggle
    const resolvedType = hasPasswordToggle && showPassword ? 'text' : type

    // Reset visibility when switching between login/register (autoComplete) or changing type
    React.useEffect(() => {
      setShowPassword(false)
    }, [type, props.autoComplete])

    React.useImperativeHandle(ref, () => inputRef.current as HTMLInputElement)

    // Sync form submission and reset to show/clear CSS validation errors
    React.useEffect(() => {
      const input = inputRef.current
      if (!input || !input.form) return
      const form = input.form

      const handleFormSubmit = () => {
        setTouched(true)
        if (!input.validity.valid) {
          setInternalError(getFriendlyValidationMessage(input.validity, input, label, undefined, type))
        }
      }

      const handleFormReset = () => {
        setTouched(false)
        setInternalError(null)
        setShowPassword(false)
      }

      form.addEventListener('submit', handleFormSubmit, { capture: true })
      form.addEventListener('reset', handleFormReset)

      return () => {
        form.removeEventListener('submit', handleFormSubmit, { capture: true })
        form.removeEventListener('reset', handleFormReset)
      }
    }, [label, type])

    const handleBlur = (e: React.FocusEvent<HTMLInputElement>) => {
      setTouched(true)
      if (!e.target.validity.valid) {
        setInternalError(getFriendlyValidationMessage(e.target.validity, e.target, label, undefined, type))
      } else {
        setInternalError(null)
      }
      onBlur?.(e)
    }

    const handleChange = (e: React.ChangeEvent<HTMLInputElement>) => {
      const target = e.currentTarget
      if (internalError && target.validity.valid) {
        setInternalError(null)
      }
      onChange?.(e)
    }

    const handleInput = (e: React.FormEvent<HTMLInputElement>) => {
      const target = e.currentTarget
      if (internalError && target.validity.valid) {
        setInternalError(null)
      }
      if (onInput) {
        ;(onInput as any)(e)
      }
    }

    // Completely prevent native browser validation popup bubbles
    const handleInvalid = (e: React.FormEvent<HTMLInputElement>) => {
      e.preventDefault()
      setTouched(true)
      setInternalError(
        getFriendlyValidationMessage(e.currentTarget.validity, e.currentTarget, label, undefined, type)
      )
      if (onInvalid) {
        ;(onInvalid as any)(e)
      }
    }

    const displayError = errorMessage || (touched ? internalError : null)
    const isInvalid = Boolean(displayError)

    const fallbackIsEn = detectActiveLocale() === 'en'
    const resolvedShowLabel =
      showPasswordLabel || (fallbackIsEn ? 'Show password' : 'Mostrar contraseña')
    const resolvedHideLabel =
      hidePasswordLabel || (fallbackIsEn ? 'Hide password' : 'Ocultar contraseña')
    const resolvedToggleWarning =
      passwordToggleWarning ||
      (fallbackIsEn
        ? 'Warning: this will display your password on the screen.'
        : 'Aviso: esto mostrará tu contraseña en la pantalla.')

    return (
      <div className={cn('w-full group/field space-y-1.5', containerClassName)}>
        {label && (
          <label
            htmlFor={inputId}
            className={cn(
              'block text-xs font-semibold text-slate-400 uppercase tracking-wider transition-colors',
              isInvalid && 'text-rose-400'
            )}
          >
            {label}
            {required && <span className="text-amber-500 ml-1 font-bold">*</span>}
          </label>
        )}

        <div className="relative flex items-center">
          {leftIcon && (
            <div className="absolute left-3.5 top-1/2 -translate-y-1/2 text-slate-500 pointer-events-none group-focus-within/field:text-amber-400 transition-colors">
              {leftIcon}
            </div>
          )}

          <input
            id={inputId}
            ref={inputRef}
            type={resolvedType}
            required={required}
            aria-invalid={isInvalid ? 'true' : 'false'}
            aria-describedby={isInvalid ? errorId : helperText ? helperId : undefined}
            onBlur={handleBlur}
            onChange={handleChange}
            onInput={handleInput}
            onInvalid={handleInvalid}
            className={cn(
              // Base Stand-Ready style (Tailwind + ShadCN)
              'w-full h-11 px-4 rounded-xl bg-slate-950 border border-slate-800 text-slate-100 placeholder-slate-600 text-sm transition-all duration-150',
              // Focus state (amber accent)
              'focus:outline-none focus:border-amber-500 focus:ring-1 focus:ring-amber-500/50',
              // Padding adjustments for icons and password visibility toggle
              leftIcon ? 'pl-10' : 'pl-4',
              hasPasswordToggle
                ? isInvalid
                  ? 'pr-[4.5rem]'
                  : 'pr-12'
                : rightIcon || isInvalid
                  ? 'pr-10'
                  : 'pr-4',
              // Hide native Edge password reveal button when custom toggle is rendered
              hasPasswordToggle && '[&::-ms-reveal]:hidden [&::-ms-clear]:hidden',
              // Modern CSS :user-invalid state
              '[&:user-invalid]:border-rose-500 [&:user-invalid]:bg-rose-950/15 [&:user-invalid]:focus:border-rose-500 [&:user-invalid]:focus:ring-rose-500/30',
              // Explicit invalid state for controlled and internal error messages
              isInvalid && 'border-rose-500 bg-rose-950/15 focus:border-rose-500 focus:ring-rose-500/30 text-rose-100',
              className
            )}
            {...props}
          />

          {/* Validation Status Indicator / Password Visibility Toggle / Custom Right Icon */}
          {hasPasswordToggle ? (
            <div className="absolute right-0 top-0 bottom-0 flex items-center">
              {isInvalid && (
                <AlertCircle
                  aria-hidden="true"
                  className="w-4 h-4 text-rose-500 mr-1 pointer-events-none shrink-0 transition-transform duration-200"
                />
              )}
              <button
                type="button"
                onClick={() => setShowPassword((prev) => !prev)}
                aria-pressed={showPassword}
                aria-label={showPassword ? resolvedHideLabel : resolvedShowLabel}
                aria-describedby={toggleWarningId}
                title={showPassword ? resolvedHideLabel : resolvedShowLabel}
                disabled={props.disabled}
                className="h-full w-11 flex items-center justify-center rounded-r-xl text-slate-400 hover:text-amber-400 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-amber-500/70 focus-visible:text-amber-400 disabled:opacity-50 disabled:cursor-not-allowed transition-colors cursor-pointer"
              >
                {showPassword ? (
                  <EyeOff className="w-4 h-4" aria-hidden="true" />
                ) : (
                  <Eye className="w-4 h-4" aria-hidden="true" />
                )}
              </button>
              <span id={toggleWarningId} className="sr-only">
                {resolvedToggleWarning}
              </span>
            </div>
          ) : (
            <div className="absolute right-3.5 top-1/2 -translate-y-1/2 flex items-center pointer-events-none">
              {isInvalid ? (
                <AlertCircle className="w-4 h-4 text-rose-500 transition-transform duration-200" />
              ) : rightIcon ? (
                rightIcon
              ) : null}
            </div>
          )}
        </div>

        {/* Modern Validation Error Message (Tailwind + ShadCN CSS Styled) */}
        {isInvalid ? (
          <p
            id={errorId}
            role="alert"
            className="flex items-center gap-1.5 text-xs font-medium text-rose-400 animate-in fade-in slide-in-from-top-1 duration-150"
          >
            <AlertCircle className="w-3.5 h-3.5 text-rose-400 shrink-0" />
            <span>{displayError}</span>
          </p>
        ) : helperText ? (
          <p id={helperId} className="text-xs text-slate-500">
            {helperText}
          </p>
        ) : null}
      </div>
    )
  }
)

Input.displayName = 'Input'
