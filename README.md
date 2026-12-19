# Khatabook — Digital Khata for Neighbourhood Retail

Khatabook helps kirana and neighbourhood shopkeepers manage customer accounts, payments, inventory and orders in one place. Customers can interact with a Telegram ordering bot, while the shopkeeper can use the website or a separate Telegram owner assistant to check shop information and prepare account updates.

**Live website: [khatabook.up.railway.app](https://khatabook.up.railway.app/)**

## Features

- **Digital khata:** Add customers, maintain opening balances, record udhaar (credit) and jama (payments), search customers and review their transaction history.
- **Shop overview:** See today's received payments, open orders, outstanding balances and stock alerts. The income calendar groups received payments by day.
- **Payments:** Review completed orders alongside their payment and outstanding amounts. Order completion and payment updates use the ledger workflow.
- **Inventory:** Manage product prices and stock, see availability, and track products sold today. Stock reservations are accounted for when orders are processed.
- **Telegram orders:** Customers can ask about products, send an order or a list, review a quotation and confirm or cancel it. The shopkeeper can review and process requests on the website.
- **Demand and alerts:** Track requests for missing or unavailable products and show a website notification for new orders.
- **AI assistants:** The website assistant and separate owner Telegram bot can answer supported shop questions and help prepare account entries. The customer bot uses the configured AI provider for conversation and order parsing, with catalog and database checks for current information.
- **Reminders:** Preview and send Telegram payment reminders to linked customers, with configurable message preferences.
- **Geniffy memory:** Optional integrations support shopkeeper reminder preferences and bot preferences. Geniffy availability does not replace MongoDB as the application's source of business data.

## How it works

1. The shopkeeper manages customers, inventory and the khata through the React dashboard. Express reads and writes business records in MongoDB.
2. A customer sends a request to the Telegram bot. The backend interprets the message, checks the catalog and prepares a quotation. The customer confirms the order before the shopkeeper processes it.
3. The shopkeeper can ask the website or owner assistant for supported information. Current order, stock and account facts come from the backend; AI interprets conversational requests.
4. Payments and credit entries update the ledger. The dashboard's **received today** figure represents payments received, while completed-order sales represent order value; these amounts can differ.

## Geniffy integration

The current codebase includes shopkeeper memory routes, reminder-preference mirroring, optional owner reply preferences and optional Telegram customer shopping preferences. Configuration determines which integrations are enabled. See [`server/geniffy.js`](server/geniffy.js), [`server/services/ownerTelegramMemory.js`](server/services/ownerTelegramMemory.js) and [`server/services/customerShoppingMemory.js`](server/services/customerShoppingMemory.js).

**Current limitation:** The checked-in `main` code does not include an automatic MongoDB-to-Geniffy sync worker for all customers, orders, ledger entries or conversations. Previous Geniffy requests do not establish that the current version continuously syncs every record. Verify the deployed configuration and each integration before relying on it.

## Tech stack

| Layer | Technology |
| --- | --- |
| Frontend | React 19, Vite 6 |
| Backend | Node.js, Express 4 |
| Database | MongoDB / MongoDB Atlas, Mongoose 8 |
| AI | Gemini through the configurable backend LLM provider |
| Memory | Geniffy SDK 0.8.x |
| Messaging | Telegram Bot API |
| Hosting | Railway |

## Run locally

Prerequisites: Node.js 22.15 or newer and a MongoDB database. Telegram, Gemini and Geniffy features additionally need their respective backend configuration.

```bash
npm install
```

Copy `.env.example` to `.env` and configure `MONGODB_URI` and `PORT`. See [`server/.env.example`](server/.env.example) for optional Telegram, AI provider and bot-memory variables. For Gemini, set `ORDER_PARSER_PROVIDER=gemini` and configure `ORDER_PARSER_API_KEY` on the backend. Hosted Telegram webhooks and the separate owner bot require their own token and webhook settings. Never commit real credentials.

Start the frontend and backend together:

```bash
npm run dev
```

The frontend is available at `http://localhost:5173`; the backend defaults to port `5000`. Individual commands are `npm run dev:frontend` and `npm run server`.

Build the production frontend with:

```bash
npm run build
```

`npm start` starts the hosted server and serves the built frontend. `npm run verify:geniffy` runs the configured Geniffy integration verification; it contacts Geniffy and creates and deletes a temporary test source.

## Project structure

```text
server.js                            Express app and route setup
server/models/                       MongoDB models
server/orders.js                     Order lifecycle and routes
server/services/inventory.js         Catalog and stock workflows
server/services/bookkeeping.js       Ledger and account operations
server/services/payments.js          Payment data for the dashboard
server/services/telegramBot.js       Customer Telegram bot
server/services/ownerTelegram*       Owner bot and preferences
server/services/websiteAssistant.js  Website assistant routes
server/services/productDemand.js     Product demand tracking
server/geniffy.js                    Shopkeeper memory integration
src/components/                      Dashboard, inventory, orders and assistants
tests/                               Automated tests
```

## Selected API routes

- `GET /api/health` and `GET /api/dashboard` — service health and dashboard data.
- `POST /api/customers` and `POST /api/customers/:id/entries` — customers and khata entries.
- `GET /api/customers/:id/ledger` and `POST /api/customers/:id/ledger` — customer ledger.
- `/api/products`, `/api/orders`, `/api/payments` and `/api/product-demand` — inventory, orders, payments and demand workflows.
- `POST /api/assistant/chat` and `POST /api/assistant/confirm` — website assistant interactions.
- `/api/memory` and related session, context and assist routes — Geniffy shopkeeper memory operations.

Feature availability depends on backend configuration and external services. A successful build or API request alone does not verify every live integration.
