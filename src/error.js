// Never attach transport errors, request headers or untrusted response bodies.
export class QPayError extends Error {
  constructor(kind, message, status = null) {
    super(message);
    this.name = 'QPayError';
    this.kind = kind;
    this.status = status;
  }
}

export function invalidResponse(status) {
  return new QPayError('protocol', 'Invalid QPay response', status);
}
