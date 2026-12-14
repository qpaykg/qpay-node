import assert from 'node:assert/strict';
import { once } from 'node:events';
import { createServer } from 'node:http';
import { test } from 'node:test';
import { inspect } from 'node:util';
import { QPayClient, QPayError } from '@q-pay/sdk';

const key = 'local-fixture-only';
const input = { orderId: 'A.9_x-0', amount: '125.5', description: '  Сабак: "Тест" 🌐  ' };
const terms = { amount: '125.50', description: input.description };
const pending = {
  ...input,
  ...terms,
  currency: 'KGS',
  mode: 'test',
  status: 'pending',
  delivery: null,
  checkoutUrl: 'https://builder.qpay.kg/c/fake_token-1',
  expiresAt: '2028-02-29T12:30:00.000Z',
  receipt: null,
};
const receipt = { id: 'test-r1', confirmedAt: '2028-02-29T12:05:00+00:00' };
const confirmed = { ...pending, status: 'confirmed', receipt };

function reply(res, data, status = 200, headers = {}) {
  res.writeHead(status, { 'Content-Type': 'application/json; charset=utf-8', ...headers });
  res.end(typeof data === 'string' || Buffer.isBuffer(data) ? data : JSON.stringify(data));
}

async function fixture(t) {
  const mock = { calls: [], handle: (res) => reply(res, pending) };
  const server = createServer(async (req, res) => {
    const chunks = [];
    for await (const chunk of req) chunks.push(chunk);
    const call = {
      method: req.method,
      path: req.url,
      headers: req.headers,
      body: Buffer.concat(chunks).toString(),
    };
    mock.calls.push(call);
    mock.handle(res, call);
  });
  server.listen(0, '127.0.0.1');
  await once(server, 'listening');
  t.after(() => {
    server.close();
    server.closeAllConnections();
  });
  mock.baseUrl = `http://127.0.0.1:${server.address().port}`;
  pending.checkoutUrl = `${mock.baseUrl}/c/fake_token-1`;
  confirmed.checkoutUrl = pending.checkoutUrl;
  mock.client = new QPayClient({ baseUrl: mock.baseUrl, apiKey: key });
  return mock;
}

function failure(kind, status = null) {
  return (error) => {
    assert.ok(error instanceof QPayError);
    assert.equal(error.kind, kind);
    assert.equal(error.status, status);
    for (const secret of [key, pending.checkoutUrl]) {
      assert.ok(!inspect(error).includes(secret) && !JSON.stringify(error).includes(secret));
    }
    return true;
  };
}

test('env, точный PUT и GET, без cookie и автоматического подтверждения', async (t) => {
  const mock = await fixture(t);
  const env = { QPAY_API_KEY: key, QPAY_BASE_URL: `${mock.baseUrl}/` };
  for (const [name, value] of Object.entries(env)) {
    const old = process.env[name];
    t.after(() => {
      if (old === undefined) delete process.env[name];
      else process.env[name] = old;
    });
    delete process.env[name];
    if (name === 'QPAY_API_KEY') assert.throws(() => new QPayClient(), failure('validation'));
    process.env[name] = value;
  }
  const client = new QPayClient();
  assert.ok(!inspect(client).includes(key));
  mock.handle = (res, req) =>
    reply(res, req.method === 'PUT' ? pending : confirmed, 200, { 'Set-Cookie': 'bad=1' });
  assert.deepEqual(await client.createCheckout(input), pending);
  assert.deepEqual(await client.getCheckout(input.orderId), confirmed);
  assert.deepEqual(
    mock.calls.map((c) => c.method),
    ['PUT', 'GET'],
  );
  for (const call of mock.calls) {
    assert.equal(call.path, `/v1/orders/${input.orderId}/checkout`);
    assert.equal(call.headers.authorization, `Bearer ${key}`);
    assert.equal(call.headers.cookie, undefined);
  }
  const [put, get] = mock.calls;
  assert.equal(put.headers['content-type'], 'application/json');
  assert.deepEqual(JSON.parse(put.body), terms);
  assert.equal(get.body, '');
  assert.equal(get.headers['content-type'], undefined);
});

