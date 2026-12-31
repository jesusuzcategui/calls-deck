const WINDOW_MS = 5 * 60 * 1000;
const MAX_ATTEMPTS = 20;

type RateLimitEntry = {
  startedAt: number;
  attempts: number;
};

const entries = new Map<string, RateLimitEntry>();

export function consumeCallsRateLimit(ip: string, now = Date.now()): boolean {
  const current = entries.get(ip);
  if (!current || now < current.startedAt || now - current.startedAt >= WINDOW_MS) {
    entries.set(ip, { startedAt: now, attempts: 1 });
    return true;
  }

  if (current.attempts >= MAX_ATTEMPTS) {
    return false;
  }

  current.attempts += 1;
  return true;
}

export function resetCallsRateLimit(): void {
  entries.clear();
}
