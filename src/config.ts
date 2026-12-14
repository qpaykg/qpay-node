import { QPayError } from './error.js';
import type { QPayOptions } from './types.js';

const BUILDER = 'https://builder.qpay.kg';
const SANDBOX_API = 'https://sandbox-api.qpay.kg';
const SANDBOX_PAY = 'https://sandbox-pay.qpay.kg';
const LOCAL = /^https?:\/\/(?:localhost|127(?:\.(?:0|[1-9]\d{0,2})){3}|\[::1\])(?::[1-9]\d{0,4})?\/?$/;

export function deadline(ms: number): number {
  if (!Number.isInteger(ms) || ms < 1 || ms > 2_147_483_647)
    throw new QPayError('validation', 'Invalid timeoutMs');
  return ms;
}

export function config(options: QPayOptions) {
  if (!options || typeof options !== 'object' || Array.isArray(options))
    throw new QPayError('validation', 'Expected client options');
  const {
    apiKey = process.env.QPAY_API_KEY,
    environment,
    timeout,
    timeoutMs,
    baseUrl = process.env.QPAY_BASE_URL ?? (environment === 'sandbox' ? SANDBOX_API : BUILDER),
  } = options;
  if (typeof apiKey !== 'string' || !/^[\x21-\x7e]+$/.test(apiKey))
    throw new QPayError('validation', 'Missing or invalid QPAY_API_KEY');
  if (environment !== undefined && environment !== 'sandbox')
    throw new QPayError('validation', 'Unsupported environment');
  if (timeout !== undefined && timeoutMs !== undefined)
    throw new QPayError('validation', 'Provide one timeout');
  const ms = deadline(timeoutMs !== undefined ? timeoutMs : timeout !== undefined ? timeout : 10_000);
  // Validate the raw value BEFORE URL normalization, not just the resulting hostname.
  if (typeof baseUrl === 'string') {
    const shared = { apiKey, ms };
    if (/^https:\/\/sandbox-api\.qpay\.kg(?::443)?\/?$/.test(baseUrl))
      return { ...shared, api: SANDBOX_API, guest: SANDBOX_PAY, qr: true, local: false };
    if (!environment && /^https:\/\/builder\.qpay\.kg(?::443)?\/?$/.test(baseUrl))
      return { ...shared, api: BUILDER, guest: BUILDER, qr: false, local: false };
    if (LOCAL.test(baseUrl) && URL.canParse(baseUrl)) {
      const { origin } = new URL(baseUrl);
      return { ...shared, api: origin, guest: origin, qr: environment === 'sandbox', local: true };
    }
  }
  throw new QPayError('validation', 'Invalid baseUrl');
}