test('потерянный ответ, повтор тех же условий, одна квитанция и конфликт', async (t) => {
  const mock = await fixture(t);
  let saved;
  mock.handle = (res, req) => {
    if (!saved) {
      saved = req.body; // The order is committed, but the response never arrives.
      return res.destroy();
    }
    if (req.body !== saved) return reply(res, { error: 'conflict' }, 409);
    reply(res, confirmed);
  };
  const put = (changes) => mock.client.createCheckout({ ...input, ...changes });
  await assert.rejects(put(), failure('network'));
  assert.equal(mock.calls.length, 1);
  assert.deepEqual(await put({ amount: '125.50' }), confirmed);
  assert.deepEqual((await put()).receipt, receipt);
  await assert.rejects(put({ amount: '126' }), failure('http', 409));
  await assert.rejects(put({ description: 'другое' }), failure('http', 409));
  mock.handle = (res) => reply(res, { ...pending, status: 'expired' });
  assert.equal((await put()).status, 'expired');
});

test('границы суммы, длина Unicode и orderId', async (t) => {
  const mock = await fixture(t);
  const orderId = '0' + 'a'.repeat(119);
  const description = '🧪'.repeat(500);
  mock.handle = (res, req) => reply(res, { ...pending, orderId, ...JSON.parse(req.body) });
  for (const [amount, expected] of [
    ['1', '1.00'],
    ['0.1', '0.10'],
    ['0.01', '0.01'],
    ['999999999999.99', '999999999999.99'],
  ]) {
    const result = await mock.client.createCheckout({ orderId, amount, description });
    assert.equal(result.amount, expected);
    assert.equal(result.description, description);
  }
});

test('невалидный ввод отвергается до запроса', async (t) => {
  const { calls, client } = await fixture(t);
  const invalid = failure('validation');
  for (const orderId of [
    '',
    null,
    1,
    '_id',
    '.',
    '..',
    'a/b',
    'a?b',
    'a#b',
    'a%20b',
    'a\n',
    'a b',
    'заказ',
    'a'.repeat(121),
  ]) {
    await assert.rejects(client.getCheckout(orderId), invalid);
    await assert.rejects(client.createCheckout({ ...input, orderId }), invalid);
  }
  for (const amount of [
    1,
    1.2,
    true,
    null,
    '',
    '0',
    '0.0',
    '0.00',
    '01',
    '.1',
    '-1',
    '1.',
    '00.1',
    '+1',
    '1e3',
    '1.234',
    '1,2',
    ' 1',
    '1\n',
    '1000000000000',
    '१',
  ]) {
    await assert.rejects(client.createCheckout({ ...input, amount }), invalid);
  }
  for (const description of ['', null, '  ', '\ud800', 123, '🧪'.repeat(501)]) {
    await assert.rejects(client.createCheckout({ ...input, description }), invalid);
  }
  await assert.rejects(client.createCheckout(), invalid);
  assert.equal(calls.length, 0);
});

test('ограничения адреса, ключа и таймаута', () => {
  const build = (options) => new QPayClient({ apiKey: key, baseUrl: 'http://localhost', ...options });
  for (const baseUrl of [
    'http://localhost:8000',
    'http://[::1]:1234/',
    'https://127.0.0.1',
    'https://builder.qpay.kg/',
    'https://builder.qpay.kg:443',
  ])
    build({ baseUrl });
  for (const baseUrl of [
    '',
    null,
    1,
    'ftp://localhost',
    'http://builder.qpay.kg',
    'https://builder.qpay.kg.evil',
    'https://builder.qpay.kg@localhost',
    'https://other.test',
    'https://builder.qpay.kg:444',
    'https://user:pwd@builder.qpay.kg',
    'http://0.0.0.0',
    'http://127.1',
    'http://127.0.0.999',
    'http://127.0.0.1.evil',
    'http://127.0.0.1:65536',
    'http://localhost:0',
    'http://localhost/.',
    'http://localhost?x',
    'http://localhost#',
    'http://localhost\n',
    'http://localhost\\@evil',
    'http://localhost/%2e%2e/',
  ]) {
    assert.throws(() => build({ baseUrl }), failure('validation'));
  }
  for (const apiKey of [null, '', ' ', 'a b', 'a\r\nX: y', 1]) {
    assert.throws(() => build({ apiKey }), failure('validation'));
  }
  for (const timeoutMs of [null, 0, -1, 1.5, Infinity, NaN, 2 ** 31]) {
    assert.throws(() => build({ timeoutMs }), failure('validation'));
  }
});

