import { createHmac } from 'node:crypto';
import { Geniffy } from 'geniffy';

const ALLOWED = Object.freeze({ language: ['hindi','hinglish','english','bengali'], tone: ['polite','friendly','formal'], length: ['short','standard'] });
const LABELS = Object.freeze({app:'khatabook', scope:'owner-telegram-preference'});
const keyFor = key => 'owner-telegram-' + key;
export function cleanOwnerPreferences(input) {
  return Object.fromEntries(Object.keys(ALLOWED).filter(key => ALLOWED[key].includes(input?.[key])).map(key => [key,input[key]]));
}

// Accept only a complete, explicit instruction; never send the original message to Geniffy.
export function extractOwnerPreferences(text) {
  if (typeof text !== 'string') return {};
  const value = text.normalize('NFKC').trim().toLowerCase().replace(/[.!?]+$/u, '');
  const match = /^(?:please\s+)?(hinglish|hindi|english|bengali)\s+(?:me|mein|main|in)\s+(?:hi\s+)?(?:baat|reply|answer|bol|bolo|batao)\s*(?:karo|kro|karna|do|dena)?$/u.exec(value)
    || /^(?:please\s+)?(?:reply|answer|speak|talk)\s+in\s+(hinglish|hindi|english|bengali)$/u.exec(value);
  return match ? { language: match[1] } : {};
}

// The router supplies a server-authenticated owner ID, never a chat-supplied space name.
export function createOwnerTelegramMemory({ ownerId, env = process.env, client } = {}) {
  const key = String(env.GENIFFY_ASSISTANT_SCOPE_KEY || '').trim();
  const apiKey = String(env.GENIFFY_ASSISTANT_API_KEY || env.GENIFFY_API_KEY || '').trim();
  if (env.GENIFFY_ASSISTANT_MEMORY_ENABLED !== '1' || key.length < 32 || !/^[1-9]\d{0,15}$/.test(ownerId || '') || (!client && !apiKey)) return null;
  const name = 'khatabook-owner-' + createHmac('sha256',key).update('owner-telegram-v1\0' + ownerId).digest('hex').slice(0,32);
  const service = client || new Geniffy({apiKey,timeout:3000,maxRetries:0});
  const memory = service.space(name);
  let pending = Promise.resolve();
  function sequential(fn) { const job = pending.then(fn,fn); pending = job.catch(() => {}); return job; }
  return {
    recall() { return sequential(async () => {
      const pairs = await Promise.all(Object.keys(ALLOWED).map(async key => {
        try {
          const item = await memory.sources.get({externalId:keyFor(key)});
          const labels = item?.labels;
          return [key, item?.status === 'learned' && labels?.app === LABELS.app && labels?.scope === LABELS.scope && labels?.key === key ? labels.value : null];
        } catch { return [key,null]; }
      }));
      return cleanOwnerPreferences(Object.fromEntries(pairs));
    }); },
    save(key, value) { return sequential(async () => {
      if (!Object.hasOwn(ALLOWED,key) || !ALLOWED[key].includes(value)) return false;
      try {
        const source = await memory.memories.add({text:'Owner reply ' + key + ': ' + value + '.',title:'Owner response preference',externalId:keyFor(key),labels:{...LABELS,key,value}});
        const learned = source?.status === 'learned' ? source : source?.id && await memory.sources.wait(source.id,{timeoutMs:2500,intervalMs:500});
        return learned?.status === 'learned';
      } catch { return false; }
    }); },
    forget() { return sequential(async () => {
      try { await service.forgetSpace(name); return true; } catch { return false; }
    }); },
  };
}
