import assert from 'node:assert/strict';
import test from 'node:test';
import { parseCounterTranscript } from '../src/services/counterParser.ts';

test('ad-hoc counter item appears with an editable per-packet assumption', () => {
  const result=parseCounterTranscript('3 packet ABC Biscuit 20 rupaye',[]);
  assert.equal(result.unparsed.length,0);
  assert.deepEqual(result.lines.map(({product_name,quantity_milli,amount_paise,basis_needs_review})=>
    ({product_name,quantity_milli,amount_paise,basis_needs_review})),
  [{product_name:'ABC Biscuit',quantity_milli:3000,amount_paise:2000,basis_needs_review:true}]);
});

test('explicit total remains exact instead of dividing into an imprecise unit rate', () => {
  const [line]=parseCounterTranscript('3 packet ABC Biscuit 20 rupaye total',[]).lines;
  assert.equal(line.price_basis,'line_total');
  assert.equal(line.amount_paise,2000);
  assert.equal(line.basis_needs_review,false);
});

test('Hindi amounts, unit conversion and catalog price resolve locally', () => {
  const catalog=[{id:'p1',name:'Maida',aliases:['मैदा'],unit_name:'kg',price_paise:10000}];
  const [line]=parseCounterTranscript('पांच सौ ग्राम मैदा',catalog).lines;
  assert.equal(line?.product_id,'p1');
  assert.equal(line?.quantity_milli,500);
  assert.equal(line?.amount_paise,10000);
});

test('price per bottle does not silently become a price per litre', () => {
  const [line]=parseCounterTranscript('2 litre mustard oil 100 rupees per bottle',[]).lines;
  assert.equal(line?.unit_needs_review,true);
  assert.equal(line?.amount_paise,null);
  assert.equal(line?.spoken_price,'₹100.00 per bottle');
});

test('uncataloged 500 grams at a per-kilo quote bills as half a kilo', () => {
  const [line]=parseCounterTranscript('500 gram maida 100 rupees per kilo',[]).lines;
  assert.equal(line?.product_name,'maida');
  assert.equal(line?.unit_name,'kg');
  assert.equal(line?.quantity_milli,500);
  assert.equal(line?.amount_paise,10000);
  assert.equal(line?.basis_needs_review,false);
});

test('wholesale carton and retail packet lines stay separate', () => {
  const result=parseCounterTranscript('5 peti Fortune Oil 1400 rupaye, 1 kg Tata Salt 28 rupaye',[]);
  assert.equal(result.lines.length,2);
  assert.equal(result.lines[0]?.unit_name,'peti');
  assert.equal(result.lines[1]?.product_name,'Tata Salt');
});
