/* Hosted entrypoint. Never switch the production server to unauthenticated dev mode. */
process.env.NODE_ENV = 'production';
await import('../server.js');
