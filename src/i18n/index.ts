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

// Плъгинът се закача при import (преди първия useTranslation в root layout-а,
// който се рендерира докато initI18n още чете AsyncStorage) — иначе
// react-i18next предупреждава за липсващ инстанс. Дотогава екранът е Loading
// (без текст), така че незаредените преводи не се виждат.
i18n.use(initReactI18next);

function isAppLanguage(value: string | null): value is AppLanguage {
  return value === 'bg' || value === 'en';
}

/** Езикът на устройството: български → 'bg', всичко останало → 'en'. */
function deviceLanguage(): AppLanguage {
  return Localization.getLocales()[0]?.languageCode === 'bg' ? 'bg' : 'en';
}

/**
 * Инициализира i18next ПРЕДИ първия рендер на екраните (вика се от root
 * layout-а и се изчаква): 1) запазен избор от AsyncStorage, 2) иначе езикът
 * на устройството. Не хвърля — при проблем с AsyncStorage пада към устройството,
 * така че приложението винаги стартира.
 */
export async function initI18n(): Promise<void> {
  if (i18n.isInitialized) return;
  let language = deviceLanguage();
  try {
    const stored = await AsyncStorage.getItem(LANGUAGE_STORAGE_KEY);
    if (isAppLanguage(stored)) language = stored;
  } catch {
    // Нечетим AsyncStorage → езикът на устройството.
  }
  await i18n.init({
    lng: language,
    fallbackLng: 'en',
    resources,
    interpolation: { escapeValue: false }, // RN рендерира текст, не HTML
    returnNull: false,
  });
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
