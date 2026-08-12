import { useCallback, useState } from 'react';
import { View, Text, FlatList, RefreshControl, TouchableOpacity } from 'react-native';
import { router } from 'expo-router';
import { useTranslation } from 'react-i18next';
import { eq } from 'drizzle-orm';
import { db } from '@/db/client';
import { properties, leases } from '@/db/schema';
import { ownedAndLive, currentUserId, withOwner } from '@/db/owner';
import { softDeleteProperty } from '@/db/soft-delete';
import { useAppStore } from '@/store';
import { toast } from '@/store/toast';
import { confirm } from '@/store/confirm';
import { syncNow } from '@/services/sync-runtime';
import { isSupabaseConfigured } from '@/services/supabase';
import { useFocusReload } from '@/hooks/use-focus-reload';
import type { NewProperty, Property } from '@/db/schema';
import { generateId } from '@/lib/uuid';
import { canAddProperty } from '@/lib/entitlement';
import {
  Screen, Header, Card, Badge, IconBadge, FAB, EmptyState, ListSkeleton, ErrorState, Button,
  SheetModal, Field, Input, ChipGroup, SwipeableRow, useTheme, spacing, radius,
} from '@/components/ui';
import { useLoadingState } from '@/hooks/use-loading-state';
import { TYPE_ICONS, STATUS_TONE, typeLabel, statusLabel, propertyTypeOptions, deleteCascadeWarning } from '@/lib/domain';

