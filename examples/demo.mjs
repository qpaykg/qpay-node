import { writeFile, unlink } from 'node:fs/promises';
import { createInterface } from 'node:readline/promises';
import { QPayClient, QPayError } from '@qpaykg/qpay-node';

// В приложении загрузите эти значения из БД, не генерируйте их при повторе.
const order = { orderId: 'demo-node-001', amount: '125.50', description: 'Учебный заказ' };

async function create(client) {
  try {
    return await client.createCheckout(order);
  } catch (e) {
    if (!(e instanceof QPayError) || !['network', 'timeout'].includes(e.kind) ||
        (e.status !== null && e.status !== 200)) throw e;
    return client.createCheckout(order); // Один повтор с теми же условиями.
  }
}

async function waitForGuest(url) {
  const file = 'qpay-guest.html';
  const link = `<meta charset="utf-8"><a rel="noreferrer" href="${url}">Открыть счёт</a>`;
  await writeFile(file, link, { flag: 'wx', mode: 0o600 });
  const terminal = createInterface({ input: process.stdin, output: process.stdout });
  try {
    await terminal.question('Откройте qpay-guest.html, подтвердите на странице и нажмите Enter. ');
  } finally {
    terminal.close();
    await unlink(file);
  }
}

async function main() {
  const client = new QPayClient();
  const first = await create(client);
  if (first.status === 'pending') await waitForGuest(first.checkoutUrl);

  const current = await client.getCheckout(order.orderId);
  const previous = first.receipt;
  if (current.orderId !== order.orderId || current.amount !== order.amount ||
      current.description !== order.description || current.checkoutUrl !== first.checkoutUrl ||
      current.expiresAt !== first.expiresAt ||
      (first.status === 'expired' && current.status !== 'expired') ||
      (previous && (previous.id !== current.receipt?.id ||
                    previous.confirmedAt !== current.receipt?.confirmedAt))) {
    throw new Error('Сверка не пройдена');
  }
  if (current.status === 'confirmed' && current.receipt) {
    // Здесь сохраните receipt.id и receipt.confirmedAt один раз для этого заказа.
    console.log('Учебное подтверждение проверено.');
  } else {
    console.log(current.status === 'expired' ? 'Срок истёк.' : 'Ожидается подтверждение.');
  }
}

main().catch(e => {
  if (e instanceof QPayError) console.error('QPay:', e.kind, e.status ?? '—');
  else console.error('Проверьте файл примера и совпадение данных счёта.');
  process.exitCode = 1;
});
