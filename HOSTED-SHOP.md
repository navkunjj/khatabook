# Private shop rollout

This is a distinct mode from the public sample workspace. Do not enable both modes, reuse the sample database, or import sample financial entries as real records.

- Run the app as a Node.js service on Railway. Set `MONGODB_URI` to an Atlas connection string containing the database name; no local MongoDB service or volume is needed.
- Set `KHATABOOK_PRODUCTION_MODE=1`, the exact HTTPS `APP_ORIGIN`, `DASHBOARD_USERNAME`, a unique `DASHBOARD_PASSWORD` of 24 or more characters, and a separate `PRODUCT_DEMAND_HMAC_SECRET` of at least 32 random characters. Do not set `PUBLIC_DEMO_MODE=1`.
- Use port 8080 with HTTP readiness path `/api/health`. Verify unauthenticated reads and writes of every shop API get 401 and that cross-origin writes are blocked. Verify a valid login, an editable shop profile, and that the persistent database initializes with no invented stock.
- Fill the actual shop catalog while signed in. Optional stock notifications require a verified private `SHOPKEEPER_TELEGRAM_CHAT_ID` and bot credentials. Telegram identity is shown only in shopkeeper views.
- To enable Telegram, add `TELEGRAM_WEBHOOK_ENABLED=1`, `TELEGRAM_BOT_TOKEN`, and a separate `TELEGRAM_WEBHOOK_SECRET`. Validate the hosted webhook before registering it. A Telegram bot can point at only one webhook; a separate bot can keep the existing Telegram bot connected. Never paste tokens, passwords, or raw customer chat in chat rooms or source control.
- Verify private customer chat, quote/confirmation using known inventory, receipt method, stock demand grouping, and the sale in the authenticated dashboard. Verify data survives a planned restart and define/export backups for actual shop use.
- Local catalog parsing is used intentionally. Unsupported wording should ask for clarification rather than inventing items, prices, stock or payments. Chat context is bounded and not sent to external memory or AI in hosting.

## Separate shopkeeper Telegram bot

The owner bot is an opt-in private-shop feature. It never runs in the public sample environment. It uses the same customer records as the website, can read customer/shop status, and can post a payment or udhaar entry only after the owner taps its separate **Confirm** button. The open dashboard refreshes about every 10 seconds. The customer order bot is unchanged.

1. Create a **different** bot via BotFather and start a one-to-one chat with it from the shopkeeper's Telegram account.
2. Set `OWNER_TELEGRAM_ENABLED=1`, `OWNER_TELEGRAM_BOT_TOKEN`, `OWNER_TELEGRAM_USER_ID` (the one shopkeeper's numeric Telegram ID), and `OWNER_TELEGRAM_WEBHOOK_SECRET` (a new random URL-safe secret of at least 32 characters). Never reuse the customer bot token or webhook secret. Keep both secrets in the server's private environment, not in Git or chat.
3. Use Telegram's [setWebhook](https://core.telegram.org/bots/api#setwebhook) for the **owner bot only**. Set the URL to the private shop's HTTPS origin plus `/api/telegram/owner/webhook`, `allowed_updates` to `["message","callback_query"]`, and `secret_token` to the matching owner webhook secret. Verify the destination with `getWebhookInfo` before using the bot.
4. To enable Gemini chat replies, set `ORDER_PARSER_PROVIDER=gemini`, `ORDER_PARSER_API_KEY`, and optionally `ORDER_PARSER_MODEL` in the private server environment. The owner bot uses Gemini for normal conversation and routes live shop questions to verified database reads. Do not place keys in the frontend.
5. Optional Geniffy owner memory may save only explicit reply preferences such as `/remember language hinglish`. It does not save raw chats, customer names, balances, payments, Telegram IDs, or other account data.

Try `Rohan Kumar ka 200 rs udhar add kr do`, `Rohan Kumar se 200 rs cash mila`, or `Rohan Kumar ka balance batao`. Writes need a unique exact customer name and a tap on **Confirm** within five minutes. Retries cannot post the same entry twice. This version does not edit or delete past entries, create new customers, or accept arbitrary database instructions.
