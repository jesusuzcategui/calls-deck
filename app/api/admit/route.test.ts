import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { createCallsCode, type CallsRole } from '../../../lib/calls-link';
import { resetCallsRateLimit } from '../../../lib/calls-rate-limit';

const calls = vi.hoisted(() => ({
  host: '',
  update: vi.fn(),
  remove: vi.fn(),
}));

vi.mock('livekit-server-sdk', () => ({
  RoomServiceClient: class {
    constructor(host: string) {
      calls.host = host;
    }
    updateParticipant = calls.update;
    removeParticipant = calls.remove;
  },
}));

import { POST } from './route';

const LINK_SECRET = 'link-secret-for-tests-0123456789abcdef';
const GUEST = 'guest-123e4567-e89b-12d3-a456-426614174000';

function codeFor(role: CallsRole) {
  const now = Math.floor(Date.now() / 1000);
  return createCallsCode(
    { v: 1, room: 'sala-1', role, title: 'Reunión', nbf: now + 3600, exp: now + 7200 },
    LINK_SECRET,
  );
}

function admitRequest(body: unknown) {
  return new Request('http://localhost/api/admit', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json', 'X-Forwarded-For': '192.0.2.20' },
    body: JSON.stringify(body),
  });
}

describe('POST /api/admit', () => {
  beforeEach(() => {
    vi.stubEnv('CALLS_LINK_SECRET', LINK_SECRET);
    vi.stubEnv('LIVEKIT_URL', 'wss://livekit.example.com');
    vi.stubEnv('LIVEKIT_API_KEY', 'key');
    vi.stubEnv('LIVEKIT_API_SECRET', 'secret-secret-secret-secret-secret');
    calls.update.mockReset().mockResolvedValue({});
    calls.remove.mockReset().mockResolvedValue(undefined);
    resetCallsRateLimit();
  });

  afterEach(() => {
    vi.unstubAllEnvs();
    resetCallsRateLimit();
  });

  it('admits a waiting guest with the host link', async () => {
    const response = await POST(
      admitRequest({ code: codeFor('host'), identity: GUEST, action: 'admit' }),
    );

    expect(response.status).toBe(200);
    expect(calls.host).toBe('https://livekit.example.com');
    expect(calls.update).toHaveBeenCalledWith('sala-1', GUEST, {
      permission: { canPublish: true, canSubscribe: true, canPublishData: true },
      attributes: { 'calls.waiting': '' },
    });
  });

  it('rejects by removing the guest', async () => {
    const response = await POST(
      admitRequest({ code: codeFor('host'), identity: GUEST, action: 'reject' }),
    );

    expect(response.status).toBe(200);
    expect(calls.remove).toHaveBeenCalledWith('sala-1', GUEST);
  });

  it('does not let a guest link admit anyone', async () => {
    const response = await POST(
      admitRequest({ code: codeFor('guest'), identity: GUEST, action: 'admit' }),
    );

    expect(response.status).toBe(403);
    expect(calls.update).not.toHaveBeenCalled();
  });

  it.each([
    { identity: 'host-123e4567-e89b-12d3-a456-426614174000', action: 'admit' },
    { identity: GUEST, action: 'kick' },
  ])('validates identity and action ($identity, $action)', async ({ identity, action }) => {
    const response = await POST(admitRequest({ code: codeFor('host'), identity, action }));

    expect(response.status).toBe(400);
  });

  it('reports a LiveKit failure', async () => {
    calls.update.mockRejectedValue(new Error('down'));
    const response = await POST(
      admitRequest({ code: codeFor('host'), identity: GUEST, action: 'admit' }),
    );

    expect(response.status).toBe(502);
    expect(await response.json()).toMatchObject({ error: { code: 'LIVEKIT_ERROR' } });
  });
});
