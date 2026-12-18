import { listActiveCatalog } from './inventory.js';
import { shopLanguage } from './telegramShopReplies.js';

const normalize = (input) => String(input ?? '').normalize('NFKC').toLowerCase()
  .replace(/[\u0966-\u096f\u09e6-\u09ef]/gu, (char) => String(char.codePointAt(0) % 16 - 6))
  .replace(/\r\n?/gu, '\n').trim().replace(/[^\S\n]+/gu, ' ');
const knownWords = Object.freeze({
  'Mustard Oil': ['तेल', 'সরিষার তেল', 'তেল'],
  Rice: ['चावल', 'চাল'],
  Milk: ['दूध', 'দুধ'],
  Atta: ['आटा', 'আটা'],
  Sugar: ['चीनी', 'चিনি', 'চিনি'],
  'Toor Dal': ['दाल', 'ডাল'],
  Potato: ['आलू', 'আলু'],
  Onion: ['प्याज', 'পেঁয়াজ'],
});
// Fixed grocery words only: an unknown phrase is never saved as a new label.
const knownGroceryDemand = new Map([
  ['paneer', 'Paneer'], ['पनीर', 'Paneer'], ['পনির', 'Paneer'],
  ['butter', 'Butter'], ['makhan', 'Butter'], ['मक्खन', 'Butter'], ['মাখন', 'Butter'],
  ['tomato', 'Tomato'], ['tomatoes', 'Tomato'], ['tamatar', 'Tomato'], ['टमाटर', 'Tomato'], ['টমেটো', 'Tomato'],
  ['ghee', 'Ghee'], ['घी', 'Ghee'], ['ঘি', 'Ghee'],
  ['curd', 'Curd'], ['dahi', 'Curd'], ['दही', 'Curd'], ['দই', 'Curd'],
  ['salt', 'Salt'], ['salt packet', 'Salt'], ['नमक', 'Salt'], ['লবণ', 'Salt'],
  ['mango', 'Mango'], ['aam', 'Mango'], ['आम', 'Mango'], ['আম', 'Mango'],
  ['banana', 'Banana'], ['kela', 'Banana'], ['केला', 'Banana'], ['কলা', 'Banana'],
  ['masoor dal', 'Masoor Dal'], ['मसूर दाल', 'Masoor Dal'], ['মসুর ডাল', 'Masoor Dal'],
  ['chana dal', 'Chana Dal'], ['चना दाल', 'Chana Dal'], ['ছোলার ডাল', 'Chana Dal'],
  ['turmeric', 'Turmeric'], ['haldi', 'Turmeric'], ['हल्दी', 'Turmeric'], ['হলুদ', 'Turmeric'],
  ['peanut oil', 'Peanut Oil'], ['sunflower oil', 'Sunflower Oil'], ['coconut oil', 'Coconut Oil'],
]);
const unitAliases = new Map([
  ['kg','kg'], ['kilo','kg'], ['kilograms','kg'], ['किलो','kg'], ['किग्रा','kg'], ['কেজি','kg'], ['কিলো','kg'],
  ['g','gram'], ['gm','gram'], ['gram','gram'], ['grams','gram'], ['ग्राम','gram'], ['গ্রাম','gram'],
  ['ml','ml'], ['मिली','ml'], ['মিলি','ml'],
  ['l','litre'], ['liter','litre'], ['liters','litre'], ['litre','litre'], ['litres','litre'], ['लीटर','litre'], ['लिटर','litre'], ['লিটার','litre'],
  ['packet','packet'], ['packets','packet'], ['pack','packet'], ['packs','packet'], ['पैकेट','packet'], ['প্যাকেট','packet'],
  ['piece','piece'], ['pieces','piece'], ['pc','piece'], ['pcs','piece'], ['पीस','piece'], ['টা','piece'], ['টি','piece'],
  ['bottle','bottle'], ['bottles','bottle'], ['बोतल','bottle'], ['বোতল','bottle'],
]);
const unitWords = [...unitAliases.keys()].sort((a,b) => b.length-a.length).join('|');
const unitHead = new RegExp('^('+unitWords+')\\s+', 'u');
const unitTail = new RegExp('\\s+('+unitWords+')$', 'u');
const qtyFirst = /^(\d{1,3}(?:\.\d{1,3})?)\s*([^\d].{0,95})$/u;
const qtyLast = /^(.{1,80}?)\s+(\d{1,3}(?:\.\d{1,3})?)(.*)$/u;
const fineName = /^[\p{L}\p{M}\p{N} -]{1,90}$/u;
const buySuffix = /\s+(?:please|please send|send please|de do|de dijiye|dena|dijiye|do|bhej do|bhejo|bhej dijiye|chahiye|दे दो|देना|दीजिए|दें|चाहिए|भेज दो|দেবেন|দিন|দাও|চাই|পাঠান)$/u;
const buyPrefix = /^(?:please send|please give|i would like|i want|send|get me|mujhe|मुझे|আমাকে)\s+/u;
const separators = /\s*(?:,|\+|\n|\s+and\s+|\s+aur\s+|\s+और\s+|\s+ও\s+|\s+আর\s+)\s*/u;
const safeMessages = {
  en: 'Please send an item and quantity, for example “2 kg rice”. Use /products for the current catalog.',
  hinglish: 'Ji, samaan ka naam aur quantity bhej dijiye, jaise “2 kg chawal”. List ke liye /products likhiye.',
  hi: 'कृपया सामान का नाम और मात्रा लिखें, जैसे “2 किलो चावल”। सूची के लिए /products भेजें।',
  bn: 'পণ্যের নাম আর পরিমাণ পাঠান, যেমন “২ কেজি চাল”। তালিকা দেখতে /products লিখুন।',
};

