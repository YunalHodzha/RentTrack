import type { Session } from '@supabase/supabase-js';
import { parseStoredSession, shouldApplyAuthEvent } from '@/lib/auth-session';

const session = {
  access_token: 'a', refresh_token: 'r', expires_at: 1, user: { id: 'u1' },
} as unknown as Session;

describe('parseStoredSession', () => {
  it('чете запазената от supabase-js сесия (вкл. изтекла)', () => {
    expect(parseStoredSession(JSON.stringify(session))?.user.id).toBe('u1');
  });

  it('null при липса, повреден JSON или непълен обект', () => {
    expect(parseStoredSession(null)).toBeNull();
    expect(parseStoredSession('{не е json')).toBeNull();
    expect(parseStoredSession(JSON.stringify({ access_token: 'a' }))).toBeNull();
  });
});

describe('shouldApplyAuthEvent', () => {
  it('null сесия без SIGNED_OUT не изхвърля потребителя (офлайн старт)', () => {
    expect(shouldApplyAuthEvent('INITIAL_SESSION', null)).toBe(false);
    expect(shouldApplyAuthEvent('TOKEN_REFRESHED', null)).toBe(false);
  });

  it('SIGNED_OUT и всяка реална сесия се прилагат', () => {
    expect(shouldApplyAuthEvent('SIGNED_OUT', null)).toBe(true);
    expect(shouldApplyAuthEvent('TOKEN_REFRESHED', session)).toBe(true);
    expect(shouldApplyAuthEvent('SIGNED_IN', session)).toBe(true);
  });
});
