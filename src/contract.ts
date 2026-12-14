import { QPayError, invalidResponse } from './error.js';
import type { Checkout, CreateCheckoutInput, Delivery } from './types.js';

const ORDER_ID = /^[A-Za-z0-9][A-Za-z0-9._-]{0,119}$/;
const AMOUNT = /^(0|[1-9][0-9]{0,11})(?:\.([0-9]{1,2}))?$/;
const CHECKOUT_PATH = /^\/c\/[A-Za-z0-9_-]+$/;
const UTC = /^(\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2})(?:\.(\d+))?(?:Z|\+00:00)$/;
const FIELDS = [
  'orderId',
  'description',
  'amount',
  'currency',
  'mode',
  'status',
  'checkoutUrl',
  'expiresAt',
  'receipt',
  'delivery',
];
export type Terms = Omit<CreateCheckoutInput, 'orderId'>;

export function validateOrderId(orderId: unknown): asserts orderId is string {
  if (typeof orderId !== 'string' || !ORDER_ID.test(orderId))
    throw new QPayError('validation', 'Invalid orderId', null, 'INVALID_ORDER_ID');
}

export function normalizeAmount(amount: unknown) {
  const match = typeof amount === 'string' && AMOUNT.exec(amount);
  if (!match) return null;
  const normalized = `${match[1]}.${(match[2] ?? '').padEnd(2, '0')}`;
  return normalized === '0.00' ? null : normalized;
}

export function nonblank(text: unknown): text is string {
  return typeof text === 'string' && text.isWellFormed() && text.trim().length > 0;
}

function validDescription(text: unknown): text is string {
  return nonblank(text) && text.length <= 1000 && [...text].length <= 500;
}

export function createTerms(amount: unknown, description: unknown): Terms {
  const normalized = normalizeAmount(amount);
  if (!normalized) throw new QPayError('validation', 'Invalid amount', null, 'INVALID_AMOUNT');
  if (!validDescription(description))
    throw new QPayError('validation', 'Invalid description', null, 'INVALID_DESCRIPTION');
  return { amount: normalized, description };
}

export function exactFields(value: unknown, fields: string[]): value is Record<string, unknown> {
  return (
    value !== null &&
    typeof value === 'object' &&
    !Array.isArray(value) &&
    Object.keys(value).length === fields.length &&
    fields.every((key) => Object.hasOwn(value, key))
  );
}

// Date.parse alone rolls 30 February into March. Retain sub-millisecond precision.
export function utcTime(value: unknown) {
  const parts = typeof value === 'string' && UTC.exec(value);
  const seconds = parts && parts[1];
  if (!seconds || seconds.startsWith('0000')) return null;
  const date = new Date(`${seconds}Z`);
  if (!Number.isFinite(date.valueOf()) || date.toISOString().slice(0, 19) !== seconds) return null;
  return { seconds, fraction: parts[2] ?? '' };
}

type Instant = NonNullable<ReturnType<typeof utcTime>>;
function before(a: Instant, b: Instant) {
  if (a.seconds !== b.seconds) return a.seconds < b.seconds;
  const width = Math.max(a.fraction.length, b.fraction.length);
  return a.fraction.padEnd(width, '0') < b.fraction.padEnd(width, '0');
}

const DELIVERY = ['id', 'status', 'attempts', 'lastError'];
function validDelivery(value: unknown): value is Delivery {
  return (
    exactFields(value, DELIVERY) &&
    nonblank(value.id) &&
    (value.status === 'pending' || value.status === 'failed' || value.status === 'delivered') &&
    typeof value.attempts === 'number' &&
    Number.isSafeInteger(value.attempts) &&
    value.attempts >= 0 &&
    (value.lastError === null || nonblank(value.lastError))
  );
}

function validCheckout(
  data: unknown,
  orderId: string,
  terms: Terms | undefined,
  origin: string,
  local: boolean,
): data is Checkout {
  if (
    !exactFields(data, FIELDS) ||
    data.orderId !== orderId ||
    data.currency !== 'KGS' ||
    data.mode !== 'test' ||
    !validDescription(data.description) ||
    typeof data.amount !== 'string' ||
    normalizeAmount(data.amount) !== data.amount ||
    typeof data.checkoutUrl !== 'string' ||
    !data.checkoutUrl.startsWith(origin) ||
    !CHECKOUT_PATH.test(data.checkoutUrl.slice(origin.length))
  )
    return false;
  if (terms && (data.amount !== terms.amount || data.description !== terms.description)) return false;
  const expires = utcTime(data.expiresAt);
  if (!expires) return false;
  const { status, receipt, delivery } = data;
  if (status === 'pending' || status === 'expired') return receipt === null && delivery === null;
  if (
    status !== 'confirmed' ||
    !exactFields(receipt, ['id', 'confirmedAt']) ||
    !nonblank(receipt.id) ||
    !(delivery === null || (local && validDelivery(delivery)))
  )
    return false;
  const confirmed = utcTime(receipt.confirmedAt);
  return confirmed !== null && before(confirmed, expires);
}

export function decode(bytes: Uint8Array) {
  const text = new TextDecoder('utf-8', { fatal: true, ignoreBOM: true }).decode(bytes);
  const data: unknown = JSON.parse(text);
  // In valid JSON every colon outside strings denotes one key, even duplicate keys.
  const fieldCount = text.replace(/"(?:[^"\\]|\\.)*"/g, '').split(':').length - 1;
  return { data, fieldCount };
}

export function parseResponse(
  bytes: Uint8Array,
  status: number,
  orderId: string,
  terms: Terms | undefined,
  config: { guest: string; local: boolean; qr: boolean },
): Checkout {
  let decoded: ReturnType<typeof decode>;
  try {
    decoded = decode(bytes);
  } catch {
    throw invalidResponse(status);
  }
  const { data, fieldCount } = decoded;
  if (status !== 200) {
    if (fieldCount !== 1 || !exactFields(data, ['error']) || !nonblank(data.error))
      throw invalidResponse(status);
    throw new QPayError('http', `QPay HTTP ${status}`, status);
  }
  if (
    !validCheckout(data, orderId, terms, config.guest, config.local) ||
    fieldCount !== FIELDS.length + (data.receipt ? 2 : 0) + (data.delivery ? DELIVERY.length : 0)
  )
    throw invalidResponse(status);
  if (config.qr) data.qrUrl = data.status === 'pending' ? `${data.checkoutUrl}/qr.svg` : null;
  return data;
}
