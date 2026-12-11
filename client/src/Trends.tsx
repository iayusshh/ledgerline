import { motion, useReducedMotion } from 'motion/react';
import { useState } from 'react';
import { Bar, BarChart, CartesianGrid, Cell, ResponsiveContainer, Tooltip, XAxis, YAxis } from 'recharts';
import type { Category } from '@ledgerline/shared';
import { errorMessage, useTrends } from './api';
import { chartTooltip, compactMoney } from './DailySpend';
import { currentMonth, money, monthLabel } from './format';
import { haptic } from './haptics';
import { CategoryArt, Loading, rise, spring, Status } from './ui';

const shortMonth = new Intl.DateTimeFormat('en-IN', { month: 'short', timeZone: 'UTC' });
const monthName = (month: string) => shortMonth.format(new Date(`${month}-15T00:00:00Z`));

function CategoryChips({ categories, selected, onSelect }: {
  categories: Category[]; selected?: Category; onSelect: (category?: Category) => void;
}) {
  return (
    // layoutScroll: the pill measures right after the row has been scrolled sideways.
    <motion.fieldset className="trend-chips" layoutScroll>
      <legend className="sr-only">Show spending on</legend>
      {[undefined, ...categories].map((category) => {
        const active = category === selected;
        return (
          <label className="trend-chip" key={category ?? 'all'} data-active={active || undefined}>
            {active && <motion.span layoutId="trend-chip-pill" className="trend-chip-pill" transition={spring} />}
            <input
              className="sr-only"
              type="radio"
              name="trend-category"
              checked={active}
              onChange={() => { haptic(); onSelect(category); }}
            />
            <span>
              {category && <CategoryArt category={category} size={22} />}
              {category ?? 'All'}
            </span>
          </label>
        );
      })}
    </motion.fieldset>
  );
}

/** Spending per month for the last six months, the current one highlighted, filterable by category. */
export function Trends() {
  const [category, setCategory] = useState<Category>();
  const trends = useTrends(category);
  const reduce = useReducedMotion();
  const thisMonth = currentMonth();
  const data = trends.data;
  const total = data?.months.reduce((sum, { spentPaise }) => sum + spentPaise, 0) ?? 0;

  return (
    <motion.section className="card overview-panel overview-trends" aria-labelledby="overview-trends" {...rise(3)}>
      <header className="overview-section-heading">
        <h2 id="overview-trends" className="panel-title">Last 6 months</h2>
        {data && (
          <p className="overview-trends-total">
            <span className="amount">{money(total)}</span> {category ? `on ${category}` : 'spent'}
          </p>
        )}
      </header>
      {trends.isPending ? <Loading label="Adding up the last six months…" /> : !data ? (
        <Status
          title="Couldn’t load your monthly spending"
          description={errorMessage(trends.error)}
          error
          action={<button type="button" className="button" onClick={() => void trends.refetch()}>Retry</button>}
        />
      ) : data.categories.length ? (
        <>
          <CategoryChips categories={data.categories} selected={category} onSelect={setCategory} />
          <div className="overview-chart" aria-busy={trends.isPlaceholderData}>
            <ResponsiveContainer width="100%" height="100%" minWidth={0}>
              <BarChart data={data.months} accessibilityLayer margin={{ top: 11, right: 4, bottom: 0, left: 0 }}>
                <defs>
                  <linearGradient id="trend-bar" x1="0" y1="0" x2="0" y2="1">
                    <stop offset="0%" stopColor="var(--violet)" />
                    <stop offset="100%" stopColor="var(--violet)" stopOpacity={0.35} />
                  </linearGradient>
                </defs>
                <CartesianGrid vertical={false} stroke="var(--line)" strokeDasharray="3 6" />
                <XAxis
                  dataKey="month"
                  tickFormatter={monthName}
                  tick={{ fill: 'var(--muted)', fontSize: 11 }}
                  tickLine={false}
                  axisLine={false}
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
                <Tooltip {...chartTooltip} labelFormatter={(month: unknown) => typeof month === 'string' ? monthLabel(month) : ''} />
                <Bar dataKey="spentPaise" name="Spent" radius={[8, 8, 8, 8]} maxBarSize={44} isAnimationActive={!reduce} animationDuration={700} animationEasing="ease-out">
                  {data.months.map(({ month }) => (
                    <Cell key={month} fill={month === thisMonth ? 'var(--peak)' : 'url(#trend-bar)'} />
                  ))}
                </Bar>
              </BarChart>
            </ResponsiveContainer>
          </div>
          <details className="overview-daily-table">
            <summary>Monthly totals</summary>
            <table>
              <thead><tr><th scope="col">Month</th><th scope="col">{category ? `Spent on ${category}` : 'Spent'}</th></tr></thead>
              <tbody>
                {data.months.map(({ month, spentPaise }) => (
                  <tr key={month}>
                    <td><time dateTime={month}>{monthLabel(month)}</time>{month === thisMonth && ' (this month)'}</td>
                    <td className="amount">{money(spentPaise)}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          </details>
        </>
      ) : (
        <div className="overview-chart-empty"><p>No spending in the last six months</p></div>
      )}
    </motion.section>
  );
}
