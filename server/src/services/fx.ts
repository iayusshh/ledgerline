// Rupees per unit of a foreign currency on a given IST day: ECB reference rates via Frankfurter (free, no key).
// Weekends and holidays get the previous working day's rate. null when the rate can't be had.
export async function inrRate(currency: string, day: string): Promise<number | null> {
  try {
    const res = await fetch(`https://api.frankfurter.dev/v1/${day}?base=${currency}&symbols=INR`, {
      signal: AbortSignal.timeout(10_000),
    });
    if (!res.ok) return null;
    const rate = ((await res.json()) as { rates?: { INR?: unknown } }).rates?.INR;
    return typeof rate === 'number' && rate > 0 ? rate : null;
  } catch {
    return null;
  }
}
