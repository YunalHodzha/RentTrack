import bg from './locales/bg.json';
import en from './locales/en.json';

/**
 * Преводните ресурси, отделени от RN инициализацията (index.ts дърпа
 * AsyncStorage/expo-localization) — така jest setup-ът и тестовете могат да
 * инициализират i18next без React Native зависимости.
 */
export const resources = {
  bg: { translation: bg },
  en: { translation: en },
} as const;

export type AppLanguage = keyof typeof resources;

export const APP_LANGUAGES: AppLanguage[] = ['bg', 'en'];

/** Имената на езиците се показват на самия език (не се превеждат). */
export const LANGUAGE_NAMES: Record<AppLanguage, string> = {
  bg: 'Български',
  en: 'English',
};
