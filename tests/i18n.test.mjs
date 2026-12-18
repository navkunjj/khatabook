import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import {
  formatLedgerText,
  formatMessage,
  normalizeUiLanguage,
  translate,
  UI_LANGUAGES,
} from '../src/utils/i18n.js';

describe('Website UI Language (English)', () => {
  it('normalizes website language to English only', () => {
    assert.deepEqual(UI_LANGUAGES, ['english']);
    assert.equal(normalizeUiLanguage('english'), 'english');
    assert.equal(normalizeUiLanguage('hinglish'), 'english');
    assert.equal(normalizeUiLanguage(undefined), 'english');
  });

  it('uses pure English accounting and navigation labels without Hinglish terms', () => {
    assert.equal(translate('english', 'lenaHai'), 'To Receive');
    assert.equal(translate('english', 'denaHai'), 'To Pay');
    assert.equal(translate('english', 'giveUdhaar'), 'Give Credit');
    assert.equal(translate('english', 'udhaarDiyaBtn'), '+ Credit Given');
    assert.equal(translate('english', 'paymentMilaBtn'), '+ Payment Received');
    assert.equal(translate('english', 'viewHisaab'), 'View Ledger');
    assert.equal(translate('english', 'customerHisaab'), 'Customer Ledger');
    assert.equal(translate('english', 'udhaar'), 'Credit');
    assert.equal(translate('english', 'jama'), 'Payment');
    assert.equal(
      translate('english', 'giveUdhaarTo', { name: 'Ramesh' }),
      'Give Credit to Ramesh'
    );
    assert.equal(formatMessage('Total {count}', { count: 5 }), 'Total 5');
  });

  it('normalizes legacy stored Udhaar/Jama text to pure English for display', () => {
    assert.equal(formatLedgerText('19 Dec 2026, 1:15 am IST · Jama ₹60'), '19 Dec 2026, 1:15 am IST · Payment ₹60');
    assert.equal(formatLedgerText('15 Dec · Udhaar ₹500'), '15 Dec · Credit ₹500');
    assert.equal(formatLedgerText('Udhaar given'), 'Credit given');
  });
});
