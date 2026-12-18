# Hosted Khatabook demos

## Login-free sample workspace on Railway

This public demo is only for synthetic test data. It serves React and Express from one container and runs a private, loopback-bound MongoDB inside the same container. No MongoDB service, Atlas account, database credential, or attached volume is needed. Data is shared while the deployment is running and resets on redeploy.

1. Deploy the repository using its root `Dockerfile`. Clear any existing custom build command and custom start command so Railway runs the image entrypoint.
2. Add the service variable `PUBLIC_DEMO_MODE=1`. Generate the Railway HTTPS service domain (`RAILWAY_PUBLIC_DOMAIN`), or set `APP_ORIGIN` to the exact HTTPS origin. Configure healthcheck `/api/health` and route HTTP traffic to the app’s `PORT` (container default 8080). Do not create a public MongoDB TCP proxy.
3. Do not add Telegram, Geniffy, production MongoDB, or AI keys. Open the URL: no login is required. Use fictitious names and dummy numbers like `0000000002`.

The app seeds a demo shop, a sample customer, and a starter catalog. It rejects cross-origin writes, limits shared changes, and disables external memory and messaging. This is not a permanent or private store. Check Railway’s free usage limits before leaving it running.

[Railway Dockerfile deploys](https://docs.railway.com/builds/dockerfiles) · [Railway health checks](https://docs.railway.com/deployments/healthchecks)

## Private hosted alternative

This setup serves the built Khatabook website and API from one service. Use it for **synthetic demo data only**. It does not move or connect to your local Khatabook database, and it does not run Telegram polling, send Telegram reminders, or call Geniffy.

## Railway service settings

- Run on a current Node.js 22 or later runtime (the local build was checked on Node 22).
- Install step: include dev dependencies (Vite is needed for the build). If the builder skips them, set `RAILPACK_INSTALL_CMD` to `npm ci --include=dev`.
- Build command: `npm run build`. Start command: `npm start`.
- Healthcheck path: `/api/health`. Railway injects `PORT`; no custom port is needed.
- Use the provider-generated HTTPS domain; do not give this app a public raw TCP port. Railway provides `RAILWAY_PUBLIC_DOMAIN`. You can instead set `APP_ORIGIN` to the exact HTTPS origin when using a custom/default canonical domain.
- Set `DASHBOARD_USERNAME` and `DASHBOARD_PASSWORD` as private service variables. Use a password manager to generate a random password of at least 24 characters. The browser will prompt for this login before showing the dashboard.
- Set `MONGODB_URI` to the explicitly provisioned demo database. Its URI must include a database name of `khatabook_demo` or `khatabook_demo_<suffix>`. Use a separate database user limited to that demo database. Never point it at your real store’s data or upload old data.

Do not add any Telegram, Geniffy, or AI provider secrets to the hosted service. Production does not load local `.env` files. After startup, check that the public health path returns only `{"ok":true}`, the dashboard prompts for login, and the initialized demo has no customers. Do not publish the dashboard password or URI in source control.

[Railway build and start settings](https://docs.railway.com/builds/build-and-start-commands) · [Railway health checks](https://docs.railway.com/deployments/healthchecks) · [Railway variables](https://docs.railway.com/variables/reference)

## Local verification

Continue using `npm run dev` for your normal project. To check hosted mode locally, build with `npm run build` and run `node --test tests/hostedAccess.test.mjs`. A disposable MongoDB smoke test is also available: set `KHATABOOK_SMOKE_MONGOD` to the local `mongod` executable and run `node --test tests/hostedProduction.test.mjs`. It starts separate test processes using an empty temporary database, not your normal MongoDB service.
