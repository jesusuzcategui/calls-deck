import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { POST as createRoom } from '../rooms/route';
import { resetCallsRateLimit } from '../../../lib/calls-rate-limit';
import { POST } from './route';

const API_KEY = 'deck-api-key';
const LINK_SECRET = '12345678901234567890123456789012';

function decodeToken(token: string) {
  return JSON.parse(Buffer.from(token.split('.')[1], 'base64url').toString('utf8'));
}

async function managedRoom(body: Record<string, unknown>) {
  const response = await createRoom(
    new Request('http://localhost/api/rooms', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${API_KEY}` },
      body: JSON.stringify({ managed: true, title: 'Sala demo', ...body }),
    }),
  );
  return { response, data: await response.json() };
}

function join(url: string, extra: Record<string, unknown> = {}) {
  const code = url.split('/join/')[1];
  return POST(
    new Request('http://localhost/api/join', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', 'X-Forwarded-For': '192.0.2.30' },
      body: JSON.stringify({ code, ...extra }),
    }),
  );
}

describe('managed rooms', () => {
  const deck = vi.fn();

  beforeEach(() => {
    vi.stubEnv('CALLS_API_KEY', API_KEY);
    vi.stubEnv('CALLS_LINK_SECRET', LINK_SECRET);
    vi.stubEnv('CALLS_PUBLIC_URL', 'https://calls.example.com');
    vi.stubEnv('DECK_URL', 'https://deck.example.com/');
    vi.stubEnv('LIVEKIT_URL', 'wss://livekit.example.com');
    vi.stubEnv('LIVEKIT_API_KEY', 'key');
    vi.stubEnv('LIVEKIT_API_SECRET', 'secret-secret-secret-secret-secret');
    deck.mockReset();
    vi.stubGlobal('fetch', deck);
    resetCallsRateLimit();
  });

  afterEach(() => {
    vi.unstubAllEnvs();
    vi.unstubAllGlobals();
    resetCallsRateLimit();
  });

  function deckAnswers(status: number, body: unknown) {
    deck.mockResolvedValue(new Response(JSON.stringify(body), { status }));
  }

  it('creates a room without an event and without expiry', async () => {
    const { response, data } = await managedRoom({ access: 'public' });
    expect(response.status).toBe(201);
    expect(data).toMatchObject({ access: 'public', expiresAt: null });
    expect(data.guestUrl).toContain('/join/c.');
  });

  it.each([
    { access: 'secret' },
    { access: 'public', expiresAt: '2000-01-01T00:00:00Z' },
    { access: 'public', expiresAt: 'mañana' },
    { access: 'public', title: '' },
  ])('validates a managed room %o', async (body) => {
    expect((await managedRoom(body)).response.status).toBe(400);
  });

  it('asks Deck before letting anyone in and sends the password', async () => {
    const { data } = await managedRoom({ access: 'password' });
    deckAnswers(200, { access: 'password' });

    const response = await join(data.guestUrl, { password: 'clave-123' });

    expect(response.status).toBe(200);
    expect(deck).toHaveBeenCalledOnce();
    const [url, init] = deck.mock.calls[0];
    expect(url).toBe('https://deck.example.com/api/calls/rooms/check');
    expect(init.headers.Authorization).toBe(`Bearer ${API_KEY}`);
    expect(JSON.parse(init.body)).toEqual({
      room: data.roomName,
      role: 'guest',
      password: 'clave-123',
    });
    expect((await response.json()).waiting).toBe(false);
  });

  it('puts every guest of a restricted room in the waiting room, not the host', async () => {
    const { data } = await managedRoom({ access: 'restricted' });
    deckAnswers(200, { access: 'restricted' });

    const guest = await (await join(data.guestUrl)).json();
    expect(guest.waiting).toBe(true);
    expect(decodeToken(guest.token).video.canPublish).toBe(false);

    deckAnswers(200, { access: 'restricted' });
    const host = await (await join(data.hostUrl)).json();
    expect(host.waiting).toBe(false);
  });

  it.each([
    { code: 'ROOM_CLOSED', status: 403 },
    { code: 'ROOM_EXPIRED', status: 403 },
    { code: 'PASSWORD_REQUIRED', status: 401 },
    { code: 'PASSWORD_INVALID', status: 403 },
  ])('passes Deck refusal $code through', async ({ code, status }) => {
    const { data } = await managedRoom({ access: 'public' });
    deckAnswers(status, { error: { code, message: code } });

    const response = await join(data.guestUrl);

    expect(response.status).toBe(status);
    expect(await response.json()).toMatchObject({ error: { code } });
  });

  it('refuses when Deck cannot be reached', async () => {
    const { data } = await managedRoom({ access: 'public' });
    deck.mockRejectedValue(new Error('down'));

    const response = await join(data.guestUrl);

    expect(response.status).toBe(502);
    expect(await response.json()).toMatchObject({ error: { code: 'DECK_UNAVAILABLE' } });
  });

  it('does not ask Deck for event rooms', async () => {
    const now = Date.now();
    const response = await createRoom(
      new Request('http://localhost/api/rooms', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${API_KEY}` },
        body: JSON.stringify({
          title: 'Evento',
          startsAt: new Date(now).toISOString(),
          endsAt: new Date(now + 3600_000).toISOString(),
        }),
      }),
    );
    const data = await response.json();
    expect((await join(data.guestUrl)).status).toBe(200);
    expect(deck).not.toHaveBeenCalled();
  });
});
