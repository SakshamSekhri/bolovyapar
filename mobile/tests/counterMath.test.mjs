import assert from 'node:assert/strict';
import test from 'node:test';
import { calculateCounterAmounts as bill } from '../src/services/counterMath.ts';

test('two packets at ₹28.50 and quantity edit use exact paise',()=>{
  const input={quantity_milli:2000,amount_paise:2850,discount_bps:0,price_basis:'per_unit'};
  assert.equal(bill(input).total_paise,5700);
  assert.equal(bill({...input,quantity_milli:3000}).total_paise,8550);
});

test('discount rounds half up and simple slip includes no extra GST',()=>{
  assert.deepEqual(bill({quantity_milli:1000,amount_paise:10000,discount_bps:500,
    price_basis:'per_unit'}),{gross_paise:10000,discount_paise:500,
    taxable_paise:9500,cgst_paise:0,sgst_paise:0,igst_paise:0,total_paise:9500});
});

test('formal GST math splits intrastate and computes interstate in integer paise',()=>{
  const input={quantity_milli:1000,amount_paise:10000,discount_bps:0,
    price_basis:'per_unit',gst_rate_bps:1800};
  assert.deepEqual([bill(input,'intra').cgst_paise,bill(input,'intra').sgst_paise,
    bill(input,'intra').total_paise],[900,900,11800]);
  assert.deepEqual([bill(input,'inter').igst_paise,bill(input,'inter').total_paise],[1800,11800]);
});

test('fractional quantity and half-paise are rounded half up',()=>{
  assert.equal(bill({quantity_milli:250,amount_paise:101,discount_bps:0,
    price_basis:'per_unit'}).gross_paise,25);
  assert.equal(bill({quantity_milli:500,amount_paise:101,discount_bps:0,
    price_basis:'per_unit'}).gross_paise,51);
});
