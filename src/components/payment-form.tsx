import { useState } from 'react';
import { View, Text } from 'react-native';
import { format } from 'date-fns';
import { useTranslation } from 'react-i18next';
import type { Payment } from '@/db/schema';
import {
  SheetModal, Field, Input, ChipGroup, Button, DateField, MonthField,
  useTheme, spacing, radius,
} from '@/components/ui';
import {
  paymentMethodOptions, paymentStatusOptions, currencySymbol,
  formatMoney, formatPeriod, listPeriods, type Currency,
} from '@/lib/domain';
import type { PaymentInput } from '@/services/payments';

export type { PaymentInput };

/** Режим на модала: добавяне (вкл. предплащане) или редакция на съществуващ ред. */
export type PaymentModalState = { mode: 'add' | 'edit'; payment?: Payment } | null;

/**
 * Формата за плащане — споделена между екрана на имота и бързото действие от
 * таблото. Самото записване минава през `savePayments` (services/payments).
 * Родителят монтира модала условно (без `visible` пропс).
 */
export function PaymentModal({ state, currency, defaultAmount, takenPeriods, onClose, onSubmit, onDelete }: {
  state: NonNullable<PaymentModalState>;
  currency: Currency;
  defaultAmount: number;
  takenPeriods: string[];
  onClose: () => void;
  onSubmit: (rows: PaymentInput[]) => void;
  onDelete: (payment: Payment) => void;
}) {
  const t = useTheme();
  const { t: tr } = useTranslation();
  const isEdit = state.mode === 'edit';
  const initial = state.payment;
  const [period, setPeriod] = useState(initial?.period ?? format(new Date(), 'yyyy-MM'));
  const [months, setMonths] = useState('1');
  const [amount, setAmount] = useState(String(initial?.amount ?? defaultAmount));
  const [method, setMethod] = useState<'cash' | 'bank' | 'other'>(initial?.method ?? 'cash');
  const [status, setStatus] = useState<Payment['status']>(initial?.status ?? 'paid');
  const [paidDate, setPaidDate] = useState(initial?.paidDate ?? format(new Date(), 'yyyy-MM-dd'));
  const [notes, setNotes] = useState(initial?.notes ?? '');
  const [errors, setErrors] = useState<{ amount?: string; period?: string; months?: string }>({});

  const monthCount = Math.max(1, parseInt(months, 10) || 1);
  const perMonth = parseFloat(amount);
  const multi = !isEdit && monthCount > 1;
  const previewPeriods = listPeriods(period, monthCount);
  const lastPeriod = previewPeriods[previewPeriods.length - 1] ?? period;

  function clearError(key: keyof typeof errors) {
    setErrors((e) => (e[key] ? { ...e, [key]: undefined } : e));
  }

  function handleSave() {
    const next: typeof errors = {};
    const a = parseFloat(amount);
    if (!amount || isNaN(a) || a <= 0) next.amount = tr('validation.enterValidAmount');
    if (!/^\d{4}-\d{2}$/.test(period)) next.period = tr('validation.selectPeriod');

    const paid = status === 'paid' ? paidDate : null;

    if (isEdit) {
      if (!next.period && takenPeriods.includes(period) && initial?.period !== period) {
        next.period = tr('validation.periodTaken');
      }
      if (Object.values(next).some(Boolean)) { setErrors(next); return; }
      onSubmit([{ period, amount: a, method, status, paidDate: paid, notes: notes.trim() || null }]);
      return;
    }

    const m = parseInt(months, 10);
    if (isNaN(m) || m < 1 || m > 36) next.months = tr('validation.monthsRange');
    if (!next.period && !next.months) {
      const conflicts = listPeriods(period, m).filter((p) => takenPeriods.includes(p));
      if (conflicts.length === 1) next.period = tr('validation.periodTaken');
      else if (conflicts.length > 1) next.period = tr('validation.periodsTaken', { periods: conflicts.map(formatPeriod).join(', ') });
    }
    if (Object.values(next).some(Boolean)) { setErrors(next); return; }
    onSubmit(listPeriods(period, m).map((p) => ({ period: p, amount: a, method, status, paidDate: paid, notes: notes.trim() || null })));
  }

  return (
    <SheetModal
      visible
      onClose={onClose}
      onSave={handleSave}
      saveLabel={isEdit ? tr('common.save') : multi ? tr('payments.addCount', { count: monthCount }) : tr('common.add')}
      title={isEdit ? tr('payments.editTitle') : tr('payments.addTitle')}>
      <Field label={isEdit ? tr('payments.periodLabel') : tr('payments.startPeriodLabel')} error={errors.period}>
        <MonthField value={period} onChange={(v) => { setPeriod(v); clearError('period'); }} />
      </Field>

      {!isEdit ? (
        <Field label={tr('payments.monthsLabel')} hint={tr('payments.monthsHint')} error={errors.months}>
          {/* Дублираният период зависи и от броя месеци, затова редакция тук чисти и неговата грешка. */}
          <Input value={months} onChangeText={(v) => { setMonths(v); clearError('months'); clearError('period'); }} placeholder="1" keyboardType="number-pad" error={!!errors.months} />
        </Field>
      ) : null}

      <Field label={tr(multi ? 'payments.amountPerMonthLabel' : 'payments.amountLabel', { symbol: currencySymbol(currency) })} error={errors.amount}>
        <Input value={amount} onChangeText={(v) => { setAmount(v); clearError('amount'); }} placeholder="0" keyboardType="decimal-pad" error={!!errors.amount} />
      </Field>

      {multi ? (
        <View style={{ backgroundColor: t.primarySoft, borderRadius: radius.md, padding: spacing.lg, marginBottom: spacing.xl }}>
          <Text style={{ fontSize: 13, color: t.textSecondary }}>
            {tr('payments.monthsSummary', { count: monthCount, from: formatPeriod(period), to: formatPeriod(lastPeriod) })}
          </Text>
          <Text style={{ fontSize: 18, fontWeight: '800', color: t.primary, marginTop: 4 }}>
            {tr('payments.total', { amount: formatMoney(isNaN(perMonth) ? 0 : perMonth * monthCount, currency) })}
          </Text>
        </View>
      ) : null}

      <Field label={tr('payments.statusLabel')}>
        <ChipGroup options={paymentStatusOptions().filter((s) => s.value !== 'overdue')} value={status} onChange={setStatus} />
      </Field>

      {status === 'paid' ? (
        <Field label={tr('payments.paidDateLabel')}>
          <DateField value={paidDate} onChange={setPaidDate} />
        </Field>
      ) : null}

      <Field label={tr('payments.methodLabel')}>
        <ChipGroup options={paymentMethodOptions()} value={method} onChange={setMethod} />
      </Field>

      <Field label={tr('payments.notesLabel')}>
        <Input value={notes} onChangeText={setNotes} placeholder={tr('common.optional')} multiline />
      </Field>

      {isEdit && initial ? (
        <Button label={tr('payments.deletePayment')} variant="danger" onPress={() => onDelete(initial)} fullWidth />
      ) : null}
    </SheetModal>
  );
}
