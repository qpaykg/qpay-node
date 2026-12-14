export interface QPayOptions {
  /** Server secret. Defaults to QPAY_API_KEY. */
  apiKey?: string;
  /** Only sandbox payments are supported. Never use a bank key. */
  environment?: 'sandbox';
  /** Overrides QPAY_BASE_URL. Only allowed QPay origins and loopback. */
  baseUrl?: string;
  /** Request deadline in milliseconds, including the response body. Default 10000. */
  timeoutMs?: number;
  /** Alias for timeoutMs. Do not set both. */
  timeout?: number;
}

export interface RequestOptions {
  /** Cancel the request, not the order. Do a GET to reconcile a lost response. */
  signal?: AbortSignal;
  /** Override the deadline just for this request. */
  timeoutMs?: number;
}

export interface CreateCheckoutInput {
  /** Unique within your project. Reuse it on retries. */
  orderId: string;
  /** Positive KGS decimal string, e.g. "125.50". */
  amount: string;
  /** 1–500 Unicode code points, whitespace preserved. */
  description: string;
}

export interface Receipt {
  id: string;
  confirmedAt: string;
}

/** Only returned by the local suite when a test receiver is enabled. */
export interface Delivery {
  id: string;
  status: 'pending' | 'failed' | 'delivered';
  attempts: number;
  lastError: string | null;
}

export type Checkout = CreateCheckoutInput & {
  currency: 'KGS';
  mode: 'test';
  /** Private guest link, not evidence of payment. */
  checkoutUrl: string;
  /** SVG for the phone camera, only while pending. Absent on legacy endpoints. */
  qrUrl?: string | null;
  expiresAt: string;
  delivery: Delivery | null;
} & ({ status: 'pending' | 'expired'; receipt: null } | { status: 'confirmed'; receipt: Receipt });
