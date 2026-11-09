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

test('price-first wording bills the spoken amount as the whole line across products and units',()=>{
  const result=parseCounterTranscript('100 रुपये की 2 किलो मसूर दाल, ₹75 की 3 पैकेट बिस्कुट, 60 rupees for 2 litre oil',[]);
  assert.equal(result.unparsed.length,0);
  assert.deepEqual(result.lines.map((line)=>[line.product_name,line.quantity_milli,line.unit_name,
    line.price_basis,line.amount_paise,line.basis_needs_review]),[
    ['मसूर दाल',2000,'kg','line_total',10000,false],
    ['बिस्कुट',3000,'packet','line_total',7500,false],
    ['oil',2000,'L','line_total',6000,false]
  ]);
  const words=parseCounterTranscript('सौ रुपये की दो किलो चीनी',[]).lines[0];
  assert.equal(words?.amount_paise,10000);
  assert.equal(words?.quantity_milli,2000);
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

test('live Android transcript without commas separates priced items', () => {
  const result=parseCounterTranscript('दो किलो चीनी 45 रुपये प्रति किलो तीन लीटर रिफाइंड तेल 140 रुपये प्रति लीटर',[]);
  assert.deepEqual(result.lines.map((line)=>[line.product_name,line.quantity_milli,line.amount_paise]),
    [['चीनी',2000,4500],['रिफाइंड तेल',3000,14000]]);
});

test('Samsung transcript keeps ₹84 as a price and one piece as a rate unit',()=>{
  const result=parseCounterTranscript('2 किलो चना दाल ₹84 किलो 1 लीटर सरसों का तेल 160 रुपए लीटर तीन पीस साबुन के ₹28 एक पीस',[]);
  assert.equal(result.unparsed.length,0);
  assert.deepEqual(result.lines.map((line)=>[line.product_name,line.unit_name,line.quantity_milli,line.amount_paise]),
    [['चना दाल','kg',2000,8400],['सरसों तेल','L',1000,16000],['साबुन','pc',3000,2800]]);
  assert.equal(result.lines.every((line)=>!line.basis_needs_review&&!line.unit_needs_review),true);
});

test('comma before an oil price keeps the price with its item',()=>{
  const result=parseCounterTranscript('4 किलो चीनी ₹90 किलो 5 लीटर महाकोश ऑयल, ₹100 लीटर',[]);
  assert.equal(result.unparsed.length,0);
  assert.deepEqual(result.lines.map((line)=>[line.product_name,line.quantity_milli,line.amount_paise]),
    [['चीनी',4000,9000],['महाकोश ऑयल',5000,10000]]);
});

test('a pause between an unfinished product and price keeps one bill item',()=>{
  const heard='दो किलो तारामीरा, सौ रुपये किलो, तीन पीस साबुन, ₹28 प्रति पीस';
  const parsed=parseCounterTranscript(heard,[]);
  assert.equal(parsed.unparsed.length,0);
  assert.deepEqual(parsed.lines.map((line)=>[line.product_name,line.quantity_milli,
    line.amount_paise,line.unit_name]),[
    ['तारामीरा',2000,10000,'kg'],['साबुन',3000,2800,'pc']]);
  const numeric=parseCounterTranscript('2 kilo tarameera, 100 rupaye, 3 kg sugar 45 rupaye',[]);
  assert.equal(numeric.lines.length,2);
  assert.equal(numeric.lines[0]?.product_name,'tarameera');
  assert.equal(numeric.lines[0]?.amount_paise,10000);
  assert.equal(numeric.lines[1]?.product_name,'sugar');
  assert.equal(numeric.lines[1]?.amount_paise,4500);
});

test('a price after a completed item never silently changes that item',()=>{
  const parsed=parseCounterTranscript('2 किलो चीनी 45 रुपये किलो, 100 रुपये',[]);
  assert.equal(parsed.lines[0]?.amount_paise,4500);
  assert.deepEqual(parsed.unparsed,['100 रुपये']);
  const next=parseCounterTranscript('2 किलो चीनी 45 रुपये किलो, ₹100 की 2 किलो मसूर',[]);
  assert.deepEqual(next.lines.map((line)=>[line.product_name,line.price_basis,line.amount_paise]),
    [['चीनी','per_unit',4500],['मसूर','line_total',10000]]);
});

test('kg and litre in one unpunctuated sentence stay as separate items',()=>{
  const result=parseCounterTranscript('2 किलो चीनी 45 किलो 1 लीटर तेल 160 लीटर',[]);
  assert.equal(result.unparsed.length,0);
  assert.deepEqual(result.lines.map((line)=>[line.product_name,line.unit_name,
    line.quantity_milli,line.amount_paise,line.unit_needs_review]),
    [['चीनी','kg',2000,4500,false],['तेल','L',1000,16000,false]]);
  const withoutRates=parseCounterTranscript('2 kg sugar 45 1 litre oil 160',[]);
  assert.deepEqual(withoutRates.lines.map((line)=>[line.product_name,line.unit_name,line.amount_paise]),
    [['sugar','kg',4500],['oil','L',16000]]);
  assert.equal(withoutRates.lines[0]?.basis_needs_review,true);
});

test('common ASR kilo spelling remains a weight unit', () => {
  const [line]=parseCounterTranscript('चार किल्लो मैदा 40 रुपये किलो',[]).lines;
  assert.equal(line?.product_name,'मैदा');
  assert.equal(line?.unit_name,'kg');
  assert.equal(line?.quantity_milli,4000);
});

test('currency symbol before rate is not appended to the product name', () => {
  const [line]=parseCounterTranscript('2 packets biscuit at ₹28.50',[]).lines;
  assert.equal(line?.product_name,'biscuit');
  assert.equal(line?.amount_paise,2850);
  assert.equal(line?.quantity_milli,2000);
  assert.equal(line?.basis_needs_review,false);
});

test('spoken fractions and round-hundred prices preserve the intended values',()=>{
  const [line]=parseCounterTranscript('पौने 2 किलो चावल 100 रुपये किलो',[]).lines;
  assert.equal(line?.quantity_milli,1750);
  assert.equal(line?.amount_paise,10000);
  const second=parseCounterTranscript('1 किलो चावल साढ़े 300 रुपये किलो',[]).lines[0];
  assert.equal(second?.amount_paise,35000);
  assert.equal(parseCounterTranscript('1 किलो चावल पौने 200 रुपये किलो',[]).lines[0]?.amount_paise,17500);
  assert.equal(parseCounterTranscript('1 किलो चावल डेढ़ 100 रुपये किलो',[]).lines[0]?.amount_paise,15000);
  assert.equal(parseCounterTranscript('1 किलो चावल सवा 100 रुपये किलो',[]).lines[0]?.amount_paise,12500);
});

test('spoken साढ़े नौ and the Android 9:30 quantity rendering both mean 9.5 kg',()=>{
  for(const heard of ['साढ़े नौ किलो चावल 80 रुपये किलो',
    'साडे नौ किलो चावल 80 रुपये किलो','9:30 किलो चावल 80 रुपये किलो']) {
    const [line]=parseCounterTranscript(heard,[]).lines;
    assert.equal(line?.quantity_milli,9500,heard);
    assert.equal(line?.unit_name,'kg',heard);
    assert.equal(line?.amount_paise,8000,heard);
  }
  assert.equal(parseCounterTranscript('9:30 बजे दुकान खोलो',[]).lines.length,0);
});

test('clock-style half quantity and an explicit rate unit recover a dropped quantity unit',()=>{
  const [line]=parseCounterTranscript('4:30 मैदा 160 रुपये प्रति किलो',[]).lines;
  assert.equal(line?.product_name,'मैदा');
  assert.equal(line?.quantity_milli,4500);
  assert.equal(line?.unit_name,'kg');
  assert.equal(line?.amount_paise,16000);
  assert.equal(line?.basis_needs_review,false);
  assert.equal(parseCounterTranscript('4:30 बजे दुकान खोलो',[]).lines.length,0);
});

test('clearly transcribed one hundred twenty-five and one hundred fifty-five retain the full price',()=>{
  assert.equal(parseCounterTranscript('2 किलो तारामीरा एक सौ पच्चीस रुपये किलो',[])
    .lines[0]?.amount_paise,12500);
  assert.equal(parseCounterTranscript('2 किलो तारामीरा एक सौ पचपन रुपये किलो',[])
    .lines[0]?.amount_paise,15500);
});
