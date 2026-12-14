// Offline contract lab. No credentials, no external hosts and no writes to the sandbox.
import { strict as assert } from 'node:assert';
import { createHmac } from 'node:crypto';
import { test } from 'node:test';
import { QPay, verifyWebhook, type Checkout } from '@q-pay/sdk';
import { receive } from './receiver.js';

const terms = { orderId: 'ORD-1042', amount: '900.00', description: 'Бронь поля «Ротор»' };
const baseUrl = 'http://127.0.0.1:4307';
const fixture = {
  ...terms,
  mode: 'test',
  currency: 'KGS',
  checkoutUrl: `${baseUrl}/c/fixture`,
  expiresAt: '2027-03-05T12:30:00Z',
  delivery: null,
  status: 'pending',
  receipt: null,
} satisfies Checkout;
const receipt = { id: 'R-demo', confirmedAt: '2027-03-05T12:01:00Z' };
const confirmed = { ...fixture, status: 'confirmed', receipt } satisfies Checkout;
const shop = new QPay({ apiKey: 'offline', baseUrl });

test('Отказ в попытке оплаты: нет квитанции, счёт открыт', async (t) => {
  t.mock.method(globalThis, 'fetch', async () => Response.json(fixture));
  const current = await shop.checkouts.reconcile(terms);
  assert.equal(current.status, 'pending');
  assert.equal(current.receipt, null);
});

test('Задержка: выдача возможна только после сверки подтверждения', async (t) => {
  const replies = [fixture, confirmed];
  t.mock.method(globalThis, 'fetch', async () => Response.json(replies.shift()));
  assert.equal((await shop.checkouts.create(terms)).receipt, null);
  assert.equal((await shop.checkouts.reconcile(terms)).receipt?.id, receipt.id);
});

test('Ответ на PUT потерян: сверка GET вместо повторного создания', async (t) => {
  const calls: string[] = [];
  t.mock.method(globalThis, 'fetch', async (_url: string, options: { method: string }) => {
    calls.push(options.method);
    if (options.method === 'PUT') throw Error('lost response');
    return Response.json(confirmed);
  });
  await assert.rejects(shop.checkouts.create(terms), { code: 'NETWORK_ERROR' });
  assert.equal((await shop.checkouts.reconcile(terms)).receipt?.id, receipt.id);
  assert.deepEqual(calls, ['PUT', 'GET']);
});

test('Истёкший счёт: нет QR и квитанции', async (t) => {
  t.mock.method(globalThis, 'fetch', async () => Response.json({ ...fixture, status: 'expired' }));
  const current = await shop.checkouts.reconcile(terms);
  assert.equal(current.status, 'expired');
  assert.equal(current.qrUrl, null);
  assert.equal(current.receipt, null);
});

test('Неверная сумма: даже подтверждённый ответ не закрывает заказ', async (t) => {
  t.mock.method(globalThis, 'fetch', async () => Response.json({ ...confirmed, amount: '899.99' }));
  await assert.rejects(shop.checkouts.reconcile(terms), { code: 'INVALID_RESPONSE' });
});

test('Повтор webhook: одна выдача по одному event.id; подмена тела отклонена', async (t) => {
  t.mock.method(globalThis, 'fetch', async () => Response.json(confirmed));
  const secret = 'offline-test';
  const event = {
    type: 'payment.confirmed',
    id: 'event-id',
    orderId: terms.orderId,
    amount: terms.amount,
    currency: 'KGS',
    mode: 'test',
    receiptId: receipt.id,
    confirmedAt: receipt.confirmedAt,
  };
  const rawBody = Buffer.from(JSON.stringify(event));
  const timestamp = String(Math.floor(Date.now() / 1000));
  const signature = createHmac('sha256', secret)
    .update(timestamp + '.')
    .update(rawBody)
    .digest('hex');
  const headers = {
    'x-qpay-timestamp': timestamp,
    'x-qpay-signature': signature,
    'idempotency-key': event.id,
  };
  const ids = new Set<string>();
  let goodsIssued = 0;
  const store = {
    find: async () => terms,
    recordOnce: async ({ id }: { id: string }) => {
      // In production use unique event and order constraints inside a DB transaction.
      if (ids.has(id)) return;
      ids.add(id);
      goodsIssued++;
    },
  };
  for (let n = 0; n < 2; n++) await receive(headers, rawBody, secret, store, shop);
  assert.equal(goodsIssued, 1);
  assert.throws(
    () =>
      verifyWebhook({ secret, signature, timestamp, idempotencyKey: event.id, rawBody: Buffer.from('{}') }),
    { code: 'INVALID_WEBHOOK' },
  );
});
