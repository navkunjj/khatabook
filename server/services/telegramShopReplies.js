// Customer-facing replies. Never guess shop policies, prices, or order state.
const EDGE_PUNCT = /^[\s\p{P}\p{Extended_Pictographic}\uFE0F]+|[\s\p{P}\p{Extended_Pictographic}\uFE0F]+$/gu;
const GREETING = /^(?:(?:h+i+|h+e+y+|h+e+l+o+|namast[eé]|namaskar|namastey|pranam|good\s+(?:morning|afternoon|evening)|नमस्ते|नमस्कार|प्रणाम|হ্যালো|নমস্কার)(?:\s+(?:ji|there|sir|ma'am|bhai|didi|दोस्त|जी|দাদা|দিদি))?)(?:[,\s.!?]+(?:how are you|kaise hain|kaise ho|कैसे हैं))?$/iu;
const MANY_GREETINGS = /^(?:(?:hi+|he+y+|he+l+o+)[,\s.!?]+)+(?:hi+|he+y+|he+l+o+)$/iu;
const THANKS = /^(?:thanks(?: a lot)?|thank you(?: so much)?|shukriya|dhanyavaad|dhanyavad|धन्यवाद|शुक्रिया|ধন্যবাদ)(?:\s+(?:ji|sir|bhai|जी|দাদা|দিদি))?$/iu;

function bareText(text) {
  return typeof text === 'string' ? text.trim().replace(EDGE_PUNCT, '').replace(/\s+/gu, ' ') : '';
}

export function shopLanguage(text = '', parsedLanguage) {
  if (/[\u0980-\u09ff]/u.test(text)) return 'bn';
  if (/[\u0900-\u097f]/u.test(text)) return 'hi';
  if (parsedLanguage === 'hi' || parsedLanguage === 'hinglish') return parsedLanguage;
  if (/\b(?:namast[eé]|namaskar|pranam|shukriya|dhanyavaad|dhanyavad|aap|mera|mere|mujhe|kaise|chalega|chalta|lete|kya|kitn[aei]|ka|ki|hai|hain|kaisa|kab|kahan|bhej|chahiye|dikhao|dijiye|kripya)\b/iu.test(text)) return 'hinglish';
  return 'en';
}

const choose = (lang, messages) => messages[lang] || messages.en;

function firstName(from) {
  if (typeof from?.first_name !== 'string') return '';
  // Telegram display names are untrusted. Accept ordinary name characters only.
  const name = from.first_name.trim().slice(0, 35);
  return /^[\p{L}\p{M}][\p{L}\p{M} .'-]*$/u.test(name) ? name : '';
}

export function welcomeToShop(from, lang = 'en') {
  const name = firstName(from);
  return choose(lang, {
    en: 'Hi' + (name ? ' ' + name : '') + '! Welcome to our shop 😊 Looking for something in particular? I can check prices and availability, help you place an order, or look up your latest order.',
    hinglish: 'Namaste' + (name ? ' ' + name + ' ji' : ' ji') + '! Hamari dukaan mein aapka swagat hai 😊 Aapko kya chahiye? Main daam aur stock bata sakta hoon, order lene mein madad kar sakta hoon, ya aapke latest order ka status dekh sakta hoon.',
    hi: 'नमस्ते' + (name ? ' ' + name + ' जी' : ' जी') + '! हमारी दुकान में आपका स्वागत है 😊 आपको क्या चाहिए? मैं दाम और उपलब्धता बता सकता हूँ, ऑर्डर लेने में मदद कर सकता हूँ या आपके पिछले ऑर्डर की स्थिति बता सकता हूँ।',
    bn: 'নমস্কার' + (name ? ' ' + name : '') + '! আমাদের দোকানে আপনাকে স্বাগতম 😊 কী খুঁজছেন বলুন। দাম ও স্টক দেখতে, অর্ডার করতে বা আপনার শেষ অর্ডারের অবস্থা জানতে সাহায্য করতে পারি।',
  });
}

export function getShopQuery(text) {
  const clean = bareText(text);
  if (GREETING.test(clean) || MANY_GREETINGS.test(clean)) return 'greeting';
  if (THANKS.test(clean)) return 'thanks';

  // A status question is read-only; do not intercept an explicit order action.
  if (/\b(?:cancel|confirm|change|edit|add|bhej(?:o|iye)?|mangwa|mangao|kar\s*do)\b|रद्द|बदल|भेज|বাতিল|বদল/iu.test(clean)) return '';
  if (/^(?:\/)?status$/iu.test(clean) ||
      /\border\s+(?:status|update)\b|\bstatus\s+(?:of|kya|batao|batayein)\b|\bwhere(?:'s| is) (?:my|the) order\b|\b(?:my|mera|mere)\s+order\b.*\b(?:kahan|kahaan|kab|ready|status|update)\b|\bis (?:my|the) order ready\b|ऑर्डर.{0,16}(?:कहाँ|कहां|स्थिति|तैयार|कब)|অর্ডার.{0,16}(?:কোথায়|কবে|অবস্থা)/iu.test(clean)) return 'status';

  // Do not treat order/payment instructions embedded in a longer message as FAQ questions.
  if (/\d|\b(?:please (?:send|add)|de do|chahiye|dena|want to (?:buy|order))\b/iu.test(clean)) return '';
  if (/\bhow (?:do i|can i|to) (?:order|place an order)\b|\border (?:kaise|kaisa)\b|ऑर्डर कैसे|কীভাবে অর্ডার/iu.test(clean)) return 'how_to_order';
  if (/\b(?:opening hours|shop hours|store hours|when (?:do you|does the shop) (?:open|close)|what time (?:do you|does the shop) (?:open|close)|(?:shop|dukaan|dukan) (?:kab|kitne baje) (?:khul|band))|\b(?:aaj|abhi)\s+(?:shop|dukaan|dukan)\s+(?:khuli|open|band)|दुकान.{0,16}(?:कब|समय|खुल)|দোকান.{0,12}(?:কখন|খোলে)/iu.test(clean)) return 'hours';
  if (/\b(?:do you deliver|do you offer delivery|is (?:home )?delivery (?:available|free)|delivery (?:charges|fee|options|area)|(?:home )?delivery (?:hai|hota|hoti|karte|kab|kaise|charge)|pickup (?:available|hai))\b|डिलीवरी.{0,16}(?:करते|शुल्क|उपलब्ध)|ডেলিভারি.{0,12}(?:করেন|চার্জ)/iu.test(clean)) return 'delivery';
  if (/\b(?:payment (?:options|methods|modes)|how (?:do i|can i|to) pay|ways to pay|(?:accept|take) (?:upi|cash|cards?)|(?:upi|cash|card) (?:accept|chalega|chalta|lete|hai))\b|भुगतान.{0,16}(?:कैसे|तरीके)|(?:यूपीआई|नकद).{0,12}(?:है|लेते)|পেমেন্ট.{0,12}(?:কীভাবে|করব)/iu.test(clean)) return 'payment_options';
  return '';
}

export function shopHelpReply(query, lang = 'en') {
  if (query === 'thanks') return choose(lang, {
    en: 'You’re welcome! Let me know if you’d like help with anything else from our shop.',
    hinglish: 'Aapka swagat hai ji! Dukaan se judi koi aur madad chahiye toh zaroor batayein.',
    hi: 'आपका स्वागत है जी! दुकान से जुड़ी कोई और मदद चाहिए तो ज़रूर बताइए।',
    bn: 'আপনাকে স্বাগতম! দোকানের অন্য কোনো বিষয়ে সাহায্য লাগলে জানাবেন।',
  });
  if (query === 'how_to_order') return choose(lang, {
    en: 'Of course! Send me the items and quantities you’d like, such as “2 kg rice and 1 milk packet”. I’ll check stock and send a quote for you to confirm. Then the shopkeeper reviews it.',
    hinglish: 'Bilkul ji! Samaan ka naam aur quantity bhej dijiye, jaise “2 kg chawal aur 1 packet doodh”. Main stock check karke quote bhejunga. Aap confirm karenge toh dukandaar order dekh lenge.',
    hi: 'बिलकुल जी! सामान का नाम और मात्रा भेजिए, जैसे “2 किलो चावल और 1 पैकेट दूध”। मैं स्टॉक देखकर कीमत भेजूँगा। आपके पुष्टि करने पर दुकानदार ऑर्डर देखेंगे।',
    bn: 'অবশ্যই! পণ্যের নাম আর পরিমাণ পাঠান, যেমন “২ কেজি চাল ও ১ প্যাকেট দুধ”। স্টক দেখে দাম জানাব। আপনি নিশ্চিত করলে দোকানদার অর্ডারটি দেখবেন।',
  });
  if (query === 'hours') return choose(lang, {
    en: 'I don’t have the shop’s current hours here. Please check with the shopkeeper before visiting.',
    hinglish: 'Dukaan ka current timing mere paas nahi hai ji. Aane se pehle dukandaar se confirm kar lijiye.',
    hi: 'मेरे पास दुकान का मौजूदा समय नहीं है। आने से पहले दुकानदार से पूछ लीजिए।',
    bn: 'দোকানের বর্তমান সময়সূচি আমার কাছে নেই। আসার আগে দোকানদারের সঙ্গে কথা বলুন।',
  });
  if (query === 'delivery') return choose(lang, {
    en: 'I can check stock and take your request, but I don’t have confirmed delivery areas or fees. You can include a delivery preference in your order and check the details with the shopkeeper.',
    hinglish: 'Main stock dekhkar aapka order le sakta hoon ji. Delivery area aur charges dukandaar se confirm kar lijiye. Aap apni delivery preference order ke saath likh sakte hain.',
    hi: 'मैं स्टॉक देखकर आपका ऑर्डर ले सकता हूँ। डिलीवरी का इलाका और शुल्क दुकानदार से पूछ लीजिए। अपनी डिलीवरी की पसंद ऑर्डर के साथ लिख सकते हैं।',
    bn: 'আমি স্টক দেখে আপনার অনুরোধ নিতে পারি। ডেলিভারির এলাকা ও খরচ দোকানদারের কাছে নিশ্চিত করে নিন। অর্ডারের সঙ্গে আপনার পছন্দ লিখতে পারেন।',
  });
  if (query === 'payment_options') return choose(lang, {
    en: 'Please confirm the available payment methods with the shopkeeper. This chat doesn’t collect payments, so please don’t send payment credentials here.',
    hinglish: 'Payment ka tareeka dukandaar se confirm kar lijiye ji. Is chat mein payment nahi li jaati, isliye apni payment details yahan mat bhejiye.',
    hi: 'भुगतान का तरीका दुकानदार से पूछ लीजिए। इस चैट में भुगतान नहीं लिया जाता, इसलिए अपनी भुगतान जानकारी यहाँ न भेजें।',
    bn: 'দোকানদারের কাছে পেমেন্টের পদ্ধতি জেনে নিন। এই চ্যাটে পেমেন্ট নেওয়া হয় না, তাই পেমেন্টের গোপন তথ্য এখানে পাঠাবেন না।',
  });
  if (query === 'private_status') return choose(lang, {
    en: 'To keep your order details private, please message our shop bot directly for an update.',
    hinglish: 'Aapke order ki details private rakhne ke liye, status ke liye dukaan ke bot ko direct message kijiye ji.',
    hi: 'आपके ऑर्डर की जानकारी निजी रखने के लिए कृपया दुकान के बॉट को सीधे संदेश भेजें।',
    bn: 'আপনার অর্ডারের তথ্য গোপন রাখতে দোকানের বটকে সরাসরি মেসেজ করুন।',
  });
  return choose(lang, {
    en: 'Happy to help with shop questions! Tell me the item you’re looking for, or ask about prices, stock, or your latest order.',
    hinglish: 'Dukaan se judi madad ke liye main yahan hoon ji. Samaan ka naam batayein, ya daam, stock aur apne latest order ka status poochhiye.',
    hi: 'दुकान से जुड़े सवाल पूछिए। सामान का नाम बताइए या दाम, स्टॉक और अपने पिछले ऑर्डर की स्थिति पूछिए।',
    bn: 'দোকানের বিষয়ে সাহায্য করতে পারি। পণ্যের নাম বলুন, বা দাম, স্টক ও আপনার শেষ অর্ডারের অবস্থা জানতে চান বলুন।',
  });
}

const ORDER_STATES = {
  awaiting_confirmation: ['waiting for your confirmation', 'aapki confirmation ka intezaar hai', 'आपकी पुष्टि का इंतज़ार है', 'আপনার নিশ্চিত করার অপেক্ষায় আছে'],
  pending: ['with the shopkeeper for review', 'dukandaar ke review ka intezaar hai', 'दुकानदार की समीक्षा का इंतज़ार है', 'দোকানদারের পর্যালোচনার অপেক্ষায় আছে'],
  accepted: ['accepted by the shopkeeper', 'dukandaar ne accept kar liya hai', 'दुकानदार ने स्वीकार कर लिया है', 'দোকানদার গ্রহণ করেছেন'],
  completed: ['completed', 'poora ho gaya hai', 'पूरा हो गया है', 'সম্পন্ন হয়েছে'],
  rejected: ['not accepted by the shopkeeper', 'dukandaar ise accept nahi kar paaye', 'दुकानदार इसे स्वीकार नहीं कर पाए', 'দোকানদার গ্রহণ করতে পারেননি'],
  cancelled: ['cancelled', 'cancel ho gaya hai', 'रद्द हो गया है', 'বাতিল হয়েছে'],
  expired: ['expired', 'expire ho gaya hai', 'इसकी समय-सीमा समाप्त हो गई है', 'এর মেয়াদ শেষ হয়েছে'],
};

export const CHAT_ORDER_STATUSES = Object.keys(ORDER_STATES);

export function latestOrderReply(order, lang = 'en') {
  if (!order || !Object.hasOwn(ORDER_STATES, order.status)) return choose(lang, {
    en: 'I couldn’t find an order linked to this chat yet. Send the product names and quantities whenever you’re ready to order.',
    hinglish: 'Is chat mein abhi tak koi order nahi mila ji. Order ke liye samaan ka naam aur quantity bhej dijiye.',
    hi: 'इस चैट से जुड़ा कोई ऑर्डर नहीं मिला। ऑर्डर के लिए सामान का नाम और मात्रा भेजिए।',
    bn: 'এই চ্যাটের সঙ্গে যুক্ত কোনো অর্ডার পাইনি। অর্ডার করতে পণ্যের নাম ও পরিমাণ পাঠান।',
  });
  const [en, hinglish, hi, bn] = ORDER_STATES[order.status];
  return choose(lang, {
    en: 'Your latest order (' + order.orderId + ') is ' + en + '.',
    hinglish: 'Aapka latest order (' + order.orderId + '): ' + hinglish + '.',
    hi: 'आपका पिछला ऑर्डर (' + order.orderId + '): ' + hi + '।',
    bn: 'আপনার শেষ অর্ডার (' + order.orderId + '): ' + bn + '।',
  });
}

export function catalogIntro(lang = 'en', empty = false) {
  if (empty) return choose(lang, {
    en: 'There are no products listed right now. Please try again later or ask the shopkeeper.',
    hinglish: 'Abhi catalog mein koi product listed nahi hai ji. Thodi der baad dobara dekhiye ya dukandaar se poochhiye.',
    hi: 'अभी सूची में कोई सामान नहीं है। बाद में देखिए या दुकानदार से पूछिए।',
    bn: 'এই মুহূর্তে তালিকায় কোনো পণ্য নেই। পরে দেখুন বা দোকানদারকে জিজ্ঞেস করুন।',
  });
  return choose(lang, {
    en: 'Of course! Here’s what’s in our catalog right now:',
    hinglish: 'Zaroor ji! Dukaan ke catalog mein abhi yeh samaan hai:',
    hi: 'ज़रूर जी! अभी हमारी दुकान की सूची में यह सामान है:',
    bn: 'অবশ্যই! আমাদের দোকানের তালিকায় এখন যা আছে:',
  });
}

export function priceIntro(lang = 'en') {
  return choose(lang, {
    en: 'I checked our catalog. Here are the current prices and availability:',
    hinglish: 'Maine catalog check kiya ji. Yeh rahe aaj ke daam aur stock:',
    hi: 'मैंने दुकान की सूची देखी। मौजूदा दाम और उपलब्धता ये हैं:',
    bn: 'দোকানের তালিকা দেখে বলছি। বর্তমান দাম ও স্টক:',
  });
}

export function orderInvitation(lang = 'en') {
  return choose(lang, {
    en: 'If you’d like to order, send the item names and quantities (e.g. 2 kg rice).',
    hinglish: 'Order ke liye samaan ka naam aur quantity bhej dijiye, jaise 2 kg chawal.',
    hi: 'ऑर्डर के लिए सामान का नाम और मात्रा भेजिए, जैसे 2 किलो चावल।',
    bn: 'অর্ডার করতে পণ্যের নাম আর পরিমাণ পাঠান, যেমন ২ কেজি চাল।',
  });
}
