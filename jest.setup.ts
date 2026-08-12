import i18n from 'i18next';
import { resources } from './src/i18n/resources';

// Тестовете покриват доменната логика с очаквани БЪЛГАРСКИ низове (formatPeriod,
// import грешки и т.н.), затова i18next се инициализира синхронно с 'bg' преди
// всеки тестов файл (initAsync: false = синхронен init при bundled ресурси).
// RN инициализацията (src/i18n/index.ts, AsyncStorage + expo-localization)
// нарочно не се ползва тук — node среда без RN модули.
void i18n.init({
  lng: 'bg',
  fallbackLng: 'en',
  resources,
  interpolation: { escapeValue: false },
  initAsync: false,
});