export default function PropertiesScreen() {
  const t = useTheme();
  const { t: tr } = useTranslation();
  const { properties: list, setProperties } = useAppStore();
  const [modalVisible, setModalVisible] = useState(false);
  const [loaded, setLoaded] = useState(false);
  const [error, setError] = useState(false);
  const [refreshing, setRefreshing] = useState(false);
  const [query, setQuery] = useState('');
  const [statusFilter, setStatusFilter] = useState<'all' | Property['status']>('all');
  const [typeFilter, setTypeFilter] = useState<'all' | Property['type']>('all');

  const loadProperties = useCallback(async () => {
    const uid = currentUserId();
    if (!uid) { setProperties([]); setLoaded(true); return; }
    try {
      setError(false);
      const rows = await db.select().from(properties).where(ownedAndLive(properties, uid));
      setProperties(rows);
    } catch {
      setError(true);
    } finally {
      setLoaded(true);
    }
  }, [setProperties]);

  useFocusReload(loadProperties);

  const phase = useLoadingState(loaded, list.length === 0);

  // Pull-to-refresh: реален ръчен sync (mutex-нат в sync-runtime) + reload на
  // списъка. Резултатът минава през toast-а от Част 1. Без Supabase — само
  // локален reload, без toast за грешка.
  async function handleRefresh() {
    setRefreshing(true);
    try {
      if (isSupabaseConfigured) await syncNow({ notifySuccess: true, notifyError: true });
      await loadProperties();
    } finally {
      setRefreshing(false);
    }
  }

  async function handleAdd(data: NewProperty) {
    // Entitlement hook point (Phase 6): list е зареден с ownedAndLive, т.е.
    // брои само неизтрити имоти. При getEntitlement() === 'pro' (сега винаги)
    // проверката пропуска всичко.
    if (!canAddProperty(list.length)) {
      setModalVisible(false);
      toast.error(tr('properties.limitReached'));
      return;
    }
    // Затваряме модала и в двата случая (RN Modal крие toast-а отдолу), за да е
    // видима обратната връзка на екрана под него.
    try {
      await db.insert(properties).values(withOwner(data));
      await loadProperties();
      // Верижно CTA: следващата логична стъпка е договор — водим към новия имот
      // (там е секцията за договор). Дискретно, в toast-а, без насилствена навигация.
      toast.success(tr('properties.added'), {
        label: tr('properties.addLeaseCta'),
        onPress: () => router.push(`/property/${data.id}`),
      });
    } catch {
      toast.error(tr('properties.addFailed'));
    } finally {
      setModalVisible(false);
    }
  }

  // Swipe-to-delete: същата проверка за активен договор, същият confirm диалог
  // и същият soft-delete + toast като в детайлния екран. Връща дали редът е
  // изтрит, за да знае SwipeableRow дали да се анимира навън или да се затвори.
  async function handleSwipeDelete(item: Property): Promise<boolean> {
    const uid = currentUserId();
    if (!uid) return false;
    try {
      const propertyLeases = await db.select().from(leases)
        .where(ownedAndLive(leases, uid, eq(leases.propertyId, item.id)));
      if (propertyLeases.some((l) => l.status === 'active')) {
        toast.error(tr('common.deleteBlockedActiveLease'));
        return false;
      }
      const base = tr('properties.deleteConfirm', { name: item.name });
      const ok = await confirm({
        title: tr('properties.deleteTitle'),
        message: propertyLeases.length > 0 ? `${base} ${deleteCascadeWarning(item.name)}` : base,
        confirmLabel: tr('common.delete'),
        tone: 'danger',
      });
      if (!ok) return false;
      await softDeleteProperty(db, item.id);
      toast.success(tr('properties.deleted'));
      return true;
    } catch {
      toast.error(tr('properties.deleteFailed'));
      return false;
    }
  }

  // Клиентско филтриране над вече заредения списък (данните са малко → без
  // дебаунс/useMemo, моментално е).
  const q = query.trim().toLowerCase();
  const filtered = list.filter((p) => {
    if (statusFilter !== 'all' && p.status !== statusFilter) return false;
    if (typeFilter !== 'all' && p.type !== typeFilter) return false;
    if (q && !`${p.name} ${p.address ?? ''}`.toLowerCase().includes(q)) return false;
    return true;
  });

  const renderItem = ({ item }: { item: Property }) => (
    <SwipeableRow onDelete={() => handleSwipeDelete(item)} onDeleted={loadProperties}>
      <Card onPress={() => router.push(`/property/${item.id}`)}>
        <View style={{ flexDirection: 'row', alignItems: 'center' }}>
          <IconBadge icon={TYPE_ICONS[item.type] ?? '📦'} tone={STATUS_TONE[item.status]} />
          <View style={{ flex: 1, marginLeft: spacing.md }}>
            <Text style={{ fontSize: 16, fontWeight: '700', color: t.text }} numberOfLines={1}>{item.name}</Text>
            {item.address ? <Text style={{ fontSize: 13, color: t.textSecondary, marginTop: 2 }} numberOfLines={1}>{item.address}</Text> : null}
            <Text style={{ fontSize: 12, color: t.textMuted, marginTop: 3 }}>{typeLabel(item.type)}</Text>
          </View>
          <Badge label={statusLabel(item.status)} tone={STATUS_TONE[item.status]} />
        </View>
      </Card>
    </SwipeableRow>
  );

  return (
    <Screen>
      <Header title={tr('properties.title')} subtitle={tr('common.propertiesCount', { count: list.length })} />

      {error && list.length === 0 ? (
        <ErrorState message={tr('properties.loadFailed')} onRetry={loadProperties} />
      ) : phase === 'skeleton' ? (
        <ListSkeleton />
      ) : phase === 'pending' ? null : (
        <View style={{ flex: 1 }}>
          {list.length > 0 ? (
            <PropertyFilters
              query={query} onQuery={setQuery}
              status={statusFilter} onStatus={setStatusFilter}
              type={typeFilter} onType={setTypeFilter}
            />
          ) : null}
          <FlatList
            style={{ flex: 1 }}
            data={filtered}
            keyExtractor={(item) => String(item.id)}
            renderItem={renderItem}
            contentContainerStyle={{ paddingHorizontal: spacing.xl, paddingBottom: 120 }}
            showsVerticalScrollIndicator={false}
            keyboardShouldPersistTaps="handled"
            keyboardDismissMode="on-drag"
            refreshControl={
              <RefreshControl refreshing={refreshing} onRefresh={handleRefresh} tintColor={t.primary} colors={[t.primary]} />
            }
            ListEmptyComponent={
              list.length === 0 ? (
                <EmptyState
                  icon="🏠"
                  title={tr('properties.emptyTitle')}
                  message={tr('properties.emptyMessage')}
                  action={<Button label={tr('properties.addProperty')} onPress={() => setModalVisible(true)} />}
                />
              ) : (
                <EmptyState icon="🔍" title={tr('properties.noMatchesTitle')} message={tr('properties.noMatchesMessage')} />
              )
            }
          />
        </View>
      )}

      <FAB onPress={() => setModalVisible(true)} />

      <AddPropertyModal visible={modalVisible} onClose={() => setModalVisible(false)} onSave={handleAdd} />
    </Screen>
  );
}

