import path from 'node:path';
import { fileURLToPath } from 'node:url';
import dotenv from 'dotenv';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const rootEnvPath = path.resolve(__dirname, '../.env');
const serverEnvPath = path.resolve(__dirname, '.env');

// Load root .env and backend-only server/.env without overwriting existing env vars.
dotenv.config({ path: rootEnvPath, override: false, quiet: true });
dotenv.config({ path: serverEnvPath, override: false, quiet: true });
