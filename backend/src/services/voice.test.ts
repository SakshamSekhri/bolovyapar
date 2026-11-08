import assert from 'node:assert/strict';
import test from 'node:test';
import { matchExtraction, normalizeMarketExtraction, recoverVoiceFieldsWithBackup, suspectWhisperResult, transcribeWithFallback, whisperPrompt, type AudioSample, type Extraction, type SpeechProvider } from './voice.js';
import { evidenceClip, itemPlaybackClips, selectSpeechRanges, speechPlaybackRanges } from './processVoiceOrder.js';
import { activeAudioRanges, detectAudioPlaybackRanges } from './audioPlaybackRanges.js';
import { calculateLine } from './billing.js';

test('review clip follows exact spoken item evidence and avoids a different item', () => {
  const words = [
    { word: 'तीन', start: 0.2, end: 0.5 }, { word: 'किलो', start: 0.5, end: 0.9 },
    { word: 'राजमा', start: 0.9, end: 1.4 }, { word: '120', start: 1.4, end: 1.9 },
    { word: 'रुपये', start: 1.9, end: 2.3 }, { word: 'तेल', start: 4.0, end: 4.4 }
  ];
  assert.deepEqual(evidenceClip('किलो राजमा 120 रुपये', words), { start_sec: 0, end_sec: 3 });
  assert.equal(evidenceClip('किलो चीनी 120 रुपये', words), null);
});

test('review playback skips long silence while preserving speech edges', () => {
  assert.deepEqual(speechPlaybackRanges([
    { word: 'मैदा', start: 2, end: 2.4 },
    { word: 'किलो', start: 2.5, end: 2.9 },
    { word: 'तेल', start: 7, end: 7.4 }
  ]), [
    { start_sec: 1.7, end_sec: 3.3 },
    { start_sec: 6.7, end_sec: 7.8 }
  ]);
  assert.deepEqual(speechPlaybackRanges(undefined), []);
});

test('review playback skips a five-second pause and keeps item clips separate', () => {
  const pcm = Buffer.alloc(16000 * 8 * 2);
  for (const [start, end] of [[0.5, 1.5], [6.5, 7.5]] as [number, number][])
    for (let frame = Math.round(start * 16000); frame < end * 16000; frame++)
      pcm.writeInt16LE(frame % 2 ? 7000 : -7000, frame * 2);
  const ranges = activeAudioRanges(pcm);
  assert.equal(ranges.length, 2);
  assert.ok(ranges[0]!.end_sec < 2);
  assert.ok(ranges[1]!.start_sec > 6);
  const clips = itemPlaybackClips([{ evidence: 'पहला उत्पाद' }, { evidence: 'दूसरा उत्पाद' }], undefined, ranges);
  assert.deepEqual(clips, ranges);
  const estimated = itemPlaybackClips([{ evidence: 'पहला' }, { evidence: 'दूसरा' },
    { evidence: 'तीसरा' }], undefined, ranges);
  assert.equal(estimated.length, 3);
  assert.ok(estimated.every((clip) => clip && clip.approximate && clip.end_sec > clip.start_sec));
  assert.ok(estimated[0]!.end_sec < estimated[2]!.start_sec);
  const anchored = itemPlaybackClips([{ evidence: '', product_name: 'मैदा' },
    { evidence: '', product_name: 'तेल' }], [
    { word: 'दो', start: 0, end: 0.2 }, { word: 'किलो', start: 0.3, end: 0.5 },
    { word: 'मैदा', start: 0.6, end: 0.9 }, { word: 'सौ', start: 1.0, end: 1.3 },
    { word: 'एक', start: 2.0, end: 2.2 }, { word: 'लीटर', start: 2.3, end: 2.5 },
    { word: 'तेल', start: 2.6, end: 2.9 }, { word: 'पचास', start: 3.0, end: 3.5 }
  ], []);
  assert.ok(anchored[0] && anchored[0].end_sec < 2.6);
  assert.ok(anchored[1] && anchored[1].start_sec < 2.6);
});

test('item audio uses chosen transcription timing when Whisper words differ', () => {
  const chosenWords = [
    { word: 'दो', start: 0, end: 0.4 }, { word: 'किलो', start: 0.4, end: 0.8 },
    { word: 'चीनी', start: 0.8, end: 1.2 }, { word: 'अस्सी', start: 1.2, end: 1.6 },
    { word: 'पाँच', start: 6, end: 6.3 }, { word: 'किलो', start: 6.3, end: 6.6 },
    { word: 'सूजी', start: 6.6, end: 7 }, { word: 'सौ', start: 7, end: 7.4 }
  ];
  const clips = itemPlaybackClips([{ evidence: 'दो किलो चीनी अस्सी', product_name: 'चीनी' },
    { evidence: 'पाँच किलो सूजी सौ', product_name: 'सूजी' }], chosenWords,
  [{ start_sec: 0, end_sec: 2 }, { start_sec: 6, end_sec: 8 }], true);
  assert.ok(clips[0] && clips[0].approximate && clips[0].end_sec < 4);
  assert.ok(clips[1] && clips[1].approximate && clips[1].start_sec >= 5);
});

test('review chooses an analyzed long pause when the phone meter produced one continuous range', () => {
  const client = [{ start_sec: 0, end_sec: 8 }];
  const analyzed = [{ start_sec: 0.2, end_sec: 1.7 }, { start_sec: 6.2, end_sec: 7.8 }];
  assert.deepEqual(selectSpeechRanges(client, analyzed, client), analyzed);
});

test('review playback skips opening silence even when the phone meter begins at zero', () => {
  assert.deepEqual(selectSpeechRanges([{ start_sec: 0, end_sec: 9 }],
    [{ start_sec: 2.1, end_sec: 3.4 }, { start_sec: 6, end_sec: 8.5 }], []),
  [{ start_sec: 2.1, end_sec: 3.4 }, { start_sec: 6, end_sec: 8.5 }]);
  assert.deepEqual(selectSpeechRanges([{ start_sec: 0, end_sec: 3 }, { start_sec: 6, end_sec: 8 }],
    [{ start_sec: 2, end_sec: 3 }, { start_sec: 6, end_sec: 8 }], []),
  [{ start_sec: 2, end_sec: 3 }, { start_sec: 6, end_sec: 8 }]);
});

test('price-first spoken amount stays a line total for different products and units', () => {
  for (const [text, product, quantity, unit, total, rate] of [
    ['100 रुपये की 2 किलो मसूर दाल', 'मसूर दाल', 2, 'किलो', 100, 5000],
    ['₹100 की 2 किलो मसूर दाल', 'मसूर दाल', 2, 'किलो', 100, 5000],
    ['75 रुपये के 3 पैकेट बिस्कुट', 'बिस्कुट', 3, 'पैकेट', 75, 2500],
    ['60 rupees for 2 litre oil', 'oil', 2, 'litre', 60, 3000]
  ] as const) {
    const extracted = { ...sample.items[0]!, product_name: product, quantity, unit_name: unit,
      rate: total, rate_unit: unit, price_basis: 'per_unit' as const, spoken_total: null,
      evidence: text };
    const normalized = normalizeMarketExtraction({ ...sample, items: [extracted] }, text);
    assert.equal(normalized.items[0]?.price_basis, 'line_total', text);
    assert.equal(normalized.items[0]?.spoken_total, total, text);
    const matched = matchExtraction(normalized, text, [], []).lines[0]!;
    assert.equal(matched.rate_paise, rate, text);
    assert.match(matched.issues.join(' '), /check the whole-line price/, text);
  }
  const thirds = '100 रुपये के 3 पैकेट बिस्कुट';
  const item = { ...sample.items[0]!, product_name: 'बिस्कुट', quantity: 3,
    unit_name: 'पैकेट', rate: null, rate_unit: null, price_basis: 'line_total' as const,
    spoken_total: 100, evidence: thirds };
  const matched = matchExtraction(normalizeMarketExtraction({ ...sample, items: [item] }, thirds),
    thirds, [], []).lines[0]!;
  assert.equal(matched.rate_paise, 3333);
  assert.equal(calculateLine({ quantity_milli: matched.quantity_milli!, rate_paise: matched.rate_paise!,
    line_total_paise: 10000, discount_bps: 0, gst_rate_bps: 0 }, 'none').gross_paise, 10000);
});

