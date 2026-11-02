import assert from 'node:assert/strict';
import { test } from 'node:test';
import { nextDispatch, paymentSummary } from './businessRules.js';

test('partial payments leave the exact outstanding amount in paise',()=>{
  assert.deepEqual(paymentSummary(10001n,7000n),
    {paid_paise:7000,outstanding_paise:3001,payment_status:'partial'});
  assert.equal(paymentSummary(10001n,10001n).payment_status,'paid');
  assert.equal(paymentSummary(10001n,0n).payment_status,'unpaid');
  assert.throws(()=>paymentSummary(10001n,10002n));
  assert.throws(()=>paymentSummary(10001n,-1n));
});

test('placing an order cannot mark it delivered',()=>{
  assert.equal(nextDispatch('pending'),'packed');
  assert.equal(nextDispatch('packed'),'dispatched');
  assert.equal(nextDispatch('dispatched'),'delivered');
  assert.equal(nextDispatch('delivered'),null);
});
