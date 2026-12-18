# Work on Khatabook in Codex Cloud

Use Node.js 22 or newer. From the repository root, install locked dependencies and build the UI:

```sh
npm ci
npm run build
```

These checks use synthetic fixtures. They need neither MongoDB nor a live Telegram bot, AI provider or Geniffy account:

```sh
node --test tests/dashboardTotals.test.mjs tests/telegramConversation.test.mjs tests/telegramRepeatMemory.test.mjs tests/telegramShopReplies.test.mjs tests/telegramReminders.test.mjs tests/telegramViteProxy.test.mjs tests/customerShoppingMemory.test.mjs
```

For the full test suite, start a disposable MongoDB instance reachable on localhost:27017 and run `node --test`. The integration suites create and drop test databases. Never point their connection variables at a real shop database. Do not start live Telegram polling in this environment.

No local .env files, credentials, customer records or database exports are needed for cloud development. Keep the live shop and Telegram token out of the reusable environment. Use synthetic data and a dedicated test bot only if a later task explicitly needs a live integration.