test('ошибки API, неверные статусы и неразборчивые ответы', async (t) => {
  const mock = await fixture(t);
  const get = () => mock.client.getCheckout(input.orderId);
  for (const status of [400, 401, 404, 409, 429, 500]) {
    mock.handle = (res) => reply(res, { error: `${key} ${pending.checkoutUrl}` }, status);
    await assert.rejects(get(), failure('http', status));
  }
  for (const [status, data, headers] of [
    [200, { error: 'failure' }],
    [200, { ...pending, error: 'failure' }],
    [200, 'null'],
    [200, '[]'],
    [200, '{'],
    [200, Buffer.from([0xff])],
    [200, ' '.repeat(65536) + '{}'],
    [200, pending, { 'Content-Type': 'text/html' }],
    [201, pending],
    [204, ''],
    [401, {}],
    [429, { error: 1 }],
    [500, pending],
    [502, '<html>'],
    [200, `{"orderId":"other",${JSON.stringify(pending).slice(1)}`],
    [200, JSON.stringify(confirmed).replace('"id":', '"id":"other","id":')],
  ]) {
    mock.handle = (res) => reply(res, data, status, headers);
    await assert.rejects(get(), failure('protocol', status));
  }
});

test('любой редирект блокируется до повторного запроса', async (t) => {
  const mock = await fixture(t);
  for (const status of [301, 302, 303, 307, 308]) {
    mock.handle = (res, req) =>
      req.path === '/trap'
        ? reply(res, pending)
        : reply(res, pending, status, { Location: `${mock.baseUrl}/trap` });
    await assert.rejects(mock.client.createCheckout(input), failure('protocol', status));
  }
  assert.equal(mock.calls.length, 5);
});

test('чужой заказ, другие условия, ложное подтверждение и даты', async (t) => {
  const mock = await fixture(t);
  const get = () => mock.client.getCheckout(input.orderId);
  for (const field of Object.keys(pending)) {
    const data = { ...pending };
    delete data[field];
    mock.handle = (res) => reply(res, data);
    await assert.rejects(get(), failure('protocol', 200));
  }
  for (const change of [
    { ...confirmed, orderId: 'other' },
    { amount: 125.5 },
    { amount: '125.5' },
    { amount: '0.00' },
    { description: ' ' },
    { description: 'x'.repeat(501) },
    { currency: 'USD' },
    { mode: 'live' },
    { status: 'paid' },
    { delivery: {} },
    { expiresAt: '2027-02-29T12:00:00Z' },
    { expiresAt: '2028-02-29T12:00:00+06:00' },
    { expiresAt: '2028-02-29T24:00:00Z' },
    { receipt },
    { status: 'expired', receipt },
    { status: 'confirmed' },
    { status: 'confirmed', receipt: [] },
    ...[
      { id: '' },
      { id: 1 },
      { confirmedAt: 'today' },
      { confirmedAt: pending.expiresAt },
      { confirmedAt: '2028-02-29T12:40:00Z' },
      { extra: true },
    ].map((patch) => ({ status: 'confirmed', receipt: { ...receipt, ...patch } })),
  ]) {
    mock.handle = (res) => reply(res, { ...pending, ...change });
    await assert.rejects(get(), failure('protocol', 200));
  }
  for (const change of [
    { amount: '125.51' },
    { description: input.description.trim() },
    { orderId: 'other' },
  ]) {
    mock.handle = (res) => reply(res, { ...confirmed, ...change });
    await assert.rejects(mock.client.createCheckout(input), failure('protocol', 200));
  }
});