test('review splits a pause even when steady background noise keeps the microphone level up', () => {
  const pcm = Buffer.alloc(16000 * 8 * 2);
  for (let frame = 0; frame < 16000 * 8; frame++) {
    const at = frame / 16000;
    const speaking = at >= 0.5 && at < 1.5 || at >= 6.5 && at < 7.5;
    const amplitude = speaking ? 0.02 + 0.035 * (1 + Math.sin(at * 23)) / 2 : 0.02;
    pcm.writeInt16LE(Math.round(32767 * amplitude * Math.sin(at * 2 * Math.PI * 400)), frame * 2);
  }
  const ranges = activeAudioRanges(pcm);
  assert.equal(ranges.length, 2);
  assert.ok(ranges[1]!.start_sec - ranges[0]!.end_sec > 4);
});

test('uploaded WAV audio yields review ranges without keeping the silent pause', async () => {
  const pcm = Buffer.alloc(16000 * 8 * 2);
  for (const [start, end] of [[0.5, 1.5], [6.5, 7.5]] as [number, number][])
    for (let frame = Math.round(start * 16000); frame < end * 16000; frame++)
      pcm.writeInt16LE(frame % 2 ? 7000 : -7000, frame * 2);
  const wav = Buffer.alloc(44 + pcm.length);
  wav.write('RIFF', 0); wav.writeUInt32LE(wav.length - 8, 4); wav.write('WAVEfmt ', 8);
  wav.writeUInt32LE(16, 16); wav.writeUInt16LE(1, 20); wav.writeUInt16LE(1, 22);
  wav.writeUInt32LE(16000, 24); wav.writeUInt32LE(32000, 28);
  wav.writeUInt16LE(2, 32); wav.writeUInt16LE(16, 34);
  wav.write('data', 36); wav.writeUInt32LE(pcm.length, 40); pcm.copy(wav, 44);
  const ranges = await detectAudioPlaybackRanges({ buffer: wav, mimeType: 'audio/wav', filename: 'test.wav' });
  assert.equal(ranges.length, 2);
  assert.ok(ranges[1]!.start_sec - ranges[0]!.end_sec > 4);
});

test('spoken ढाई corrects an extracted 1.5 only on its own item', () => {
  const mistaken = { ...sample.items[0]!, product_name: 'मैदा', quantity: 1.5,
    unit_name: 'किलो', evidence: 'ढाई किलो मैदा सौ रुपये किलो' };
  const other = { ...sample.items[0]!, product_name: 'चीनी', quantity: 1.5,
    unit_name: 'किलो', evidence: 'डेढ़ किलो चीनी चालीस रुपये किलो' };
  const text = 'ढाई किलो मैदा सौ रुपये किलो, डेढ़ किलो चीनी चालीस रुपये किलो';
  const corrected = normalizeMarketExtraction({ ...sample, items: [mistaken, other] }, text);
  assert.equal(corrected.items[0]?.quantity, 2.5);
  assert.equal(corrected.items[1]?.quantity, 1.5);
  assert.equal(corrected.items[0]?.ambiguous, true);
});

test('bare Hindi wholesale prices become reviewable unit rates but explicit totals do not', () => {
  const transcript = 'दस किलो मैदा तीन सौ रुपये, दो किलो चाय पत्ती गुडरिक की साढ़े चार सौ रुपये, दस पैकेट धूप के दस रुपये पैकेट के।';
  const observed: Extraction = { retailer_name: null, retailer_evidence: null, instructions: null, items: [
    { product_name: 'मैदा', quantity: 10, unit_name: 'kilo', rate: null, rate_unit: null,
      price_basis: 'line_total', spoken_total: 300, discount_percent: null, instructions: null,
      evidence: 'दस किलो मैदा तीन सौ रुपये', confidence: 0.9, ambiguous: false },
    { product_name: 'चाय पत्ती', quantity: 2, unit_name: 'kilo', rate: null, rate_unit: null,
      price_basis: 'line_total', spoken_total: 450, discount_percent: null, instructions: null,
      evidence: 'दो किलो चाय पत्ती गुडरिक की साढ़े चार सौ रुपये', confidence: 0.9, ambiguous: false },
    { product_name: 'धूप', quantity: 10, unit_name: 'packet', rate: 10, rate_unit: 'packet',
      price_basis: 'per_unit', spoken_total: null, discount_percent: null, instructions: null,
      evidence: 'दस पैकेट धूप के दस रुपये पैकेट के', confidence: 0.9, ambiguous: false }
  ] };
  const adjusted = normalizeMarketExtraction(observed, transcript);
  const matched = matchExtraction(adjusted, transcript, [], []);
  assert.deepEqual(matched.lines.map((line) => line.rate_paise), [30000, 45000, 1000]);
  assert.match(matched.lines[0]?.issues.join(' ') ?? '', /per-unit rate/);
  assert.ok(adjusted.items[0]?.ambiguous);
  assert.equal(adjusted.items[1]?.rate_unit, 'kilo');
  const branded = normalizeMarketExtraction({ ...observed, items: [{ ...observed.items[1]!,
    product_name: 'चाय पत्ती गुडरिक की' }] }, transcript);
  assert.equal(branded.items[0]?.product_name, 'चाय पत्ती गुडरिक');
  const packet = matchExtraction({ ...observed, items: [{ ...observed.items[2]!,
    unit_name: 'पैकेट', rate_unit: 'पैकेट' }] }, transcript,
  [{ id: 'dhup', name: 'धूप', aliases: [], units: [{ id: 'packet', unit_name: 'packet',
    standard_price_paise: 1000, stock_factor_milli: 1000, active: true }] }], []);
  assert.equal(packet.lines[0]?.product_unit_id, 'packet');
  assert.equal(packet.lines[0]?.rate_paise, 1000);
  const total = normalizeMarketExtraction({ ...observed, items: [{ ...observed.items[0]!,
    evidence: 'दस किलो मैदा कुल तीन सौ रुपये' }] }, 'दस किलो मैदा कुल तीन सौ रुपये');
  assert.equal(total.items[0]?.price_basis, 'line_total');
  assert.equal(total.items[0]?.rate, null);
});

const sample: Extraction = {
  retailer_name: 'Sharma Stores', retailer_evidence: 'Sharma Stores', instructions: null,
  items: [{ product_name: 'Amul butter', quantity: 2, unit_name: 'box', rate: 500, rate_unit: 'box',
    discount_percent: 5, instructions: null, evidence: '2 box Amul butter', confidence: 0.96, ambiguous: false }]
};
const products = [{ id: 'p1', name: 'Amul Butter', aliases: ['Amul butter'],
  units: [{ id: 'u1', unit_name: 'box', standard_price_paise: 55000, stock_factor_milli: 12000, active: true }] }];
