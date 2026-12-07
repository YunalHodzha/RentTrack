import { useEffect, useState } from 'react';
import { View, Text, KeyboardAvoidingView, Platform, ScrollView, Keyboard, TouchableOpacity } from 'react-native';
import { useSafeAreaInsets } from 'react-native-safe-area-context';
import { useTranslation } from 'react-i18next';
import { Screen, Card, Field, Input, PasswordInput, Button, useTheme, spacing, radius } from '@/components/ui';
import { setAppLanguage, type AppLanguage } from '@/i18n';
import { BrandLogo } from '@/components/brand-logo';
import { useAuthStore } from '@/store/auth';
import { toast } from '@/store/toast';
import { isSupabaseConfigured } from '@/services/supabase';

type Mode = 'signin' | 'signup' | 'reset' | 'confirm';

/** Секунди cooldown на „Изпрати отново", за да не се спами Supabase. */
const RESEND_COOLDOWN_SECONDS = 60;

/**
 * Дискретен превключвател на езика в горния десен ъгъл (флаг на текущия език +
 * код BG/EN). Стои като sibling на KeyboardAvoidingView, абсолютно позициониран
 * върху safe-area отстъпа — не скролира и остава достъпен при отворена
 * клавиатура. Пише избора през setAppLanguage (същия механизъм като Настройки);
 * известията не се преплануират тук — на този екран няма вписан потребител, а
 * входът така или иначе ги насрочва наново.
 */
function LanguageToggle() {
  const t = useTheme();
  const insets = useSafeAreaInsets();
  const { t: tr, i18n } = useTranslation();
  const current: AppLanguage = i18n.language?.startsWith('bg') ? 'bg' : 'en';
  const next: AppLanguage = current === 'bg' ? 'en' : 'bg';
  return (
    <TouchableOpacity
      activeOpacity={0.7}
      onPress={() => { void setAppLanguage(next); }}
      hitSlop={8}
      accessibilityRole="button"
      accessibilityLabel={tr('auth.switchLanguage')}
      style={{
        position: 'absolute',
        top: insets.top + spacing.sm,
        right: spacing.lg,
        zIndex: 10,
        flexDirection: 'row',
        alignItems: 'center',
        gap: 6,
        paddingHorizontal: 12,
        paddingVertical: 7,
        borderRadius: radius.full,
        // 'E6' = ~90% непрозрачност върху hex цвета от темата (както t.warning + '55').
        backgroundColor: t.card + 'E6',
        borderWidth: 1,
        borderColor: t.border,
      }}>
      <Text style={{ fontSize: 15 }}>{current === 'bg' ? '🇧🇬' : '🇬🇧'}</Text>
      <Text style={{ fontSize: 11, fontWeight: '800', color: t.textSecondary, letterSpacing: 0.5 }}>
        {current === 'bg' ? 'BG' : 'EN'}
      </Text>
    </TouchableOpacity>
  );
}

/**
 * Full-screen auth gate. The app is locked behind sign-in (Phase 4B decision),
 * so this is rendered by the root layout whenever there is no active session.
 */
