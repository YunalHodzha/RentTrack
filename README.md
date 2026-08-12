# Имотник

Мобилно приложение за малки наемодатели — имоти, наематели, договори и плащания на едно място, с ясна картина какво е събрано, дължимо и просрочено. Български и английски интерфейс, EUR/BGN за преходния период.

**Стек:** Expo SDK 54 + TypeScript, Expo Router, NativeWind, expo-sqlite + Drizzle ORM (local-first), Zustand, Supabase (auth + sync), Sentry, i18next.

## Разработка

```bash
npm install
npx expo start --dev-client
```

Нужен е development build (известията, date picker-ът и SQLite не работят пълноценно в Expo Go). Тестове: `npm test`

## Билд и публикуване

```bash
npx eas-cli build --platform android --profile production
npx eas-cli submit --platform android --latest
```

Submit-ът изисква `google-play-service-account.json` (Google Service Account ключ) локално в корена на проекта — файлът е таен и **не е в repo-то** (в `.gitignore` и `.easignore`).

## Документация

- [STATUS.md](STATUS.md) — детайлен статус, публикувани версии, release инфраструктура
- [ROADMAP.md](ROADMAP.md) — план по фази

## Лиценз

[MIT](LICENSE)
