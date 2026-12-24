import assert from 'node:assert/strict';
import { describe, it } from 'node:test';
import { hasBackup, payoutBody } from './payout-form.js';

const bank = { payoutMethod: 'bank', promptpayId: null, bankCode: 'kbank', bankAccountNo: '1234567890', accountName: 'บจก. ทดสอบ' };
const typed = { payoutMethod: 'promptpay', promptpayId: '081-234 5678', bankCode: 'kbank', bankAccountNo: '123-4-56789-0', accountName: ' บจก. ทดสอบ ' };
const sent = { payoutMethod: 'promptpay', promptpayId: '0812345678', bankCode: 'kbank', bankAccountNo: '1234567890', accountName: 'บจก. ทดสอบ' };

describe('what the payout form sends', () => {
  it('from a bank account to PromptPay: the account stays as the backup, on the page and in what is sent', () => {
    assert.equal(hasBackup(bank), true);
    assert.deepEqual(payoutBody(typed, bank), sent);
  });
  it('a backup stays until the owner clears it', () => {
    assert.deepEqual(payoutBody(typed, { ...bank, payoutMethod: 'promptpay' }), sent);
    assert.deepEqual(payoutBody({ ...typed, bankCode: '', bankAccountNo: '' }, bank), { ...sent, bankCode: null, bankAccountNo: '' });
  });
  it('a bank account typed and never saved goes nowhere once PromptPay is chosen', () => {
    for (const saved of [null, undefined, { ...bank, payoutMethod: 'promptpay', bankCode: null, bankAccountNo: null }]) {
      assert.equal(hasBackup(saved), false);
      assert.deepEqual(payoutBody(typed, saved), { ...sent, bankCode: null, bankAccountNo: '' });
    }
  });
  it('to a bank account: no PromptPay number', () => {
    assert.deepEqual(payoutBody({ ...typed, payoutMethod: 'bank' }, null), { ...sent, payoutMethod: 'bank', promptpayId: '' });
  });
});
