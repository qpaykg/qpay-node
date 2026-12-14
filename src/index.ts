import { config } from './config.js';
import { createTerms, validateOrderId } from './contract.js';
import { request } from './request.js';
import type { Checkout, CreateCheckoutInput, QPayOptions, RequestOptions } from './types.js';

export { QPayError, type QPayErrorCode, type QPayErrorKind } from './error.js';
export { verifyWebhook, type PaymentConfirmed, type WebhookInput } from './webhooks.js';
export type {
  Checkout,
  CreateCheckoutInput,
  Delivery,
  QPayOptions,
  Receipt,
  RequestOptions,
} from './types.js';

/** Backward-compatible client: defaults to the previous Builder API. */
export class QPayClient {
  readonly #settings;
  constructor(options: QPayOptions = {}) {
    this.#settings = config(options);
  }

  /** Idempotent PUT. Reuse the same ID and terms after an ambiguous result. */
  async createCheckout(input: CreateCheckoutInput, options?: RequestOptions): Promise<Checkout> {
    validateOrderId(input?.orderId);
    return request(
      this.#settings,
      input.orderId,
      'PUT',
      createTerms(input.amount, input.description),
      options,
    );
  }
  /** Read the server state without side effects. */
  async getCheckout(orderId: string, options?: RequestOptions): Promise<Checkout> {
    validateOrderId(orderId);
    return request(this.#settings, orderId, 'GET', undefined, options);
  }
  /** GET with the same amount and description checks as creation. */
  async reconcileCheckout(input: CreateCheckoutInput, options?: RequestOptions): Promise<Checkout> {
    validateOrderId(input?.orderId);
    return request(
      this.#settings,
      input.orderId,
      'GET',
      createTerms(input.amount, input.description),
      options,
    );
  }
  readonly checkouts = Object.freeze({
    create: this.createCheckout.bind(this),
    get: this.getCheckout.bind(this),
    reconcile: this.reconcileCheckout.bind(this),
  });
}

/** QPay test checkout client. Defaults to sandbox-api.qpay.kg, never Builder or a live API. */
export class QPay extends QPayClient {
  constructor(options: QPayOptions = {}) {
    super(
      options && typeof options === 'object' && !Array.isArray(options)
        ? { ...options, environment: options.environment === undefined ? 'sandbox' : options.environment }
        : options,
    );
  }
}
