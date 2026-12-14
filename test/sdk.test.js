import assert from 'node:assert/strict';
import { createHmac } from 'node:crypto';
import { test } from 'node:test';
import { QPay, QPayClient, QPayError, verifyWebhook } from '@q-pay/sdk';

const input = { orderId: 'REF.2', amount: '9', description: 'Абонемент' };
const apiKey = 'test-fixture';
const pending = {
  ...input,
  amount: '9.00',
  currency: 'KGS',
  mode: 'test',
  delivery: null,
  status: 'pending',
  receipt: null,
  checkoutUrl: 'https://sandbox-pay.qpay.kg/c/token',
  expiresAt: '2028-02-29T01:12:12Z',
};
const failed = (code) => (e) => e instanceof QPayError && e.code === code;

test('QPay creates, reads and reconciles on the sandbox; legacy client stays on Builder', async (t) => {
  const old = process.env.QPAY_BASE_URL;
  delete process.env.QPAY_BASE_URL;
  t.after(() => {
    if (old !== undefined) process.env.QPAY_BASE_URL = old;
  });
  const calls = [];
  let reply = pending;
  t.mock.method(globalThis, 'fetch', async (url, options) => {
    calls.push([url, options.method]);
    return Response.json(reply);
  });
  const q = new QPay({ apiKey, environment: 'sandbox', timeout: 2000 });
  const checkout = await q.checkouts.create(input);
  assert.equal(checkout.qrUrl, pending.checkoutUrl + '/qr.svg');
  assert.deepEqual(await q.checkouts.get(input.orderId), checkout);
  assert.deepEqual(await q.checkouts.reconcile(input), checkout);
  assert.deepEqual(
    calls.map((x) => x[1]),
    ['PUT', 'GET', 'GET'],
  );
  assert.ok(calls.every((x) => x[0] === 'https://sandbox-api.qpay.kg/v1/orders/REF.2/checkout'));
  reply = { ...pending, amount: '8.00' };
  await assert.rejects(q.checkouts.reconcile(input), failed('INVALID_RESPONSE'));
  reply = { ...pending, checkoutUrl: 'https://builder.qpay.kg/c/token' };
  const legacy = new QPayClient({ apiKey });
  assert.deepEqual(await legacy.getCheckout(input.orderId), reply);
  assert.equal(calls.at(-1)[0], 'https://builder.qpay.kg/v1/orders/REF.2/checkout');
});

test('rejects mistaken environments and invalid values before sending credentials', async (t) => {
  const transport = t.mock.method(globalThis, 'fetch', () => {
    throw Error('unexpected');
  });
  for (const config of [
    { environment: 'live' },
    { environment: 'sandbox', baseUrl: 'https://builder.qpay.kg' },
    { timeout: 0 },
    { timeout: 10, timeoutMs: 2 },
  ]) {
    assert.throws(() => new QPay({ apiKey, ...config }), failed('INVALID_CONFIG'));
  }
  const q = new QPay({ apiKey });
  await assert.rejects(q.checkouts.get('../'), failed('INVALID_ORDER_ID'));
  await assert.rejects(q.checkouts.create({ ...input, amount: 0.1 }), failed('INVALID_AMOUNT'));
  await assert.rejects(q.checkouts.create({ ...input, description: ' ' }), failed('INVALID_DESCRIPTION'));
  await assert.rejects(q.checkouts.get(input.orderId, { signal: {} }), failed('INVALID_CONFIG'));
  await assert.rejects(
    q.checkouts.get(input.orderId, { signal: AbortSignal.abort(apiKey) }),
    failed('REQUEST_ABORTED'),
  );
  assert.equal(transport.mock.callCount(), 0);
});

test('abort while reading the body is distinct from deadline, no cause leaks and no retries', {
  timeout: 2000,
}, async (t) => {
  const q = new QPay({ apiKey });
  const controller = new AbortController();
  const fetchMock = t.mock.method(
    globalThis,
    'fetch',
    async (_url, { signal }) =>
      new Response(
        new ReadableStream({
          start(stream) {
            signal.addEventListener('abort', () => stream.error(signal.reason));
            stream.enqueue(Buffer.from('{'));
            setTimeout(() => controller.abort(apiKey), 20);
          },
        }),
        { headers: { 'content-type': 'application/json' } },
      ),
  );
  await assert.rejects(
    q.checkouts.create(input, { signal: controller.signal }),
    (e) => failed('REQUEST_ABORTED')(e) && e.status === 200 && !JSON.stringify(e).includes(apiKey),
  );
  await assert.rejects(q.checkouts.get(input.orderId, { timeoutMs: 5 }), failed('REQUEST_TIMEOUT'));
  assert.equal(fetchMock.mock.callCount(), 2);
});

