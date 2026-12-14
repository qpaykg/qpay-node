export type QPayErrorKind =
  'validation' | 'network' | 'timeout' | 'aborted' | 'http' | 'protocol' | 'webhook';
export type QPayErrorCode =
  | 'INVALID_CONFIG'
  | 'INVALID_ORDER_ID'
  | 'INVALID_AMOUNT'
  | 'INVALID_DESCRIPTION'
  | 'INVALID_RESPONSE'
  | 'INVALID_WEBHOOK'
  | 'NETWORK_ERROR'
  | 'REQUEST_TIMEOUT'
  | 'REQUEST_ABORTED'
  | 'BAD_REQUEST'
  | 'UNAUTHORIZED'
  | 'FORBIDDEN'
  | 'ORDER_NOT_FOUND'
  | 'ORDER_CONFLICT'
  | 'RATE_LIMITED'
  | 'SERVER_ERROR'
  | 'HTTP_ERROR';

const httpCodes: Partial<Record<number, QPayErrorCode>> = {
  400: 'BAD_REQUEST',
  401: 'UNAUTHORIZED',
  403: 'FORBIDDEN',
  404: 'ORDER_NOT_FOUND',
  409: 'ORDER_CONFLICT',
  429: 'RATE_LIMITED',
};
function defaultCode(kind: QPayErrorKind, status: number | null): QPayErrorCode {
  switch (kind) {
    case 'http':
      return status === null
        ? 'HTTP_ERROR'
        : (httpCodes[status] ?? (status >= 500 ? 'SERVER_ERROR' : 'HTTP_ERROR'));
    case 'network':
      return 'NETWORK_ERROR';
    case 'protocol':
      return 'INVALID_RESPONSE';
    case 'timeout':
      return 'REQUEST_TIMEOUT';
    case 'aborted':
      return 'REQUEST_ABORTED';
    case 'validation':
      return 'INVALID_CONFIG';
    case 'webhook':
      return 'INVALID_WEBHOOK';
  }
}

/** Never carries transport errors, request headers or untrusted response bodies. */
export class QPayError extends Error {
  constructor(
    readonly kind: QPayErrorKind,
    message: string,
    readonly status: number | null = null,
    readonly code: QPayErrorCode = defaultCode(kind, status),
    readonly requestId: string | null = null,
  ) {
    super(message);
    this.name = 'QPayError';
  }
}

export function invalidResponse(status: number) {
  return new QPayError('protocol', 'Invalid QPay response', status);
}
