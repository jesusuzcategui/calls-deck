import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { verifyCallsCode } from '../../../lib/calls-link';
import { POST } from './route';

const API_KEY = 'deck-api-key';
const LINK_SECRET = '12345678901234567890123456789012';
const STARTS_AT = '2027-01-15T15:00:00.000Z';
const ENDS_AT = '2027-01-15T16:00:00.000Z';

function roomRequest(body: unknown, authorization?: string) {
  return new Request('http://localhost/api/rooms', {
    method: 'POST',
    headers: {
      'Content-Type': 'application/json',
      ...(authorization ? { Authorization: authorization } : {}),
    },
    body: typeof body === 'string' ? body : JSON.stringify(body),
  });
}

function validBody() {
  return { title: 'Project meeting', startsAt: STARTS_AT, endsAt: ENDS_AT };
}

describe('POST /api/rooms', () => {
  beforeEach(() => {
    vi.stubEnv('CALLS_API_KEY', API_KEY);
    vi.stubEnv('CALLS_LINK_SECRET', LINK_SECRET);
    vi.stubEnv('CALLS_PUBLIC_URL', 'https://calls.example.com/');
  });

  afterEach(() => {
    vi.unstubAllEnvs();
  });

  it.each([undefined, 'Bearer wrong-key', 'Bearer', 'Basic deck-api-key'])(
    'rejects missing or incorrect authorization: %s',
    async (authorization) => {
      const response = await POST(roomRequest(validBody(), authorization));

      expect(response.status).toBe(401);
      expect(await response.json()).toEqual({ error: { code: 'UNAUTHORIZED' } });
    },
  );

  it('creates host and guest links for the same room', async () => {
    const response = await POST(roomRequest(validBody(), `Bearer ${API_KEY}`));
    const data = await response.json();

    expect(response.status).toBe(201);
    expect(data).toMatchObject({
      roomName: expect.stringMatching(/^sala-[0-9a-f-]{36}$/),
      title: 'Project meeting',
      startsAt: STARTS_AT,
      endsAt: ENDS_AT,
    });

    const hostCode = data.hostUrl.split('/join/')[1];
    const guestCode = data.guestUrl.split('/join/')[1];
    expect(data.hostUrl).toBe(`https://calls.example.com/join/${hostCode}`);
    expect(data.guestUrl).toBe(`https://calls.example.com/join/${guestCode}`);
    expect(verifyCallsCode(hostCode, LINK_SECRET)).toEqual({
      v: 1,
      room: data.roomName,
      role: 'host',
      title: 'Project meeting',
      nbf: Math.floor(Date.parse(STARTS_AT) / 1000),
      exp: Math.floor(Date.parse(ENDS_AT) / 1000),
    });
    expect(verifyCallsCode(guestCode, LINK_SECRET)).toMatchObject({
      room: data.roomName,
      role: 'guest',
    });
  });

  it.each([
    { ...validBody(), title: '' },
    { ...validBody(), title: '   ' },
    { ...validBody(), title: 'x'.repeat(121) },
    { ...validBody(), startsAt: 'tomorrow' },
    { ...validBody(), endsAt: STARTS_AT },
    { ...validBody(), startsAt: ENDS_AT },
    { ...validBody(), endsAt: '2027-01-16T03:00:00.001Z' },
  ])('rejects invalid fields with VALIDATION_ERROR', async (body) => {
    const response = await POST(roomRequest(body, `Bearer ${API_KEY}`));

    expect(response.status).toBe(400);
    expect(await response.json()).toMatchObject({ error: { code: 'VALIDATION_ERROR' } });
  });

  it('rejects malformed JSON', async () => {
    const response = await POST(roomRequest('{not-json', `Bearer ${API_KEY}`));

    expect(response.status).toBe(400);
    expect(await response.json()).toMatchObject({ error: { code: 'VALIDATION_ERROR' } });
  });

  it('allows a call lasting exactly 12 hours', async () => {
    const response = await POST(
      roomRequest({ ...validBody(), endsAt: '2027-01-16T03:00:00.000Z' }, `Bearer ${API_KEY}`),
    );

    expect(response.status).toBe(201);
  });
});