const contacts = [{ id: 'c1', name: 'Sharma Stores', state: 'Delhi', prices: [{ product_unit_id: 'u1', price_paise: 52000 }] }];

test('Whisper is used first and Sarvam is called only when it fails', async () => {
  const audio: AudioSample = { buffer: Buffer.from('synthetic'), mimeType: 'audio/wav', filename: 'sample.wav' };
  const calls: string[] = [];
  const whisper: SpeechProvider = { async transcribe() { calls.push('whisper');
    return { transcript: 'order', language_code: 'en', provider: 'groq:whisper-large-v3-turbo' }; } };
  const sarvam: SpeechProvider = { async transcribe() { calls.push('sarvam');
    return { transcript: 'backup order', language_code: 'en-IN', provider: 'sarvam:saaras:v4' }; } };
  assert.equal((await transcribeWithFallback(audio, [], whisper, sarvam)).provider, 'groq:whisper-large-v3-turbo');
  assert.deepEqual(calls, ['whisper']);
  const brokenWhisper: SpeechProvider = { async transcribe() { calls.push('whisper'); throw new Error('upstream failed'); } };
  assert.equal((await transcribeWithFallback(audio, [], brokenWhisper, sarvam)).provider, 'sarvam:saaras:v4');
  assert.deepEqual(calls, ['whisper', 'whisper', 'sarvam']);
});

test('a complete Whisper order with an empty catalog does not pay for a second transcription', async () => {
  const audio: AudioSample = { buffer: Buffer.from('synthetic'), mimeType: 'audio/wav', filename: 'sample.wav' };
  const complete: Extraction = { retailer_name: null, retailer_evidence: null, instructions: null, items: [{
    ...sample.items[0]!, product_name: 'मैदा', quantity: 2, unit_name: 'किलो', rate: 100,
    rate_unit: 'किलो', evidence: 'दो किलो मैदा सौ रुपये किलो', confidence: 0.96, ambiguous: false
  }] };
  let backupCalls = 0;
  const backup: SpeechProvider = { async transcribe() { backupCalls++;
    throw new Error('A complete order should not request Sarvam'); } };
  const result = await recoverVoiceFieldsWithBackup(audio, [],
    { transcript: 'दो किलो मैदा सौ रुपये किलो', language_code: 'hi', provider: 'groq:whisper-large-v3-turbo' },
    complete, [], [], backup);
  assert.equal(backupCalls, 0);
  assert.equal(result.alternativeSpeech, null);
  assert.equal(result.extraction.items[0]?.rate, 100);
});

test('a clear one-off item does not wait for backup just because another catalog exists', async () => {
  const audio: AudioSample = { buffer: Buffer.from('synthetic'), mimeType: 'audio/wav', filename: 'sample.wav' };
  const transcript = 'दो किलो आम 80 रुपये किलो';
  const first: Extraction = { ...sample, retailer_name: null, retailer_evidence: null, items: [{
    ...sample.items[0]!, product_name: 'आम', quantity: 2, unit_name: 'किलो', rate: 80,
    rate_unit: 'किलो', evidence: transcript, ambiguous: false, confidence: 0.98
  }] };
  const catalog = [{ id: 'rice', name: 'Rice', aliases: [], units: [{ id: 'kg', unit_name: 'kg',
    standard_price_paise: 8000, stock_factor_milli: 1000, active: true }] }];
  let checked = false;
  const backup: SpeechProvider = { async transcribe() { checked = true; throw new Error('Unexpected backup'); } };
  const result = await recoverVoiceFieldsWithBackup(audio, [],
    { transcript, language_code: 'hi', provider: 'groq:whisper-large-v3-turbo' },
    first, catalog, [], backup);
  assert.equal(checked, false);
  assert.equal(result.speech.provider, 'groq:whisper-large-v3-turbo');
});

test('a complete 1.5 quantity gets a backup check without silently becoming 2.5', async () => {
  const audio: AudioSample = { buffer: Buffer.from('synthetic'), mimeType: 'audio/wav', filename: 'fraction.wav' };
  const firstText='डेढ़ किलो चीनी सौ रुपये किलो';
  const secondText='ढाई किलो चीनी सौ रुपये किलो';
  const item={...sample.items[0]!,product_name:'चीनी',quantity:1.5,unit_name:'किलो',
    rate:100,rate_unit:'किलो',price_basis:'per_unit' as const,evidence:firstText,
    confidence:0.95,ambiguous:false};
  const first:Extraction={...sample,retailer_name:null,retailer_evidence:null,items:[item]};
  let backupCalls=0;
  const backup:SpeechProvider={async transcribe(){backupCalls++;return {
    transcript:secondText,language_code:'hi-IN',provider:'sarvam:saaras:v4'};}};
  const result=await recoverVoiceFieldsWithBackup(audio,[],
    {transcript:firstText,language_code:'hi',provider:'groq:whisper-large-v3-turbo'},
    first,[],[],backup,async()=>({...first,items:[{...item,quantity:2.5,evidence:secondText}]}));
  assert.equal(backupCalls,1);
  assert.equal(result.speech.provider,'groq:whisper-large-v3-turbo');
  assert.equal(result.extraction.items[0]?.quantity,1.5);
  assert.equal(result.alternativeExtraction?.items[0]?.quantity,2.5);
});

test('suspect call Whisper text uses a complete evidenced Sarvam order', async () => {
  const audio: AudioSample = { buffer: Buffer.from('synthetic'), mimeType: 'audio/wav',
    filename: 'call.wav', source: 'call' };
  const primary = { transcript: 'कि आपकी है ग्राम में हु़ड़कों से अगों से कि आपकी है ग्राम में हु़ड़कों से अगों से',
    language_code: 'hi', provider: 'groq:whisper-large-v3-turbo',
    quality: { avgLogprob: -1.3, maxCompressionRatio: 1.5, maxNoSpeechProb: 0.2 } };
  const broken: Extraction = { ...sample, retailer_name: null, retailer_evidence: null, items: [] };
  const backupText = 'दो किलो मैदा 100 रुपये प्रति किलो';
  const repaired: Extraction = { ...broken, items: [{ ...sample.items[0]!, product_name: 'मैदा',
    quantity: 2, unit_name: 'किलो', rate: 100, rate_unit: 'किलो', price_basis: 'per_unit',
    evidence: backupText, confidence: 0.9, ambiguous: false }] };
  const backup: SpeechProvider = { async transcribe() { return { transcript: backupText,
    language_code: 'hi-IN', provider: 'sarvam:saaras:v4' }; } };
  const result = await recoverVoiceFieldsWithBackup(audio, [], primary, broken, [], [], backup,
    async () => repaired);
  assert.equal(suspectWhisperResult(primary, broken), true);
  assert.equal(result.speech.provider, 'sarvam:saaras:v4');
  assert.equal(result.extraction.items[0]?.rate, 100);
  assert.deepEqual(result.replacedByBackupIndices, [0]);
});