const stockSuffix = /^(?:(?<item>[\p{L}\p{M}\p{N} -]{1,90}?)\s+)?(?<question>hai kya|h kya|he kya|available hai(?: kya)?|stock (?:mein|me) hai(?: kya)?|mile(?:ga|gi)(?: kya)?|है क्या|मिलेगा क्या|मिलेगी क्या|स्टॉक में है|আছে কি|আছে নাকি|পাওয়া যাবে কি)\??$/iu;
const stockEnglish = /^(?:do you have|is there)\s+([\p{L}\p{M}\p{N} -]{1,90})\??$|^is\s+([\p{L}\p{M}\p{N} -]{1,90})\s+(?:in stock|available)\??$/iu;
const affirmative = /^(?:haan|han|haa|hā̃|yes|ji|ok(?:ay)?|हाँ|हां|जी|হ্যাঁ|জি)[,\s]+/u;
const contextQuantity = new RegExp('^(\\d{1,3}(?:\\.\\d{1,3})?)(?:\\s*(' + unitWords + '))?$', 'u');

function stockQuestion(text, language) {
  // The leading typo is accepted only if the entire remaining line is a stock question.
  // Commands like /start, /products, and /status are not interpreted as product names.
  const clean = text.replace(/^[\\/]\s*/u, '');
  const local = stockSuffix.exec(clean);
  if (local) {
    const queryLanguage = language === 'en' && /^[a-z ]+$/iu.test(local.groups.question) ? 'hinglish' : language;
    return { term: local.groups.item?.trim() || '', language: queryLanguage };
  }
  const en = stockEnglish.exec(clean);
  return en ? { term: (en[1] || en[2]).trim(), language } : null;
}

