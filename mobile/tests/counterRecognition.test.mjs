import assert from 'node:assert/strict';
import test from 'node:test';
import { betterCounterAlternative, counterNeedsCloudCheck, counterPriceConflicts, counterTranscriptQuality,
  parseCounterTranscript, selectCounterRecognition } from '../src/services/counterParser.ts';
import { calculateCounterAmounts } from '../src/services/counterMath.ts';

test('correctly heard Samsung order is complete after local parsing',()=>{
  const native='2 किलो चना दाल ₹84 किलो 1 लीटर सरसों का तेल 160 रुपए लीटर तीन पीस साबुन के ₹28 एक पीस';
  assert.deepEqual(counterTranscriptQuality(native,[]),
    {lineCount:3,complete:3,unparsed:0,needsReview:false});
  assert.equal(betterCounterAlternative(native,'2 किलो चना दाल बिना भाव, साबुन 28 रुपये',[]),false);
  const total=parseCounterTranscript(native,[]).lines.reduce((sum,line)=>sum+
    calculateCounterAmounts({quantity_milli:line.quantity_milli,amount_paise:line.amount_paise,
      discount_bps:0,price_basis:line.price_basis}).total_paise,0);
  assert.equal(total,41200);
});

test('an alternative with all missing rates recovered can be offered for review',()=>{
  const native='2 किलो चना दाल, 1 लीटर सरसों तेल';
  const checked='2 किलो चना दाल 84 रुपये किलो, 1 लीटर सरसों तेल 160 रुपये लीटर';
  assert.equal(betterCounterAlternative(native,checked,[]),true);
});

test('confirmed Goodrick tea mishearing is corrected only in tea context',()=>{
  const tea=parseCounterTranscript('दो पैकेट गुडरी चाय 80 रुपये पैकेट',[]).lines[0];
  assert.equal(tea.product_name,'Goodrick tea');
  assert.equal(tea.amount_paise,8000);
  assert.equal(parseCounterTranscript('दो पीस गुडरी 80 रुपये पीस',[]).lines[0].product_name,'गुडरी');
  assert.equal(parseCounterTranscript('2 packet gidik tea 80 rupees packet',[]).lines[0].product_name,'Goodrick tea');
  const live=parseCounterTranscript('teen packet godik chai pachas rupay per packet',[]).lines[0];
  assert.equal(live.product_name,'Goodrick tea');
  assert.equal(live.amount_paise,5000);
  assert.equal(parseCounterTranscript('तीन पैकेट गोडिक चाय 50 रुपये पैकेट',[]).lines[0].product_name,'Goodrick tea');
  const catalog=[{id:'tea',name:'Goodrick tea',aliases:[],unit_name:'packet',price_paise:8000}];
  assert.equal(parseCounterTranscript('दो पैकेट गुडरी चाय 80 रुपये पैकेट',catalog).lines[0].product_id,'tea');
});

test('native alternatives favor a catalog match without changing the quantity or rate',()=>{
  const catalog=[{id:'tea',name:'Goodrick tea',aliases:[],unit_name:'packet',price_paise:8000}];
  const results=[
    {transcript:'2 packet gudri tea 80 rupees packet',confidence:0.8},
    {transcript:'2 packet Goodrick tea 80 rupees packet',confidence:0.65}
  ];
  assert.equal(selectCounterRecognition(results,catalog)?.transcript,results[1].transcript);
  assert.equal(selectCounterRecognition([results[0],
    {transcript:'3 packet Goodrick tea 80 rupees packet',confidence:0.9}],catalog)?.transcript,
    results[0].transcript);
  assert.equal(selectCounterRecognition([results[0],
    {transcript:'2 packet Goodrick tea 800 rupees packet',confidence:0.9}],catalog)?.transcript,
    results[0].transcript);
});

test('different Android price candidates require a visible choice without changing the item',()=>{
  const primary='2 किलो तारामीरा 15 रुपये किलो';
  const variants=['2 किलो तारामीरा 125 रुपये किलो',
    '3 किलो तारामीरा 125 रुपये किलो','2 किलो मैदा 125 रुपये किलो'];
  const conflicts=counterPriceConflicts(primary,variants,[]);
  assert.deepEqual([...conflicts.entries()],[[0,[1500,12500]]]);
});

test('Whisper checks uncertain drafts and leaves a complete fast draft alone',()=>{
  assert.equal(counterNeedsCloudCheck('2 किलो चना दाल 84 रुपये किलो',[],0.8),false);
  assert.equal(counterNeedsCloudCheck('2 किलो चना दाल',[],0.8),true);
  assert.equal(counterNeedsCloudCheck('2 किलो चना दाल 84 रुपये किलो',[],0.4),true);
  const mismatch='तीन किलो रुचि तेल 50 रुपये प्रति लीटर';
  assert.equal(parseCounterTranscript(mismatch,[]).lines[0]?.unit_needs_review,true);
  assert.equal(counterNeedsCloudCheck(mismatch,[],0.8),false);
  const reverse='तीन लीटर रुचि तेल 50 रुपये प्रति किलो';
  assert.equal(parseCounterTranscript(reverse,[]).lines[0]?.unit_needs_review,true);
  assert.equal(counterNeedsCloudCheck(reverse,[],0.8),false);
  const roman='teen kilo ruchi ka tel pachas ruppee per liter';
  assert.equal(parseCounterTranscript(roman,[]).lines[0]?.unit_needs_review,true);
  assert.equal(counterNeedsCloudCheck(roman,[],0.8),false);
});
