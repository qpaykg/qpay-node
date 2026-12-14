import { verifyWebhook, type PaymentConfirmed, QPay } from '@q-pay/sdk';
import type { IncomingHttpHeaders } from 'node:http';

/** Register before the JSON parser. Limit the raw request body to 64 KiB. */
export async function receive(
  headers: IncomingHttpHeaders,
  rawBody: Buffer,
  secret: string,
  shop: {
    find(orderId: string): Promise<{ orderId: string; amount: string; description: string }>;
    // Atomically deduplicate by event.id, bind receiptId to the order and mark it confirmed once.
    recordOnce(event: PaymentConfirmed): Promise<void>;
  },
  client = new QPay(),
) {
  function header(key: string) {
    const value = headers[key];
    if (typeof value !== 'string') throw Error('Missing webhook header');
    return value;
  }
  const event = verifyWebhook({
    secret,
    rawBody,
    signature: header('x-qpay-signature'),
    timestamp: header('x-qpay-timestamp'),
    idempotencyKey: header('idempotency-key'),
  });
  const saved = await shop.find(event.orderId);
  const checkout = await client.checkouts.reconcile(saved);
  if (
    event.orderId !== checkout.orderId ||
    event.amount !== checkout.amount ||
    checkout.status !== 'confirmed' ||
    event.receiptId !== checkout.receipt.id ||
    event.confirmedAt !== checkout.receipt.confirmedAt
  )
    throw Error('Receipt mismatch');
  await shop.recordOnce(event);
  // Return 2xx only after commit, also for a previously committed duplicate.
}
