import { createHmac, timingSafeEqual } from 'node:crypto';

export type CallsRole = 'host' | 'guest';

export type CallsAccess = 'public' | 'restricted' | 'password';

export type CallsLinkPayload = {
  v: 1;
  room: string;
  role: CallsRole;
  title: string;
  nbf: number;
  exp: number;
  /** Managed rooms (Deck «Salas»): Deck decides on every join whether the room is open. */
  managed?: boolean;
};

const CODE_PREFIX = 'c';
const HMAC_PREFIX = 'calls-link:';
const BASE64URL_PATTERN = /^[A-Za-z0-9_-]+$/;

function getLinkSecret(secret?: string): string {
  const value = secret ?? process.env.CALLS_LINK_SECRET;
  if (!value || value.length < 32) {
    throw new Error('CALLS_LINK_SECRET must contain at least 32 characters');
  }
  return value;
}

function signPayload(payload: string, secret: string): Buffer {
  return createHmac('sha256', secret).update(`${HMAC_PREFIX}${payload}`, 'utf8').digest();
}

function decodeBase64Url(value: string): Buffer | null {
  if (!value || !BASE64URL_PATTERN.test(value)) {
    return null;
  }

  const decoded = Buffer.from(value, 'base64url');
  return decoded.toString('base64url') === value ? decoded : null;
}

function isPayload(value: unknown): value is CallsLinkPayload {
  if (!value || typeof value !== 'object' || Array.isArray(value)) {
    return false;
  }

  const payload = value as Record<string, unknown>;
  return (
    payload.v === 1 &&
    typeof payload.room === 'string' &&
    payload.room.length > 0 &&
    (payload.role === 'host' || payload.role === 'guest') &&
    typeof payload.title === 'string' &&
    payload.title.trim().length > 0 &&
    payload.title.length <= 120 &&
    Number.isSafeInteger(payload.nbf) &&
    Number.isSafeInteger(payload.exp) &&
    (payload.exp as number) > (payload.nbf as number) &&
    (payload.managed === undefined || typeof payload.managed === 'boolean')
  );
}

export function createCallsCode(payload: CallsLinkPayload, secret?: string): string {
  const encodedPayload = Buffer.from(JSON.stringify(payload), 'utf8').toString('base64url');
  const signature = signPayload(encodedPayload, getLinkSecret(secret)).toString('base64url');
  return `${CODE_PREFIX}.${encodedPayload}.${signature}`;
}

export function verifyCallsCode(code: string, secret?: string): CallsLinkPayload | null {
  const parts = code.split('.');
  if (parts.length !== 3 || parts[0] !== CODE_PREFIX) {
    return null;
  }

  const [, encodedPayload, encodedSignature] = parts;
  const suppliedSignature = decodeBase64Url(encodedSignature);
  if (!suppliedSignature || !BASE64URL_PATTERN.test(encodedPayload)) {
    return null;
  }

  const expectedSignature = signPayload(encodedPayload, getLinkSecret(secret));
  if (
    suppliedSignature.length !== expectedSignature.length ||
    !timingSafeEqual(suppliedSignature, expectedSignature)
  ) {
    return null;
  }

  const payloadBytes = decodeBase64Url(encodedPayload);
  if (!payloadBytes) {
    return null;
  }

  try {
    const payload: unknown = JSON.parse(payloadBytes.toString('utf8'));
    return isPayload(payload) ? payload : null;
  } catch {
    return null;
  }
}
