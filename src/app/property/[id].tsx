import { useCallback, useState } from 'react';
import { View, Text, ScrollView, TouchableOpacity } from 'react-native';
import { useLocalSearchParams, router, Stack } from 'expo-router';
import { useTranslation } from 'react-i18next';
import { eq } from 'drizzle-orm';
import { format } from 'date-fns';
import { db } from '@/db/client';
import { properties, leases, tenants, payments } from '@/db/schema';
import type { Property, Lease, Tenant, Payment } from '@/db/schema';
import { ownedAndLive, currentUserId, requireUserId } from '@/db/owner';
import { softDeleteProperty, softDeletePayment } from '@/db/soft-delete';
import { generateId } from '@/lib/uuid';
import { toast } from '@/store/toast';
import { confirm } from '@/store/confirm';
import { schedulePaymentReminders } from '@/services/notifications';
import { createActiveLease, type NewLeaseInput } from '@/services/leases';
import { savePayments, type PaymentInput } from '@/services/payments';
import { LeaseFormModal } from '@/components/lease-form';
import { PaymentModal, type PaymentModalState } from '@/components/payment-form';
import { useFocusReload } from '@/hooks/use-focus-reload';
import {
  Screen, Card, Badge, IconBadge, SectionTitle, Button, Field, Input, ChipGroup,
  InfoRow, Divider, EmptyState, Loading, ErrorState, SheetModal,
  useTheme, toneColors, spacing, radius, type Tone,
} from '@/components/ui';
import { useDelayedFlag } from '@/hooks/use-loading-state';
import {
  TYPE_ICONS, STATUS_TONE, PAYMENT_STATUS_TONE,
  typeLabel, statusLabel, methodLabel, paymentStatusLabel, propertyTypeOptions,
  formatMoney, formatPeriod, formatDate, deleteCascadeWarning, type Currency,
} from '@/lib/domain';

