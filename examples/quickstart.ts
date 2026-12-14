import { writeFile, unlink } from 'node:fs/promises';
import { createInterface } from 'node:readline/promises';
import { QPay, QPayError, type CreateCheckoutInput } from '@q-pay/sdk';

// In an application, read these immutable terms from your own order database.
const input: CreateCheckoutInput = {
  orderId: process.argv[2] ?? 'demo-1042',
  amount: '900.00',
  description: 'Бронь поля «Ротор»',
};

async function run() {
  const qpay = new QPay({ environment: 'sandbox', timeout: 10_000 });
  const checkout = await qpay.checkouts.create(input);
  if (checkout.status === 'pending') {
    const file = 'qpay-guest.html';
    const html = `<!doctype html><meta charset="utf-8"><meta name="referrer" content="no-referrer">
      <title>Тест QPay</title><h1>Бронь поля · 900 сом</h1>
      <p>Тестовая оплата. Деньги не спишутся.</p>
      ${checkout.qrUrl ? `<img width="240" alt="QR тестового счёта" src="${checkout.qrUrl}">` : ''}
      <p><a href="${checkout.checkoutUrl}">Открыть счёт</a></p>`;
    await writeFile(file, html, { flag: 'wx', mode: 0o600 });
    const terminal = createInterface({ input: process.stdin, output: process.stdout });
    try {
      await terminal.question('Откройте qpay-guest.html, подтвердите тестовую оплату и нажмите Enter. ');
    } finally {
      terminal.close();
      await unlink(file);
    }
  }
  const current = await qpay.checkouts.reconcile(input);
  if (
    current.checkoutUrl !== checkout.checkoutUrl ||
    current.expiresAt !== checkout.expiresAt ||
    (checkout.status === 'expired' && current.status !== 'expired') ||
    (checkout.receipt &&
      (current.receipt?.id !== checkout.receipt.id ||
        current.receipt.confirmedAt !== checkout.receipt.confirmedAt))
  )
    throw Error('Inconsistent checkout');
  if (current.status === 'confirmed') {
    // Store current.receipt.id once for this project + orderId, in one transaction.
    console.log('Тестовая квитанция проверена.');
  } else console.log(current.status === 'expired' ? 'Срок истёк.' : 'Ожидается подтверждение.');
}
run().catch((error) => {
  if (error instanceof QPayError) console.error(error.code, error.status, error.requestId);
  else console.error('Проверьте доступ к файлу и совпадение данных заказа.');
  process.exitCode = 1;
});
