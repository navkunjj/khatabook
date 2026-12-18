const MAX_INPUT_LENGTH = 220;
const MAX_AMOUNT_PAISE = 10_000_000;
const NAME = "(?<name>[\\p{L}\\p{M} .’'\\-]{2,80}?)";
const AMOUNT = "(?:₹\\s*|(?:rs\\.?|inr)\\s+)?(?<amount>[0-9][0-9,]{0,11}(?:\\.[0-9]{1,2})?)(?:\\s+(?:rs\\.?|rupees?|inr))?";
const METHOD = "(?<method>cash|upi)";
const CREDIT = "(?:udha{1,2}r|credit)";
const DO = "(?:k(?:a)?r\\s+(?:do|dijiye)|karna)";
const GET = "(?:bata(?:o|iye)?|dikha(?:o|iye)?|check(?:\\s+k(?:a)?r\\s+do)?)";

const exact = (part) => new RegExp('^' + part + '$', 'iu');
const CREDIT_PATTERNS = [
  exact(NAME + '\\s+(?:ka|ke\\s+khate\\s+m(?:e|ein?))\\s+' + AMOUNT + '\\s+' + CREDIT + '\\s+(?:add|likh|jod)\\s+' + DO),
  exact('(?:add|record)\\s+' + AMOUNT + '\\s+(?:of\\s+)?' + CREDIT + '\\s+(?:for|to)\\s+' + NAME + "(?:['’]s)\\s+(?:account|ledger|tab)"),
  exact('(?:add|record)\\s+' + AMOUNT + '\\s+(?:of\\s+)?' + CREDIT + '\\s+(?:for|to)\\s+' + NAME),
  exact('(?:add|put)\\s+' + AMOUNT + '\\s+(?:on|to)\\s+' + NAME + "(?:['’]s)\\s+tab"),
];

const PAYMENT_PATTERNS = [
  exact(NAME + '\\s+se\\s+' + AMOUNT + '(?:\\s+' + METHOD + ')?\\s+(?:mila|mile|receive\\s+(?:hua|kiya))'),
  exact(NAME + '\\s+se\\s+' + AMOUNT + '\\s+(?:mila|mile)\\s+(?:in|via|through)\\s+' + METHOD),
  exact('(?:received|receive|record)\\s+' + AMOUNT + '(?:\\s+(?:in\\s+)?)?' + METHOD + '\\s+from\\s+' + NAME),
  exact('(?:received|receive|record)\\s+' + AMOUNT + '(?:\\s+(?:as\\s+)?payment)?\\s+from\\s+' + NAME + '(?:\\s+(?:in|via|by|through)\\s+' + METHOD + ')?'),
  exact('record\\s+(?:a\\s+)?' + AMOUNT + '\\s+payment\\s+from\\s+' + NAME + '(?:\\s+(?:in|via|by|through)\\s+' + METHOD + ')?'),
  exact(NAME + '\\s+paid\\s+' + AMOUNT + '(?:\\s+(?:(?:in|via|by|through)\\s+)?' + METHOD + ')?'),
];

const BALANCE_PATTERNS = [
  exact(NAME + '\\s+(?:ka|ki)\\s+(?:balance|udha{1,2}r)(?:\\s+' + GET + ')?(?:\\s+do)?'),
  exact(NAME + '\\s+(?:ka|ki)\\s+(?:balance|udha{1,2}r)\\s+kitna\\s+hai'),
  exact('(?:(?:show|check|tell me)\\s+(?:the\\s+)?|(?:what[’\\x27]s|what is)\\s+(?:the\\s+)?)?(?:balance|outstanding balance|amount due)\\s+(?:for|of)\\s+' + NAME),
  exact('(?:(?:show|check|tell me)\\s+|(?:what[’\\x27]s|what is)\\s+)' + NAME + "(?:['’]s)\\s+(?:balance|outstanding balance)"),
];