export default function PropertyDetailScreen() {
  const { id } = useLocalSearchParams<{ id: string }>();
  const t = useTheme();
  const { t: tr } = useTranslation();

  const [property, setProperty] = useState<Property | null>(null);
  const [activeLease, setActiveLease] = useState<Lease | null>(null);
  const [leaseTenant, setLeaseTenant] = useState<Tenant | null>(null);
  const [propertyPayments, setPropertyPayments] = useState<Payment[]>([]);
  const [allTenants, setAllTenants] = useState<Tenant[]>([]);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState(false);

  const [addLeaseVisible, setAddLeaseVisible] = useState(false);
  const [paymentModal, setPaymentModal] = useState<PaymentModalState>(null);
  const [editPropertyVisible, setEditPropertyVisible] = useState(false);

  const loadData = useCallback(async () => {
    const uid = currentUserId();
    if (!id || !uid) { setLoading(false); return; }
    try {
      setError(false);
      const [prop] = await db.select().from(properties)
        .where(ownedAndLive(properties, uid, eq(properties.id, id))).limit(1);
      if (!prop) { router.back(); return; }
      setProperty(prop);

      const [lease] = await db.select().from(leases)
        .where(ownedAndLive(leases, uid, eq(leases.propertyId, id), eq(leases.status, 'active')))
        .limit(1);
      setActiveLease(lease ?? null);

      if (lease) {
        const [tenant] = await db.select().from(tenants)
          .where(ownedAndLive(tenants, uid, eq(tenants.id, lease.tenantId))).limit(1);
        setLeaseTenant(tenant ?? null);
        const pays = await db.select().from(payments)
          .where(ownedAndLive(payments, uid, eq(payments.leaseId, lease.id)));
        setPropertyPayments(pays.sort((a, b) => b.period.localeCompare(a.period)));
      } else {
        setLeaseTenant(null);
        setPropertyPayments([]);
      }
    } catch {
      setError(true);
    } finally {
      setLoading(false);
    }
  }, [id]);

  // Презарежда при фокус и при завършен sync (следи version), за да се вижда
  // новото веднага, а не чак при следваща смяна на фокус.
  useFocusReload(loadData);

  const currency: Currency = (activeLease?.currency as Currency) ?? 'EUR';

  async function handleAddLease(data: NewLeaseInput) {
    if (!property) return;
    try {
      await createActiveLease(data);
      await loadData();
      toast.success(tr('propertyDetail.leaseCreated'));
    } catch {
      toast.error(tr('propertyDetail.leaseCreateFailed'));
    } finally {
      setAddLeaseVisible(false);
    }
  }

  // Create a tenant inline from the lease modal. Persists to the DB (so it also
  // shows up in the Наематели tab); the modal keeps its own in-list copy so the
  // new tenant can be selected immediately.
  async function handleCreateTenant(data: { name: string; phone: string | null }): Promise<Tenant> {
    const now = new Date().toISOString();
    const tenant: Tenant = {
      id: generateId(),
      userId: requireUserId(),
      name: data.name,
      phone: data.phone,
      email: null,
      notes: null,
      createdAt: now,
      updatedAt: now,
      deletedAt: null,
    };
    await db.insert(tenants).values(tenant);
    return tenant;
  }

  async function handleEndLease() {
    if (!activeLease || !property) return;
    const ok = await confirm({
      title: tr('propertyDetail.endLeaseTitle'),
      message: tr('propertyDetail.endLeaseConfirm'),
      confirmLabel: tr('propertyDetail.endLease'),
      tone: 'danger',
    });
    if (!ok) return;
    try {
      const today = new Date().toISOString().split('T')[0];
      const now = new Date().toISOString();
      await db.update(leases).set({ status: 'ended', endDate: today, updatedAt: now }).where(eq(leases.id, activeLease.id));
      await db.update(properties).set({ status: 'free', updatedAt: now }).where(eq(properties.id, property.id));
      await loadData();
      toast.success(tr('propertyDetail.leaseEnded'));
    } catch {
      toast.error(tr('propertyDetail.endLeaseFailed'));
    }
  }

  async function handleSavePayment(rows: PaymentInput[]) {
    if (!activeLease || !paymentModal) return;
    const isEdit = paymentModal.mode === 'edit' && !!paymentModal.payment;
    try {
      await savePayments(activeLease.id, paymentModal.mode, rows, paymentModal.payment);
      await loadData();
      await schedulePaymentReminders();
      toast.success(isEdit ? tr('propertyDetail.paymentUpdated') : tr('dashboard.paymentSaved', { count: rows.length }));
    } catch {
      toast.error(tr('dashboard.paymentSaveFailed'));
    } finally {
      setPaymentModal(null);
    }
  }

  async function handleDeletePayment(payment: Payment) {
    const ok = await confirm({
      title: tr('propertyDetail.deletePaymentTitle'),
      message: tr('propertyDetail.deletePaymentConfirm', { period: formatPeriod(payment.period) }),
      confirmLabel: tr('common.delete'),
      tone: 'danger',
    });
    if (!ok) return;
    try {
      await softDeletePayment(db, payment.id);
      await loadData();
      await schedulePaymentReminders();
      toast.success(tr('propertyDetail.paymentDeleted'));
    } catch {
      toast.error(tr('propertyDetail.paymentDeleteFailed'));
    } finally {
      setPaymentModal(null);
    }
  }

  async function handleEditProperty(data: { name: string; address: string | null; type: Property['type']; notes: string | null }) {
    if (!property) return;
    try {
      await db.update(properties).set(data).where(eq(properties.id, property.id));
      await loadData();
      toast.success(tr('propertyDetail.updated'));
    } catch {
      toast.error(tr('propertyDetail.updateFailed'));
    } finally {
      setEditPropertyVisible(false);
    }
  }

  async function handleToggleStatus(next: 'free' | 'unavailable') {
    if (!property || property.status === next) return;
    try {
      await db.update(properties).set({ status: next }).where(eq(properties.id, property.id));
      await loadData();
      toast.success(tr('propertyDetail.statusUpdated'));
    } catch {
      toast.error(tr('propertyDetail.statusUpdateFailed'));
    }
  }

  async function handleDeleteProperty() {
    if (!property) return;
    if (activeLease) {
      toast.error(tr('common.deleteBlockedActiveLease'));
      return;
    }
    const uid = currentUserId();
    if (!uid) return;
    try {
      // История = поне един жив договор (минал или активен); плащанията висят
      // от договорите, така че проверката покрива и тях.
      const history = await db.select({ id: leases.id }).from(leases)
        .where(ownedAndLive(leases, uid, eq(leases.propertyId, property.id)))
        .limit(1);
      const base = tr('properties.deleteConfirm', { name: property.name });
      const ok = await confirm({
        title: tr('properties.deleteTitle'),
        message: history.length > 0 ? `${base} ${deleteCascadeWarning(property.name)}` : base,
        confirmLabel: tr('common.delete'),
        tone: 'danger',
      });
      if (!ok) return;
      await softDeleteProperty(db, property.id);
      toast.success(tr('properties.deleted'));
      router.back();
    } catch {
      toast.error(tr('properties.deleteFailed'));
    }
  }

  const showLoading = useDelayedFlag(loading);
  if (loading) return showLoading ? <Loading /> : <Screen />;
  if (error && !property) {
    return (
      <Screen>
        <ErrorState message={tr('propertyDetail.loadFailed')} onRetry={loadData} />
      </Screen>
    );
  }
  if (!property) return null;

  const currentPeriod = format(new Date(), 'yyyy-MM');
  const currentPayment = propertyPayments.find((p) => p.period === currentPeriod);
  const takenPeriods = propertyPayments.map((p) => p.period);

  return (
    <>
      <Stack.Screen
        options={{
          title: property.name,
          headerBackTitle: tr('common.back'),
          headerStyle: { backgroundColor: t.card },
          headerTintColor: t.primary,
          headerTitleStyle: { color: t.text, fontWeight: '800' },
          headerShadowVisible: false,
        }}
      />
      <Screen>
        <ScrollView contentContainerStyle={{ padding: spacing.xl, paddingBottom: 48 }} showsVerticalScrollIndicator={false}>

          {/* Property summary */}
          <Card>
            <View style={{ flexDirection: 'row', alignItems: 'flex-start' }}>
              <IconBadge icon={TYPE_ICONS[property.type] ?? '📦'} tone={STATUS_TONE[property.status]} size={52} />
              <View style={{ flex: 1, marginLeft: spacing.md }}>
                <Text style={{ fontSize: 21, fontWeight: '800', color: t.text }}>{property.name}</Text>
                {property.address ? <Text style={{ fontSize: 14, color: t.textSecondary, marginTop: 3 }}>{property.address}</Text> : null}
                <Text style={{ fontSize: 13, color: t.textMuted, marginTop: 3 }}>{typeLabel(property.type)}</Text>
              </View>
            </View>
            <View style={{ flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between', marginTop: spacing.lg }}>
              <Badge label={statusLabel(property.status)} tone={STATUS_TONE[property.status]} />
              <TouchableOpacity
                onPress={() => setEditPropertyVisible(true)}
                style={{ paddingHorizontal: 14, paddingVertical: 8, borderRadius: radius.sm, borderWidth: 1, borderColor: t.border }}>
                <Text style={{ fontSize: 13, fontWeight: '700', color: t.textSecondary }}>{tr('common.edit')}</Text>
              </TouchableOpacity>
            </View>
            {property.notes ? (
              <>
                <Divider />
                <Text style={{ fontSize: 14, color: t.textSecondary, lineHeight: 20 }}>{property.notes}</Text>
              </>
            ) : null}
          </Card>

          {/* Status toggle (only when there is no active lease) */}
          {!activeLease ? (
            <View style={{ marginTop: spacing.lg }}>
              <Text style={{ fontSize: 13, fontWeight: '700', color: t.textSecondary, marginBottom: spacing.sm }}>{tr('propertyDetail.availability')}</Text>
              <ChipGroup
                options={[{ value: 'free', label: statusLabel('free') }, { value: 'unavailable', label: statusLabel('unavailable') }]}
                value={property.status === 'unavailable' ? 'unavailable' : 'free'}
                onChange={(v) => handleToggleStatus(v as 'free' | 'unavailable')}
              />
            </View>
          ) : null}

          {/* Lease */}
          <View style={{ marginTop: spacing.xxl }}>
            <SectionTitle>{tr('propertyDetail.leaseSection')}</SectionTitle>
            {activeLease && leaseTenant ? (
              <Card>
                <InfoRow label={tr('propertyDetail.tenant')} value={leaseTenant.name} onPress={() => router.push(`/tenant/${leaseTenant.id}`)} />
                <InfoRow label={tr('propertyDetail.rent')} value={tr('common.perMonth', { amount: formatMoney(activeLease.rentAmount, currency) })} />
                <InfoRow label={tr('propertyDetail.paymentDayLabel')} value={tr('propertyDetail.paymentDayValue', { day: activeLease.paymentDay })} />
                <InfoRow label={tr('propertyDetail.start')} value={formatDate(activeLease.startDate)} />
                {activeLease.depositAmount ? <InfoRow label={tr('propertyDetail.deposit')} value={formatMoney(activeLease.depositAmount, currency)} /> : null}
                {activeLease.notes ? (
                  <>
                    <Divider />
                    <Text style={{ fontSize: 14, color: t.textSecondary, lineHeight: 20 }}>{activeLease.notes}</Text>
                  </>
                ) : null}
                <View style={{ flexDirection: 'row', gap: spacing.md, marginTop: spacing.lg }}>
                  <Button label={tr('propertyDetail.recordPayment')} onPress={() => setPaymentModal({ mode: 'add' })} fullWidth />
                  <Button label={tr('propertyDetail.endLease')} variant="secondary" tone="warning" onPress={handleEndLease} fullWidth />
                </View>
              </Card>
            ) : (
              <Card style={{ alignItems: 'center', paddingVertical: spacing.xxl }}>
                <Text style={{ fontSize: 14, color: t.textSecondary, marginBottom: spacing.lg }}>{tr('propertyDetail.noActiveLease')}</Text>
                <Button
                  label={tr('propertyDetail.addLease')}
                  onPress={async () => {
                    const uid = currentUserId();
                    if (!uid) return;
                    const rows = await db.select().from(tenants).where(ownedAndLive(tenants, uid));
                    setAllTenants(rows);
                    setAddLeaseVisible(true);
                  }}
                />
              </Card>
            )}
          </View>

          {/* Current month status */}
          {activeLease ? (
            <Card style={{ marginTop: spacing.lg }}>
              <Text style={{ fontSize: 13, fontWeight: '700', color: t.textSecondary, marginBottom: spacing.md }}>
                {tr('propertyDetail.currentMonth', { period: formatPeriod(currentPeriod) })}
              </Text>
              {currentPayment ? (
                <StatusLine
                  tone={PAYMENT_STATUS_TONE[currentPayment.status]}
                  text={`${paymentStatusLabel(currentPayment.status)} · ${formatMoney(currentPayment.amount, currency)}${currentPayment.paidDate ? ` · ${formatDate(currentPayment.paidDate)}` : ''}`}
                />
              ) : (
                <StatusLine tone="warning" text={tr('propertyDetail.noPaymentRecorded')} />
              )}
            </Card>
          ) : null}

          {/* Payment history */}
          {propertyPayments.length > 0 ? (
            <View style={{ marginTop: spacing.xxl }}>
              <SectionTitle>{tr('propertyDetail.paymentHistory')}</SectionTitle>
              {propertyPayments.map((payment) => (
                <Card key={payment.id} onPress={() => setPaymentModal({ mode: 'edit', payment })} style={{ marginBottom: spacing.md }}>
                  <View style={{ flexDirection: 'row', justifyContent: 'space-between', alignItems: 'center' }}>
                    <View style={{ flex: 1 }}>
                      <Text style={{ fontSize: 15, fontWeight: '700', color: t.text }}>{formatPeriod(payment.period)}</Text>
                      <Text style={{ fontSize: 12, color: t.textMuted, marginTop: 3 }}>
                        {[payment.method ? methodLabel(payment.method) : null, payment.paidDate ? formatDate(payment.paidDate) : null].filter(Boolean).join(' · ')}
                      </Text>
                      {payment.notes ? <Text style={{ fontSize: 12, color: t.textMuted, fontStyle: 'italic', marginTop: 2 }}>{payment.notes}</Text> : null}
                    </View>
                    <View style={{ alignItems: 'flex-end', gap: 5 }}>
                      <Text style={{ fontSize: 16, fontWeight: '800', color: t.text }}>{formatMoney(payment.amount, currency)}</Text>
                      <Badge label={paymentStatusLabel(payment.status)} tone={PAYMENT_STATUS_TONE[payment.status]} />
                    </View>
                  </View>
                </Card>
              ))}
            </View>
          ) : activeLease ? (
            <View style={{ marginTop: spacing.lg }}>
              <EmptyState
                icon="🧾"
                title={tr('propertyDetail.noPaymentsTitle')}
                message={tr('propertyDetail.noPaymentsMessage')}
                action={<Button label={tr('propertyDetail.recordPayment')} onPress={() => setPaymentModal({ mode: 'add' })} />}
              />
            </View>
          ) : null}

          {/* Delete */}
          {!activeLease ? (
            <View style={{ marginTop: spacing.xxxl }}>
              <Button label={tr('propertyDetail.deleteProperty')} variant="danger" onPress={handleDeleteProperty} fullWidth />
            </View>
          ) : null}
        </ScrollView>
      </Screen>

      {addLeaseVisible ? (
        <LeaseFormModal
          mode="pickTenant"
          propertyId={property.id}
          tenants={allTenants}
          onClose={() => setAddLeaseVisible(false)}
          onSave={handleAddLease}
          onCreateTenant={handleCreateTenant}
        />
      ) : null}

      {paymentModal && activeLease ? (
        <PaymentModal
          state={paymentModal}
          currency={currency}
          defaultAmount={activeLease.rentAmount}
          takenPeriods={takenPeriods}
          onClose={() => setPaymentModal(null)}
          onSubmit={handleSavePayment}
          onDelete={handleDeletePayment}
        />
      ) : null}

      {editPropertyVisible ? (
        <EditPropertyModal
          visible={editPropertyVisible}
          property={property}
          onClose={() => setEditPropertyVisible(false)}
          onSave={handleEditProperty}
        />
      ) : null}
    </>
  );
}

function StatusLine({ tone, text }: { tone: Tone; text: string }) {
  const t = useTheme();
  const color = toneColors(t, tone).fg;
  return (
    <View style={{ flexDirection: 'row', alignItems: 'center', gap: spacing.sm }}>
      <View style={{ width: 10, height: 10, borderRadius: 5, backgroundColor: color }} />
      <Text style={{ fontSize: 15, color, fontWeight: '700' }}>{text}</Text>
    </View>
  );
}

function EditPropertyModal({ visible, property, onClose, onSave }: {
  visible: boolean;
  property: Property;
  onClose: () => void;
  onSave: (data: { name: string; address: string | null; type: Property['type']; notes: string | null }) => void;
}) {
  const { t: tr } = useTranslation();
  const [name, setName] = useState(property.name);
  const [address, setAddress] = useState(property.address ?? '');
  const [type, setType] = useState<Property['type']>(property.type);
  const [notes, setNotes] = useState(property.notes ?? '');
  const [nameError, setNameError] = useState<string | undefined>();

  function handleSave() {
    if (!name.trim()) { setNameError(tr('validation.enterName')); return; }
    onSave({ name: name.trim(), address: address.trim() || null, type, notes: notes.trim() || null });
  }

  return (
    <SheetModal visible={visible} onClose={onClose} onSave={handleSave} title={tr('propertyDetail.editTitle')}>
      <Field label={tr('properties.nameLabel')} error={nameError}>
        <Input value={name} onChangeText={(v) => { setName(v); setNameError(undefined); }} placeholder={tr('properties.namePlaceholder')} error={!!nameError} />
      </Field>
      <Field label={tr('properties.addressLabel')}>
        <Input value={address} onChangeText={setAddress} placeholder={tr('common.optional')} />
      </Field>
      <Field label={tr('properties.typeLabel')}>
        <ChipGroup options={propertyTypeOptions()} value={type} onChange={setType} />
      </Field>
      <Field label={tr('properties.notesLabel')}>
        <Input value={notes} onChangeText={setNotes} placeholder={tr('common.optional')} multiline />
      </Field>
    </SheetModal>
  );
}
