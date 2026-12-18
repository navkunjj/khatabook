const INDIA_TZ = 'Asia/Kolkata';
const dayFormat = new Intl.DateTimeFormat('en-CA', {
  timeZone: INDIA_TZ, year: 'numeric', month: '2-digit', day: '2-digit',
});
const dateTimeFormat = new Intl.DateTimeFormat('en-IN', {
  timeZone: INDIA_TZ, day: '2-digit', month: 'short', year: 'numeric',
  hour: 'numeric', minute: '2-digit', hour12: true,
});

function validDate(value) {
  if (value === undefined || value === null || value === '') return null;
  const date = value instanceof Date ? value : new Date(value);
  return Number.isFinite(date.getTime()) ? date : null;
}

export function indiaBusinessDate(value) {
  const date = validDate(value);
  return date ? dayFormat.format(date) : '';
}

export function formatIndiaDateTime(value, fallback = '\u2014') {
  const date = validDate(value);
  return date ? dateTimeFormat.format(date).replace(/\s*\u202f\s*/g, ' ') + ' IST' : fallback;
}