const WORD_NAME = /^(?:\p{L}\p{M}*\.|[\p{L}\p{M}]+(?:[’'-][\p{L}\p{M}]+)*)$/u;
const FORBIDDEN_NAME_WORD = /^(?:and|also|or|aur|ya|plus|then|total|sum|add|record|receive|received|change|adjust|replace|delete|remove|clear|erase|balance|credit|payment|udhar|udhaar|mila|rs|inr|rupees?|cash|upi|paid|refund|cancel|confirm)$/iu;

function checkedName(raw) {
  const text = raw.trim();
  const words = text.split(' ');
  const letters = text.match(/\p{L}/gu)?.length || 0;
  if (letters < 2 || words.length > 8 || words.some((word) => !WORD_NAME.test(word) || FORBIDDEN_NAME_WORD.test(word))) return null;
  return text;
}

function checkedAmount(raw) {
  const [integer, fraction = ''] = raw.split('.');
  const validInteger = /^(?:\d+|[1-9]\d{0,2}(?:,\d{3})+|[1-9]\d?(?:,\d{2})+,\d{3})$/u;
  if (!validInteger.test(integer) || !/^\d{0,2}$/u.test(fraction)) return null;
  const paise = Number(integer.replace(/,/gu, '')) * 100 + Number(fraction.padEnd(2, '0'));
  return Number.isSafeInteger(paise) && paise >= 1 && paise <= MAX_AMOUNT_PAISE ? paise : null;
}

function parseLedger(text, patterns, kind) {
  for (const re of patterns) {
    const match = re.exec(text);
    if (!match) continue;
    const customerName = checkedName(match.groups.name);
    const amountPaise = checkedAmount(match.groups.amount);
    if (!customerName || amountPaise === null) return { kind: 'unsupported' };
    return { kind, customerName, amountPaise, paymentMethod: match.groups.method?.toLowerCase() || 'unknown' };
  }
  return null;
}

/**
 * Parses exactly one office command. This safety boundary does not look up a customer,
 * mutate a ledger, send a message, or treat the result as an approved operation.
 */
export function parseOwnerTelegramCommand(input) {
  if (typeof input !== 'string' || input.length > MAX_INPUT_LENGTH) return { kind: 'unsupported' };
  const clean = input.normalize('NFKC').trim();
  if (!clean || /[\p{Cc}\p{Cf}]/u.test(clean)) return { kind: 'unsupported' };
  const text = clean.replace(/\s+/gu, ' ').replace(/[.!?]$/u, '').trimEnd();

  if (/^(?:\/help(?:@\w{1,32})?|help|what can you do|commands)$/iu.test(text)) return { kind: 'help' };
  const credit = parseLedger(text, CREDIT_PATTERNS, 'add_credit');
  if (credit) return credit;
  const payment = parseLedger(text, PAYMENT_PATTERNS, 'receive_payment');
  if (payment) return payment;
  for (const re of BALANCE_PATTERNS) {
    const match = re.exec(text);
    if (!match) continue;
    const customerName = checkedName(match.groups.name);
    return customerName ? { kind: 'balance', customerName } : { kind: 'unsupported' };
  }
  // Deterministic reads also work when the model is temporarily unavailable.
  const directoryPage = /^\/customers(?:@\w{1,32})?(?:\s+([1-9]\d{0,2}))?$/iu.exec(text);
  if (directoryPage) return { kind: 'customer_list', page: Number(directoryPage[1] || 1) };
  if (/^(?:\/shop(?:@\w{1,32})?|(?:(?:what(?: is|'s)|tell me|show me)\s+(?:the\s+)?)?(?:my\s+|the\s+|mer[ai]\s+|apni\s+)?(?:shop|store|duka{1,2}n)(?:'s|\s+ka)?\s+(?:name|naam|nam)(?:\s+(?:b(?:a)?ta(?:o|iye)(?:\s+(?:mujhe|muje))?|k(?:ya|y)\s*(?:a\s*)?(?:h(?:ai)?|ahai)|what is it))?|\u0926\u0941\u0915\u093e\u0928 \u0915\u093e \u0928\u093e\u092e(?: \u0915\u094d\u092f\u093e \u0939\u0948)?)$/iu.test(text)) return { kind: 'shop_name' };
  if (/^(?:list\s+(?:do|de do|bhejo|dikhao)|(?:show(?: me)?|give(?: me)?|list)\s+(?:(?:the|all|my)\s+)*(?:customers?|(?:customer|customers)\s+list)|(?:all\s+)?(?:customers?|grahak)(?:\s+(?:ki|ke|ka|of))?\s+(?:list|names?|naam|nam)(?:\s+(?:do|de(?: do)?|bhejo|(?:dikha|bata|dika)o?(?:\s+do)?))?|(?:list|names)\s+of\s+(?:all\s+)?customers?)$/iu.test(text)) return { kind: 'customer_list' };
  const details = /^(?:show(?: me)?\s+|give(?: me)?\s+)?(?:details?|profile)\s+(?:for|of)\s+(?:customer\s+)?(.+)$/iu.exec(text)
    || /^(.+?)\s+(?:ka|ki|ke)\s+(?:details?|profile)(?:\s+(?:batao|dikhao|do|de do))?$/iu.exec(text);
  if (details) {
    const customerName = checkedName(details[1]);
    return customerName ? { kind: 'customer_details', customerName } : { kind: 'unsupported' };
  }
  const matchesName =
    /^(?:kya\s+)?([\p{L}\p{M} .’'-]{2,80}?)\s+(?:naam|nam)\s+(?:se|ka|ki|ke)\s+(?:(?:koi|ek|customer|grahak|hai|kya)\s*){1,7}$/iu.exec(text) ||
    /^(?:\/find(?:@\w{1,32})?|search(?:\s+for)?)\s+(?:customer\s+)?([\p{L}\p{M} .''-]{2,80})$/iu.exec(text) ||
    /^([\p{L}\p{M} .''-]{2,80}?)\s+(?:ko\s+)?(?:search|find|dhund|dhoond)(?:\s+k(?:a)?r\s+do)?$/iu.exec(text) ||
    /^(?:find|search for|do we have)\s+(?:a\s+)?customer\s+(?:(?:named|called)\s+)?([\p{L}\p{M} .’'-]{2,80})$/iu.exec(text);
  const customerName = matchesName && checkedName(matchesName[1]);
  return customerName ? { kind: 'customer_lookup', customerName } : { kind: 'unsupported' };
}