function PropertyFilters({ query, onQuery, status, onStatus, type, onType }: {
  query: string;
  onQuery: (v: string) => void;
  status: 'all' | Property['status'];
  onStatus: (v: 'all' | Property['status']) => void;
  type: 'all' | Property['type'];
  onType: (v: 'all' | Property['type']) => void;
}) {
  const t = useTheme();
  const { t: tr } = useTranslation();
  // Свити по подразбиране — статус/тип чиповете заемаха половин екран постоянно.
  // Търсенето остава видимо (компактно, един ред); зад „Филтри" стоят чиповете.
  const [expanded, setExpanded] = useState(false);
  const statusOptions: { value: 'all' | Property['status']; label: string }[] = [
    { value: 'all', label: tr('common.all') },
    { value: 'free', label: statusLabel('free') },
    { value: 'rented', label: statusLabel('rented') },
    { value: 'unavailable', label: statusLabel('unavailable') },
  ];
  const typeOptions: { value: 'all' | Property['type']; label: string }[] = [
    { value: 'all', label: tr('common.all') },
    ...propertyTypeOptions(),
  ];
  const activeCount = (status !== 'all' ? 1 : 0) + (type !== 'all' ? 1 : 0);
  return (
    <View style={{ paddingHorizontal: spacing.xl, paddingBottom: spacing.md, gap: spacing.md }}>
      <View style={{ flexDirection: 'row', gap: spacing.md, alignItems: 'center' }}>
        <View style={{ flex: 1 }}>
          <Input value={query} onChangeText={onQuery} placeholder={tr('properties.searchPlaceholder')} autoCapitalize="none" />
        </View>
        <TouchableOpacity
          onPress={() => setExpanded((v) => !v)}
          accessibilityRole="button"
          accessibilityLabel={expanded ? tr('properties.hideFiltersA11y') : tr('properties.showFiltersA11y')}
          style={{
            flexDirection: 'row', alignItems: 'center', gap: spacing.xs,
            paddingHorizontal: 14, paddingVertical: 12, borderRadius: radius.md,
            backgroundColor: activeCount > 0 ? t.primary : t.inputBg,
            borderWidth: 1, borderColor: activeCount > 0 ? t.primary : t.inputBorder,
          }}>
          <Text style={{ fontSize: 14, fontWeight: '700', color: activeCount > 0 ? t.onPrimary : t.text }}>
            {tr('properties.filters')}{activeCount > 0 ? ` (${activeCount})` : ''}
          </Text>
          <Text style={{ fontSize: 12, fontWeight: '800', color: activeCount > 0 ? t.onPrimary : t.textMuted }}>{expanded ? '▾' : '▸'}</Text>
        </TouchableOpacity>
      </View>

      {expanded ? (
        <View style={{ gap: spacing.md }}>
          <ChipGroup options={statusOptions} value={status} onChange={onStatus} />
          <ChipGroup options={typeOptions} value={type} onChange={onType} />
        </View>
      ) : null}
    </View>
  );
}

function AddPropertyModal({ visible, onClose, onSave }: {
  visible: boolean;
  onClose: () => void;
  onSave: (data: NewProperty) => void;
}) {
  const { t: tr } = useTranslation();
  const [name, setName] = useState('');
  const [address, setAddress] = useState('');
  const [type, setType] = useState<NewProperty['type']>('apartment');
  const [notes, setNotes] = useState('');
  const [nameError, setNameError] = useState<string | undefined>();

  function reset() { setName(''); setAddress(''); setType('apartment'); setNotes(''); setNameError(undefined); }

  function handleSave() {
    if (!name.trim()) { setNameError(tr('validation.enterName')); return; }
    onSave({ id: generateId(), name: name.trim(), address: address.trim() || null, type, status: 'free', notes: notes.trim() || null, createdAt: new Date().toISOString(), updatedAt: new Date().toISOString() });
    reset();
  }

  function handleClose() { reset(); onClose(); }

  return (
    <SheetModal visible={visible} onClose={handleClose} onSave={handleSave} title={tr('properties.newProperty')}>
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
