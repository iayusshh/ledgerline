const rupees = new Intl.NumberFormat('en-IN', { style: 'currency', currency: 'INR' });
const indianDate = new Intl.DateTimeFormat('en-IN', {
  weekday: 'short', day: 'numeric', month: 'short', timeZone: 'Asia/Kolkata',
});
const indianDay = new Intl.DateTimeFormat('en-CA', {
  year: 'numeric', month: '2-digit', day: '2-digit', timeZone: 'Asia/Kolkata',
});
const indianMonth = new Intl.DateTimeFormat('en-IN', {
  year: 'numeric', month: 'short', timeZone: 'Asia/Kolkata',
});

const indianDateTime = new Intl.DateTimeFormat('en-IN', {
  day: 'numeric', month: 'short', hour: 'numeric', minute: '2-digit', timeZone: 'Asia/Kolkata',
});

export const dateTimeLabel = (date: string | Date) => indianDateTime.format(new Date(date));
export const money =(paise: number) => rupees.format(paise / 100);

export function dayKey(date: string | Date) {
  const parts = indianDay.formatToParts(new Date(date));
  const part = (name: Intl.DateTimeFormatPartTypes) => parts.find(({ type }) => type === name)?.value;
  return `${part('year')}-${part('month')}-${part('day')}`;
}

export const todayKey = () => dayKey(new Date());
export const currentMonth = () => todayKey().slice(0, 7);
export const dateInputISO = (day: string) => new Date(`${day}T00:00:00+05:30`).toISOString();
export const dateLabel = (date: string | Date) => indianDate.format(new Date(date));
export const monthLabel = (month: string) => indianMonth.format(new Date(`${month}-01T12:00:00Z`));
