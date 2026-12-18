export function telegramHandle(value) {
  const handle = typeof value === 'string' ? value.trim().replace(/^@/, '') : '';
  return /^[A-Za-z][A-Za-z0-9_]{4,31}$/.test(handle) ? '@' + handle : '';
}
