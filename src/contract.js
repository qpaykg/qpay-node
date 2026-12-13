import { QPayError, invalidResponse } from './error.js';

const ORDER_ID = /^[A-Za-z0-9][A-Za-z0-9._-]{0,119}$/;
const AMOUNT = /^(0|[1-9][0-9]{0,11})(?:\.([0-9]{1,2}))?$/;
const CHECKOUT_PATH = /^\/c\/[A-Za-z0-9_-]+(?![\s\S])/;
const UTC = /^(\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2})(?:\.(\d+))?(?:Z|\+00:00)$/;
const FIELDS = [
  'orderId', 'description', 'amount', 'currency', 'mode', 'status',
  'checkoutUrl', 'expiresAt', 'receipt', 'delivery',
];

export function validateOrderId(orderId) {
  if (typeof orderId !== 'string' || !ORDER_ID.test(orderId)) {
    throw new QPayError('validation', 'Invalid orderId');
  }
}

function normalizeAmount(amount) {
  const match = typeof amount === 'string' && AMOUNT.exec(amount);
  if (!match) return null;
  const normalized = `${match[1]}.${(match[2] ?? '').padEnd(2, '0')}`;
  return normalized === '0.00' ? null : normalized;
}

function nonblank(text) {
  return typeof text === 'string' && text.isWellFormed() && text.trim().length > 0;
}

function validDescription(text) {
  // Count Unicode code points, not UTF-16 code units.
  return nonblank(text) && text.length <= 1000 && [...text].length <= 500;
}

export function createTerms(amount, description) {
  const normalized = normalizeAmount(amount);
  if (!normalized) throw new QPayError('validation', 'Invalid amount');
  if (!validDescription(description)) throw new QPayError('validation', 'Invalid description');
  return { amount: normalized, description };
}

function exactFields(value, fields) {
  return value !== null && typeof value === 'object' && !Array.isArray(value) &&
    Object.keys(value).length === fields.length && fields.every(key => Object.hasOwn(value, key));
}

// Validate the calendar separately: Date.parse alone rolls 30 February into March.
function utcTime(value) {
  const parts = typeof value === 'string' && UTC.exec(value);
  if (!parts || parts[1].startsWith('0000')) return null;
  const date = new Date(`${parts[1]}Z`);
  if (!Number.isFinite(date.valueOf()) || date.toISOString().slice(0, 19) !== parts[1]) return null;
  return { seconds: parts[1], fraction: parts[2] ?? '' };
}

function before(a, b) {
  if (a.seconds !== b.seconds) return a.seconds < b.seconds;
  const width = Math.max(a.fraction.length, b.fraction.length);
  return a.fraction.padEnd(width, '0') < b.fraction.padEnd(width, '0');
}

function validCheckout(data, orderId, terms, origin) {
  if (!exactFields(data, FIELDS) || data.orderId !== orderId ||
      data.currency !== 'KGS' || data.mode !== 'test' || data.delivery !== null ||
      !validDescription(data.description) || typeof data.amount !== 'string' ||
      normalizeAmount(data.amount) !== data.amount ||
      typeof data.checkoutUrl !== 'string' || !data.checkoutUrl.startsWith(origin) ||
      !CHECKOUT_PATH.test(data.checkoutUrl.slice(origin.length))) return false;

  if (terms && (data.amount !== terms.amount || data.description !== terms.description)) return false;
  const expires = utcTime(data.expiresAt);
  if (!expires) return false;
  const { status, receipt } = data;
  if (status === 'pending' || status === 'expired') return receipt === null;
  if (status !== 'confirmed' || !exactFields(receipt, ['id', 'confirmedAt']) ||
      !nonblank(receipt.id)) return false;
  const confirmed = utcTime(receipt.confirmedAt);
  return confirmed !== null && before(confirmed, expires);
}

export function parseResponse(bytes, status, orderId, terms, origin) {
  let text, data;
  try {
    text = new TextDecoder('utf-8', { fatal: true, ignoreBOM: true }).decode(bytes);
    data = JSON.parse(text);
  } catch {
    throw invalidResponse(status);
  }

  // JSON.parse keeps only the last occurrence of a key. In valid JSON each
  // colon outside a string denotes one field, including in the nested receipt.
  const fieldCount = text.replace(/"(?:[^"\\]|\\.)*"/g, '').split(':').length - 1;
  if (status !== 200) {
    if (fieldCount !== 1 || !exactFields(data, ['error']) || !nonblank(data.error)) {
      throw invalidResponse(status);
    }
    throw new QPayError('http', `QPay HTTP ${status}`, status);
  }
  if (!validCheckout(data, orderId, terms, origin) || fieldCount !== FIELDS.length + (data.receipt ? 2 : 0)) {
    throw invalidResponse(status);
  }
  return data;
}
