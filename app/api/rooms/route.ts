import { createHash, randomUUID, timingSafeEqual } from 'node:crypto';
import { NextResponse } from 'next/server';
import { CallsRole, createCallsCode } from '../../../lib/calls-link';

export const runtime = 'nodejs';

const MAX_TITLE_LENGTH = 120;
const MAX_DURATION_MS = 12 * 60 * 60 * 1000;
const ISO_DATE_TIME_PATTERN =
  /^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}(?::\d{2}(?:\.\d+)?)?(?:Z|[+-]\d{2}:?\d{2})$/;

function errorResponse(status: number, code: string, message?: string) {
  return NextResponse.json({ error: { code, ...(message ? { message } : {}) } }, { status });
}

function matchesApiKey(provided: string, expected: string): boolean {
  const providedHash = createHash('sha256').update(provided, 'utf8').digest();
  const expectedHash = createHash('sha256').update(expected, 'utf8').digest();
  return timingSafeEqual(providedHash, expectedHash);
}

function isAuthorized(request: Request): boolean {
  const expected = process.env.CALLS_API_KEY;
  const authorization = request.headers.get('authorization');
  if (!expected || !authorization?.startsWith('Bearer ')) {
    return false;
  }

  return matchesApiKey(authorization.slice('Bearer '.length), expected);
}

function parseIsoDate(value: unknown): Date | null {
  if (typeof value !== 'string' || !ISO_DATE_TIME_PATTERN.test(value)) {
    return null;
  }

  const timestamp = Date.parse(value);
  return Number.isFinite(timestamp) ? new Date(timestamp) : null;
}

function validationError() {
  return errorResponse(400, 'VALIDATION_ERROR', 'Invalid room request');
}

export async function POST(request: Request) {
  if (!isAuthorized(request)) {
    return errorResponse(401, 'UNAUTHORIZED');
  }

  let body: unknown;
  try {
    body = await request.json();
  } catch {
    return validationError();
  }

  if (!body || typeof body !== 'object' || Array.isArray(body)) {
    return validationError();
  }

  const { title, startsAt, endsAt, managed, access, expiresAt } = body as Record<string, unknown>;
  if (managed === true) {
    return createManagedRoom(title, access, expiresAt);
  }
  const start = parseIsoDate(startsAt);
  const end = parseIsoDate(endsAt);
  if (
    typeof title !== 'string' ||
    title.trim().length < 1 ||
    title.length > MAX_TITLE_LENGTH ||
    !start ||
    !end ||
    end.getTime() <= start.getTime() ||
    end.getTime() - start.getTime() > MAX_DURATION_MS
  ) {
    return validationError();
  }

  try {
    const publicUrl = process.env.CALLS_PUBLIC_URL?.replace(/\/+$/, '');
    if (!publicUrl) {
      throw new Error('CALLS_PUBLIC_URL is not defined');
    }

    const room = `sala-${randomUUID()}`;
    const nbf = Math.floor(start.getTime() / 1000);
    const exp = Math.floor(end.getTime() / 1000);
    const createCode = (role: CallsRole) => createCallsCode({ v: 1, room, role, title, nbf, exp });

    return NextResponse.json(
      {
        roomName: room,
        title,
        startsAt,
        endsAt,
        hostUrl: `${publicUrl}/join/${createCode('host')}`,
        guestUrl: `${publicUrl}/join/${createCode('guest')}`,
      },
      { status: 201 },
    );
  } catch (error) {
    console.error('Could not create standalone call room', error);
    return errorResponse(500, 'INTERNAL_ERROR', 'Could not create room');
  }
}

// Managed rooms have no event: they open now and Deck closes them (by hand or
// when they expire). The signed link lasts as long as the room may.
const MANAGED_WITHOUT_EXPIRY_SECONDS = 5 * 365 * 24 * 60 * 60;

function createManagedRoom(title: unknown, access: unknown, expiresAt: unknown) {
  const expires = expiresAt === undefined || expiresAt === null ? null : parseIsoDate(expiresAt);
  if (
    typeof title !== 'string' ||
    title.trim().length < 1 ||
    title.length > MAX_TITLE_LENGTH ||
    (access !== 'public' && access !== 'restricted' && access !== 'password') ||
    (expiresAt !== undefined && expiresAt !== null && !expires) ||
    (expires !== null && expires.getTime() <= Date.now())
  ) {
    return validationError();
  }

  try {
    const publicUrl = process.env.CALLS_PUBLIC_URL?.replace(/\/+$/, '');
    if (!publicUrl) {
      throw new Error('CALLS_PUBLIC_URL is not defined');
    }

    const room = `sala-${randomUUID()}`;
    const nbf = Math.floor(Date.now() / 1000);
    const exp = expires
      ? Math.floor(expires.getTime() / 1000)
      : nbf + MANAGED_WITHOUT_EXPIRY_SECONDS;
    const createCode = (role: CallsRole) =>
      createCallsCode({ v: 1, room, role, title, nbf, exp, managed: true });

    return NextResponse.json(
      {
        roomName: room,
        title,
        access,
        expiresAt: expires ? expires.toISOString() : null,
        hostUrl: `${publicUrl}/join/${createCode('host')}`,
        guestUrl: `${publicUrl}/join/${createCode('guest')}`,
      },
      { status: 201 },
    );
  } catch (error) {
    console.error('Could not create managed call room', error);
    return errorResponse(500, 'INTERNAL_ERROR', 'Could not create room');
  }
}
