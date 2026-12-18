// Deterministic entry points: a model cannot grant consent, erase memory or place a repeat order.
function normalized(text) {
  return String(text || '').normalize('NFKC').toLowerCase().trim().replace(/[.!?।]+$/u, '').replace(/\s+/gu, ' ');
}

export function repeatOrderIntent(text) {
  const s = normalized(text);
  if (/^\/(?:repeat|reorder)(?:@\w+)?$/u.test(s)) return 'repeat';
  if (/^\/(?:repeat|reorder)(?:@\w+)?\s/u.test(s)) return 'review_changes';
  if (/\b(?:don't|do not|not|never|mat|nahi)\b|नहीं|मत|করবেন না/iu.test(s)) return '';
  if (/^how (?:do i |can i |to )|^kaise\b/u.test(s)) return '';
  const earlier = /\b(?:last (?:time|tym|order)|previous (?:order|time)|old order|ordered before|pichl[aei]|pichhl[aei]|pichli baar|pichhli baar)\b|पिछल[ाीे]|पिछली बार|আগের|গতবার/iu.test(s);
  const again = /\b(?:repeat|reorder|again|same|w[ao]p[ae]?s|dobara|dubara|woh?i|wahi|vohi|bhej|order (?:kar|kr) do)\b|फिर से|दोबारा|वही|वापस|আবার|একই|ওটাই/iu.test(s);
  const bare = /^(?:please\s+)?(?:the\s+)?same(?: order)? again$|^(?:reorder|repeat)\s+(?:my\s+)?(?:last\s+)?order$/iu.test(s);
  if (!(bare || (earlier && again))) return '';
  if (/\d|\+|\b(?:and|plus|add|extra|without|except|instead|change|remove|aur|bhi|hatao|badlo)\b|और|अलावा|बदल|সঙ্গে|বাদ|পাল্টে/iu.test(s)) return 'review_changes';
  return 'repeat';
}

export function shoppingMemoryCommand(text) {
  const s = normalized(text);
  const cmd = /^\/(memory|memory_on|memory_yes|memory_off|memory_forget|memory_forget_yes|usual)(?:@\w+)?$/u.exec(s);
  if (cmd) return cmd[1];
  if (/\b(?:what do i (?:usually|normally) order|what are my usuals|what are my regular items|mera regular samaan kya hai|mai[n]? aksar kya mangwata)\b|मैं अक्सर क्या|मेरा नियमित सामान|আমি সাধারণত কী/iu.test(s)) return 'usual';
  return '';
}

export function createPrivateChallenges({ now = Date.now, max = 500, ttl = 10 * 60 * 1000 } = {}) {
  const pending = new Map();
  return {
    set(key, action) {
      pending.delete(key);
      pending.set(key, { action, expires: now() + ttl });
      if (pending.size > max) pending.delete(pending.keys().next().value);
    },
    clear(key) { pending.delete(key); },
    consume(key, action) {
      const entry = pending.get(key);
      if (!entry || entry.action !== action || entry.expires <= now()) return false;
      pending.delete(key);
      return true;
    },
  };
}

export function repeatMessage(status, lang = 'en') {
  const messages = {
    private: {
      en: 'Please message the shop bot directly to repeat your own order.',
      hinglish: 'Apna order repeat karne ke liye dukaan ke bot ko direct message kijiye ji.',
      hi: 'अपना ऑर्डर दोहराने के लिए दुकान के बॉट को सीधे संदेश भेजें।',
      bn: 'আপনার নিজের অর্ডার আবার করতে দোকানের বটকে সরাসরি মেসেজ করুন।',
    },
    review_changes: {
      en: 'I won’t assume which items to add or remove. Send the updated item names and quantities, and I’ll prepare a fresh quote.',
      hinglish: 'Main badlav guess nahi karunga ji. Nayi list aur quantity bhej dijiye, main fresh quote bana dunga.',
      hi: 'मैं बदलाव का अनुमान नहीं लगाऊँगा। नई सूची और मात्रा भेजें, मैं नया कोटेशन बना दूँगा।',
      bn: 'কোন পণ্য যোগ বা বাদ দিতে হবে তা অনুমান করব না। নতুন তালিকা ও পরিমাণ পাঠান, আমি নতুন দাম জানাব।',
    },
    no_history: {
      en: 'I couldn’t find a completed Telegram order in this chat yet. Send the items and quantities you’d like today.',
      hinglish: 'Is chat mein koi completed order nahi mila ji. Aaj ka samaan aur quantity bhej dijiye.',
      hi: 'इस चैट में कोई पूरा हुआ ऑर्डर नहीं मिला। आज के लिए सामान और मात्रा भेजिए।',
      bn: 'এই চ্যাটে কোনো সম্পন্ন অর্ডার পেলাম না। আজকের পণ্য ও পরিমাণ পাঠান।',
    },
    legacy_order: {
      en: 'I can’t match every item in that older order to today’s catalog. Send the item names and quantities so I don’t substitute anything.',
      hinglish: 'Purane order ka har item aaj ke catalog se match nahi ho paaya ji. Sahi naam aur quantity bhej dijiye, main koi item khud nahi badlunga.',
      hi: 'पुराने ऑर्डर के सभी सामान मौजूदा कैटलॉग से नहीं मिले। नाम और मात्रा भेजें, मैं अपने आप कुछ नहीं बदलूँगा।',
      bn: 'পুরোনো অর্ডারের সব পণ্য আজকের তালিকায় মেলেনি। নাম ও পরিমাণ পাঠান, আমি নিজে কোনো পণ্য বদলাব না।',
    },
    ready: {
      en: 'I checked your last completed order against today’s stock and prices. Please review this new quote before confirming.',
      hinglish: 'Aapka pichhla completed order aaj ke stock aur daam se check kar liya ji. Naya quote dekhkar hi confirm kijiye.',
      hi: 'पिछले पूरे हुए ऑर्डर को आज के स्टॉक और दाम से जाँच लिया। नया कोटेशन देखकर पुष्टि करें।',
      bn: 'আপনার শেষ সম্পন্ন অর্ডার আজকের স্টক ও দাম দিয়ে যাচাই করেছি। নিশ্চিত করার আগে নতুন হিসাব দেখুন।',
    },
  };
  const options = messages[status] || messages.legacy_order;
  return options[lang] || options.en;
}

export const MEMORY_NOTICE = 'Shopping memory is optional. If enabled, Geniffy will store only a broad product-category preference from future completed purchases in a separate space. The bot can use the category for shopping suggestions. Geniffy will not get your messages, identity, balances, or order details. You can use /memory_off to stop it or /memory_forget to remove it. Send /memory_yes to agree.';
export const MEMORY_HELP = 'Repeat your last completed order with /repeat. Optional shopping memory: /memory_on to review and enable it, /usual to see suggestions, /memory_off to pause it, or /memory_forget to remove it.';
