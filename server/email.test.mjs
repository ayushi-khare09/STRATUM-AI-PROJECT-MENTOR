import { afterEach, describe, expect, it, vi } from 'vitest'
import { createEmailService, EmailDeliveryError, RESEND_TEST_FROM } from './email.mjs'

const resetUrl = 'https://app.example.test/forgot-password?token=test-token-value'

function fakeLogger() {
  return { log: vi.fn(), error: vi.fn() }
}

function serializedLogs(logger) {
  return JSON.stringify([...logger.log.mock.calls, ...logger.error.mock.calls])
}

afterEach(() => {
  vi.unstubAllEnvs()
})

describe('password reset email service', () => {
  it('initializes the Resend client when an API key is configured', () => {
    vi.stubEnv('RESEND_API_KEY', 're_test_fake_key')
    vi.stubEnv('MAIL_FROM', '')

    const service = createEmailService({ logger: fakeLogger() })

    expect(service.configured).toBe(true)
    expect(service.from).toBe(RESEND_TEST_FROM)
  })

  it('reads MAIL_FROM for the sender address', async () => {
    vi.stubEnv('MAIL_FROM', 'Stratum <sender@example.test>')
    const send = vi.fn(async () => ({ data: { id: 'email_123' }, error: null }))
    const service = createEmailService({ client: { emails: { send } }, logger: fakeLogger() })

    await service.sendPasswordResetEmail({ to: 'user@example.test', name: 'Alice', resetUrl })

    expect(send).toHaveBeenCalledWith(expect.objectContaining({
      from: 'Stratum <sender@example.test>',
      to: 'user@example.test',
      subject: 'Reset your Stratum password',
    }))
  })

  it('sends the existing reset link and escapes the recipient name in HTML', async () => {
    vi.stubEnv('MAIL_FROM', '')
    const logger = fakeLogger()
    const send = vi.fn(async () => ({ data: { id: 'email_123' }, error: null }))
    const service = createEmailService({ client: { emails: { send } }, logger })

    const result = await service.sendPasswordResetEmail({
      to: 'user@example.test',
      name: 'Alice <Tester>',
      resetUrl,
    })

    expect(result.id).toBe('email_123')
    const payload = send.mock.calls[0][0]
    expect(payload.text).toContain(resetUrl)
    expect(payload.html).toContain(`href="${resetUrl}"`)
    expect(payload.html).toContain('Alice &lt;Tester&gt;')
    expect(serializedLogs(logger)).not.toContain('test-token-value')
  })

  it('fails safely when Resend is not configured', async () => {
    vi.stubEnv('RESEND_API_KEY', '')
    vi.stubEnv('MAIL_FROM', '')
    const logger = fakeLogger()
    const service = createEmailService({ apiKey: '', client: null, logger })

    await expect(service.sendPasswordResetEmail({
      to: 'user@example.test',
      name: 'Alice',
      resetUrl,
    })).rejects.toMatchObject({
      name: 'EmailDeliveryError',
      status: 503,
      providerErrorName: 'not_configured',
    })
    expect(logger.error).toHaveBeenCalledWith('[Password recovery] Email delivery failed.', {
      provider: 'resend',
      errorName: 'not_configured',
      statusCode: null,
    })
  })

  it('turns a returned Resend error into a safe delivery failure', async () => {
    vi.stubEnv('MAIL_FROM', '')
    const logger = fakeLogger()
    const send = vi.fn(async () => ({
      data: null,
      error: { name: 'validation_error', statusCode: 422, message: `bad token in ${resetUrl}` },
    }))
    const service = createEmailService({ client: { emails: { send } }, logger })

    await expect(service.sendPasswordResetEmail({
      to: 'user@example.test',
      name: 'Alice',
      resetUrl,
    })).rejects.toBeInstanceOf(EmailDeliveryError)
    expect(logger.error).toHaveBeenCalledWith('[Password recovery] Email delivery failed.', {
      provider: 'resend',
      errorName: 'validation_error',
      statusCode: 422,
    })
    expect(serializedLogs(logger)).not.toContain('test-token-value')
  })

  it('turns a thrown provider/network error into a safe delivery failure', async () => {
    vi.stubEnv('MAIL_FROM', '')
    const logger = fakeLogger()
    const send = vi.fn(async () => {
      throw Object.assign(new Error(`network failed for ${resetUrl}`), { name: 'FetchError' })
    })
    const service = createEmailService({ client: { emails: { send } }, logger })

    await expect(service.sendPasswordResetEmail({
      to: 'user@example.test',
      name: 'Alice',
      resetUrl,
    })).rejects.toMatchObject({
      message: 'Password recovery email could not be sent. Please try again later.',
      providerErrorName: 'FetchError',
      providerStatusCode: null,
    })
    expect(serializedLogs(logger)).not.toContain('test-token-value')
  })
})
