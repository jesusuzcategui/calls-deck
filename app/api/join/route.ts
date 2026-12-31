import { randomUUID } from 'node:crypto';
import { AccessToken, VideoGrant } from 'livekit-server-sdk';
import { NextResponse } from 'next/server';
import { verifyCallsCode } from '../../../lib/calls-link';
import { consumeCallsRateLimit } from '../../../lib/calls-rate-limit';
import { WAITING_ATTRIBUTE } from '../../../lib/calls-waiting';
import { checkManagedRoom } from '../../../lib/deck-check';

export const runtime = 'nodejs';

const DEFAULT_GRACE_MINUTES = 10;

function errorResponse(status: number, code: string, message: string) {
  return NextResponse.json({ error: { code, message } }, { status });
}

function getClientIp(request: Request): string {
  return (
    request.headers.get('x-forwarded-for')?.split(',')[0].trim() ||
    request.headers.get('x-real-ip')?.trim() ||
    'unknown'
  );
}

function getGraceMinutes(): number {
  const configured = process.env.CALL_JOIN_GRACE_MINUTES;
  if (!configured) {
    return DEFAULT_GRACE_MINUTES;
  }

  const value = Number(configured);
  if (!Number.isFinite(value) || value < 0) {
    throw new Error('CALL_JOIN_GRACE_MINUTES must be a non-negative number');
  }
  return value;
}

function requiredEnvironment(name: string): string {
  const value = process.env[name];
  if (!value) {
    throw new Error(`${name} is not defined`);
  }
  return value;
}

export async function POST(request: Request) {
  if (!consumeCallsRateLimit(getClientIp(request))) {
    return errorResponse(429, 'RATE_LIMITED', 'Too many join attempts');
  }

  let body: unknown;
  try {
    body = await request.json();
  } catch {
    return errorResponse(400, 'VALIDATION_ERROR', 'Invalid JSON body');
  }

  if (!body || typeof body !== 'object' || Array.isArray(body)) {
    return errorResponse(400, 'VALIDATION_ERROR', 'Invalid join request');
  }

  const { code, name, password } = body as Record<string, unknown>;
  if (name !== undefined && typeof name !== 'string') {
    return errorResponse(400, 'VALIDATION_ERROR', 'Name must be a string');
  }
  if (password !== undefined && (typeof password !== 'string' || password.length > 72)) {
    return errorResponse(400, 'VALIDATION_ERROR', 'Invalid password');
  }
  if (typeof code !== 'string') {
    return errorResponse(403, 'INVALID_CODE', 'The call link is invalid');
  }

  try {
    const payload = verifyCallsCode(code);
    if (!payload) {
      return errorResponse(403, 'INVALID_CODE', 'The call link is invalid');
    }

    const graceSeconds = getGraceMinutes() * 60;
    const now = Math.floor(Date.now() / 1000);
    // The host may open the room early. A guest who comes before the window
    // joins the waiting room: connected, but without media until the host admits them.
    let waiting = payload.role === 'guest' && now < payload.nbf - graceSeconds;
    if (now > payload.exp + graceSeconds) {
      return errorResponse(403, 'CALL_ENDED', 'The call has ended');
    }
    if (payload.managed) {
      const check = await checkManagedRoom(
        payload.room,
        payload.role,
        password as string | undefined,
      );
      if (!check.ok) {
        return errorResponse(check.status, check.code, check.message);
      }
      // In a restricted room every guest waits for the host.
      waiting = payload.role === 'guest' && check.access === 'restricted';
    }

    const serverUrl = requiredEnvironment('LIVEKIT_URL');
    const apiKey = requiredEnvironment('LIVEKIT_API_KEY');
    const apiSecret = requiredEnvironment('LIVEKIT_API_SECRET');
    const displayName =
      typeof name === 'string' && name.trim()
        ? name.trim()
        : payload.role === 'host'
          ? 'Anfitri\u00f3n'
          : 'Invitado';
    const accessToken = new AccessToken(apiKey, apiSecret, {
      identity: `${payload.role}-${randomUUID()}`,
      name: displayName,
      ttl: '15m',
      attributes: waiting ? { [WAITING_ATTRIBUTE]: 'true' } : undefined,
    });
    const grant: VideoGrant = { roomJoin: true, room: payload.room };
    if (payload.role === 'host') {
      grant.roomAdmin = true;
    }
    if (waiting) {
      grant.canPublish = false;
      grant.canSubscribe = false;
      grant.canPublishData = false;
    }
    accessToken.addGrant(grant);
    const token = await accessToken.toJwt();

    return NextResponse.json({
      serverUrl,
      token,
      roomName: payload.room,
      role: payload.role,
      waiting,
    });
  } catch (error) {
    console.error('Could not join standalone call room', error);
    return errorResponse(500, 'INTERNAL_ERROR', 'Could not join room');
  }
}
