/* eslint-disable import/no-named-as-default-member --
   Този модул Е мястото, което конфигурира default i18next инстанса (use/init/
   changeLanguage върху него са смисълът на файла) — named import тук би заблудил. */
// Hermes няма Intl.PluralRules, а i18next JSON v4 плуралите (_one/_other)
// разчитат на него — полифилът трябва да се зареди преди i18next.init.
import 'intl-pluralrules';
import i18n from 'i18next';
import { initReactI18next } from 'react-i18next';
import AsyncStorage from '@react-native-async-storage/async-storage';
import * as Localization from 'expo-localization';
import { resources, type AppLanguage } from './resources';

export { APP_LANGUAGES, LANGUAGE_NAMES, type AppLanguage } from './resources';

/** AsyncStorage ключ за ръчно избрания език (празно = следвай устройството). */
const LANGUAGE_STORAGE_KEY = 'app_language';

function isAppLanguage(value: string | null): value is AppLanguage {
  return value === 'bg' || value === 'en';
}

/** Езикът на устройството: български → 'bg', всичко останало → 'en'. */
function deviceLanguage(): AppLanguage {
  return Localization.getLocales()[0]?.languageCode === 'bg' ? 'bg' : 'en';
}

// СИНХРОНЕН init при import (initAsync: false + bundled ресурси): инстанцията
// е регистрирана в react-i18next и isInitialized е true преди какъвто и да е
// рендер. Иначе root layout-ът (useTranslation) се рендерира докато async
// init-ът още чете AsyncStorage и react-i18next предупреждава:
// "useTranslation: You will need to pass in an i18next instance".
// Стартовият език е този на устройството; запазеният избор (ако има) го
// коригира в initI18n(), която root layout-ът изчаква преди екраните.
void i18n.use(initReactI18next).init({
  lng: deviceLanguage(),
  fallbackLng: 'en',
  resources,
  initAsync: false,
  interpolation: { escapeValue: false }, // RN рендерира текст, не HTML
  returnNull: false,
});

/**
 * Асинхронната част от избора на език: запазеният избор от AsyncStorage има
 * предимство пред езика на устройството. Root layout-ът я изчаква преди
 * рендер на екраните — затова няма мигане на грешен език. Не хвърля: при
 * нечетим AsyncStorage остава езикът на устройството (зададен при import).
 * Безопасна при повторно викане (retry на init веригата) — changeLanguage
 * се пропуска, когато езикът вече е верният.
 */
export async function initI18n(): Promise<void> {
  let language = deviceLanguage();
  try {
    const stored = await AsyncStorage.getItem(LANGUAGE_STORAGE_KEY);
    if (isAppLanguage(stored)) language = stored;
  } catch {
    // Нечетим AsyncStorage → езикът на устройството.
  }
  if (language !== i18n.language) await i18n.changeLanguage(language);
}

/**
 * Сменя езика на приложението (мигновено, useTranslation ре-рендерира всичко)
 * и запазва избора за следващите стартирания. Преплануването на известията е
 * отговорност на извикващия (екрана Настройки) — този модул не импортира
 * services, за да няма цикъл i18n → notifications → domain → i18n.
 */
export async function setAppLanguage(lang: AppLanguage): Promise<void> {
  await i18n.changeLanguage(lang);
  try {
    await AsyncStorage.setItem(LANGUAGE_STORAGE_KEY, lang);
  } catch {
    // Неуспешен запис → изборът важи до рестарт; не блокираме смяната.
  }
}

export default i18n;
