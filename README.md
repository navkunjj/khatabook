# Khatabook — Digital Udhaar & Hisaab

Khatabook helps kirana and neighbourhood shopkeepers manage customer credit, payments, stock and orders in one web app. Shopkeepers can check who owes money, review a customer's account (*hisaab*) and send payment reminders through Telegram.

## How the ledger works

Suppose a customer starts with a zero balance and buys ₹500 of groceries on credit. Record ₹500 as **Udhaar** (credit given). When the customer pays ₹200, record ₹200 as **Jama** (payment received). Both entries remain in the customer's history, and the shop now has ₹300 to collect.

| Screen | What you can do |
| --- | --- |
| Overview | Check **Lena Hai** (money to collect), **Dena Hai** (customer advances), today's activity, open orders and stock alerts. |
| Customers and Transactions | Add a customer with an opening balance, search by name or phone, review individual accounts and filter the shop ledger. |
| Inventory | Add products and identify items running low or out of stock. |
| Orders | Review requests, accept or reject orders, record completion and update payments. |
| Reminders | Preview and edit a payment message before sending it to a customer who has started the Telegram bot and linked their account. |
| Settings | Update the shop profile, UPI ID and preferred reminder language, tone and length. |

## Where Khatabook uses Geniffy

[Geniffy](https://geniffy.com) provides optional memory across sessions. **MongoDB remains the source of truth for balances, transactions, orders, prices and stock.**

### Shopkeeper preferences and rules

- **Reminder settings.** When the shopkeeper changes a preference in Settings, [the Express server](server.js) saves it in MongoDB. It then calls [`syncShopReminderPreferences`](server/geniffy.js) in the background to mirror a single rule in the shop's Geniffy space. For example, “Use Hinglish, a polite tone and short messages” becomes a rule the shopkeeper can retrieve later.
- **Recall across sessions.** The [memory API](#smart-shopkeeper-memory-geniffy) can save a store rule, retrieve a briefing, list or delete memories, and use `mem.ask` to answer questions such as “What tone should I use for payment reminders?” This lets the shopkeeper check earlier decisions without searching through previous messages.
- **Reminder delivery.** The [reminder preview](src/components/Modals.jsx) uses the [message builder](src/utils/reminderBuilder.js) with the customer and saved shop settings. It does not need a live Geniffy lookup to draft a message.

### Optional shopping preferences for Telegram customers

A linked customer can [opt in through the bot](#telegram-repeat-orders-and-optional-shopping-memory) and send `/prefer dairy`. The [shopping memory service](server/services/customerShoppingMemory.js) can remember the category in a separate customer space. The next time the customer sends `/usual`, the [bot](server/services/telegramBot.js) can use that preference to show current products without asking for the category again.

For conversational recommendations, the backend reads the linked customer's category from their Geniffy space and gives Gemini only the verified category label. MongoDB still controls opt-in and confirms the category is current. If Geniffy is unavailable or the note is stale, the bot uses that customer's locally saved preference. Repeating an order uses the completed order in MongoDB and checks current prices and availability independently of memory.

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
│   ├── utils/reminderBuilder.js     # Telegram reminder message builder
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
   TELEGRAM_BOT_TOKEN=
   GENIFFY_API_KEY=
   GENIFFY_SPACE_ID=khatabook-demo-shop
   ```

   Set `TELEGRAM_BOT_TOKEN` to enable the Telegram bot and reminders. To enable Geniffy, set `GENIFFY_API_KEY` and choose a `GENIFFY_SPACE_ID` unique to your shop. The ledger works without either integration. Keep `.env` out of version control.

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

## Selected API Endpoints

### Khata & Shop (MongoDB)

- `GET /api/health` — Health check (`{ ok: true }`)
- `GET /api/dashboard` — Fetch shop profile and all customers
- `POST /api/customers` — Create a customer (`name`, `phone`, `opening`, `openingType`)
- `POST /api/customers/:id/entries` — Add an `udhaar` or `jama` entry to a customer
- `PUT /api/shop` — Update shop profile (`shopName`, `ownerName`, `city`, `upi`) and reminder preferences (`reminderLanguage`, `reminderTone`, `reminderLength`)

### Smart Shopkeeper Memory (Geniffy)

- `GET /api/memory/session` — Fetch session briefing and saved memories
- `GET /api/memory/context/:purpose` — Retrieve memories for a specific purpose
- `POST /api/memory` — Save a shopkeeper preference or store rule (`text`, `category`)
- `POST /api/memory/assist` — Ask a question against saved shopkeeper memories (`question`)
- `DELETE /api/memory/:id` — Delete a saved memory by ID

## Privacy and Security

- **Keep personal data out of memory.** Enter only shop preferences and operating rules. `server/geniffy.js` validates inputs before calling Geniffy and rejects requests containing phone numbers, email addresses, MongoDB URIs, or API keys (`HTTP 400`).
- **Backend-only secrets:** `MONGODB_URI` and `GENIFFY_API_KEY` are read exclusively on the Express server via `dotenv` and are never bundled into the Vite frontend.
- **TLS verification remains enabled:** the backend scripts use Node's `--use-system-ca` mode, so certificates trusted by the operating system (including an organisation's trusted inspection CA) are validated normally. For a private CA that is not in the operating-system trust store, configure its PEM file through `NODE_EXTRA_CA_CERTS` in the service environment before starting Node; do not place certificate material in the repository or disable TLS verification.

## Telegram repeat orders and optional shopping memory

- In a private chat, say “repeat my last order” or send `/repeat`. The bot reads only that sender’s latest completed Telegram order from MongoDB, then checks today’s exact product IDs, quantities, stock and prices. It never reuses old prices, delivery notes or payment details. The new quote still needs **Confirm Order**.
- Linked customers can use `/memory_on` then `/memory_yes` to opt in. Optional Geniffy memory stores only a broad catalog category in a separate opaque space. Product picks come from MongoDB, not from Geniffy. The shopping memory service excludes chat transcripts, names, Telegram IDs, balances and order details.
- `/usual` shows saved preferences and current product information when available. `/prefer dairy` is an example of setting an approved category explicitly. `/memory_off` stops optional memory reads/writes. `/memory_forget` then `/memory_forget_yes` requests deletion of the optional memory, not ordinary shop records.
- Reordering works without Geniffy. Geniffy unavailability does not block Telegram orders; the bot does not claim that a save or deletion succeeded unless it is confirmed.

## Separated bot memory (opt-in)

- Implementation notes are saved separately in the Geniffy engineering space and are never part of either bot's prompts.
- The authenticated owner can use /remember language hinglish, /remember tone polite, /remember length short and /forget_preferences. Only allowlisted reply preferences go to the opaque owner space. The stable scope key should be a server-only random secret of at least 32 characters.
- Customers must explicitly opt in from their own linked, private Telegram chat. A permitted category can inform Gemini suggestions, while MongoDB decides current product details and availability. Disabling memory stops use; forgetting removes only that customer's preference space.
- Both hosted switches default off. Use the dedicated server-only bot credential; do not enable the general Geniffy web routes to activate this. Existing ledger and shop records, raw transcripts, contact information, internal IDs and prices are not imported into Geniffy. Conversation context remains separate from account operations and cannot authorize writes.
