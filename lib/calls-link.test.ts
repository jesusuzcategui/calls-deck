import { createHmac } from 'node:crypto';
import { describe, expect, it } from 'vitest';
import { CallsLinkPayload, createCallsCode, verifyCallsCode } from './calls-link';

const SECRET = '12345678901234567890123456789012';
const PAYLOAD: CallsLinkPayload = {
  v: 1,
  room: 'sala-test',
  role: 'host',
  title: 'Planning',
  nbf: 1768556400,
  exp: 1768560000,
};

describe('standalone call links', () => {
  it('creates and verifies a three-part HMAC-SHA256 code', () => {
    const code = createCallsCode(PAYLOAD, SECRET);
    const parts = code.split('.');

    expect(parts).toHaveLength(3);
    expect(parts[0]).toBe('c');
    expect(JSON.parse(Buffer.from(parts[1], 'base64url').toString('utf8'))).toEqual(PAYLOAD);
    expect(parts[2]).toBe(
      createHmac('sha256', SECRET).update(`calls-link:${parts[1]}`, 'utf8').digest('base64url'),
    );
    expect(verifyCallsCode(code, SECRET)).toEqual(PAYLOAD);
  });

  it('rejects an altered payload', () => {
    const [, , signature] = createCallsCode(PAYLOAD, SECRET).split('.');
    const alteredPayload = Buffer.from(
      JSON.stringify({ ...PAYLOAD, title: 'Altered' }),
      'utf8',
    ).toString('base64url');

    expect(verifyCallsCode(`c.${alteredPayload}.${signature}`, SECRET)).toBeNull();
  });

  it('rejects an altered signature', () => {
    const [, payload, signature] = createCallsCode(PAYLOAD, SECRET).split('.');
    const alteredSignature = `${signature[0] === 'A' ? 'B' : 'A'}${signature.slice(1)}`;

    expect(verifyCallsCode(`c.${payload}.${alteredSignature}`, SECRET)).toBeNull();
  });

  it('does not confuse two-part hub codes with standalone codes', () => {
    const [, payload, signature] = createCallsCode(PAYLOAD, SECRET).split('.');

    expect(verifyCallsCode(`${payload}.${signature}`, SECRET)).toBeNull();
    expect(verifyCallsCode(`hub.${payload}.${signature}`, SECRET)).toBeNull();
  });

  it('requires a secret of at least 32 characters', () => {
    expect(() => createCallsCode(PAYLOAD, 'too-short')).toThrow(/32 characters/);
  });
});
