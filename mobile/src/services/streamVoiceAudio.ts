export type PcmPart = { bytes: Uint8Array; start: number; end: number };
export type TimedTranscript = { startSec: number; endSec: number; transcript: string;
  words?: { word: string; start: number; end: number }[] };

export function wavBytes(parts: PcmPart[], start: number, end: number, sampleRate: number) {
  const length = Math.max(0, end - start);
  const wav = new Uint8Array(44 + length);
  const view = new DataView(wav.buffer);
  const label = (at: number, value: string) => {
    for (let index = 0; index < value.length; index++) view.setUint8(at + index, value.charCodeAt(index));
  };
  label(0, 'RIFF'); view.setUint32(4, wav.length - 8, true); label(8, 'WAVE');
  label(12, 'fmt '); view.setUint32(16, 16, true); view.setUint16(20, 1, true);
  view.setUint16(22, 1, true); view.setUint32(24, sampleRate, true);
  view.setUint32(28, sampleRate * 2, true); view.setUint16(32, 2, true); view.setUint16(34, 16, true);
  label(36, 'data'); view.setUint32(40, length, true);
  for (const part of parts) {
    const left = Math.max(start, part.start), right = Math.min(end, part.end);
    if (right > left) wav.set(part.bytes.subarray(left - part.start, right - part.start), 44 + left - start);
  }
  return wav;
}

export function mergeTimedTranscripts(chunks: TimedTranscript[]) {
  const ordered = [...chunks].sort((left, right) => left.startSec - right.startSec);
  const words: { word: string; start: number; end: number }[] = [];
  let coveredUntil = 0;
  for (const chunk of ordered) {
    if (!chunk.words?.length) return null;
    for (const word of chunk.words) {
      const start = chunk.startSec + word.start, end = chunk.startSec + word.end;
      if (!word.word.trim() || !Number.isFinite(start) || !Number.isFinite(end) || end <= start ||
        (start + end) / 2 < coveredUntil - 0.12) continue;
      words.push({ word: word.word, start, end });
    }
    coveredUntil = Math.max(coveredUntil, chunk.endSec);
  }
  return words.length ? { transcript: words.map((word) => word.word).join(' ').trim(), words } : null;
}
