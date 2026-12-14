import { Resend } from 'resend'

export const RESEND_TEST_FROM = 'onboarding@resend.dev'
export const PASSWORD_RESET_EMAIL_SUBJECT = 'Reset your Stratum password'

export class EmailDeliveryError extends Error {
  constructor(message = 'Password recovery email could not be sent. Please try again later.', details = {}) {
    super(message, details.cause ? { cause: details.cause } : undefined)
    this.name = 'EmailDeliveryError'
    this.status = 503
    this.code = 'password_reset_email_failed'
    this.provider = 'resend'
    this.providerErrorName = details.providerErrorName ?? null
    this.providerStatusCode = details.providerStatusCode ?? null
  }
}

function escapeHtml(value) {
  return String(value).replace(/[&<>"']/g, (char) => ({
    '&': '&amp;',
    '<': '&lt;',
    '>': '&gt;',
    '"': '&quot;',
    "'": '&#39;',
  }[char]))
}

function trimmedEnv(name) {
  return process.env[name]?.trim() || undefined
}

function safeProviderError(error) {
  if (!error || typeof error !== 'object') return { providerErrorName: 'unknown_error', providerStatusCode: null }
  const statusCode = Number.isInteger(error.statusCode) ? error.statusCode : Number.isInteger(error.status) ? error.status : null
  return {
    providerErrorName: typeof error.name === 'string' && error.name ? error.name : 'unknown_error',
    providerStatusCode: statusCode,
  }
}

function logDeliveryFailure(logger, details) {
  logger.error('[Password recovery] Email delivery failed.', {
    provider: 'resend',
    errorName: details.providerErrorName,
    statusCode: details.providerStatusCode,
  })
}

export function createEmailService(options = {}) {
  const apiKey = options.apiKey?.trim() || trimmedEnv('RESEND_API_KEY')
  const from = options.from?.trim() || trimmedEnv('MAIL_FROM') || RESEND_TEST_FROM
  const baseUrl = options.baseUrl?.trim().replace(/\/+$/, '') || trimmedEnv('RESEND_BASE_URL')?.replace(/\/+$/, '')
  const logger = options.logger ?? console
  const client = options.client ?? (apiKey ? new Resend(apiKey, baseUrl ? { baseUrl } : undefined) : null)

  async function sendPasswordResetEmail({ to, name, resetUrl }) {
    if (!client) {
      const details = { providerErrorName: 'not_configured', providerStatusCode: null }
      logDeliveryFailure(logger, details)
      throw new EmailDeliveryError(undefined, details)
    }

    const safeName = escapeHtml(name)
    const safeResetUrl = escapeHtml(resetUrl)
    let result
    try {
      result = await client.emails.send({
        from,
        to,
        subject: PASSWORD_RESET_EMAIL_SUBJECT,
        text: `Hello ${name},\n\nUse this one-time link to reset your Stratum password. It expires in 30 minutes.\n\n${resetUrl}\n\nIf you did not request this, you can ignore this email.`,
        html: `<p>Hello ${safeName},</p><p>Use this one-time link to reset your Stratum password. It expires in 30 minutes.</p><p><a href="${safeResetUrl}">Reset password</a></p><p>If you did not request this, you can ignore this email.</p>`,
      })
    } catch (error) {
      const details = { ...safeProviderError(error), cause: error }
      logDeliveryFailure(logger, details)
      throw new EmailDeliveryError(undefined, details)
    }

    if (!result || result.error || !result.data?.id) {
      const providerError = result?.error ?? { name: 'missing_email_id', statusCode: null }
      const details = safeProviderError(providerError)
      logDeliveryFailure(logger, details)
      throw new EmailDeliveryError(undefined, details)
    }

    logger.log('[Password recovery] Email accepted by Resend.', {
      provider: 'resend',
      emailId: result.data.id,
    })
    return result.data
  }

  return Object.freeze({
    configured: Boolean(client),
    from,
    sendPasswordResetEmail,
  })
}

let defaultEmailService
export function getEmailService() {
  defaultEmailService ??= createEmailService()
  return defaultEmailService
}

export function sendPasswordResetEmail(message) {
  return getEmailService().sendPasswordResetEmail(message)
}