test('ссылка на оплату должна в точности соответствовать контракту', async (t) => {
  const mock = await fixture(t);
  assert.equal((await mock.client.getCheckout(input.orderId)).checkoutUrl, `${mock.baseUrl}/c/fake_token-1`);
  const otherPort = mock.baseUrl.replace(/:\d+$/, `:${Number(new URL(mock.baseUrl).port) === 1 ? 2 : 1}`);
  for (const checkoutUrl of [
    null,
    '/c/test',
    'https://builder.qpay.kg/c/test',
    `${otherPort}/c/test`,
    mock.baseUrl.replace('http:', 'https:') + '/c/test',
    'https://user@builder.qpay.kg/c/test',
    'https://builder.qpay.kg@evil.test/c/test',
    'https://builder.qpay.kg.evil.test/c/test',
    ...[
      '/c/',
      '/x/test',
      '/c/.',
      '/x/../c/test',
      '/c/a/b',
      '/c/a%2fb',
      '/c/a?x',
      '/c/a#x',
      '/c/test\n',
      '/c/a\\b',
    ].map((path) => `${mock.baseUrl}${path}`),
  ]) {
    mock.handle = (res) => reply(res, { ...pending, checkoutUrl });
    await assert.rejects(mock.client.getCheckout(input.orderId), failure('protocol', 200));
  }
});

test('таймаут до заголовков и посреди тела', { timeout: 3000 }, async (t) => {
  const mock = await fixture(t);
  const client = new QPayClient({ apiKey: key, baseUrl: mock.baseUrl, timeoutMs: 150 });
  mock.handle = () => {};
  await assert.rejects(client.getCheckout(input.orderId), failure('timeout'));
  mock.handle = (res) => {
    res.writeHead(200, { 'Content-Type': 'application/json' });
    res.write('{');
    const timer = setInterval(() => res.write(' '), 15);
    res.on('close', () => clearInterval(timer));
  };
  await assert.rejects(client.getCheckout(input.orderId), failure('timeout', 200));
});

test('новая песочница: ключ только на API, QR только на проверенном гостевом домене', async (t) => {
  const api = 'https://sandbox-api.qpay.kg';
  const pay = 'https://sandbox-pay.qpay.kg';
  const checkoutUrl = `${pay}/c/QR_1-test`;
  const client = new QPayClient({ apiKey: key, baseUrl: api + ':443/' });
  let response = { ...pending, checkoutUrl };
  const transport = t.mock.method(globalThis, 'fetch', async (url, opts) => {
    assert.equal(url, `${api}/v1/orders/${input.orderId}/checkout`);
    assert.equal(opts.headers.Authorization, `Bearer ${key}`);
    assert.equal(opts.redirect, 'manual');
    return Response.json(response);
  });
  const order = await client.createCheckout(input);
  assert.equal(order.qrUrl, checkoutUrl + '/qr.svg');
  assert.equal(transport.mock.callCount(), 1);
  response = { ...confirmed, checkoutUrl };
  assert.equal((await client.getCheckout(input.orderId)).qrUrl, null);
  response = { ...pending, status: 'expired', checkoutUrl };
  assert.equal((await client.getCheckout(input.orderId)).qrUrl, null);
  for (const origin of [api, 'https://builder.qpay.kg', `${pay}.example`, 'http://sandbox-pay.qpay.kg']) {
    response = { ...pending, checkoutUrl: `${origin}/c/a` };
    await assert.rejects(client.getCheckout(input.orderId), failure('protocol', 200));
  }
  for (const baseUrl of [pay, api + '.example', 'http://sandbox-api.qpay.kg', 'https://api.qpay.kg']) {
    assert.throws(() => new QPayClient({ apiKey: key, baseUrl }), failure('validation'));
  }
});

test('старый сервер не принимает гостевые ссылки нового стенда', async (t) => {
  const baseUrl = 'https://builder.qpay.kg';
  const client = new QPayClient({ baseUrl, apiKey: key });
  let checkoutUrl = `${baseUrl}/c/legacy`;
  t.mock.method(globalThis, 'fetch', async () => Response.json({ ...pending, checkoutUrl }));
  assert.equal((await client.getCheckout(input.orderId)).checkoutUrl, checkoutUrl);
  checkoutUrl = 'https://sandbox-pay.qpay.kg/c/legacy';
  await assert.rejects(client.getCheckout(input.orderId), failure('protocol', 200));
});
