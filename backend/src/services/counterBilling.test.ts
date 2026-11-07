import assert from 'node:assert/strict';
import test from 'node:test';
import { calculateCounterLine } from './counterBilling.js';

test('counter per-unit and exact line-total prices use integer paise', () => {
  assert.deepEqual(calculateCounterLine({ quantity_milli: 3000, price_basis: 'per_unit',
    rate_paise: 2000, discount_bps: 0 }),
  { gross_paise: 6000, discount_paise: 0, total_paise: 6000 });
  assert.deepEqual(calculateCounterLine({ quantity_milli: 3000, price_basis: 'line_total',
    line_total_paise: 2000, discount_bps: 0 }),
  { gross_paise: 2000, discount_paise: 0, total_paise: 2000 });
});

test('counter line discount rounds half-up to the nearest paise', () => {
  assert.deepEqual(calculateCounterLine({ quantity_milli: 1000, price_basis: 'line_total',
    line_total_paise: 105, discount_bps: 1000 }),
  { gross_paise: 105, discount_paise: 11, total_paise: 94 });
});
