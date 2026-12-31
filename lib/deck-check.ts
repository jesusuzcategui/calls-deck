import type { CallsAccess, CallsRole } from './calls-link';

export type DeckCheckResult =
  | { ok: true; access: CallsAccess }
  | { ok: false; status: number; code: string; message: string };

const KNOWN_ERRORS: Record<string, number> = {
  ROOM_NOT_FOUND: 404,
  ROOM_CLOSED: 403,
  ROOM_EXPIRED: 403,
  PASSWORD_REQUIRED: 401,
  PASSWORD_INVALID: 403,
};

const UNAVAILABLE: DeckCheckResult = {
  ok: false,
  status: 502,
  code: 'DECK_UNAVAILABLE',
  message: 'Could not check the room',
};

/**
 * Asks Deck whether a managed room is still open (not closed, not expired, right
 * password). Deck also marks the room as used. Uses the same key Deck uses to
 * create rooms here (CALLS_API_KEY).
 */
export async function checkManagedRoom(
  room: string,
  role: CallsRole,
  password: string | undefined,
): Promise<DeckCheckResult> {
  const base = process.env.DECK_URL?.replace(/\/+$/, '');
  const key = process.env.CALLS_API_KEY;
  if (!base || !key) {
    console.error('DECK_URL or CALLS_API_KEY is not defined');
    return UNAVAILABLE;
  }

  let response: Response;
  try {
    response = await fetch(`${base}/api/calls/rooms/check`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${key}` },
      body: JSON.stringify({ room, role, password: password ?? '' }),
      signal: AbortSignal.timeout(10_000),
    });
  } catch (error) {
    console.error('Could not reach Deck', error);
    return UNAVAILABLE;
  }

  const data = (await response.json().catch(() => undefined)) as
    | { access?: string; error?: { code?: string; message?: string } }
    | undefined;
  if (response.ok) {
    const access = data?.access;
    if (access === 'public' || access === 'restricted' || access === 'password') {
      return { ok: true, access };
    }
    return UNAVAILABLE;
  }

  const code = data?.error?.code ?? '';
  if (code in KNOWN_ERRORS) {
    return { ok: false, status: KNOWN_ERRORS[code], code, message: data?.error?.message ?? code };
  }
  console.error('Unexpected Deck answer', response.status, code);
  return UNAVAILABLE;
}
