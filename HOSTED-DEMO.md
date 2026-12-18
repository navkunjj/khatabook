# Railway deployment

Railway runs the Node.js app directly. `railway.json` builds the React frontend with `npm run build`, starts the API with `npm start`, and checks `/api/health`.

Set `MONGODB_URI` in Railway to the Atlas connection string, including a database name. Keep credentials in Railway variables, not in source control. Set `PUBLIC_DEMO_MODE=1` for the existing login-free mode and use the Railway-provided domain or set `APP_ORIGIN` to the exact HTTPS origin.

Railway must be able to reach the Atlas cluster and the configured MongoDB user must have access to the selected database. Changing database connections does not migrate data from the old database automatically.
