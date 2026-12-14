export interface QPayOptions {
  /** Defaults to QPAY_API_KEY. Never send this value to a browser. */
  apiKey?: string;
  /** Defaults to QPAY_BASE_URL, then https://builder.qpay.kg. */
  baseUrl?: string;
  /** Positive integer milliseconds, default 10000. */
  timeoutMs?: number;
}

export interface CreateCheckoutInput {
  orderId: string;
  /** Positive decimal string, e.g. "125.50". */
  amount: string;
  description: string;
}

export interface Receipt {
  id: string;
  confirmedAt: string;
}

interface CheckoutFields {
  orderId: string;
  description: string;
  amount: string;
  currency: 'KGS';
  mode: 'test';
  checkoutUrl: string;
  /** Sandbox SVG for a phone camera. Null after payment/expiry; absent on legacy or local endpoints. */
  qrUrl?: string | null;
  expiresAt: string;
  delivery: null;
}

export type Checkout = CheckoutFields & (
  | { status: 'pending' | 'expired'; receipt: null }
  | { status: 'confirmed'; receipt: Receipt }
);

export type QPayErrorKind = 'validation' | 'network' | 'timeout' | 'http' | 'protocol';

export class QPayError extends Error {
  constructor(kind: QPayErrorKind, message: string, status?: number | null);
  readonly kind: QPayErrorKind;
  readonly status: number | null;
}

export class QPayClient {
  #private;
  constructor(options?: QPayOptions);
  createCheckout(input: CreateCheckoutInput): Promise<Checkout>;
  getCheckout(orderId: string): Promise<Checkout>;
}