export function createHostedCatalogParser({ listCatalog = listActiveCatalog } = {}) {
  return async (input, { context = {} } = {}) => {
    const text = normalize(input);
    const language = shopLanguage(input, buySuffix.test(text) && /\b(?:dena|dijiye|chahiye|bhej|bhejo|de do)\b/u.test(text) ? 'hinglish' : undefined);
    const empty = { items: [], notes: '', language };
    if (/^(?:total|total bill|bill total|kitna hua|कुल बिल|মোট বিল)$/u.test(text)) return { ...empty, intent: 'check_total' };
    if (/^(?:confirm order|order confirm karo|ऑर्डर कन्फर्म करो)$/u.test(text)) return { ...empty, intent: 'confirm_order' };
    if (/^(?:cancel order|order cancel karo|ऑर्डर रद्द करो)$/u.test(text)) return { ...empty, intent: 'cancel_order' };
    if (/^(?:show )?(?:products|catalog|products dikhao|सामान दिखाओ|পণ্যের তালিকা)$/u.test(text)) return { ...empty, intent: 'browse_catalog' };

    const clarify = { ...empty, intent: 'needs_clarification', clarificationQuestion: safeMessages[language] || safeMessages.en };
    if (!text || text.length > 8192) return clarify;
    const catalog = await listCatalog();
    const matches = (term) => catalog.filter((p) => [p.name, ...(p.aliases || []), ...(knownWords[p.name] || [])]
      .some((name) => normalize(name) === term));

    const stock = stockQuestion(text, language);
    if (stock) {
      const found = stock.term ? matches(stock.term) : [];
      return {
        ...empty, language: stock.language, intent: 'stock_inquiry',
        stockMatch: !stock.term ? 'missing' : found.length === 1 ? 'found' : found.length ? 'ambiguous' : 'not_found',
        ...(stock.term && !found.length ? { demandItems: [{ name: stock.term, reason: 'unknown_product' }] } : {}),
        items: found.slice(0, 4).map((p) => ({ name: p.name, productId: p.productId, unit: p.unit })),
      };
    }

    const affirmativeOrder = affirmative.test(text);
    const requestQuantity = text.replace(/[!?.]+$/u, '').replace(affirmative, '').trim();
    const explicitlyOrdering = buySuffix.test(requestQuantity);
    const followUp = contextQuantity.exec(requestQuantity.replace(buySuffix, '').trim());
    if (followUp && (affirmativeOrder || explicitlyOrdering || followUp[2])) {
      const preferred = context.language && language === 'en' ? context.language : language;
      // Only an earlier exact product offered in this customer's chat can be reused.
      const sameProduct = context.topic === 'product'
        ? catalog.filter((p) => p.name === context.product) : [];
      if (sameProduct.length !== 1 || Number(followUp[1]) <= 0) {
        return { ...clarify, language: preferred, clarificationQuestion: safeMessages[preferred] || safeMessages.en };
      }
      return { ...empty, language: preferred, intent: 'create_order',
        items: [{ name: sameProduct[0].name, quantity: followUp[1], unit: unitAliases.get(followUp[2]) || '' }] };
    }
    const price = /^(?:price of|how much is)\s+([\p{L}\p{M}\p{N} -]{1,90})\??$|^([\p{L}\p{M}\p{N} -]{1,90})\s+(?:ka price|ka rate|price|rate|available|available hai|का दाम|की कीमत|दाम|कीमत|দাম|আছে)\??$/iu.exec(text);
    if (price) {
      const found = matches((price[1] || price[2]).trim());
      return found.length === 1 ? { ...empty, intent: 'price_inquiry', items: [{ name: found[0].name }] } : clarify;
    }

    const stripped = text.replace(/[!?.]+$/u, '').replace(buyPrefix, '').replace(buySuffix, '').trim();
    const segments = stripped.split(separators).filter(Boolean);
    if (!segments.length || segments.length > 50 || !/\d/u.test(stripped)) return { ...empty, intent: 'not_an_order' };
    const items = [];
    const demandItems = [];
    for (const segment of segments) {
      let item = qtyFirst.exec(segment);
      let name;
      let qty;
      let unit;
      if (item) {
        qty = item[1];
        name = item[2].trim();
        const frontUnit = unitHead.exec(name);
        const rearUnit = frontUnit ? null : unitTail.exec(name);
        const matchedUnit = frontUnit || rearUnit;
        unit = matchedUnit?.[1] || '';
        if (frontUnit) name = name.slice(frontUnit[0].length);
        if (rearUnit) name = name.slice(0, rearUnit.index);
      } else {
        item = qtyLast.exec(segment);
        if (!item) return clarify;
        name = item[1].trim();
        qty = item[2];
        unit = item[3].trim();
      }
      if (!fineName.test(name) || !(Number(qty) > 0) || (unit && !unitAliases.has(unit))) return clarify;
      const found = matches(name);
      if (found.length > 1) return clarify;
      if (!found.length) {
        const safe = knownGroceryDemand.get(name) || name;
        demandItems.push({ name: safe, quantity: qty, unit: unitAliases.get(unit) || '', reason: 'unknown_product' });
        continue;
      }
      items.push({ name: found[0].name, quantity: qty, unit: unitAliases.get(unit) || '' });
    }
    if (demandItems.length) {
      const title = { en: 'Not in the current catalog: ', hinglish: 'Abhi catalog mein nahi hai: ', hi: 'अभी सूची में नहीं है: ', bn: 'এখন তালিকায় নেই: ' };
      return { ...clarify, demandItems, clarificationQuestion: title[language] + demandItems.map(({ name }) => name).join(', ') + '.\n' + clarify.clarificationQuestion };
    }
    return { ...empty, intent: 'create_order', items };
  };
}
