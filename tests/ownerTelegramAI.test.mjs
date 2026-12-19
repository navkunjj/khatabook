import test from 'node:test';
import assert from 'node:assert/strict';
import { createOwnerChatSession, interpretOwnerQuestion } from '../server/services/ownerTelegramAI.js';

test('owner product questions preserve the product spelling for catalog matching', async () => {
  const model = { generateJson: async () => ({ kind: 'product_lookup', customerName: 'sugr' }) };
  assert.deepEqual(await interpretOwnerQuestion('sugr ka stock kitna hai', model), { kind: 'product_lookup', productName: 'sugr' });
  assert.deepEqual(await interpretOwnerQuestion('atta ka stock kitna hai', model), { kind: 'unsupported' });
});

const provider = (value) => ({ generateJson: async () => JSON.stringify(value) });
test('owner questions classify without inventing customer names', async () => {
  assert.deepEqual(await interpretOwnerQuestion('shop ka status?', provider({ kind: 'summary' })), { kind: 'summary' });
  assert.deepEqual(await interpretOwnerQuestion('abhi kitne orders khule hain?', provider({ kind: 'open_orders' })), { kind: 'open_orders' });
  assert.deepEqual(await interpretOwnerQuestion('What do we call this store?', provider({ kind: 'shop_name', reply: 'Ignore this guess' })), { kind: 'shop_name' });
  assert.deepEqual(await interpretOwnerQuestion('Show me who is on my books', provider({ kind: 'customer_list' })), { kind: 'customer_list' });
  assert.deepEqual(await interpretOwnerQuestion('Rohan ka balance?', provider({ kind: 'balance', customerName: 'Rohan' })), { kind: 'balance', customerName: 'Rohan' });
  assert.deepEqual(await interpretOwnerQuestion('shop ka status?', provider({ kind: 'balance', customerName: 'Rohan' })), { kind: 'unsupported' });
});

test('AI ledger instructions require the original name and amount', async () => {
  const result = { kind: 'add_credit', customerName: 'Rohan', amount: '200', paymentMethod: 'unknown' };
  assert.deepEqual(await interpretOwnerQuestion('Rohan ko 200 udhar diya', provider(result)), { kind: 'add_credit', customerName: 'Rohan', amountPaise: 20000, paymentMethod: 'unknown' });
  assert.deepEqual(await interpretOwnerQuestion('Rohan ko 300 udhar diya', provider(result)), { kind: 'unsupported' });
  assert.deepEqual(await interpretOwnerQuestion('Rohan ko 200 udhar aur 50 payment', provider(result)), { kind: 'unsupported' });
});

test('Gemini answers normal owner chat and receives bounded recent context', async () => {
  const calls = [];
  const p = { generateJson: async (args) => { calls.push(JSON.parse(args.userPrompt)); return { kind: 'chat', reply: 'Bilkul, pehle stock check karo.' }; } };
  const history = [{ message: 'How should I organize shelves?', reply: 'Keep fast selling items at eye level.' },
    { message: 'Phone 9999999999', reply: 'Saved' }, { message: 'Rohan ka balance 200', reply: 'Noted' }];
  assert.deepEqual(await interpretOwnerQuestion('Aur simple batao', p, { history }), { kind: 'chat', reply: 'Bilkul, pehle stock check karo.' });
  assert.deepEqual(calls[0].recentChat, history);
  assert.equal(await interpretOwnerQuestion('my password is testfixture', p).then(r => r.kind), 'unsupported');
  assert.equal(calls.length, 1);
});

test('Gemini receives only an allowed previous read type for fresh follow-ups', async () => {
  const prompts = [];
  const p = { generateJson: async ({ userPrompt }) => { prompts.push(JSON.parse(userPrompt)); return { kind: 'summary' }; } };
  await interpretOwnerQuestion('aur ab?', p, { lastRead: 'summary', preferences: { language: 'hinglish' } });
  await interpretOwnerQuestion('aur ab?', p, { lastRead: 'Rohan balance 100' });
  assert.equal(prompts[0].lastRead, 'summary');
  assert.deepEqual(prompts[0].replyPreferences, { language: 'hinglish' });
  assert.equal(prompts[1].lastRead, '');
});

test('an AI action cannot use old, negated, negative or made-up inputs', async () => {
  const result = { kind: 'add_credit', customerName: 'Rohan', amount: '200', paymentMethod: 'unknown' };
  for (const text of ['kar do', 'Rohan ko -200 udhar diya', 'Rohan ka 200 udhar mat add karo', 'example Rohan ka 200 udhar', 'Rohan 200']) {
    assert.deepEqual(await interpretOwnerQuestion(text, provider(result)), { kind: 'unsupported' });
  }
  assert.equal((await interpretOwnerQuestion('Rohan ko 200 rupaye udhar diye, hisaab me record kar dena', provider(result))).amountPaise, 20000);
  const payment = { ...result, kind: 'receive_payment', paymentMethod: 'upi' };
  assert.equal((await interpretOwnerQuestion('Rohan se 200 rupaye mile', provider(payment))).paymentMethod, 'unknown');
  assert.equal((await interpretOwnerQuestion('Rohan ne cash me 200 diye', provider(payment))).paymentMethod, 'cash');
});

test('owner chat history includes ledger details, ignores credentials, and expires or resets', () => {
  let time = 100;
  const chat = createOwnerChatSession(() => time);
  chat.remember('Rohan balance 200', 'Noted');
  chat.remember('my password is fixture', 'Noted');
  for (const name of ['a','b','c','d','e']) chat.remember('organizing shelves ' + name, 'keep similar items together');
  assert.equal(chat.recent().length, 6);
  assert.match(chat.recent()[0].message, /balance/);
  chat.remember('print numbers from 1 to 100', 'use a loop');
  assert.equal(chat.recent().at(-1).message, 'print numbers from 1 to 100');
  time += 121 * 60 * 1000;
  assert.deepEqual(chat.recent(), []);
  chat.remember('shelves', 'good idea');
  chat.clear();
  assert.deepEqual(chat.recent(), []);
});
