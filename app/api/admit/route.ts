import { RoomServiceClient } from 'livekit-server-sdk';
import { NextResponse } from 'next/server';
import { verifyCallsCode } from '../../../lib/calls-link';
import { consumeCallsRateLimit } from '../../../lib/calls-rate-limit';
import { WAITING_ATTRIBUTE } from '../../../lib/calls-waiting';

export const runtime = 'nodejs';

function errorResponse(status: number, code: string, message: string) {
  return NextResponse.json({ error: { code, message } }, { status });
}

function requiredEnvironment(name: string): string {
  const value = process.env[name];
  if (!value) {
    throw new Error(`${name} is not defined`);
  }
  return value;
}

function getClientIp(request: Request): string {
  return (
    request.headers.get('x-forwarded-for')?.split(',')[0].trim() ||
    request.headers.get('x-real-ip')?.trim() ||
    'unknown'
  );
}

// LiveKit's API is HTTP on the same host as the WebSocket URL.
function apiHost(serverUrl: string): string {
  return serverUrl.replace(/^ws(s?):\/\//, 'http$1://');
}

/**
 * The host admits or rejects a guest who is in the waiting room.
 * Body: { code: host link code, identity: guest identity, action: 'admit' | 'reject' }.
 */
export async function POST(request: Request) {
  if (!consumeCallsRateLimit(getClientIp(request))) {
    return errorResponse(429, 'RATE_LIMITED', 'Too many attempts');
  }

  let body: unknown;
  try {
    body = await request.json();
  } catch {
    return errorResponse(400, 'VALIDATION_ERROR', 'Invalid JSON body');
  }
  if (!body || typeof body !== 'object' || Array.isArray(body)) {
    return errorResponse(400, 'VALIDATION_ERROR', 'Invalid admit request');
  }

  const { code, identity, action } = body as Record<string, unknown>;
  if (typeof code !== 'string') {
    return errorResponse(403, 'INVALID_CODE', 'The call link is invalid');
  }
  if (typeof identity !== 'string' || !/^guest-[0-9a-f-]{36}$/.test(identity)) {
    return errorResponse(400, 'VALIDATION_ERROR', 'Invalid participant');
  }
  if (action !== 'admit' && action !== 'reject') {
    return errorResponse(400, 'VALIDATION_ERROR', 'Action must be admit or reject');
  }

  const payload = verifyCallsCode(code);
  if (!payload || payload.role !== 'host') {
    return errorResponse(403, 'INVALID_CODE', 'Only the host can admit guests');
  }

  try {
    const client = new RoomServiceClient(
      apiHost(requiredEnvironment('LIVEKIT_URL')),
      requiredEnvironment('LIVEKIT_API_KEY'),
      requiredEnvironment('LIVEKIT_API_SECRET'),
    );
    if (action === 'reject') {
      await client.removeParticipant(payload.room, identity);
    } else {
      await client.updateParticipant(payload.room, identity, {
        permission: { canPublish: true, canSubscribe: true, canPublishData: true },
        attributes: { [WAITING_ATTRIBUTE]: '' },
      });
    }
    return NextResponse.json({ ok: true });
  } catch (error) {
    console.error('Could not update waiting participant', error);
    return errorResponse(502, 'LIVEKIT_ERROR', 'Could not update the participant');
  }
}
