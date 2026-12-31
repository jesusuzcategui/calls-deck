import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { CallsRole, createCallsCode } from '../../../lib/calls-link';
import { resetCallsRateLimit } from '../../../lib/calls-rate-limit';
import { POST } from './route';

const LINK_SECRET = '12345678901234567890123456789012';
const API_KEY = 'livekit-api-key';
const API_SECRET = 'livekit-api-secret';
const ROOM = 'sala-test';
const START = Math.floor(Date.parse('2027-01-15T15:00:00.000Z') / 1000);
const END = Math.floor(Date.parse('2027-01-15T16:00:00.000Z') / 1000);

function codeFor(role: CallsRole = 'host') {
  return createCallsCode(
    { v: 1, room: ROOM, role, title: 'Project meeting', nbf: START, exp: END },
    LINK_SECRET,
  );
}

function joinRequest(body: unknown, ip = '192.0.2.10') {
  return new Request('http://localhost/api/join', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json', 'X-Forwarded-For': `${ip}, 10.0.0.1` },
    body: JSON.stringify(body),
  });
}

function decodeToken(token: string) {
  return JSON.parse(Buffer.from(token.split('.')[1], 'base64url').toString('utf8'));
}

describe('POST /api/join', () => {
  beforeEach(() => {
    vi.stubEnv('CALLS_LINK_SECRET', LINK_SECRET);
    vi.stubEnv('LIVEKIT_URL', 'wss://livekit.example.com');
    vi.stubEnv('LIVEKIT_API_KEY', API_KEY);
    vi.stubEnv('LIVEKIT_API_SECRET', API_SECRET);
    vi.stubEnv('CALL_JOIN_GRACE_MINUTES', '');
    vi.useFakeTimers();
    vi.setSystemTime(new Date(START * 1000));
    resetCallsRateLimit();
  });

  afterEach(() => {
    vi.useRealTimers();
    vi.unstubAllEnvs();
    resetCallsRateLimit();
  });

  it('issues a 15-minute host token with roomAdmin', async () => {
    const response = await POST(joinRequest({ code: codeFor('host'), name: 'Ada' }));
    const data = await response.json();
    const token = decodeToken(data.token);

    expect(response.status).toBe(200);
    expect(data).toMatchObject({ serverUrl: 'wss://livekit.example.com', roomName: ROOM });
    expect(token).toMatchObject({
      iss: API_KEY,
      sub: expect.stringMatching(/^host-[0-9a-f-]{36}$/),
      name: 'Ada',
      video: { roomJoin: true, room: ROOM, roomAdmin: true },
    });
    expect(token.exp - token.nbf).toBe(15 * 60);
  });

  it('issues a guest token without roomAdmin', async () => {
    const response = await POST(joinRequest({ code: codeFor('guest') }));
    const data = await response.json();
    const token = decodeToken(data.token);

    expect(response.status).toBe(200);
    expect(token.sub).toMatch(/^guest-[0-9a-f-]{36}$/);
    expect(token.video).toEqual({ roomJoin: true, room: ROOM });
    expect(token.video).not.toHaveProperty('roomAdmin');
  });

  it.each([
    ['host', 'Anfitri\u00f3n'],
    ['guest', 'Invitado'],
  ] as const)('uses the default display name for %s', async (role, expectedName) => {
    const response = await POST(joinRequest({ code: codeFor(role), name: '  ' }));
    const data = await response.json();

    expect(decodeToken(data.token).name).toBe(expectedName);
  });

  it('rejects an altered code', async () => {
    const code = codeFor();
    const altered = `${code.slice(0, -1)}${code.endsWith('A') ? 'B' : 'A'}`;
    const response = await POST(joinRequest({ code: altered }));

    expect(response.status).toBe(403);
    expect(await response.json()).toMatchObject({ error: { code: 'INVALID_CODE' } });
  });

  it('rejects a two-part hub code', async () => {
    const [, payload, signature] = codeFor().split('.');
    const response = await POST(joinRequest({ code: `${payload}.${signature}` }));

    expect(response.status).toBe(403);
    expect(await response.json()).toMatchObject({ error: { code: 'INVALID_CODE' } });
  });

  it.each([
    { time: START - 600, status: 200, code: undefined },
    { time: END + 600, status: 200, code: undefined },
    { time: END + 601, status: 403, code: 'CALL_ENDED' },
  ])('enforces the grace window at $time', async ({ time, status, code }) => {
    vi.setSystemTime(new Date(time * 1000));
    const response = await POST(joinRequest({ code: codeFor('guest') }));

    expect(response.status).toBe(status);
    if (code) {
      expect(await response.json()).toMatchObject({ error: { code } });
    }
  });

  it('puts an early guest in the waiting room without media', async () => {
    vi.setSystemTime(new Date((START - 601) * 1000));
    const response = await POST(joinRequest({ code: codeFor('guest') }));

    expect(response.status).toBe(200);
    const data = await response.json();
    expect(data).toMatchObject({ role: 'guest', waiting: true });
    const claims = decodeToken(data.token);
    expect(claims.video).toMatchObject({
      canPublish: false,
      canSubscribe: false,
      canPublishData: false,
    });
    expect(claims.attributes).toMatchObject({ 'calls.waiting': 'true' });
  });

  it('lets a guest in the window join directly', async () => {
    const response = await POST(joinRequest({ code: codeFor('guest') }));
    const data = await response.json();
    expect(data.waiting).toBe(false);
    expect(decodeToken(data.token).video.canPublish).toBeUndefined();
  });

  it('lets the host in before the window but not after it', async () => {
    vi.setSystemTime(new Date((START - 6 * 3600) * 1000));
    expect((await POST(joinRequest({ code: codeFor('host') }))).status).toBe(200);

    vi.setSystemTime(new Date((END + 601) * 1000));
    const late = await POST(joinRequest({ code: codeFor('host') }));
    expect(late.status).toBe(403);
    expect(await late.json()).toMatchObject({ error: { code: 'CALL_ENDED' } });
  });

  it('limits each IP to 20 attempts per 5 minutes', async () => {
    for (let attempt = 0; attempt < 20; attempt += 1) {
      const response = await POST(joinRequest({ code: 'invalid' }));
      expect(response.status).toBe(403);
    }

    const response = await POST(joinRequest({ code: 'invalid' }));
    expect(response.status).toBe(429);
    expect(await response.json()).toMatchObject({ error: { code: 'RATE_LIMITED' } });
  });
});
