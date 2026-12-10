import { Bar, BarChart, CartesianGrid, ResponsiveContainer, Tooltip, XAxis, YAxis } from 'recharts';
import type { MonthSummary } from '@ledgerline/shared';
import { dateLabel, money } from './format';

const compactMoney = new Intl.NumberFormat('en-IN', {
  style: 'currency',
  currency: 'INR',
  notation: 'compact',
  maximumFractionDigits: 1,
});

export function DailySpend({ month, daily }: Pick<MonthSummary, 'month' | 'daily'>) {
  const lastDay = new Date(`${month}-01T00:00:00Z`);
  lastDay.setUTCMonth(lastDay.getUTCMonth() + 1, 0);
  const dayCount = lastDay.getUTCDate();
  const dailyAmounts = new Map(daily.map(({ day, paise }) => [day, paise]));
  const days = Array.from({ length: dayCount }, (_, index) => {
    const day = `${month}-${String(index + 1).padStart(2, '0')}`;
    return { day, paise: dailyAmounts.get(day) ?? 0 };
  });
  const ticks = [1, 7, 14, 21, dayCount].map((day) => days[day - 1].day);
  const formatDate = (day: string) => dateLabel(`${day}T00:00:00+05:30`);

  return (
    <section className="overview-spend" aria-labelledby="overview-daily">
      <h2 id="overview-daily">Daily spending</h2>
      {daily.length ? (
        <>
          <div className="overview-chart">
            <ResponsiveContainer width="100%" height="100%" minWidth={0}>
              <BarChart
                data={days}
                accessibilityLayer
                margin={{ top: 11, right: 4, bottom: 0, left: 0 }}
              >
                <CartesianGrid vertical={false} stroke="var(--rule)" />
                <XAxis
                  dataKey="day"
                  ticks={ticks}
                  tickFormatter={(day: string) => String(Number(day.slice(-2)))}
                  tick={{ fill: 'var(--muted)', fontSize: 11 }}
                  tickLine={false}
                  axisLine={{ stroke: 'var(--rule)' }}
                  tickMargin={9}
                />
                <YAxis
                  width={51}
                  tickCount={4}
                  tickFormatter={(paise: number) => compactMoney.format(paise / 100)}
                  tick={{ fill: 'var(--muted)', fontSize: 11 }}
                  tickLine={false}
                  axisLine={false}
                  tickMargin={8}
                />
                <Tooltip
                  isAnimationActive={false}
                  labelFormatter={(day: unknown) => typeof day === 'string' ? formatDate(day) : ''}
                  formatter={(paise: unknown) => typeof paise === 'number' ? money(paise) : '—'}
                  cursor={{ fill: 'var(--accent-wash)' }}
                  contentStyle={{
                    background: 'var(--surface)',
                    border: '1px solid var(--rule)',
                    borderRadius: 8,
                    color: 'var(--ink)',
                    fontSize: 13,
                  }}
                  itemStyle={{ color: 'var(--ink)' }}
                />
                <Bar dataKey="paise" name="Spent" fill="var(--accent)" radius={[3, 3, 0, 0]} maxBarSize={17} isAnimationActive={false} />
              </BarChart>
            </ResponsiveContainer>
          </div>
          <details className="overview-daily-table">
            <summary>Daily totals</summary>
            <table>
              <thead><tr><th scope="col">Date</th><th scope="col">Spent</th></tr></thead>
              <tbody>
                {days.map(({ day, paise }) => (
                  <tr key={day}>
                    <td><time dateTime={day}>{formatDate(day)}</time></td>
                    <td className="amount">{money(paise)}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          </details>
        </>
      ) : (
        <>
          <div className="overview-chart-empty"><p>No spending to chart</p></div>
          <div className="overview-empty-axis" aria-hidden="true"><span>1</span><span>7</span><span>14</span><span>21</span><span>{dayCount}</span></div>
        </>
      )}
    </section>
  );
}
