import i18n, { t } from 'i18next';
import { format } from 'date-fns';
import { bg as bgLocale, enUS } from 'date-fns/locale';
import type { Property, Payment, Lease } from '@/db/schema';
import type { Tone } from '@/theme';

/** Property types in display order (schema values — never translated). */
export const PROPERTY_TYPES = ['apartment', 'garage', 'land', 'office', 'other'] as const;

export const TYPE_ICONS: Record<Property['type'], string> = {
  apartment: '🏢',
  garage: '🚗',
  land: '🌳',
  office: '🏬',
  other: '📦',
};

/* ------------------------------------------------------------------ *
 * Етикети за показване — превеждат се през i18n (ключове в enums.*).
 * Функции, не константи: стойността зависи от текущия език. Стойностите на
 * enum-ите в схемата/базата никога не се превеждат.
 * ------------------------------------------------------------------ */

export function typeLabel(type: Property['type']): string {
  return t(`enums.propertyType.${type}`);
}

export function statusLabel(status: Property['status']): string {
  return t(`enums.propertyStatus.${status}`);
}

export function methodLabel(method: NonNullable<Payment['method']>): string {
  return t(`enums.paymentMethod.${method}`);
}

export function paymentStatusLabel(status: Payment['status']): string {
  return t(`enums.paymentStatus.${status}`);
}

export function propertyTypeOptions(): { value: Property['type']; label: string }[] {
  return PROPERTY_TYPES.map((value) => ({ value, label: typeLabel(value) }));
}

export function paymentMethodOptions(): { value: NonNullable<Payment['method']>; label: string }[] {
  return (['cash', 'bank', 'other'] as const).map((value) => ({ value, label: methodLabel(value) }));
}

export function paymentStatusOptions(): { value: Payment['status']; label: string }[] {
  return (['paid', 'partial', 'pending', 'overdue'] as const).map((value) => ({ value, label: paymentStatusLabel(value) }));
}

export const STATUS_TONE: Record<Property['status'], Tone> = {
  free: 'success',
  rented: 'primary',
  unavailable: 'muted',
};

export const PAYMENT_STATUS_TONE: Record<Payment['status'], Tone> = {
  paid: 'success',
  partial: 'warning',
  pending: 'muted',
  overdue: 'danger',
};

export type Currency = 'EUR' | 'BGN';

const CURRENCY_SYMBOL: Record<Currency, string> = { EUR: '€', BGN: 'лв.' };

export function currencySymbol(currency: Currency): string {
  return CURRENCY_SYMBOL[currency];
}

/* ------------------------------------------------------------------ *
 * Дати и месеци — date-fns с локал според текущия език на i18next.
 * ------------------------------------------------------------------ */

function dateFnsLocale() {
  return i18n.language?.startsWith('bg') ? bgLocale : enUS;
}

/** Локализирани имена на месеците (индекс 0 = януари/January). */
export function monthNames(): string[] {
  const locale = dateFnsLocale();
  return Array.from({ length: 12 }, (_, i) => format(new Date(2000, i, 1), 'LLLL', { locale }));
}

/** 1234567 -> "1 234 567" (space-grouped thousands, no decimals). */
export function groupThousands(n: number): string {
  return Math.round(n).toString().replace(/\B(?=(\d{3})+(?!\d))/g, ' ');
}

/** Currency-aware money formatting, e.g. 1200 EUR -> "1 200 €". */
export function formatMoney(amount: number, currency: Currency = 'EUR'): string {
  return `${groupThousands(amount)} ${CURRENCY_SYMBOL[currency]}`;
}

/**
 * Sum a set of amounts that may span multiple currencies and render them as a
 * single string, e.g. "1 200 € · 800 лв.". Mixing currencies into one number
 * would be wrong, so each currency is totalled and shown separately.
 */
export function sumByCurrency(items: { amount: number; currency: Currency }[]): string {
  const totals: Partial<Record<Currency, number>> = {};
  for (const item of items) {
    totals[item.currency] = (totals[item.currency] ?? 0) + item.amount;
  }
  const parts = (Object.keys(totals) as Currency[]).map((c) => formatMoney(totals[c]!, c));
  return parts.length > 0 ? parts.join('  ·  ') : formatMoney(0, 'EUR');
}

/** 'yyyy-MM' -> "юни 2026" / "June 2026" според езика. Falls back to the raw value. */
export function formatPeriod(period: string): string {
  const m = /^(\d{4})-(\d{2})$/.exec(period);
  if (!m) return period;
  const monthIndex = Number(m[2]) - 1;
  if (monthIndex < 0 || monthIndex > 11) return period;
  return format(new Date(Number(m[1]), monthIndex, 1), 'LLLL yyyy', { locale: dateFnsLocale() });
}

/** Advance a 'yyyy-MM' period by `k` whole months (k may be negative). */
export function addPeriodMonths(period: string, k: number): string {
  const m = /^(\d{4})-(\d{2})$/.exec(period);
  if (!m) return period;
  let year = Number(m[1]);
  let monthIndex = Number(m[2]) - 1 + k;
  year += Math.floor(monthIndex / 12);
  monthIndex = ((monthIndex % 12) + 12) % 12;
  return `${year}-${String(monthIndex + 1).padStart(2, '0')}`;
}

/** ['2026-06', '2026-07', ...] — `count` consecutive periods starting at `start`. */
export function listPeriods(start: string, count: number): string[] {
  return Array.from({ length: Math.max(0, count) }, (_, i) => addPeriodMonths(start, i));
}