test('call backup surfaces a rice row but never bills a per-kilo quote as per-sack', async () => {
  const audio: AudioSample = { buffer: Buffer.from('synthetic'), mimeType: 'audio/mp4',
    filename: 'call.mp4', source: 'call' };
  const whisper = { transcript: 'अधिया अधिया कि आपकी है', language_code: 'hi',
    provider: 'groq:whisper-large-v3-turbo',
    quality: { avgLogprob: -0.9, maxCompressionRatio: 2.3, maxNoSpeechProb: 0 } };
  const empty: Extraction = { ...sample, retailer_name: null, retailer_evidence: null, items: [] };
  const transcript = 'चावल का रेट साढ़े तीन सौ रुपये किलो। दस कट्टे कर दो तीन सौ चालीस के हिसाब से। एक कट्टा चालीस किलो का है।';
  const mistaken: Extraction = { ...empty, items: [{ ...sample.items[0]!, product_name: 'चावल',
    quantity: 10, unit_name: 'कट्टा', rate: 340, rate_unit: 'कट्टा',
    price_basis: 'per_unit', evidence: 'दस कट्टे कर दो तीन सौ चालीस के हिसाब से',
    confidence: 0.8, ambiguous: false }] };
  const backup: SpeechProvider = { async transcribe() { return { transcript, language_code: 'hi-IN',
    provider: 'sarvam:saaras:v4' }; } };
  const result = await recoverVoiceFieldsWithBackup(audio, [], whisper, empty, [], [], backup,
    async () => mistaken);
  assert.equal(result.speech.provider, 'sarvam:saaras:v4');
  assert.equal(result.extraction.items[0]?.rate_unit, 'किलो');
  assert.equal(result.extraction.items[0]?.ambiguous, true);
  const matched = matchExtraction(result.extraction, result.speech.transcript, [], []);
  assert.equal(matched.lines[0]?.rate_paise, null);
  assert.match(matched.lines[0]?.issues.join(' ') ?? '', /Quantity unit and spoken rate unit differ/);
});

test('a complete high-confidence call uses Whisper without paying for Sarvam', async () => {
  const audio: AudioSample = { buffer: Buffer.from('synthetic'), mimeType: 'audio/wav',
    filename: 'call.wav', source: 'call' };
  const transcript = 'दो किलो मैदा 100 रुपये प्रति किलो';
  const item = { ...sample.items[0]!, product_name: 'मैदा', quantity: 2,
    unit_name: 'किलो', rate: 100, rate_unit: 'किलो', price_basis: 'per_unit' as const,
    evidence: transcript, confidence: 0.95, ambiguous: false };
  const extraction: Extraction = { ...sample, retailer_name: null, retailer_evidence: null, items: [item] };
  const backup: SpeechProvider = { async transcribe() { throw new Error('Backup should not be called'); } };
  const first = { transcript, language_code: 'hi', provider: 'groq:whisper-large-v3-turbo',
    quality: { avgLogprob: -0.2, maxCompressionRatio: 1.1, maxNoSpeechProb: 0.1 } };
  const result = await recoverVoiceFieldsWithBackup(audio, [], first, extraction, [], [], backup,
    async (text) => ({ ...extraction, items: [{ ...item, rate: 120, evidence: text }] }));
  assert.equal(suspectWhisperResult(first, extraction), false);
  assert.equal(result.speech.provider, 'groq:whisper-large-v3-turbo');
  assert.equal(result.alternativeSpeech, null);
  assert.equal(result.extraction.items[0]?.rate, 100);
});

test('weak call Whisper prices give way to evidenced backup even with an unfinished last item', async () => {
  const audio: AudioSample = { buffer: Buffer.from('synthetic'), mimeType: 'audio/mp4',
    filename: 'call.mp4', source: 'call' };
  const transcript = 'दो किलो दाल 300000 रुपये, दो किलो चने 800000 रुपये, एक किलो चीनी';
  const first: Extraction = { ...sample, retailer_name: null, retailer_evidence: null, items: [
    { ...sample.items[0]!, product_name: 'दाल', quantity: 2, unit_name: 'किलो', rate: 300000,
      rate_unit: 'किलो', price_basis: 'per_unit', evidence: 'दो किलो दाल 300000 रुपये' },
    { ...sample.items[0]!, product_name: 'चने', quantity: 2, unit_name: 'किलो', rate: 800000,
      rate_unit: 'किलो', price_basis: 'per_unit', evidence: 'दो किलो चने 800000 रुपये' },
    { ...sample.items[0]!, product_name: 'चीनी', quantity: 1, unit_name: 'किलो', rate: null,
      rate_unit: null, price_basis: 'unspecified', evidence: 'एक किलो चीनी', ambiguous: true }
  ] };
  const secondText = 'दो किलो दाल 300 रुपये, दो किलो चने 1800 रुपये, एक किलो चीनी';
  const second: Extraction = { ...first, items: [
    { ...first.items[0]!, rate: 300, evidence: 'दो किलो दाल 300 रुपये' },
    { ...first.items[1]!, rate: 1800, evidence: 'दो किलो चने 1800 रुपये' },
    { ...first.items[2]! }
  ] };
  const backup: SpeechProvider = { async transcribe() { return {
    transcript: secondText, language_code: 'hi-IN', provider: 'sarvam:saaras:v4' }; } };
  const whisper = { transcript, language_code: 'hi', provider: 'groq:whisper-large-v3-turbo',
    quality: { avgLogprob: -0.96, maxCompressionRatio: 2.35, maxNoSpeechProb: 0 } };
  const result = await recoverVoiceFieldsWithBackup(audio, [], whisper, first, [], [], backup,
    async () => second);
  assert.equal(suspectWhisperResult(whisper, first), true);
  assert.equal(result.speech.provider, 'sarvam:saaras:v4');
  assert.deepEqual(result.extraction.items.map((item) => item.rate), [300, 1800, null]);
  assert.deepEqual(result.replacedByBackupIndices, [0, 1, 2]);
});

test('exact catalog and packaging match preserves the spoken rate and discount', () => {
  const result = matchExtraction(sample, 'Sharma Stores wants 2 box Amul butter at 500 rupees per box', products, contacts);
  assert.equal(result.retailer_contact_id, 'c1');
  assert.deepEqual(result.retailer_issues, []);
  assert.deepEqual(result.lines[0]?.issues, []);
  assert.equal(result.lines[0]?.product_unit_id, 'u1');
  assert.equal(result.lines[0]?.stock_factor_milli, 12000);
  assert.equal(result.lines[0]?.quantity_milli, 2000);
  assert.equal(result.lines[0]?.rate_paise, 50000);
  assert.equal(result.lines[0]?.discount_bps, 500);
});

test('missing rate uses retailer price but requires explicit review', () => {
  const result = matchExtraction({ ...sample, items: [{ ...sample.items[0]!, rate: null, rate_unit: null }] },
    'Sharma Stores wants 2 box Amul butter', products, contacts);
  assert.equal(result.lines[0]?.rate_paise, 52000);
  assert.equal(result.lines[0]?.rate_source, 'retailer');
  assert.match(result.lines[0]?.issues.join(' ') ?? '', /Rate was not spoken/);
});

test('common spoken plurals match the catalog unit without changing its packaging factor', () => {
  const result = matchExtraction({ ...sample, items: [{ ...sample.items[0]!, unit_name: 'boxes' }] },
    'Sharma Stores wants 2 box Amul butter at 500 rupees per box', products, contacts);
  assert.equal(result.lines[0]?.product_unit_id, 'u1');
  assert.equal(result.lines[0]?.stock_factor_milli, 12000);
});

