import { deadline, type config } from './config.js';
import { parseResponse, type Terms } from './contract.js';
import { QPayError, invalidResponse } from './error.js';
import type { RequestOptions } from './types.js';

const JSON_TYPE = /^application\/json(?:\s*;\s*charset\s*=\s*(?:utf-8|"utf-8"))?$/i;
const MAX_BYTES = 64 * 1024;

async function readBody(response: Response) {
  const { status, body, headers } = response;
  if (
    !body ||
    (status !== 200 && (status < 400 || status > 599)) ||
    !JSON_TYPE.test(headers.get('content-type') ?? '') ||
    Number(headers.get('content-length')) > MAX_BYTES
  ) {
    await body?.cancel();
    throw invalidResponse(status);
  }
  const chunks: Uint8Array[] = [];
  let length = 0;
  for await (const chunk of body) {
    length += chunk.length;
    if (length > MAX_BYTES) throw invalidResponse(status);
    chunks.push(chunk);
  }
  return Buffer.concat(chunks, length);
}

export async function request(
  settings: ReturnType<typeof config>,
  orderId: string,
  method: 'GET' | 'PUT',
  terms: Terms | undefined,
  options: RequestOptions = {},
) {
  if (
    !options ||
    typeof options !== 'object' ||
    Array.isArray(options) ||
    (options.signal !== undefined && !(options.signal instanceof AbortSignal))
  )
    throw new QPayError('validation', 'Invalid request options');
  const timer = AbortSignal.timeout(
    options.timeoutMs === undefined ? settings.ms : deadline(options.timeoutMs),
  );
  const signal = options.signal ? AbortSignal.any([options.signal, timer]) : timer;
  const headers: Record<string, string> = {
    Authorization: `Bearer ${settings.apiKey}`,
    Accept: 'application/json',
  };
  if (method === 'PUT') headers['Content-Type'] = 'application/json';
  let status: number | null = null;
  let requestId: string | null = null;
  try {
    signal.throwIfAborted();
    const response = await fetch(`${settings.api}/v1/orders/${orderId}/checkout`, {
      method,
      body: method === 'PUT' ? JSON.stringify(terms) : undefined,
      headers,
      signal,
      redirect: 'manual',
      credentials: 'omit',
    });
    status = response.status;
    const id = response.headers.get('x-request-id');
    if (id && /^[a-zA-Z0-9_-]{1,80}$/.test(id) && id !== settings.apiKey) requestId = id;
    const bytes = await readBody(response);
    signal.throwIfAborted();
    return parseResponse(bytes, status, orderId, terms, settings);
  } catch (error) {
    if (signal.aborted) {
      const timedOut = timer.aborted && timer.reason === signal.reason;
      throw new QPayError(
        timedOut ? 'timeout' : 'aborted',
        timedOut ? 'QPay timeout' : 'QPay request aborted',
        status,
        undefined,
        requestId,
      );
    }
    if (error instanceof QPayError)
      throw new QPayError(error.kind, error.message, status, error.code, requestId);
    throw new QPayError('network', 'QPay request failed', status, undefined, requestId);
  }
}
