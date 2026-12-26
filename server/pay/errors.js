/* What goes wrong with a payment provider (provider.js says what each kind means). It holds codes and nothing else: no answer
   of the provider's, no address, no error of fetch as its cause, so it may be logged and kept as it is. */
export const KINDS = ['retry', 'refused', 'waiting', 'unknown'];
export class PayError extends Error {
  constructor(kind, code, { command = null, status = null } = {}) {
    super(`payment provider: ${command || 'request'} ${kind} (${[status, code].filter(Boolean).join(' ')})`);
    this.name = 'PayError'; this.kind = kind; this.code = code; this.command = command; this.status = status;
  }
}