test('Hindi plural selling units match a configured Hindi catalog unit', () => {
  const item = { ...sample.items[0]!, product_name: 'अमूल मक्खन', unit_name: 'डिब्बे', rate_unit: 'डिब्बा',
    evidence: 'दो डिब्बे अमूल मक्खन' };
  const result = matchExtraction({ ...sample, retailer_name: 'शर्मा स्टोर्स', retailer_evidence: 'शर्मा स्टोर्स', items: [item] },
    'शर्मा स्टोर्स के लिए दो डिब्बे अमूल मक्खन',
    [{ ...products[0]!, aliases: ['अमूल मक्खन'], units: [{ ...products[0]!.units[0]!, unit_name: 'डिब्बा' }] }],
    [{ ...contacts[0]!, name: 'शर्मा स्टोर्स' }]);
  assert.equal(result.lines[0]?.product_unit_id, 'u1');
  assert.equal(result.lines[0]?.rate_paise, 50000);
});

test('Hindi kilo and rate per kilo match a kilogram catalog unit', () => {
  const result = matchExtraction({ ...sample, items: [{ ...sample.items[0]!, unit_name: 'किलो', rate_unit: 'प्रति किलो' }] },
    'Sharma Stores wants 2 किलो Amul butter at 500 रुपये प्रति किलो',
    [{ ...products[0]!, units: [{ ...products[0]!.units[0]!, unit_name: 'kilogram' }] }], contacts);
  assert.equal(result.lines[0]?.product_unit_id, 'u1');
  assert.equal(result.lines[0]?.rate_paise, 50000);
  assert.doesNotMatch(result.lines[0]?.issues.join(' ') ?? '', /spoken rate unit/);
});

test('Hindi and English litre spellings match one selling unit and millilitres convert safely', () => {
  const catalog = [{ id: 'oil', name: 'Cooking oil', aliases: ['तेल'], units: [{ id: 'litre', unit_name: 'litre',
    standard_price_paise: 11000, stock_factor_milli: 1000, active: true }] }];
  const item = { ...sample.items[0]!, product_name: 'तेल', quantity: 2.5, unit_name: 'लीटर', rate: 100,
    rate_unit: 'प्रति लिटर', discount_percent: 0, evidence: 'ढाई लीटर तेल सौ रुपये का' };
  const transcript = 'ढाई लीटर तेल सौ रुपये का';
  const matched = matchExtraction({ ...sample, retailer_name: null, retailer_evidence: null, items: [item] },
    transcript, catalog, []);
  assert.equal(matched.lines[0]?.product_unit_id, 'litre');
  assert.equal(matched.lines[0]?.quantity_milli, 2500);
  assert.equal(matched.lines[0]?.rate_paise, 10000);
  assert.doesNotMatch(matched.lines[0]?.issues.join(' ') ?? '', /spoken rate unit/);
  const english = matchExtraction({ ...sample, retailer_name: null, retailer_evidence: null,
    items: [{ ...item, unit_name: 'liters', rate_unit: 'per ltr' }] }, transcript,
    [{ ...catalog[0]!, units: [{ ...catalog[0]!.units[0]!, unit_name: 'लिटर' }] }], []);
  assert.equal(english.lines[0]?.product_unit_id, 'litre');
  const millilitres = matchExtraction({ ...sample, retailer_name: null, retailer_evidence: null,
    items: [{ ...item, quantity: 250, unit_name: 'मिलीलीटर', rate_unit: 'ml' }] }, transcript, catalog, []);
  assert.equal(millilitres.lines[0]?.product_unit_id, 'litre');
  assert.equal(millilitres.lines[0]?.quantity_milli, 250);
  assert.match(millilitres.lines[0]?.issues.join(' ') ?? '', /Converted/);
});

test('Whisper context uses unique catalog spellings within its short prompt limit', () => {
  const prompt = whisperPrompt(['घी', 'घी', 'Basmati Rice', 'Sharma Stores']);
  assert.match(prompt, /किलो.*लीटर.*Order:/);
  assert.equal(prompt.match(/घी/g)?.length, 1);
  assert.match(prompt, /Basmati Rice/);
  assert.ok(prompt.length <= 210);
});

test('metric unit conversion changes quantity and rate into the catalog selling unit', () => {
  const catalog = [{ id: 'elaichi', name: 'Elaichi', aliases: ['इलायची'], units: [{ id: 'kg',
    unit_name: 'kg', standard_price_paise: 120000, stock_factor_milli: 1000, active: true }] }];
  const item = { ...sample.items[0]!, product_name: 'इलायची', quantity: 250, unit_name: 'g',
    rate: 1.2, rate_unit: 'g', evidence: '250 g इलायची 1.2 रुपये प्रति g' };
  const result = matchExtraction({ ...sample, items: [item] }, item.evidence, catalog, []);
  assert.equal(result.lines[0]?.product_unit_id, 'kg');
  assert.equal(result.lines[0]?.quantity_milli, 250);
  assert.equal(result.lines[0]?.rate_paise, 120000);
  assert.match(result.lines[0]?.issues.join(' ') ?? '', /Converted 250 g to 0.25 kg/);
  assert.match(result.lines[0]?.issues.join(' ') ?? '', /Converted spoken rate/);
});

test('empty inventory converts a 500 g one-off order priced per kg to ₹50', () => {
  const item = { ...sample.items[0]!, product_name: 'maida', quantity: 500, unit_name: 'gram',
    rate: 100, rate_unit: 'kilo', price_basis: 'per_unit' as const, discount_percent: 0,
    evidence: '500 gram maida kar de aur 1 kilo maide ka rate 100 rupaye hai' };
  const matched = matchExtraction({ ...sample, retailer_name: null, retailer_evidence: null, items: [item] },
    item.evidence, [], []);
  assert.equal(matched.lines.length, 1);
  assert.equal(matched.lines[0]?.product_id, null);
  assert.equal(matched.lines[0]?.unit_name, 'kilo');
  assert.equal(matched.lines[0]?.quantity_milli, 500);
  assert.equal(matched.lines[0]?.rate_paise, 10000);
  assert.equal(Math.round(matched.lines[0]!.quantity_milli! * matched.lines[0]!.rate_paise! / 1000), 5000);
});

test('fuzzy and phonetic catalog candidates are suggestions only', () => {
  const catalog = [{ ...products[0]!, name: 'Fortune Sun Oil', aliases: [] }];
  const result = matchExtraction({ ...sample, items: [{ ...sample.items[0]!, product_name: 'Fortune Sunflower Oil' }] },
    'Fortune Sunflower Oil', catalog, []);
  assert.equal(result.lines[0]?.product_id, null);
  assert.equal(result.lines[0]?.suggestions[0]?.product_id, 'p1');
});

test('a stated budget is never converted into a per-unit rate or catalog price', () => {
  const item = { ...sample.items[0]!, quantity: null, rate: null, rate_unit: null,
    price_basis: 'budget' as const, spoken_total: 100, evidence: '100 rupees worth of Amul butter' };
  const result = matchExtraction({ ...sample, items: [item] }, item.evidence, products, contacts);
  assert.equal(result.lines[0]?.rate_paise, null);
  assert.match(result.lines[0]?.issues.join(' ') ?? '', /budget ₹100 is not a per-unit rate/);
});

