import { QPay, type Checkout, type Receipt, type QPayErrorCode } from '@q-pay/sdk';

export function contract(checkout: Checkout, code: QPayErrorCode) {
  const client = new QPay({ environment: 'sandbox' });
  // @ts-expect-error Monetary amounts are never numbers.
  void client.checkouts.create({ orderId: '1', description: 'Test', amount: 1 });
  // @ts-expect-error Do not imply support for real payments.
  new QPay({ environment: 'live' });
  if (checkout.status === 'confirmed') {
    const receipt: Receipt = checkout.receipt;
    return receipt.id;
  }
  // @ts-expect-error Pending and expired orders never have a receipt.
  return checkout.receipt.id + code;
}
