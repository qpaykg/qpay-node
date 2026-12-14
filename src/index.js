import { createTerms, parseResponse, validateOrderId } from './contract.js';
import { QPayError, invalidResponse } from './error.js';

export { QPayError };

const ORIGIN = 'https://builder.qpay.kg';
const SANDBOX_API = 'https://sandbox-api.qpay.kg';
const SANDBOX_PAY = 'https://sandbox-pay.qpay.kg';
const LOCAL = /^https?:\/\/(?:localhost|127(?:\.(?:0|[1-9]\d{0,2})){3}|\[::1\])(?::[1-9]\d{0,4})?\/?$/;
const JSON_TYPE = /^application\/json(?:\s*;\s*charset\s*=\s*(?:utf-8|"utf-8"))?$/i;
const MAX_BYTES = 64 * 1024;

function origin(value) {
  // Check the raw spelling before URL can silently remove credentials, dot
  // segments, control characters, or normalize non-decimal IPv4 addresses.
  if (typeof value === 'string') {
    if (/^https:\/\/builder\.qpay\.kg(?::443)?\/?$/.test(value)) return ORIGIN;
    if (/^https:\/\/sandbox-api\.qpay\.kg(?::443)?\/?$/.test(value)) return SANDBOX_API;
    if (LOCAL.test(value) && URL.canParse(value)) return new URL(value).origin;
  }
  throw new QPayError('validation', 'Invalid baseUrl');
}

async function readBody(response) {
  const { status, body, headers } = response;
  if (!body || (status !== 200 && (status < 400 || status > 599)) ||
      !JSON_TYPE.test(headers.get('content-type') ?? '') ||
      Number(headers.get('content-length')) > MAX_BYTES) {
    await body?.cancel();
    throw invalidResponse(status);
  }
  const chunks = [];
  let length = 0;
  for await (const chunk of body) {
    length += chunk.length;
    if (length > MAX_BYTES) throw invalidResponse(status);
    chunks.push(chunk);
  }
  return Buffer.concat(chunks, length);
}

export class QPayClient {
  #key;
  #origin;
  #timeoutMs;

  constructor(options = {}) {
    if (!options || typeof options !== 'object' || Array.isArray(options)) {
      throw new QPayError('validation', 'Expected client options');
    }
    const {
      apiKey = process.env.QPAY_API_KEY,
      baseUrl = process.env.QPAY_BASE_URL ?? ORIGIN,
      timeoutMs = 10_000,
    } = options;
    if (typeof apiKey !== 'string' || !/^[\x21-\x7e]+$/.test(apiKey)) {
      throw new QPayError('validation', 'Missing or invalid QPAY_API_KEY');
    }
    if (!Number.isInteger(timeoutMs) || timeoutMs < 1 || timeoutMs > 2_147_483_647) {
      throw new QPayError('validation', 'Invalid timeoutMs');
    }
    this.#origin = origin(baseUrl);
    this.#key = apiKey;
    this.#timeoutMs = timeoutMs;
  }

  async createCheckout(input) {
    const { orderId, amount, description } = input ?? {};
    validateOrderId(orderId);
    return this.#send(orderId, createTerms(amount, description));
  }

  async getCheckout(orderId) {
    validateOrderId(orderId);
    return this.#send(orderId);
  }

  async #send(orderId, terms) {
    const signal = AbortSignal.timeout(this.#timeoutMs);
    const headers = { Authorization: `Bearer ${this.#key}`, Accept: 'application/json' };
    if (terms) headers['Content-Type'] = 'application/json';
    let status = null;
    try {
      const response = await fetch(`${this.#origin}/v1/orders/${orderId}/checkout`, {
        method: terms ? 'PUT' : 'GET',
        body: terms ? JSON.stringify(terms) : undefined,
        headers, signal, redirect: 'manual', credentials: 'omit',
      });
      status = response.status;
      const bytes = await readBody(response);
      signal.throwIfAborted();
      const sandbox = this.#origin === SANDBOX_API;
      const guestOrigin = sandbox ? SANDBOX_PAY : this.#origin;
      const order = parseResponse(bytes, status, orderId, terms, guestOrigin);
      // The previous server and third-party local fixtures need not provide QR images.
      if (sandbox) order.qrUrl = order.status === 'pending' ? `${order.checkoutUrl}/qr.svg` : null;
      return order;
    } catch (error) {
      if (signal.aborted) throw new QPayError('timeout', 'QPay timeout', status);
      if (error instanceof QPayError) throw error;
      throw new QPayError('network', 'QPay request failed', status);
    }
  }
}
