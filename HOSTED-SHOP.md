# Private shop rollout

This is a distinct mode from the public sample workspace. Do not enable both modes, reuse the sample database, or import sample financial entries as real records.

- Start a dedicated Railway service from a reviewed production branch. Mount a persistent volume at `/data/khatabook`; the container checks the mount exists and refuses to start in private-shop mode without it. MongoDB listens only on loopback.
- Set `KHATABOOK_PRODUCTION_MODE=1`, the exact HTTPS `APP_ORIGIN`, `DASHBOARD_USERNAME`, a unique `DASHBOARD_PASSWORD` of 24 or more characters, and a separate `PRODUCT_DEMAND_HMAC_SECRET` of at least 32 random characters. Do not set `PUBLIC_DEMO_MODE=1`.
- Use port 8080 with HTTP readiness path `/api/health`. Verify unauthenticated reads and writes of every shop API get 401 and that cross-origin writes are blocked. Verify a valid login, an editable shop profile, and that the persistent database initializes with no invented stock.
- Fill the actual shop catalog while signed in. Optional stock notifications require a verified private `SHOPKEEPER_TELEGRAM_CHAT_ID` and bot credentials. Telegram identity is shown only in shopkeeper views.
- To enable Telegram, add `TELEGRAM_WEBHOOK_ENABLED=1`, `TELEGRAM_BOT_TOKEN`, and a separate `TELEGRAM_WEBHOOK_SECRET`. Validate the hosted webhook before registering it. A Telegram bot can point at only one webhook; a separate bot can keep the existing Telegram bot connected. Never paste tokens, passwords, or raw customer chat in chat rooms or source control.
- Verify private customer chat, quote/confirmation using known inventory, receipt method, stock demand grouping, and the sale in the authenticated dashboard. Verify data survives a planned restart and define/export backups for actual shop use.
- Local catalog parsing is used intentionally. Unsupported wording should ask for clarification rather than inventing items, prices, stock or payments. Chat context is bounded and not sent to external memory or AI in hosting.