test('backup hearing cannot turn a stated budget into a unit price', async () => {
  const item = { ...sample.items[0]!, quantity: null, rate: null, rate_unit: null,
    price_basis: 'budget' as const, spoken_total: 100, evidence: '100 rupees worth of Amul butter' };
  const primary: Extraction = { ...sample, items: [item] };
  const audio: AudioSample = { buffer: Buffer.from('synthetic'), mimeType: 'audio/wav', filename: 'sample.wav' };
  const backup: SpeechProvider = { async transcribe() { return {
    transcript: '100 rupees worth of Amul butter', language_code: 'en', provider: 'sarvam:saaras:v4' }; } };
  const result = await recoverVoiceFieldsWithBackup(audio, [],
    { transcript: '100 rupees worth of Amul butter', language_code: 'en', provider: 'groq:whisper-large-v3-turbo' },
    primary, products, contacts, backup, async () => ({ ...primary, items: [{ ...item,
      quantity: 1, rate: 100, rate_unit: 'box', price_basis: 'per_unit', spoken_total: null }] }));
  assert.equal(result.extraction.items[0]?.price_basis, 'budget');
});

test('backup transcription can recover a missing second-item Hindi rate without changing the first rate', async () => {
  const audio: AudioSample = { buffer: Buffer.from('synthetic'), mimeType: 'audio/wav', filename: 'sample.wav' };
  const first = { ...sample.items[0]!, product_name: 'मैदा', quantity: 4, unit_name: 'किलो', rate: 1000,
    rate_unit: 'किलो', evidence: '4 किलो मैदा एक हजार रुपया का' };
  const second = { ...first, product_name: 'मिर्च', quantity: 5, rate: null, rate_unit: null,
    price_basis: 'unspecified' as const, spoken_total: null,
    evidence: '5 किलो मिर्च' };
  const extraction: Extraction = { ...sample, items: [first, second] };
  const transcript = '4 किलो मैदा एक हजार रुपया का, 5 किलो मिर्च 100 रुपए का';
  const backup: SpeechProvider = { async transcribe() { return { transcript, language_code: 'hi-IN', provider: 'sarvam:saaras:v4' }; } };
  const result = await recoverVoiceFieldsWithBackup(audio, [],
    { transcript: '4 किलो मैदा एक हजार रुपया का, 5 किलो मिर्च', language_code: 'hi', provider: 'groq:whisper-large-v3-turbo' },
    extraction, [], [], backup, async () => ({ ...extraction, items: [first, { ...second, rate: 100, rate_unit: 'किलो',
      price_basis: 'per_unit', evidence: '5 किलो मिर्च 100 रुपए का' }] }));
  assert.equal(result.speech.provider, 'sarvam:saaras:v4');
  assert.deepEqual(result.recoveredRateIndices, [1]);
  assert.equal(result.extraction.items[1]?.rate, 100);
});

test('backup rate is rejected if its product or existing price changes', async () => {
  const audio: AudioSample = { buffer: Buffer.from('synthetic'), mimeType: 'audio/wav', filename: 'sample.wav' };
  const first = { ...sample.items[0]!, product_name: 'मैदा', quantity: 4, rate: 1000 };
  const second = { ...first, product_name: 'मिर्च', quantity: 5, rate: null };
  const extraction: Extraction = { ...sample, items: [first, second] };
  const backup: SpeechProvider = { async transcribe() { return { transcript: '4 किलो मैदा 500 रुपए, 5 किलो धनिया 100 रुपए',
    language_code: 'hi-IN', provider: 'sarvam:saaras:v4' }; } };
  const result = await recoverVoiceFieldsWithBackup(audio, [],
    { transcript: '4 किलो मैदा 1000 रुपए, 5 किलो मिर्च', language_code: 'hi', provider: 'groq:whisper-large-v3-turbo' },
    extraction, [], [], backup, async () => ({ ...extraction, items: [{ ...first, rate: 500 },
      { ...second, product_name: 'धनिया', rate: 100, evidence: '5 किलो धनिया 100 रुपए' }] }));
  assert.deepEqual(result.recoveredRateIndices, []);
  assert.equal(result.extraction.items[1]?.rate, null);
});

test('backup can recover a uniquely matched product when Whisper mishears its name', async () => {
  const audio: AudioSample = { buffer: Buffer.from('synthetic'), mimeType: 'audio/wav', filename: 'sample.wav' };
  const first: Extraction = { ...sample, retailer_name: null, retailer_evidence: null, items: [{
    ...sample.items[0]!, product_name: 'मेच', quantity: 10, unit_name: 'किलो', rate: 1000,
    rate_unit: 'किलो', evidence: 'दस किलो मेच एक हजार रुपये की'
  }] };
  const catalog = [{ id: 'chilli', name: 'मिर्च', aliases: [], units: [{ id: 'kg', unit_name: 'kg',
    standard_price_paise: 100000, stock_factor_milli: 1000, active: true }] }];
  const transcript = 'दस किलो मिर्च एक हजार रुपये की';
  const backup: SpeechProvider = { async transcribe() { return { transcript, language_code: 'hi-IN', provider: 'sarvam:saaras:v4' }; } };
  const result = await recoverVoiceFieldsWithBackup(audio, [],
    { transcript: 'दस किलो मेच एक हजार रुपये की', language_code: 'hi', provider: 'groq:whisper-large-v3-turbo' },
    first, catalog, [], backup, async () => ({ ...first, items: [{ ...first.items[0]!, product_name: 'मिर्च',
      evidence: transcript }] }));
  assert.deepEqual(result.recoveredProductIndices, [0]);
  assert.equal(matchExtraction(result.extraction, result.speech.transcript, catalog, []).lines[0]?.product_unit_id, 'kg');
});

test('an empty catalog keeps both transcriptions visible when product names disagree', async () => {
  const audio: AudioSample = { buffer: Buffer.from('synthetic'), mimeType: 'audio/wav', filename: 'sample.wav', forceComparison: true };
  const original: Extraction = { ...sample, retailer_name: null, retailer_evidence: null, items: [{
    ...sample.items[0]!, product_name: 'मेच', quantity: 10, unit_name: 'किलो', rate: 1000,
    rate_unit: 'किलो', evidence: 'दस किलो मेच एक हजार रुपये की'
  }] };
  const backup: SpeechProvider = { async transcribe() { return { transcript: 'दस किलो मिर्च एक हजार रुपये की',
    language_code: 'hi-IN', provider: 'sarvam:saaras:v4' }; } };
  const result = await recoverVoiceFieldsWithBackup(audio, [],
    { transcript: 'दस किलो मेच एक हजार रुपये की', language_code: 'hi', provider: 'groq:whisper-large-v3-turbo' },
    original, [], [], backup, async () => ({ ...original, items: [{ ...original.items[0]!, product_name: 'मिर्च',
      evidence: 'दस किलो मिर्च एक हजार रुपये की' }] }));
  assert.equal(result.extraction.items[0]?.product_name, 'मेच');
  assert.equal(result.alternativeSpeech?.transcript, 'दस किलो मिर्च एक हजार रुपये की');
  assert.equal(result.alternativeExtraction?.items[0]?.product_name, 'मिर्च');
});

