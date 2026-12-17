import { fmtINR } from '../data/initialKhata.js';

function collectPreferenceTexts(memories = [], briefing = '') {
  const items = Array.isArray(memories)
    ? memories.map((m) => (typeof m?.text === 'string' ? m.text.trim() : '')).filter(Boolean)
    : [];
  if (items.length === 0 && typeof briefing === 'string' && briefing.trim()) {
    return briefing
      .split(/\r?\n/)
      .map((line) => line.replace(/^[-*•]\s*/, '').trim())
      .filter(Boolean);
  }
  return items;
}

function detectReminderPreferences(memories = [], briefing = '', defaults = {}) {
  const texts = collectPreferenceTexts(memories, briefing);
  const combined = texts.join(' \n ').toLowerCase();

  const language = /\bhinglish\b/.test(combined)
    ? 'hinglish'
    : /\bhindi\b/.test(combined)
    ? 'hindi'
    : defaults.reminderLanguage || 'english';

  const isShort = /\b(short|brief|concise|one line|1 line)\b/.test(combined) || (!combined && defaults.reminderLength === 'short');
  const isFormal = (/\bformal\b/.test(combined) && !/\b(polite|friendly|warm)\b/.test(combined)) || (!combined && defaults.reminderTone === 'formal');
  const omitUpi = /\b(cash only|no upi|without upi|do not mention upi|don't mention upi)\b/.test(combined);

  const applied = texts.filter((t) =>
    /(remind|whatsapp|hinglish|hindi|english|tone|polite|formal|short|upi|cash|pay|sunday|due|thank)/i.test(t)
  );

  return { language, isShort, isFormal, omitUpi, applied };
}

export function buildReminderMessage(customer, shop, memories = [], briefing = '') {
  if (!customer) return { message: '', applied: [] };

  const amount = fmtINR(customer.balance);
  const shopName = shop?.shopName || 'our shop';
  const upi = shop?.upi?.trim();
  const prefs = detectReminderPreferences(memories, briefing, shop);
  const showUpi = Boolean(upi) && !prefs.omitUpi;

  if (prefs.language === 'hinglish') {
    if (prefs.isShort) {
      const upiPart = showUpi ? ` (UPI: ${upi})` : '';
      return {
        message: `Namaste ${customer.name} ji, ${shopName} par aapka ${amount} udhaar baki hai. Kripya payment kar dein${upiPart}. Dhanyavaad!`,
        applied: prefs.applied,
      };
    }
    const payLine = showUpi
      ? `Kripya apni suvidha anusar cash ya UPI (${upi}) se payment kar dein.`
      : 'Kripya apni suvidha anusar cash se payment kar dein.';
    return {
      message: `Namaste ${customer.name} ji, ${shopName} mein aapka ${amount} ka udhaar balance baki hai. ${payLine} Dhanyavaad!`,
      applied: prefs.applied,
    };
  }

  if (prefs.language === 'hindi') {
    const payLine = showUpi
      ? `कृपया अपनी सुविधा अनुसार नकद या UPI (${upi}) से भुगतान कर दें।`
      : 'कृपया अपनी सुविधा अनुसार नकद भुगतान कर दें।';
    return {
      message: `नमस्ते ${customer.name} जी, ${shopName} पर आपका ${amount} का बकाया है। ${payLine} धन्यवाद!`,
      applied: prefs.applied,
    };
  }

  const greeting = prefs.isFormal ? `Dear ${customer.name},` : `Namaste ${customer.name} ji,`;
  if (prefs.isShort) {
    const upiPart = showUpi ? ` via UPI (${upi}) or cash` : ' via cash';
    return {
      message: `${greeting} reminder for ${amount} pending at ${shopName}. Please pay${upiPart}. Thank you.`,
      applied: prefs.applied,
    };
  }

  const paymentPhrase = showUpi ? `cash or UPI (${upi})` : 'cash';
  return {
    message: `${greeting} your khata balance of ${amount} is pending at ${shopName}. You can pay via ${paymentPhrase}. Thank you!`,
    applied: prefs.applied,
  };
}
