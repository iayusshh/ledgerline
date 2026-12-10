import { describe, expect, it } from 'vitest';
import { detectRecurring } from '../src/services/insights.ts';

const now = new Date('2026-12-10T00:00:00Z');
const pay = (merchantKey: string, amountPaise: number, iso: string) => ({
  merchant: merchantKey,
  merchantKey,
  amountPaise,
  occurredAt: new Date(iso),
  category: 'Subscriptions' as const,
});

describe('detectRecurring', () => {
  it('finds a monthly subscription with small price drift', () => {
    const found = detectRecurring(
      [pay('netflix', 64900, '2026-09-05'), pay('netflix', 64900, '2026-10-05'), pay('netflix', 64900, '2026-11-04'), pay('netflix', 69900, '2026-12-05')],
      now,
    );
    expect(found).toHaveLength(1);
    expect(found[0]).toMatchObject({ merchant: 'netflix', cadence: 'monthly', count: 4, typicalPaise: 64900 });
    expect(found[0].nextExpectedAt.slice(0, 10)).toBe('2027-01-04');
  });

  it('finds a weekly payment', () => {
    const found = detectRecurring([pay('maid', 50000, '2026-11-19'), pay('maid', 50000, '2026-11-26'), pay('maid', 50000, '2026-12-03')], now);
    expect(found[0].cadence).toBe('weekly');
  });

  it('ignores irregular merchants, wildly different amounts, too few payments and stopped subscriptions', () => {
    const irregular = [pay('swiggy', 40000, '2026-11-01'), pay('swiggy', 41000, '2026-11-03'), pay('swiggy', 39000, '2026-11-20')];
    const amounts = [pay('amazon', 10000, '2026-09-01'), pay('amazon', 90000, '2026-10-01'), pay('amazon', 10000, '2026-11-01')];
    const few = [pay('gym', 150000, '2026-10-10'), pay('gym', 150000, '2026-11-10')];
    const stopped = [pay('hotstar', 29900, '2026-05-01'), pay('hotstar', 29900, '2026-06-01'), pay('hotstar', 29900, '2026-07-01')];
    expect(detectRecurring([...irregular, ...amounts, ...few, ...stopped], now)).toEqual([]);
  });
});