test('complete backup replaces a primary transcription that lost every price and misheard litre quantity', async () => {
  const audio: AudioSample = { buffer: Buffer.from('synthetic'), mimeType: 'audio/wav', filename: 'sample.wav' };
  const first: Extraction = { ...sample, retailer_name: null, retailer_evidence: null, items: [
    { ...sample.items[0]!, product_name: '', quantity: 4, unit_name: 'लीटर', rate: null, rate_unit: null,
      evidence: '4 लीटर 300 रुपे का', confidence: 0, ambiguous: true },
    { ...sample.items[0]!, product_name: 'दूद', quantity: 5, unit_name: 'लीटर', rate: null, rate_unit: null,
      evidence: '5 लीटर दूद 60 रुपे का', confidence: 0, ambiguous: true }
  ] };
  const transcript = 'चार लीटर तेल सौ रुपये का, ढाई लीटर दूध साठ रुपये का';
  const alternate: Extraction = { ...first, items: [
    { ...first.items[0]!, product_name: 'तेल', quantity: 4, rate: 100, rate_unit: 'लीटर',
      evidence: 'चार लीटर तेल सौ रुपये का', confidence: 0.99, ambiguous: false },
    { ...first.items[1]!, product_name: 'दूध', quantity: 2.5, rate: 60, rate_unit: 'लीटर',
      evidence: 'ढाई लीटर दूध साठ रुपये का', confidence: 0.99, ambiguous: false }
  ] };
  const backup: SpeechProvider = { async transcribe() { return { transcript, language_code: 'hi-IN', provider: 'sarvam:saaras:v4' }; } };
  const result = await recoverVoiceFieldsWithBackup(audio, [],
    { transcript: '4 लीटर 300 रुपे का, 5 लीटर दूद 60 रुपे का', language_code: 'hi', provider: 'groq:whisper-large-v3-turbo' },
    first, [], [], backup, async () => alternate);
  assert.equal(result.speech.provider, 'sarvam:saaras:v4');
  assert.deepEqual(result.replacedByBackupIndices, [0, 1]);
  assert.equal(result.extraction.items[1]?.quantity, 2.5);
  assert.equal(result.extraction.items[1]?.rate, 60);
});

test('complete evidenced backup replaces an incomplete Whisper order when it also fixes extra items', async () => {
  const audio: AudioSample = { buffer: Buffer.from('synthetic'), mimeType: 'audio/wav', filename: 'sample.wav' };
  const primaryText = 'चैना दाल 3 kg, 84 रुपय, 600 oil, 1.5 litre, 160 रुपय, इलाइची, पाईया, 12,1 kg';
  const backupText = 'चना दाल तीन किलो 84 रुपये, सरसों ऑइल डेढ़ लीटर 160 रुपये लीटर, इलायची पाईया 1200 रुपये किलो।';
  const first: Extraction = { retailer_name: null, retailer_evidence: null, instructions: null, items: [
    { ...sample.items[0]!, product_name: 'चैना दाल', quantity: 3, unit_name: 'kg', rate: 84, rate_unit: 'kg',
      evidence: 'चैना दाल 3 kg, 84 रुपय' },
    { ...sample.items[0]!, product_name: 'oil', quantity: 600, unit_name: null, rate: null, rate_unit: null,
      price_basis: 'unspecified', evidence: '600 oil', ambiguous: true },
    { ...sample.items[0]!, product_name: 'oil', quantity: 1.5, unit_name: 'litre', rate: 160, rate_unit: 'litre',
      evidence: '1.5 litre, 160 रुपय' },
    { ...sample.items[0]!, product_name: 'इलाइची', quantity: 12.1, unit_name: 'kg', rate: null, rate_unit: null,
      price_basis: 'unspecified', evidence: 'इलाइची, पाईया, 12,1 kg', ambiguous: true }
  ] };
  const alternate: Extraction = { ...first, items: [
    { ...first.items[0]!, product_name: 'चना दाल', quantity: 3, unit_name: 'kilo', rate: 84, rate_unit: 'kilo',
      evidence: 'चना दाल तीन किलो 84 रुपये', ambiguous: false },
    { ...first.items[2]!, product_name: 'सरसों ऑइल', quantity: 1.5, unit_name: 'litre', rate: 160, rate_unit: 'litre',
      evidence: 'सरसों ऑइल डेढ़ लीटर 160 रुपये लीटर', ambiguous: false },
    { ...first.items[3]!, product_name: 'इलायची', quantity: 0.25, unit_name: 'kilo', rate: 1200, rate_unit: 'kilo',
      price_basis: 'per_unit', evidence: 'इलायची पाईया 1200 रुपये किलो', ambiguous: false }
  ] };
  const backup: SpeechProvider = { async transcribe() { return {
    transcript: backupText, language_code: 'hi-IN', provider: 'sarvam:saaras:v4' }; } };
  const result = await recoverVoiceFieldsWithBackup(audio, [],
    { transcript: primaryText, language_code: 'hi', provider: 'groq:whisper-large-v3-turbo' },
    first, [], [], backup, async () => alternate);
  assert.equal(result.speech.provider, 'sarvam:saaras:v4');
  assert.equal(result.extraction.items.length, 3);
  assert.deepEqual(result.replacedByBackupIndices, [0, 1, 2]);
  const matched = matchExtraction(result.extraction, result.speech.transcript, [], []);
  assert.deepEqual(matched.lines.map((line) => line.quantity_milli), [3000, 1500, 250]);
  assert.deepEqual(matched.lines.map((line) => line.rate_paise), [8400, 16000, 120000]);
});

test('misheard पहिया becomes 250 g of kaju only with an explicit per-kilo rate', () => {
  const transcript = 'काजू पहिया 800 रुपये प्रति किलो।';
  const item = { ...sample.items[0]!, product_name: 'काजू पहिया', quantity: null, unit_name: 'किलो',
    rate: 800, rate_unit: 'किलो', price_basis: 'per_unit' as const, evidence: 'काजू पहिया 800 रुपये प्रति किलो' };
  const normalized = normalizeMarketExtraction({ ...sample, items: [item] }, transcript);
  assert.equal(normalized.items[0]?.product_name, 'काजू');
  assert.equal(normalized.items[0]?.quantity, 0.25);
  assert.equal(matchExtraction(normalized, transcript, [], []).lines[0]?.quantity_milli, 250);
  assert.equal(normalizeMarketExtraction({ ...sample, items: [{ ...item, price_basis: 'unspecified' }] }, transcript)
    .items[0]?.quantity, null);
});

