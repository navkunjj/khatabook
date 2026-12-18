import test from 'node:test';
import assert from 'node:assert/strict';
import { interpretOwnerQuestion } from '../server/services/ownerTelegramAI.js';

const provider = (value) => ({ generateJson: async () => JSON.stringify(value) });
test('owner questions classify without inventing customer names', async () => {
  assert.deepEqual(await interpretOwnerQuestion('shop ka status?', provider({ kind: 'summary' })), { kind: 'summary' });
  assert.deepEqual(await interpretOwnerQuestion('Rohan ka balance?', provider({ kind: 'balance', customerName: 'Rohan' })), { kind: 'balance', customerName: 'Rohan' });
  assert.deepEqual(await interpretOwnerQuestion('shop ka status?', provider({ kind: 'balance', customerName: 'Rohan' })), { kind: 'unsupported' });
});

test('AI ledger instructions require the original name and amount', async () => {
  const result = { kind: 'add_credit', customerName: 'Rohan', amount: '200', paymentMethod: 'unknown' };
  assert.deepEqual(await interpretOwnerQuestion('Rohan ko 200 udhar diya', provider(result)), { kind: 'add_credit', customerName: 'Rohan', amountPaise: 20000, paymentMethod: 'unknown' });
  assert.deepEqual(await interpretOwnerQuestion('Rohan ko 300 udhar diya', provider(result)), { kind: 'unsupported' });
  assert.deepEqual(await interpretOwnerQuestion('Rohan ko 200 udhar aur 50 payment', provider(result)), { kind: 'unsupported' });
});
