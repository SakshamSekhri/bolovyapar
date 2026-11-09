import assert from 'node:assert/strict';
import test from 'node:test';
import { mergeTimedTranscripts, wavBytes } from '../src/services/streamVoiceAudio.ts';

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