test('HTTP codes, safe request id and no server error text', async (t) => {
  let status,
    requestId = 'req-1234';
  const q = new QPay({ apiKey });
  t.mock.method(globalThis, 'fetch', async () =>
    Response.json({ error: apiKey }, { status, headers: { 'x-request-id': requestId } }),
  );
  for (const [s, code] of [
    [400, 'BAD_REQUEST'],
    [401, 'UNAUTHORIZED'],
    [403, 'FORBIDDEN'],
    [404, 'ORDER_NOT_FOUND'],
    [409, 'ORDER_CONFLICT'],
    [429, 'RATE_LIMITED'],
    [503, 'SERVER_ERROR'],
  ]) {
    status = s;
    await assert.rejects(
      q.checkouts.get(input.orderId),
      (e) => failed(code)(e) && e.status === s && e.requestId === requestId && !e.message.includes(apiKey),
    );
  }
  requestId = 'https://example.test/private';
  await assert.rejects(q.checkouts.get(input.orderId), (e) => e.requestId === null);
});

const event = {
  id: 'evt-test',
  type: 'payment.confirmed',
  mode: 'test',
  orderId: input.orderId,
  amount: '9.00',
  currency: 'KGS',
  receiptId: 'R-1',
  confirmedAt: '2028-02-29T01:01:00Z',
};
function signed(value = event, age = 0) {
  const secret = 'local-only-secret';
  const timestamp = String(Math.floor(Date.now() / 1000) - age);
  const rawBody = Buffer.from(typeof value === 'string' ? value : JSON.stringify(value, null, 2));
  const signature = createHmac('sha256', secret)
    .update(timestamp + '.')
    .update(rawBody)
    .digest('hex');
  return { rawBody, secret, signature, timestamp, idempotencyKey: event.id };
}
test('local webhook: exact bytes, clock window, idempotency key and signed contract', () => {
  const valid = signed();
  assert.deepEqual(verifyWebhook(valid), event);
  for (const invalid of [
    { ...valid, rawBody: Buffer.from(JSON.stringify(event)) },
    { ...valid, signature: 'bad' },
    { ...valid, idempotencyKey: 'different' },
    { ...valid, secret: '' },
    signed(event, 301),
    signed(event, -302),
    signed({ ...event, amount: '0.00' }),
    signed({ ...event, mode: 'live' }),
    signed({ ...event, confirmedAt: '2027-02-29T00:00:00Z' }),
    signed('{"id":"duplicate",' + JSON.stringify(event).slice(1)),
    signed('not json'),
  ]) {
    assert.throws(() => verifyWebhook(invalid), failed('INVALID_WEBHOOK'));
  }
});

test('local QR and local delivery metadata never relax hosted validation', async (t) => {
  const baseUrl = 'http://127.0.0.1:4307';
  const delivery = { id: event.id, status: 'pending', attempts: 0, lastError: null };
  const confirmed = {
    ...pending,
    status: 'confirmed',
    receipt: { id: event.receiptId, confirmedAt: event.confirmedAt },
    delivery,
  };
  let response = confirmed;
  t.mock.method(globalThis, 'fetch', async () => Response.json(response));
  await assert.rejects(
    new QPay({ apiKey, baseUrl: 'https://sandbox-api.qpay.kg' }).getCheckout(input.orderId),
    failed('INVALID_RESPONSE'),
  );
  const q = new QPay({ apiKey, baseUrl });
  const checkoutUrl = baseUrl + '/c/abc';
  response = { ...pending, checkoutUrl };
  assert.equal((await q.getCheckout(input.orderId)).qrUrl, checkoutUrl + '/qr.svg');
  response = { ...confirmed, checkoutUrl };
  assert.deepEqual((await q.getCheckout(input.orderId)).delivery, delivery);
  response.delivery = { ...delivery, attempts: -1 };
  await assert.rejects(q.getCheckout(input.orderId), failed('INVALID_RESPONSE'));
});