export function AuthScreen() {
  const t = useTheme();
  const { t: tr } = useTranslation();
  const insets = useSafeAreaInsets();
  const { signIn, signUp, requestPasswordReset, resendConfirmationEmail } = useAuthStore();

  const [mode, setMode] = useState<Mode>('signin');
  const [email, setEmail] = useState('');
  const [password, setPassword] = useState('');
  const [submitting, setSubmitting] = useState(false);
  // Имейлът, чакащ потвърждение (режим 'confirm') — може да е различен от полето.
  const [pendingEmail, setPendingEmail] = useState('');
  const [resendIn, setResendIn] = useState(0);
  // При отворена клавиатура подравняваме формата отгоре (вместо центрирана), за да
  // не остане полето за парола под клавиатурата на Android.
  const [keyboardOpen, setKeyboardOpen] = useState(false);

  const isSignup = mode === 'signup';
  const isReset = mode === 'reset';
  const isConfirm = mode === 'confirm';

  useEffect(() => {
    const show = Keyboard.addListener('keyboardDidShow', () => setKeyboardOpen(true));
    const hide = Keyboard.addListener('keyboardDidHide', () => setKeyboardOpen(false));
    return () => { show.remove(); hide.remove(); };
  }, []);

  // Отброяване на cooldown-а на „Изпрати отново" (тик по секунда).
  useEffect(() => {
    if (resendIn <= 0) return;
    const id = setTimeout(() => setResendIn((s) => s - 1), 1000);
    return () => clearTimeout(id);
  }, [resendIn]);

  /** Превключва към екрана „Проверете имейла си" за дадения имейл. */
  function showConfirmScreen(emailAddress: string, justSent: boolean) {
    setPendingEmail(emailAddress);
    setMode('confirm');
    // Ако имейл току-що е изпратен (регистрация), cooldown-ът тръгва веднага.
    if (justSent) setResendIn(RESEND_COOLDOWN_SECONDS);
  }

  async function handleResend() {
    setSubmitting(true);
    try {
      const { error } = await resendConfirmationEmail(pendingEmail);
      if (error) {
        toast.error(tr('auth.resendFailed'));
      } else {
        toast.info(tr('auth.resendSuccess'));
        setResendIn(RESEND_COOLDOWN_SECONDS);
      }
    } finally {
      setSubmitting(false);
    }
  }

  async function handleSubmit() {
    if (!isSupabaseConfigured) {
      toast.error(tr('auth.supabaseNotConfigured'));
      return;
    }
    const trimmedEmail = email.trim();
    if (!/^\S+@\S+\.\S+$/.test(trimmedEmail)) {
      toast.error(tr('validation.invalidEmail'));
      return;
    }

    if (isReset) {
      setSubmitting(true);
      try {
        const { error, network } = await requestPasswordReset(trimmedEmail);
        if (network) {
          toast.error(tr('auth.serverUnreachable'));
        } else if (error) {
          // Грешка тук е транспортна/rate limit — Supabase не издава дали имейлът
          // съществува, и ние също не бива (затова неутралното съобщение долу).
          toast.error(tr('auth.resetRequestFailed'));
        } else {
          toast.info(tr('auth.resetRequestSent'));
          setMode('signin');
        }
      } finally {
        setSubmitting(false);
      }
      return;
    }

    if (password.length < 6) {
      toast.error(tr('validation.passwordMin'));
      return;
    }

    setSubmitting(true);
    try {
      if (isSignup) {
        const { error, awaitingConfirmation, network } = await signUp(trimmedEmail, password);
        if (network) {
          toast.error(tr('auth.serverUnreachable'));
        } else if (error) {
          toast.error(tr('auth.signupFailed'));
        } else if (awaitingConfirmation) {
          // Confirm email е включен: акаунтът чака потвърждение през линка в имейла.
          showConfirmScreen(trimmedEmail, true);
        }
        // Иначе сесията е активна и auth слушателят сменя този екран с приложението.
        return;
      }

      const { error, emailNotConfirmed, network } = await signIn(trimmedEmail, password);
      if (network) {
        toast.error(tr('auth.serverUnreachable'));
      } else if (emailNotConfirmed) {
        toast.error(tr('auth.emailNotConfirmed'));
        showConfirmScreen(trimmedEmail, false);
      } else if (error) {
        toast.error(tr('auth.signinFailed'));
      } else {
        // На успешен вход auth слушателят сменя този екран с приложението.
        toast.success(tr('auth.signinSuccess'));
      }
    } finally {
      setSubmitting(false);
    }
  }

  return (
    <Screen>
      <KeyboardAvoidingView behavior={Platform.OS === 'ios' ? 'padding' : 'height'} style={{ flex: 1 }}>
        <ScrollView
          contentContainerStyle={{ flexGrow: 1, justifyContent: keyboardOpen ? 'flex-start' : 'center', padding: spacing.xl, paddingTop: insets.top + spacing.xxl }}
          keyboardShouldPersistTaps="handled"
          showsVerticalScrollIndicator={false}>

          <View style={{ alignItems: 'center', marginBottom: spacing.xxl }}>
            <BrandLogo size={68} color={t.isDark ? t.mint : t.emerald} />
            <Text style={{ fontSize: 26, fontWeight: '800', color: t.text, marginTop: spacing.sm }}>{tr('auth.appName')}</Text>
            <Text style={{ fontSize: 14, color: t.textSecondary, marginTop: 4 }}>
              {isConfirm ? tr('auth.confirmSubtitle') : isReset ? tr('auth.resetSubtitle') : isSignup ? tr('auth.signupSubtitle') : tr('auth.signinSubtitle')}
            </Text>
          </View>

          {isConfirm ? (
            <Card>
              <Text style={{ fontSize: 34, textAlign: 'center', marginBottom: spacing.md }}>📬</Text>
              <Text style={{ fontSize: 14, color: t.textSecondary, marginBottom: spacing.lg, lineHeight: 20, textAlign: 'center' }}>
                {tr('auth.confirmSentPrefix')}{' '}
                <Text style={{ fontWeight: '800', color: t.text }}>{pendingEmail}</Text>.
                {' '}{tr('auth.confirmSentSuffix')}
              </Text>
              <Button
                label={
                  submitting
                    ? tr('common.pleaseWait')
                    : resendIn > 0
                      ? tr('auth.resendCooldown', { seconds: resendIn })
                      : tr('auth.resend')
                }
                onPress={handleResend}
                disabled={submitting || resendIn > 0}
                fullWidth
              />
            </Card>
          ) : (
            <Card>
              <Field label={tr('auth.emailLabel')}>
                <Input
                  value={email}
                  onChangeText={setEmail}
                  placeholder="you@example.com"
                  keyboardType="email-address"
                  autoCapitalize="none"
                  autoComplete="email"
                  textContentType="emailAddress"
                />
              </Field>
              {isReset ? (
                <Text style={{ fontSize: 13, color: t.textMuted, marginBottom: spacing.lg, lineHeight: 18 }}>
                  {tr('auth.resetInfo')}
                </Text>
              ) : (
                <Field label={tr('auth.passwordLabel')} hint={isSignup ? tr('auth.passwordHint') : undefined}>
                  <PasswordInput
                    value={password}
                    onChangeText={setPassword}
                    placeholder="••••••••"
                    autoCapitalize="none"
                    textContentType={isSignup ? 'newPassword' : 'password'}
                  />
                </Field>
              )}

              {mode === 'signin' ? (
                <Text
                  onPress={() => setMode('reset')}
                  style={{ fontSize: 13, fontWeight: '700', color: t.primary, textAlign: 'right', marginBottom: spacing.lg }}>
                  {tr('auth.forgotPassword')}
                </Text>
              ) : null}

              <Button
                label={submitting ? tr('common.pleaseWait') : isReset ? tr('auth.sendLink') : isSignup ? tr('auth.signup') : tr('auth.signin')}
                onPress={handleSubmit}
                disabled={submitting}
                fullWidth
              />
            </Card>
          )}

          <View style={{ flexDirection: 'row', justifyContent: 'center', marginTop: spacing.xl }}>
            {isConfirm || isReset ? (
              <Text
                onPress={() => setMode('signin')}
                style={{ fontSize: 14, fontWeight: '800', color: t.primary }}>
                {tr('auth.backToSignin')}
              </Text>
            ) : (
              <>
                <Text style={{ fontSize: 14, color: t.textSecondary }}>
                  {isSignup ? tr('auth.haveAccount') : tr('auth.noAccount')}
                </Text>
                <Text
                  onPress={() => setMode(isSignup ? 'signin' : 'signup')}
                  style={{ fontSize: 14, fontWeight: '800', color: t.primary }}>
                  {isSignup ? tr('auth.signin') : tr('auth.signup')}
                </Text>
              </>
            )}
          </View>

          {!isSupabaseConfigured ? (
            <Text style={{ fontSize: 12, color: t.textMuted, textAlign: 'center', marginTop: spacing.xxl }}>
              {tr('auth.supabaseWarning')}
            </Text>
          ) : null}
        </ScrollView>
      </KeyboardAvoidingView>
      {/* След KeyboardAvoidingView в дървото → рисува се над съдържанието;
          присъства във всички режими (вход/регистрация/забравена парола/потвърждение). */}
      <LanguageToggle />
    </Screen>
  );
}
