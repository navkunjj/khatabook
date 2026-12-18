# Khatabook — Digital Udhaar & Hisaab

A digital udhaar (credit) and hisaab (ledger) web application for kirana and neighbourhood shops. Track customer balances, record udhaar/jama transactions, send personalized WhatsApp payment reminders, and store shopkeeper preferences across sessions with Geniffy.

## Features

- **Overview Dashboard**: Summary of _Total Lena Hai_ (receivable), _Total Dena Hai_ (advance/payable), today's transactions, quick customer hisaab panel, and Smart Shopkeeper Memory.
- **Customers**: Add new customers with optional opening balance (_Udhaar_ or _Advance_), filter, search by name or phone (`/` shortcut), and inspect per-customer transaction history.
- **Transactions**: Filterable ledger of all _Udhaar_ (credit given) and _Jama_ (payment received) entries across customers.
- **WhatsApp Reminders**: Generates payment reminder messages (`src/utils/reminderBuilder.js`) with optional UPI details and opens `wa.me` links or copies messages to clipboard. Personalizes language/tone (English, Hinglish, Hindi, short, formal, cash-only) using remembered shopkeeper preferences.
- **Settings**: Update shop name, owner name, city, and UPI ID.
- **Smart Shopkeeper Memory (Geniffy)**: Optional integration via `geniffy` SDK (`server/geniffy.js`) to save, query (`mem.ask`), and delete non-PII shopkeeper preferences and store rules across sessions.
- **Operational Preference Sync**: Saving reminder language, tone, or length stores the preference in MongoDB and mirrors one deduplicated, non-sensitive reminder rule to the configured shop's Geniffy space. Geniffy outages never delay the settings save.

## Tech Stack

- **Frontend**: React 19, Vite 6
- **Backend**: Express 4, Node.js (ESM)
- **Database**: MongoDB via Mongoose 8
- **Memory Layer**: Geniffy SDK (`geniffy`)

## Project Structure

```text
khatabook/
├── server.js                        # Express API + MongoDB models & seed setup
├── server/
│   └── geniffy.js                   # Geniffy Cloud integration & PII/secret guard
├── src/
│   ├── api.js                       # Frontend API client (/api proxy)
│   ├── App.jsx                      # Main app state & layout
│   ├── data/initialKhata.js         # Seed data & INR currency formatter
│   ├── utils/reminderBuilder.js     # WhatsApp reminder message builder
│   └── components/
│       ├── CustomerHisaab.jsx
│       ├── CustomerRow.jsx
│       ├── Header.jsx
│       ├── Icons.jsx
│       ├── Modals.jsx
│       ├── Sidebar.jsx
│       ├── SmartMemoryCard.jsx
│       └── Views.jsx
├── vite.config.js                   # Proxies /api to http://localhost:5000
├── .env.example                     # Sample environment variables
└── package.json
```

## Prerequisites

- Node.js 22.15+ (uses the system CA store for trusted local HTTPS-inspection roots)
- MongoDB running locally (default `mongodb://127.0.0.1:27017/khatabook`) or a MongoDB Atlas connection string
- Optional: A [Geniffy](https://geniffy.com) API key for Smart Shopkeeper Memory

## Setup & Running Locally

1. **Install dependencies**

   ```bash
   npm install
   ```

2. **Configure environment variables**
   Copy `.env.example` to `.env` and fill in your values:

   ```env
   MONGODB_URI=mongodb://127.0.0.1:27017/khatabook
   PORT=5000
   GENIFFY_API_KEY=
   GENIFFY_SPACE_ID=khatabook-demo-shop
   ```

   > **Note:** `GENIFFY_API_KEY` is optional. If omitted, Khatabook continues to work normally with MongoDB while Smart Shopkeeper Memory shows as unconfigured.

3. **Start the frontend and backend together** from the project folder:

   ```bash
   npm run dev
   ```

   Open `http://localhost:5173`. The API uses port `5000` by default. The terminal shows both logs; press Ctrl+C to stop both. MongoDB must already be running or configured in your backend environment. To start only one service, use `npm run server` or `npm run dev:frontend`.

4. **Production build & preview**
   ```bash
   npm run build
   npm run preview
   ```

## API Endpoints

### Khata & Shop (MongoDB)

- `GET /api/health` — Health check (`{ ok: true }`)
- `GET /api/dashboard` — Fetch shop profile and all customers
- `POST /api/customers` — Create a customer (`name`, `phone`, `opening`, `openingType`)
- `POST /api/customers/:id/entries` — Add an `udhaar` or `jama` entry to a customer
- `PUT /api/shop` — Update shop profile (`shopName`, `ownerName`, `city`, `upi`)

### Smart Shopkeeper Memory (Geniffy)

- `GET /api/memory/session` — Fetch session briefing and saved memories
- `POST /api/memory` — Save a shopkeeper preference or store rule (`text`, `category`)
- `POST /api/memory/assist` — Ask a question against saved shopkeeper memories (`question`)
- `DELETE /api/memory/:id` — Delete a saved memory by ID

## Privacy and Security

- **No customer PII in Geniffy:** `server/geniffy.js` validates inputs before calling Geniffy and rejects requests containing phone numbers, email addresses, MongoDB URIs, or API keys (`HTTP 400`).
- **Backend-only secrets:** `MONGODB_URI` and `GENIFFY_API_KEY` are read exclusively on the Express server via `dotenv` and are never bundled into the Vite frontend.
- **TLS verification remains enabled:** the backend scripts use Node's `--use-system-ca` mode, so certificates trusted by the operating system (including an organisation's trusted inspection CA) are validated normally. For a private CA that is not in the operating-system trust store, configure its PEM file through `NODE_EXTRA_CA_CERTS` in the service environment before starting Node; do not place certificate material in the repository or disable TLS verification.

## Telegram repeat orders and optional shopping memory

- In a private chat, say “repeat my last order” or send `/repeat`. The bot reads only that sender’s latest completed Telegram order from MongoDB, then checks today’s exact product IDs, quantities, stock and prices. It never reuses old prices, delivery notes or payment details. The new quote still needs **Confirm Order**.
- Linked customers can use `/memory_on` then `/memory_yes` to opt in. Optional Geniffy memory stores only a broad catalog category in a separate opaque space. Product picks come from MongoDB, not from Geniffy. No chat transcripts, names, Telegram IDs, balances or orders are copied to Geniffy.
- `/usual` shows saved preferences and current product information when available. `/prefer dairy` is an example of setting an approved category explicitly. `/memory_off` stops optional memory reads/writes. `/memory_forget` then `/memory_forget_yes` requests deletion of the optional memory, not ordinary shop records.
- Reordering works without Geniffy. Geniffy unavailability does not block Telegram orders; the bot does not claim that a save or deletion succeeded unless it is confirmed.
