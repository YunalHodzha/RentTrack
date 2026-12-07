import type { AuthChangeEvent, Session } from '@supabase/supabase-js';

/**
 * Чисти помощници за local-first поведението на входа (виж store/auth.ts).
 *
 * Проблемът: access токенът живее 1 час. При старт без връзка (или при спрял
 * сървър) supabase-js се опитва да го поднови до ~30s и после връща „няма
 * сесия" — приложението показваше екрана за вход, макар данните да са локални
 * и сесията да си стои в паметта. supabase-js трие запазената сесия само при
 * НЕвалиден refresh токен (и тогава излъчва SIGNED_OUT); мрежовите грешки я пазят.
 */

/** Сесията, която supabase-js е записал в AsyncStorage (JSON), или null. */
export function parseStoredSession(raw: string | null): Session | null {
  if (!raw) return null;
  try {
    const s = JSON.parse(raw);
    if (
      s && typeof s === 'object' &&
      typeof s.access_token === 'string' &&
      typeof s.refresh_token === 'string' &&
      typeof s.user?.id === 'string'
    ) {
      return s as Session;
    }
  } catch {
    // повреден запис — третира се като липса на сесия
  }
  return null;
}

/**
 * Дали auth събитие да смени сесията в store-а. Null сесия означава изход само
 * при SIGNED_OUT; иначе (напр. INITIAL_SESSION след неуспешно офлайн подновяване)
 * би изхвърлило потребителя, докато е без връзка.
 */
export function shouldApplyAuthEvent(event: AuthChangeEvent, session: Session | null): boolean {
  return session !== null || event === 'SIGNED_OUT';
}