/** 'yyyy-MM-dd' -> "3 юни 2026" / "3 June 2026" според езика. Falls back to the raw value. */
export function formatDate(date: string | null | undefined): string {
  if (!date) return '';
  const m = /^(\d{4})-(\d{2})-(\d{2})/.exec(date);
  if (!m) return date;
  const monthIndex = Number(m[2]) - 1;
  if (monthIndex < 0 || monthIndex > 11) return date;
  return format(new Date(Number(m[1]), monthIndex, Number(m[3])), 'd MMMM yyyy', { locale: dateFnsLocale() });
}

/** Number of days in a given month. `month` is 1-based (1 = January). */
function daysInMonth(year: number, month: number): number {
  return new Date(year, month, 0).getDate();
}

/**
 * Връща реалната дата на падежа (ISO 'yyyy-MM-dd') за даден период ('yyyy-MM')
 * и paymentDay, клампната към последния ден на месеца — вкл. високосен
 * февруари: '2026-02' + 31 → '2026-02-28', '2028-02' + 31 → '2028-02-29'.
 * Единственият източник на тази логика — просрочието (`isPaymentOverdue`) и
 * известията (`paymentDueDate`) минават оттук. Връща `null` при невалиден период.
 */
export function dueDateForPeriod(period: string, paymentDay: number): string | null {
  const m = /^(\d{4})-(\d{2})$/.exec(period);
  if (!m) return null;
  const clampedDay = Math.min(paymentDay, daysInMonth(Number(m[1]), Number(m[2])));
  return `${m[1]}-${m[2]}-${String(clampedDay).padStart(2, '0')}`;
}

/**
 * Днешната дата като ISO 'yyyy-MM-dd' по МЕСТНО време. Не ползвай
 * `toISOString().split('T')[0]` — то е UTC и в България между 00:00 и 02:00/03:00
 * дава вчерашния ден (просрочия с ден закъснение, плащане с грешна дата).
 */
export function todayISO(now: Date = new Date()): string {
  return `${now.getFullYear()}-${String(now.getMonth() + 1).padStart(2, '0')}-${String(now.getDate()).padStart(2, '0')}`;
}

/**
 * Check if a payment is overdue based on period, payment day, and today's date.
 * The due date comes from `dueDateForPeriod` (day clamped to month length);
 * the comparison is lexicographic over ISO dates.
 */
export function isPaymentOverdue(period: string, paymentDay: number, today: string = todayISO()): boolean {
  const dueDate = dueDateForPeriod(period, paymentDay);
  return dueDate !== null && today > dueDate;
}

/**
 * Дата на падежа като `Date` (UTC полунощ) за насрочване на известия — тънка
 * обвивка над `dueDateForPeriod`. Връща `null` при невалиден период.
 */
export function paymentDueDate(period: string, paymentDay: number): Date | null {
  const iso = dueDateForPeriod(period, paymentDay);
  return iso ? new Date(iso) : null;
}

/**
 * Всички просрочени периоди на договор към `today` — от началото на договора
 * (вкл.) до текущия месец (или до края на договора, ако е по-рано), чийто
 * клампнат падеж (`dueDateForPeriod`) е минал и за които няма покриващо плащане.
 *
 * „Покриващо" = живо плащане със status 'paid' за периода — същата семантика
 * като индикатора на таблото досега: 'partial' НЕ покрива (месецът още се
 * дължи), 'pending'/'overdue' също. Подавай само живи редове (isNull(deletedAt)).
 *
 * Предплатените бъдещи месеци не са проблем — те имат 'paid' запис, а и без
 * него падежът им още не е минал.
 */
export function overduePeriodsForLease(
  lease: Pick<Lease, 'startDate' | 'endDate' | 'paymentDay'>,
  paymentsForLease: Pick<Payment, 'period' | 'status'>[],
  today: string = todayISO(),
): string[] {
  const start = lease.startDate.slice(0, 7);
  if (!/^\d{4}-\d{2}$/.test(start)) return [];

  // Горна граница: текущият месец, но не след края на договора (изтекъл, ала
  // още маркиран active договор не трупа просрочия за месеци след endDate).
  let end = today.slice(0, 7);
  const leaseEnd = lease.endDate?.slice(0, 7);
  if (leaseEnd && /^\d{4}-\d{2}$/.test(leaseEnd) && leaseEnd < end) end = leaseEnd;

  const covered = new Set(
    paymentsForLease.filter((p) => p.status === 'paid').map((p) => p.period),
  );

  const result: string[] = [];
  // Таван от 1200 месеца (100 години) — защита от безкраен цикъл при повредени данни.
  let guard = 0;
  for (let period = start; period <= end && guard < 1200; period = addPeriodMonths(period, 1), guard++) {
    if (!covered.has(period) && isPaymentOverdue(period, lease.paymentDay, today)) {
      result.push(period);
    }
  }
  return result;
}

/**
 * Допълнение към confirm() съобщението при изтриване на имот/наемател, който
 * има история (договори/плащания). Изтриването е каскадно (soft-delete на
 * договорите и плащанията), а справките и събраните суми четат само живи
 * редове — затова предупреждаваме изрично. Без история текстът се пропуска.
 */
export function deleteCascadeWarning(name: string): string {
  return t('domain.deleteCascadeWarning', { name });
}
