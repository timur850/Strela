// ⚙️ Настройки ЭТОЙ копии STRELA CASE. Остальные файлы во всех копиях одинаковые.
export const CONFIG = {
  NAME: "STRELA CASE",                      // название в боте и мини-аппе
  OWNERS: ["PODONOK_UC_1", "Sdelka_ton", "StrelaCase_bot_support"],   // владельцы админки (username без @)
  SUPPORT: "@StrelaCase_bot_support",                 // контакт поддержки
  GIFT_ACC: "StrelaCase_bot_support",                   // аккаунт, куда игроки отправляют подарки (без @)
  CHAT: "StrelaCase_Chat",                    // чат игроков (username без @): +15 ★ за каждые 200 сообщений; пусто = выключено
  // 🎬 ДЕМО-режим (для роликов): false в обычной копии. true — старт 1000 ★, все игры выигрышные, пополнение/вывод отключены, везде плашка «ДЕМО»
  DEMO: false,
  DEMO_START: 1000,                         // стартовый баланс в демо
  DEMO_URL: "",                             // в ОБЫЧНОЙ копии: ссылка на демо-бота (https://t.me/...) — появится кнопка в профиле; пусто = кнопки нет
  BOT_TOKEN: "",                            // пусто = берётся секрет BOT_TOKEN из Cloudflare
  // бесплатный кейс (раз в 24 ч): сначала поделиться ссылкой в N чатов и подписаться на канал. Меняется в админке
  FREE_GATE: { on: false, shares: 3, channel: "", hours: 24 },
  TON_WALLET: "UQADdjILhx54YNuA4b954DJfRPLwqxhASul3yqDO_-I-XNW1",                           // кошелёк для пополнений TON (админка → 💎 Оплата важнее)
  // STRELA STARS: пополнение казино картой UA / РФ через бот продажи звёзд (пусто — способ «Карта» скрыт)
  STARS_URL: "https://strela-stars.timalukyang.workers.dev",
  DEFAULT_ORIGIN: "https://strela.timalukyang.workers.dev", // адрес воркера (можно оставить пустым)
};