test('the actual three-item backup transcript replaces the broken Whisper order list', async () => {
  const audio: AudioSample = { buffer: Buffer.from('synthetic'), mimeType: 'audio/wav', filename: 'sample.wav' };
  const primaryText = 'पिन किलो, राज्मा, 120 रुपय, प्रति किलो, दो लीटर, मुणफली, तेल, 180 रुपय, प्रति किलो, काजू, पाईया, 800 रुपय, प्रति किलो.';
  const backupText = 'तीन किलो राजमा 120 रुपये प्रति किलो, दो लीटर मूंगफली तेल 180 रुपये प्रति लीटर, काजू पहिया 800 रुपये प्रति किलो।';
  const first: Extraction = { retailer_name: null, retailer_evidence: null, instructions: null, items: [
    { ...sample.items[0]!, product_name: 'पिन', quantity: null, unit_name: 'किलो', rate: null,
      rate_unit: null, price_basis: 'unspecified', evidence: 'पिन किलो', ambiguous: true },
    { ...sample.items[0]!, product_name: 'राज्मा', quantity: null, unit_name: 'किलो', rate: 120,
      rate_unit: 'किलो', price_basis: 'per_unit', evidence: 'राज्मा, 120 रुपय, प्रति किलो' },
    { ...sample.items[0]!, product_name: 'मुणफली', quantity: 2, unit_name: 'लीटर', rate: null,
      rate_unit: null, price_basis: 'unspecified', evidence: 'दो लीटर, मुणफली' },
    { ...sample.items[0]!, product_name: 'तेल', quantity: null, unit_name: 'किलो', rate: 180,
      rate_unit: 'किलो', price_basis: 'per_unit', evidence: 'तेल, 180 रुपय, प्रति किलो' },
    { ...sample.items[0]!, product_name: 'काजू', quantity: 0.25, unit_name: 'किलो', rate: 800,
      rate_unit: 'किलो', price_basis: 'per_unit', evidence: 'काजू, पाईया, 800 रुपय, प्रति किलो' }
  ] };
  const alternate: Extraction = { ...first, items: [
    { ...first.items[0]!, product_name: 'राजमा', quantity: 3, unit_name: 'किलो', rate: 120,
      rate_unit: 'किलो', price_basis: 'per_unit', evidence: 'तीन किलो राजमा 120 रुपये प्रति किलो', ambiguous: false },
    { ...first.items[0]!, product_name: 'मूंगफली तेल', quantity: 2, unit_name: 'लीटर', rate: 180,
      rate_unit: 'लीटर', price_basis: 'per_unit', evidence: 'दो लीटर मूंगफली तेल 180 रुपये प्रति लीटर', ambiguous: false },
    { ...first.items[0]!, product_name: 'काजू पहिया', quantity: null, unit_name: 'किलो', rate: 800,
      rate_unit: 'किलो', price_basis: 'per_unit', evidence: 'काजू पहिया 800 रुपये प्रति किलो', ambiguous: false }
  ] };
  const backup: SpeechProvider = { async transcribe() { return {
    transcript: backupText, language_code: 'hi-IN', provider: 'sarvam:saaras:v4' }; } };
  const result = await recoverVoiceFieldsWithBackup(audio, [],
    { transcript: primaryText, language_code: 'hi', provider: 'groq:whisper-large-v3-turbo' },
    first, [], [], backup, async () => alternate);
  assert.equal(result.speech.transcript, backupText);
  assert.equal(result.extraction.items.length, 3);
  const matched = matchExtraction(result.extraction, result.speech.transcript, [], []);
  assert.deepEqual(matched.lines.map((line) => line.product_name), ['राजमा', 'मूंगफली तेल', 'काजू']);
  assert.deepEqual(matched.lines.map((line) => line.quantity_milli), [3000, 2000, 250]);
  assert.deepEqual(matched.lines.map((line) => line.rate_paise), [12000, 18000, 80000]);
});

test('four explicitly one-litre bottles become 4 L at the per-litre price', () => {
  const transcript = '4 bottle ruchi liter wali 100 rupee per liter';
  const line = { ...sample.items[0]!, product_name: 'ruchi', quantity: 4, unit_name: 'bottle',
    rate: 100, rate_unit: 'liter', price_basis: 'per_unit' as const, evidence: transcript };
  const normalized = normalizeMarketExtraction({ ...sample, items: [line] }, transcript);
  assert.equal(normalized.items[0]?.unit_name, 'L');
  const matched = matchExtraction(normalized, transcript, [], []).lines[0]!;
  assert.equal(matched.quantity_milli, 4000);
  assert.equal(matched.rate_paise, 10000);
  assert.match(matched.issues.join(' '), /one-litre bottles/);
  const largerBottle = '4 bottle ruchi 2 liter wali 100 rupee per liter';
  assert.equal(normalizeMarketExtraction({ ...sample, items: [{ ...line, evidence: largerBottle }] }, largerBottle)
    .items[0]?.unit_name, 'bottle');
  const hindi = 'चार बोतल रूची एक लीटर वाली 100 रुपये प्रति लीटर';
  const hindiLine = { ...line, product_name: 'रूची', unit_name: 'बोतल', rate_unit: 'लीटर', evidence: hindi };
  assert.equal(normalizeMarketExtraction({ ...sample, items: [hindiLine] }, hindi).items[0]?.unit_name, 'L');
});

test('Hindi oil bottle prices remain visible but cannot be billed before bottle size is known', () => {
  const transcript = 'चार किलो मैदा चालीस रुपये किलो का, दो लीटर मस्टर्ड ऑयल सौ रुपये की बोतल है, एक किलो चीनी अस्सी रुपये किलो, चार बोतल रुचि तेल एक सौ बीस रुपये लीटर।';
  const mustard = { ...sample.items[0]!, product_name: 'मस्टर्ड ऑयल', quantity: 2,
    unit_name: 'लीटर', rate: null, rate_unit: null, price_basis: 'unspecified' as const,
    evidence: 'दो लीटर मस्टर्ड ऑयल सौ रुपये की बोतल', ambiguous: true };
  const ruchi = { ...sample.items[0]!, product_name: 'रुचि तेल', quantity: 4,
    unit_name: 'बोतल', rate: 122, rate_unit: 'लीटर', price_basis: 'per_unit' as const,
    evidence: 'चार बोतल रुचि तेल एक सौ बीस रुपये लीटर', ambiguous: true };
  const result = normalizeMarketExtraction({ ...sample, items: [mustard, ruchi] }, transcript);
  assert.deepEqual(result.items.map((item) => [item.rate, item.rate_unit]),
    [[100, 'बोतल'], [120, 'लीटर']]);
  const lines = matchExtraction(result, transcript, [], []).lines;
  assert.deepEqual(lines.map((line) => line.rate_paise), [null, null]);
  assert.match(lines[0]?.issues.join(' ') ?? '', /per-bottle price was heard/);
  assert.match(lines[1]?.issues.join(' ') ?? '', /per-litre price was heard/);
  const mistakenTotal = normalizeMarketExtraction({ ...sample, items: [{ ...mustard,
    price_basis: 'line_total', spoken_total: 100 }] }, transcript).items[0]!;
  assert.equal(mistakenTotal.rate, 100);
  assert.equal(mistakenTotal.rate_unit, 'बोतल');
  assert.equal(mistakenTotal.price_basis, 'per_unit');
});

test('a litre quantity with a per-kilo price requires correction before billing', () => {
  const transcript = '1.5l fortune oil 150 rs kilo';
  const line = { ...sample.items[0]!, product_name: 'fortune oil', quantity: 1.5, unit_name: 'litre',
    rate: 150, rate_unit: 'kilo', price_basis: 'per_unit' as const, evidence: transcript };
  const matched = matchExtraction({ ...sample, items: [line] }, transcript, [], []).lines[0]!;
  assert.equal(matched.quantity_milli, 1500);
  assert.equal(matched.rate_paise, null);
  assert.match(matched.issues.join(' '), /Quantity unit and spoken rate unit differ/);
});

test('unclear product and missing evidence stay in supplier review', () => {
  const result = matchExtraction({ ...sample, items: [{ ...sample.items[0]!, product_name: '', evidence: '',
    confidence: 0, ambiguous: true }] }, 'Sharma Stores wants two items', products, contacts);
  assert.equal(result.lines[0]?.product_unit_id, null);
  assert.match(result.lines[0]?.issues.join(' ') ?? '', /Enter the product name/);
  assert.match(result.lines[0]?.issues.join(' ') ?? '', /evidence is missing/);
});

test('ambiguous names and incompatible rate units never silently select a unit', () => {
  const result = matchExtraction({ ...sample, retailer_name: 'Other shop', items: [{ ...sample.items[0]!, unit_name: 'packet', rate_unit: 'packet', ambiguous: true }] },
    '2 packet Amul butter for Other shop', products, contacts);
  assert.equal(result.retailer_contact_id, null);
  assert.equal(result.lines[0]?.product_unit_id, null);
  assert.match(result.lines[0]?.issues.join(' ') ?? '', /catalog unit/);
  assert.match(result.lines[0]?.issues.join(' ') ?? '', /uncertain/);
});
