import { useCallback, useEffect, useState } from 'react';
import { View, Text, ScrollView, TouchableOpacity, AppState, Linking } from 'react-native';
import { useFocusEffect } from '@react-navigation/core';
import { useTranslation } from 'react-i18next';
import * as DocumentPicker from 'expo-document-picker';
import { File } from 'expo-file-system';
import {
  Screen, Header, Card, SectionTitle, Field, Input, ChipGroup, Button, SheetModal,
  useTheme, spacing, Divider,
} from '@/components/ui';
import { setAppLanguage, LANGUAGE_NAMES, APP_LANGUAGES, type AppLanguage } from '@/i18n';
import { useSettingsStore } from '@/store/settings';
import { useAuthStore } from '@/store/auth';
import { useSyncStore } from '@/store/sync';
import { toast } from '@/store/toast';
import { confirm } from '@/store/confirm';
import { syncNow, withSyncPaused } from '@/services/sync-runtime';
import { isSupabaseConfigured } from '@/services/supabase';
import {
  schedulePaymentReminders, cancelScheduledReminders, getNotificationPermission,
  requestNotificationPermissions, type NotificationPermission,
} from '@/services/notifications';
import { shareDataExport } from '@/services/export';
import { parseImportFile, applyImport } from '@/services/import';
import { deleteAccount } from '@/services/account';
import { ChangePasswordSheet } from '@/components/change-password-sheet';
import { db } from '@/db/client';
import { currentUserId } from '@/db/owner';
import type { Currency } from '@/lib/domain';

const CURRENCIES = [
  { value: 'EUR' as const, label: 'EUR €' },
  { value: 'BGN' as const, label: 'BGN лв.' },
];

/** Имената на езиците стоят на самия език (не се превеждат). */
const LANGUAGE_OPTIONS = APP_LANGUAGES.map((value) => ({ value, label: LANGUAGE_NAMES[value] }));

