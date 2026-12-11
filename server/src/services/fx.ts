// Rupees per unit of a foreign currency on a given IST day: ECB reference rates via Frankfurter (free, no key).
// Weekends and holidays get the previous working day's rate. null when the rate can't be had.

// The ECB doesn't publish these, but each is pegged to the US dollar (units per USD), so its rupee rate is
// the dollar's rate divided by the peg. AED is the common one: card spends in Dubai.
export const USD_PEGS: Record<string, number> = { AED: 3.6725, SAR: 3.75, QAR: 3.64, OMR: 0.3845, BHD: 0.376 };

async function ecbRate(currency: string, day: string): Promise<number | null> {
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

export async function inrRate(currency: string, day: string): Promise<number | null> {
  const peg = USD_PEGS[currency];
  if (!peg) return ecbRate(currency, day);
  const usd = await ecbRate('USD', day);
  return usd === null ? null : usd / peg;
}
