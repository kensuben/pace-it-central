/** Bounded in-memory fixed-window limiter (per process). */
export function createRateLimiter(limit: number, windowMs: number, maxKeys = 10_000) {
  const entries = new Map<string, { count: number; resetAt: number }>();

  return {
    /** Counts an attempt. Returns false once the key has exceeded its limit. */
    hit(key: string, now = Date.now()): boolean {
      let entry = entries.get(key);
      if (!entry || entry.resetAt <= now) {
        entries.delete(key);
        if (entries.size >= maxKeys) {
          // Maps iterate in insertion order, so this evicts the oldest window.
          entries.delete(entries.keys().next().value!);
        }
        entry = { count: 0, resetAt: now + windowMs };
        entries.set(key, entry);
      }
      entry.count += 1;
      return entry.count <= limit;
    },
    reset(key: string): void {
      entries.delete(key);
    },
  };
}
