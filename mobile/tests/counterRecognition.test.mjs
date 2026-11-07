import assert from 'node:assert/strict';
import test from 'node:test';
import { betterCounterAlternative, counterTranscriptQuality, parseCounterTranscript } from '../src/services/counterParser.ts';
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