export default function SettingsScreen() {
  const t = useTheme();
  const { t: tr, i18n: i18nInstance } = useTranslation();
  const { defaultCurrency, notificationDaysBefore, themeMode, updateDefaultCurrency, updateNotificationDaysBefore, updateThemeMode } = useSettingsStore();
  const { user, signOut } = useAuthStore();
  const { status: syncStatus, lastSyncedAt, error: syncError } = useSyncStore();
  const [localCurrency, setLocalCurrency] = useState<Currency>(defaultCurrency);
  const [localDaysBefore, setLocalDaysBefore] = useState(String(notificationDaysBefore));
  const [deleteAccountVisible, setDeleteAccountVisible] = useState(false);
  const [deletingAccount, setDeletingAccount] = useState(false);
  const [changePasswordVisible, setChangePasswordVisible] = useState(false);
  const [advancedOpen, setAdvancedOpen] = useState(false);

  const [notifPermission, setNotifPermission] = useState<NotificationPermission>('unavailable');
  const refreshNotifPermission = useCallback(() => {
    void getNotificationPermission().then(({ status }) => setNotifPermission(status));
  }, []);

  useFocusEffect(
    useCallback(() => {
      setLocalCurrency(defaultCurrency);
      setLocalDaysBefore(String(notificationDaysBefore));
      refreshNotifPermission();
    }, [defaultCurrency, notificationDaysBefore, refreshNotifPermission])
  );

  // Връщане от системните настройки (AppState → active) обновява статуса.
  useEffect(() => {
    const sub = AppState.addEventListener('change', (s) => { if (s === 'active') refreshNotifPermission(); });
    return () => sub.remove();
  }, [refreshNotifPermission]);

  async function handleEnableNotifications() {
    const { canAskAgain } = await getNotificationPermission();
    if (canAskAgain) {
      if (await requestNotificationPermissions()) await schedulePaymentReminders();
      refreshNotifPermission();
    } else {
      // Android/iOS вече не показват диалога след отказ — само системните настройки.
      await Linking.openSettings();
    }
  }

  // Смяната е мигновена: changeLanguage ре-рендерира всички useTranslation
  // компоненти. Известията са насрочени предварително на стария език, затова
  // се пресъздават веднага на новия.
  async function handleLanguageChange(lang: AppLanguage) {
    if (lang === i18nInstance.language) return;
    await setAppLanguage(lang);
    await schedulePaymentReminders();
  }

  async function handleSaveSettings() {
    const days = parseInt(localDaysBefore, 10);
    if (isNaN(days) || days < 0 || days > 30) {
      toast.error(tr('validation.daysRange'));
      return;
    }

    try {
      await updateDefaultCurrency(localCurrency);
      await updateNotificationDaysBefore(days);
      await schedulePaymentReminders();
      toast.success(tr('settings.saved'));
    } catch {
      toast.error(tr('settings.saveFailed'));
    }
  }

  async function handleExportJSON() {
    try {
      await shareDataExport('json');
    } catch (error) {
      toast.error(tr('settings.exportJSONFailed'));
      console.error(error);
    }
  }

  async function handleExportCSV() {
    try {
      await shareDataExport('csv');
    } catch (error) {
      toast.error(tr('settings.exportCSVFailed'));
      console.error(error);
    }
  }

  async function handleSignOut() {
    if (await confirm({ title: tr('settings.signOut'), message: tr('settings.signOutConfirm'), confirmLabel: tr('settings.signOut'), tone: 'danger' })) {
      await signOut();
      // Напомнянията са за-потребителски — без вписан потребител не бива да
      // гърмят. Следващият вход ги пренасрочва (root layout ефекта по userId).
      await cancelScheduledReminders();
      toast.success(tr('settings.signedOut'));
    }
  }

  async function handleImportJSON() {
    try {
      const result = await DocumentPicker.getDocumentAsync({
        type: ['application/json', 'text/plain', '*/*'],
        copyToCacheDirectory: true,
      });
      if (result.canceled || !result.assets?.[0]) return;

      const asset = result.assets[0];
      const json = await new File(asset.uri).text();

      // Валидация преди каквото и да е писане — невалиден файл = нула промени.
      let file: ReturnType<typeof parseImportFile>;
      try {
        file = parseImportFile(json);
      } catch (err) {
        toast.error(err instanceof Error ? err.message : tr('import.notAnExport'));
        return;
      }

      const uid = currentUserId();
      if (!uid) {
        toast.error(tr('settings.noUser'));
        return;
      }

      const summarize = (c: { properties: number; tenants: number; leases: number; payments: number }) =>
        [
          tr('common.propertiesCount', { count: c.properties }),
          tr('common.tenantsCount', { count: c.tenants }),
          tr('common.leasesCount', { count: c.leases }),
          tr('common.paymentsCount', { count: c.payments }),
        ].join(', ');

      const ok = await confirm({
        title: tr('settings.importConfirmTitle'),
        message: tr('settings.importConfirmMessage', {
          summary: summarize({ properties: file.properties.length, tenants: file.tenants.length, leases: file.leases.length, payments: file.payments.length }),
        }),
        confirmLabel: tr('settings.importConfirmLabel'),
        tone: 'danger',
      });
      if (!ok) return;

      try {
        // Под sync mutex-а, за да не пише фонов sync по средата; после веднага
        // качваме tombstone-ите и новите редове (тихо при offline — следващият
        // тригер ги поема). Екраните се презареждат при фокус (useFocusReload).
        const counts = await withSyncPaused(() => applyImport(db, file, uid));
        void syncNow();
        await schedulePaymentReminders();
        toast.success(tr('settings.importSuccess', { summary: summarize(counts) }));
      } catch (err) {
        toast.error(tr('settings.importFailed'));
        console.error(err);
      }
    } catch (error) {
      toast.error(tr('settings.importOpenFailed'));
      console.error(error);
    }
  }

  // Редът (RPC → локален wipe → signOut) живее в services/account.ts. Модалът
  // се затваря преди toast-а (RN Modal го крие отдолу). При грешка нищо не е
  // изтрито — нито в облака, нито локално.
  async function handleDeleteAccount() {
    setDeletingAccount(true);
    try {
      const { error } = await deleteAccount();
      setDeleteAccountVisible(false);
      if (error) {
        toast.error(tr('settings.deleteFailed'));
        console.error(error);
      } else {
        // Потребителят вече е изхвърлен към екрана за вход от auth gate-а.
        toast.success(tr('settings.accountDeleted'));
      }
    } finally {
      setDeletingAccount(false);
    }
  }

  return (
    <Screen>
      <ScrollView contentContainerStyle={{ padding: spacing.xl, paddingBottom: 48 }} showsVerticalScrollIndicator={false}>
        <Header title={tr('settings.title')} />

        <SectionTitle>{tr('settings.account')}</SectionTitle>
        <Card style={{ marginBottom: spacing.lg }}>
          {user?.email ? (
            <>
              <Text style={{ fontSize: 13, color: t.textSecondary, marginBottom: 2 }}>{tr('settings.signedInAs')}</Text>
              <Text style={{ fontSize: 15, fontWeight: '700', color: t.text, marginBottom: spacing.lg }}>{user.email}</Text>
            </>
          ) : null}
          <Button
            label={tr('settings.changePassword')}
            variant="secondary"
            onPress={() => setChangePasswordVisible(true)}
            fullWidth
            style={{ marginBottom: spacing.md }}
          />
          <Button label={tr('settings.signOut')} variant="danger" onPress={handleSignOut} fullWidth />
        </Card>

        {/* Заглавието „Език / Language" стои двуезично нарочно — секцията трябва
            да е откриваема и когато интерфейсът е на грешния за потребителя език. */}
        <SectionTitle>{tr('settings.language')}</SectionTitle>
        <Card style={{ marginBottom: spacing.lg }}>
          <Text style={{ fontSize: 13, color: t.textSecondary, marginBottom: spacing.md }}>
            {tr('settings.languageHint')}
          </Text>
          <ChipGroup
            options={LANGUAGE_OPTIONS}
            value={(i18nInstance.language?.startsWith('bg') ? 'bg' : 'en') as AppLanguage}
            onChange={(lang) => { void handleLanguageChange(lang); }}
          />
        </Card>

        <SectionTitle>{tr('settings.currency')}</SectionTitle>
        <Card style={{ marginBottom: spacing.lg }}>
          <Text style={{ fontSize: 13, color: t.textSecondary, marginBottom: spacing.md }}>
            {tr('settings.currencyHint')}
          </Text>
          <ChipGroup options={CURRENCIES} value={localCurrency} onChange={setLocalCurrency} />
        </Card>

        <SectionTitle>{tr('settings.theme')}</SectionTitle>
        <Card style={{ marginBottom: spacing.lg }}>
          <Text style={{ fontSize: 13, color: t.textSecondary, marginBottom: spacing.md }}>
            {tr('settings.themeHint')}
          </Text>
          <ChipGroup
            options={[
              { value: 'system' as const, label: tr('settings.themeSystem') },
              { value: 'light' as const, label: tr('settings.themeLight') },
              { value: 'dark' as const, label: tr('settings.themeDark') },
            ]}
            value={themeMode}
            onChange={(m) => updateThemeMode(m)}
          />
        </Card>

        <SectionTitle>{tr('settings.notifications')}</SectionTitle>
        <Card>
          <Field label={tr('settings.daysBeforeLabel')} hint={tr('settings.daysBeforeHint')}>
            <Input
              value={localDaysBefore}
              onChangeText={setLocalDaysBefore}
              placeholder="3"
              keyboardType="number-pad"
            />
          </Field>
          <Divider />
          <Text style={{ fontSize: 13, color: t.textMuted, marginTop: spacing.md }}>
            {tr('settings.daysBeforeExample')}
          </Text>
          {notifPermission === 'denied' || notifPermission === 'undetermined' ? (
            <>
              <Text style={{ fontSize: 13, color: t.danger, marginTop: spacing.md }}>
                {tr('settings.notificationsOff')}
              </Text>
              <Button
                label={tr('settings.enableNotifications')}
                onPress={handleEnableNotifications}
                variant="secondary"
                fullWidth
                style={{ marginTop: spacing.sm }}
              />
            </>
          ) : null}
        </Card>

        <Button
          label={tr('settings.saveSettings')}
          onPress={handleSaveSettings}
          fullWidth
          style={{ marginTop: spacing.xxl }}
        />

        {/* Синхронизация, експорт и възстановяване стоят свити, за да не седят
            наравно с ежедневните настройки. Логиката им не е пипана. */}
        <SectionTitle style={{ marginTop: spacing.xxl }}>{tr('settings.advanced')}</SectionTitle>
        <Card style={{ marginBottom: spacing.lg }}>
          <TouchableOpacity
            onPress={() => setAdvancedOpen((v) => !v)}
            accessibilityRole="button"
            accessibilityLabel={advancedOpen ? tr('settings.hideAdvancedA11y') : tr('settings.showAdvancedA11y')}
            style={{ flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between' }}>
            <Text style={{ fontSize: 14, fontWeight: '700', color: t.text }}>{tr('settings.advancedSettings')}</Text>
            <Text style={{ fontSize: 14, fontWeight: '800', color: t.textMuted }}>{advancedOpen ? '▾' : '▸'}</Text>
          </TouchableOpacity>
          {advancedOpen ? (
            <View style={{ marginTop: spacing.lg }}>
              {/* Синхронизация */}
              <Text style={{ fontSize: 14, fontWeight: '700', color: t.text, marginBottom: spacing.md }}>{tr('settings.sync')}</Text>
              {isSupabaseConfigured ? (
                <>
                  <Text style={{ fontSize: 13, color: t.textSecondary }}>
                    {syncStatus === 'syncing'
                      ? tr('settings.syncing')
                      : syncStatus === 'error'
                        ? tr('settings.syncErrorPrefix', { error: syncError ?? tr('sync.failed') })
                        : lastSyncedAt
                          ? tr('settings.lastSync', { time: new Date(lastSyncedAt).toLocaleString(i18nInstance.language?.startsWith('bg') ? 'bg-BG' : 'en-GB') })
                          : tr('settings.noSyncYet')}
                  </Text>
                  <Button
                    label={syncStatus === 'syncing' ? tr('settings.syncing') : tr('settings.syncNow')}
                    variant="secondary"
                    onPress={() => { syncNow({ notifySuccess: true, notifyError: true }); }}
                    disabled={syncStatus === 'syncing'}
                    fullWidth
                    style={{ marginTop: spacing.md }}
                  />
                </>
              ) : (
                <Text style={{ fontSize: 13, color: t.textSecondary, lineHeight: 19 }}>
                  {tr('settings.syncNotConfigured')}
                </Text>
              )}

              <Divider />

              {/* Експорт на данни */}
              <Text style={{ fontSize: 14, fontWeight: '700', color: t.text, marginBottom: spacing.md }}>{tr('settings.export')}</Text>
              <Text style={{ fontSize: 13, color: t.textMuted, marginBottom: spacing.lg }}>
                {tr('settings.exportHint')}
              </Text>
              <View style={{ gap: spacing.md }}>
                <Button label={tr('settings.exportJSON')} variant="secondary" onPress={handleExportJSON} fullWidth />
                <Button label={tr('settings.exportCSV')} variant="secondary" onPress={handleExportCSV} fullWidth />
              </View>

              <Divider />

              {/* Възстановяване от архив */}
              <Text style={{ fontSize: 14, fontWeight: '700', color: t.text, marginBottom: spacing.md }}>{tr('settings.restore')}</Text>
              <Button label={tr('settings.importJSON')} variant="secondary" onPress={handleImportJSON} fullWidth />
              <Text style={{ fontSize: 12, color: t.textMuted, marginTop: spacing.md, lineHeight: 17 }}>
                {tr('settings.importHint')}
              </Text>
            </View>
          ) : null}
        </Card>

        <SectionTitle>{tr('settings.dangerZone')}</SectionTitle>
        <Card>
          <Text style={{ fontSize: 13, color: t.textMuted, marginBottom: spacing.lg, lineHeight: 19 }}>
            {tr('settings.dangerZoneHint')}
          </Text>
          <Button label={tr('settings.deleteAccount')} variant="danger" onPress={() => setDeleteAccountVisible(true)} fullWidth />
        </Card>

      </ScrollView>

      <ChangePasswordSheet
        visible={changePasswordVisible}
        onClose={() => setChangePasswordVisible(false)}
      />

      <DeleteAccountModal
        visible={deleteAccountVisible}
        busy={deletingAccount}
        onClose={() => setDeleteAccountVisible(false)}
        onConfirm={handleDeleteAccount}
      />
    </Screen>
  );
}

/**
 * Потвърждение за изтриване на акаунт. По-тежко от confirm() диалога нарочно:
 * финалният бутон се отключва само след изписано ИЗТРИЙ — стандартната защита
 * за необратими действия на ниво акаунт.
 */
function DeleteAccountModal({ visible, busy, onClose, onConfirm }: {
  visible: boolean;
  busy: boolean;
  onClose: () => void;
  onConfirm: () => void;
}) {
  const t = useTheme();
  const { t: tr } = useTranslation();
  const [confirmText, setConfirmText] = useState('');
  // Контролната дума е локализирана (ИЗТРИЙ / DELETE) — сверява се с превода.
  const confirmWord = tr('settings.deleteConfirmWord');
  const armed = confirmText.trim().toUpperCase() === confirmWord;

  // Нулираме полето при всяко затваряне, за да не остане модалът „зареден"
  // при повторно отваряне.
  useEffect(() => { if (!visible) setConfirmText(''); }, [visible]);

  return (
    <SheetModal visible={visible} onClose={onClose} title={tr('settings.deleteAccount')}>
      <Text style={{ fontSize: 14, color: t.text, lineHeight: 21, marginBottom: spacing.lg }}>
        {tr('settings.deleteAccountText')}
      </Text>
      <Field label={tr('settings.typeToConfirm', { word: confirmWord })}>
        <Input
          value={confirmText}
          onChangeText={setConfirmText}
          placeholder={confirmWord}
          autoCapitalize="characters"
          autoCorrect={false}
        />
      </Field>
      <Button
        label={busy ? tr('settings.deleting') : tr('settings.deleteForever')}
        variant="danger"
        onPress={onConfirm}
        disabled={!armed || busy}
        fullWidth
      />
    </SheetModal>
  );
}
