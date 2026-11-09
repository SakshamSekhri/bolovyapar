import assert from 'node:assert/strict';
import test from 'node:test';
import { mergeTimedTranscripts, shouldFlushVoiceChunk, wavBytes } from '../src/services/streamVoiceAudio.ts';

test('voice chunks wait for a short pause after speech or a bounded maximum', () => {
  assert.equal(shouldFlushVoiceChunk(5.9, 0.1, true), false);
  assert.equal(shouldFlushVoiceChunk(6.2, 0.8, true), true);
  assert.equal(shouldFlushVoiceChunk(10.4, 0.1, true), false);
  assert.equal(shouldFlushVoiceChunk(10.5, 0.1, true), true);
  assert.equal(shouldFlushVoiceChunk(14.9, 1, false), false);
  assert.equal(shouldFlushVoiceChunk(15.2, 0.8, false), true);
  assert.equal(shouldFlushVoiceChunk(20, 0, false), true);
});

test('WAV chunks contain exactly the requested PCM interval', () => {
  const parts = [
    { bytes: Uint8Array.from([1, 2, 3, 4]), start: 0, end: 4 },
    { bytes: Uint8Array.from([5, 6, 7, 8]), start: 4, end: 8 }
  ];
  const wav = wavBytes(parts, 2, 7, 16000);
  assert.equal(new TextDecoder().decode(wav.subarray(0, 4)), 'RIFF');
  assert.equal(new TextDecoder().decode(wav.subarray(8, 12)), 'WAVE');
  assert.equal(new DataView(wav.buffer).getUint32(40, true), 5);
  assert.deepEqual([...wav.subarray(44)], [3, 4, 5, 6, 7]);
});

test('overlapping Whisper chunks keep one ordered conversation', () => {
  const merged = mergeTimedTranscripts([
    { startSec: 5, endSec: 12, transcript: 'maida 125 rupaye', words: [
      { word: 'maida', start: 0.2, end: 0.5 },
      { word: '125', start: 1, end: 1.3 },
      { word: 'rupaye', start: 1.4, end: 1.8 }] },
    { startSec: 0, endSec: 6, transcript: '2 kilo maida', words: [
      { word: '2', start: 4.2, end: 4.4 },
      { word: 'kilo', start: 4.5, end: 4.8 },
      { word: 'maida', start: 5.2, end: 5.5 }] }
  ]);
  assert.equal(merged?.transcript, '2 kilo maida 125 rupaye');
  assert.equal(merged?.words.length, 5);
  assert.equal(mergeTimedTranscripts([{ startSec: 0, endSec: 6, transcript: 'maida' }]), null);
});

test('later context repairs a misheard word and preserves a price inside the overlap', () => {
  const merged = mergeTimedTranscripts([
    { startSec: 0, endSec: 7, transcript: '2 kilo gudri', words: [
      { word: '2', start: 4.1, end: 4.3 }, { word: 'kilo', start: 4.4, end: 4.7 },
      { word: 'gudri', start: 5.5, end: 5.9 }] },
    { startSec: 5, endSec: 12, transcript: 'Goodrick tea 125 rupaye', words: [
      { word: 'Goodrick', start: 0.5, end: 0.9 }, { word: 'tea', start: 1, end: 1.2 },
      { word: '125', start: 1.6, end: 1.9 }, { word: 'rupaye', start: 2.1, end: 2.4 }] }
  ]);
  assert.equal(merged?.transcript, '2 kilo Goodrick tea 125 rupaye');
});
