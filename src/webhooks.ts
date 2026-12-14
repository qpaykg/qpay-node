import { createHmac, timingSafeEqual } from 'node:crypto';
import { decode, exactFields, nonblank, normalizeAmount, utcTime } from './contract.js';
import { QPayError } from './error.js';

export interface WebhookInput {
  secret: string;
  timestamp: string;
  signature: string;
  /** Require the delivery header to match the signed event ID. */
  idempotencyKey: string;
  /** Exact bytes from the HTTP request, before JSON middleware. */
  rawBody: Uint8Array;
}
export interface PaymentConfirmed {
  id: string;
  type: 'payment.confirmed';
  mode: 'test';
  orderId: string;
  amount: string;
  currency: 'KGS';
  receiptId: string;
  confirmedAt: string;
}
const fields = ['id', 'type', 'mode', 'orderId', 'amount', 'currency', 'receiptId', 'confirmedAt'];
function isEvent(value: unknown): value is PaymentConfirmed {
  return (
    exactFields(value, fields) &&
    nonblank(value.id) &&
    value.type === 'payment.confirmed' &&
    value.mode === 'test' &&
    nonblank(value.orderId) &&
    typeof value.amount === 'string' &&
    normalizeAmount(value.amount) === value.amount &&
    value.currency === 'KGS' &&
    nonblank(value.receiptId) &&
    utcTime(value.confirmedAt) !== null
  );
}

/** Local suite only. Persist event.id once and reconcile the order before recording a receipt. */
export function verifyWebhook(input: WebhookInput): PaymentConfirmed {
  const invalid = new QPayError('webhook', 'Invalid QPay webhook');
  const { secret, timestamp, signature, idempotencyKey, rawBody } = input ?? {};
  if (
    !nonblank(secret) ||
    typeof timestamp !== 'string' ||
    !/^(0|[1-9]\d{0,15})$/.test(timestamp) ||
    Math.abs(Math.floor(Date.now() / 1000) - Number(timestamp)) > 300 ||
    typeof signature !== 'string' ||
    !/^[0-9a-f]{64}$/.test(signature) ||
    !(rawBody instanceof Uint8Array) ||
    rawBody.length > 65536
  )
    throw invalid;
  const body = Buffer.from(rawBody);
  const expected = createHmac('sha256', secret)
    .update(timestamp + '.')
    .update(body)
    .digest();
  if (!timingSafeEqual(expected, Buffer.from(signature, 'hex'))) throw invalid;
  let decoded: ReturnType<typeof decode>;
  try {
    decoded = decode(body);
  } catch {
    throw invalid;
  }
  if (decoded.fieldCount !== fields.length || !isEvent(decoded.data) || decoded.data.id !== idempotencyKey)
    throw invalid;
  return decoded.data;
}
