import { AppState } from 'react-native';
import NetInfo from '@react-native-community/netinfo';
import AsyncStorage from '@react-native-async-storage/async-storage';
import { t } from 'i18next';
import { db } from '@/db/client';
import { syncCursorKey } from '@/db/wipe';
import { useAuthStore } from '@/store/auth';
import { useSyncStore } from '@/store/sync';
import { toast } from '@/store/toast';
import { isSupabaseConfigured, requireSupabase } from '@/services/supabase';
import { isNetworkError, reportSyncError } from '@/services/sentry';
import { schedulePaymentReminders } from '@/services/notifications';
import { fetchAllPages, runSync, type CursorStore, type SyncRemote, type TableName } from '@/services/sync';

const SYNC_INTERVAL_MS = 60_000;

// Set once the first sync has claimed any pre-auth (null-userId) rows. Guards
// claimLocalRows to run at most once per install, so a second account signing in
// on the same device can't vacuum up leftover unowned rows.
const PREAUTH_MIGRATED_KEY = 'renttrack_preauth_migrated';

/** Real transport: upsert/select against Supabase (RLS scopes rows to the user). */
const supabaseRemote: SyncRemote = {
  async push(table: TableName, rows) {
    const { error } = await requireSupabase().from(table).upsert(rows, { onConflict: 'id' });
    if (error) throw new Error(error.message);
  },
  async pull(table: TableName, since) {
    // Supabase връща най-много 1000 реда на заявка — без подредба и страници нов
    // телефон получаваше 1000 произволни реда, а курсорът прескачаше останалите.
    return fetchAllPages(async (from, to) => {
      const { data, error } = await requireSupabase()
        .from(table)
        .select('*')
        .gt('updated_at', since)
        .order('updated_at')
        .order('id')
        .range(from, to);
      if (error) throw new Error(error.message);
      return data ?? [];
    });
  },
};

/** Cursor is namespaced per user so switching accounts on one device can't skip data. */
function cursorFor(userId: string): CursorStore {
  const key = syncCursorKey(userId);
  return {
    get: async () => (await AsyncStorage.getItem(key)) ?? '',
    set: (value) => AsyncStorage.setItem(key, value),
  };
}

let inFlight = false;

/**
 * Изпълнява критична операция (изтриване на акаунт) под sync mutex-а: изчаква
 * текущия run да приключи и държи `inFlight` вдигнат, така че фоновите тригери
 * (интервал/foreground/reconnect) да no-op-ват, докато `fn` тече. Иначе фонов
 * sync може да тръгне по средата на изтриването и да пише в изпразнената база.
 */
export async function withSyncPaused<T>(fn: () => Promise<T>): Promise<T> {
  while (inFlight) await new Promise((resolve) => setTimeout(resolve, 100));
  inFlight = true;
  try {
    return await fn();
  } finally {
    inFlight = false;
  }
}

/**
 * Run a sync if possible. Safe to call from any trigger: it no-ops when
 * unconfigured, signed out, or already running, and swallows transport errors
 * (offline) so the next trigger simply retries.
 *
 * `notifySuccess`/`notifyError` управляват видимата обратна връзка (toast):
 *  - ръчният sync в Настройки известява и за двете;
 *  - sync-ът при старт известява само за грешка (за да не показва „синхронизирано"
 *    на всяко отваряне);
 *  - фоновите тригери (интервал/foreground/reconnect) мълчат, иначе offline би
 *    означавало toast на всеки 60 секунди.
 */
export async function syncNow(options: { notifySuccess?: boolean; notifyError?: boolean } = {}): Promise<void> {
  if (!isSupabaseConfigured || inFlight) return;
  const userId = useAuthStore.getState().user?.id;
  if (!userId) return;

  inFlight = true;
  try {
    // Без валиден токен (офлайн старт с изтекла сесия — виж store/auth.ts)
    // заявките биха тръгнали с anon ключа и гърмят с permission denied. Тихо
    // пропускаме; следващият тригер (reconnect/интервал) опитва пак.
    const { data } = await requireSupabase().auth.getSession();
    if (!data.session) {
      if (options.notifyError) toast.error(t('sync.offline'));
      return;
    }
    useSyncStore.getState().markSyncing();
    const alreadyMigrated = (await AsyncStorage.getItem(PREAUTH_MIGRATED_KEY)) === '1';
    const result = await runSync(db, supabaseRemote, cursorFor(userId), userId, { claimPreauth: !alreadyMigrated });
    // Плащане, записано на друго устройство, трябва да спре напомнянията и тук —
    // иначе известията остават насрочени по старите данни до следващо отваряне.
    if (result.pulled > 0) void schedulePaymentReminders();
    // Only after a successful run (so an offline failure retries the claim).
    if (!alreadyMigrated) await AsyncStorage.setItem(PREAUTH_MIGRATED_KEY, '1');
    useSyncStore.getState().markSynced();
    if (options.notifySuccess) toast.success(t('sync.synced'));
  } catch (e) {
    useSyncStore.getState().markError(e instanceof Error ? e.message : t('sync.failed'));
    // Тихите фонови провали отиват в Sentry, но: мрежовите грешки изобщо не
    // (очаквани при offline), а останалите — дедуплицирани веднъж на сесия
    // (интервалът е 60s; без това едно устройство праща стотици еднакви събития).
    reportSyncError(e);
    if (options.notifyError) {
      // „Няма връзка" само за мрежови провали; иначе (напр. отказ от сървъра)
      // съобщението би заблудило, че стига да се свържеш.
      toast.error(isNetworkError(e) ? t('sync.offline') : t('sync.failed'));
    }
  } finally {
    inFlight = false;
  }
}

/**
 * Wire the sync triggers: an immediate run, a periodic interval, app-foreground,
 * and network reconnect. Returns a cleanup function; call it when the session
 * ends so timers and listeners are torn down.
 */
export function setupSyncTriggers(): () => void {
  // Стартовият sync известява при провал (offline на старта), но не и при успех.
  void syncNow({ notifyError: true });

  const interval = setInterval(() => { void syncNow(); }, SYNC_INTERVAL_MS);

  const appStateSub = AppState.addEventListener('change', (state) => {
    if (state === 'active') void syncNow();
  });

  // Flush on reconnect: only on the offline→online transition, not every event.
  let wasConnected = true;
  const unsubscribeNet = NetInfo.addEventListener((state) => {
    const connected = Boolean(state.isConnected);
    if (connected && !wasConnected) void syncNow();
    wasConnected = connected;
  });

  return () => {
    clearInterval(interval);
    appStateSub.remove();
    unsubscribeNet();
  };
}
