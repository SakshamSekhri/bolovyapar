export type SpeechRange = { start_sec: number; end_sec: number };
export type MeterSample = { at: number; db: number };

// For review playback only. Keep the complete file for transcription.
export function meterSpeechRanges(samples: MeterSample[], durationSeconds: number): SpeechRange[] {
  if (samples.length < 8 || durationSeconds <= 0) return [];
  const levels = samples.map((sample) => sample.db).filter(Number.isFinite).sort((a, b) => a - b);
  if (levels.length < 8) return [];
  const floor = levels[Math.floor(levels.length * 0.2)]!;
  const peak = levels[Math.floor(levels.length * 0.9)]!;
  // Without a clear difference from the noise floor, do not guess at cuts.
  if (peak - floor < 8) return [];
  const threshold = Math.min(-18, floor + Math.max(8, Math.min(28, (peak - floor) * 0.6)));
  const ranges: SpeechRange[] = [];
  let start = -1;
  let lastActive = -1;
  for (const sample of samples) {
    if (sample.db >= threshold) {
      if (start < 0) start = sample.at;
      lastActive = sample.at;
    } else if (start >= 0 && sample.at - lastActive > 0.42) {
      if (lastActive - start >= 0.15) ranges.push({ start_sec: Math.max(0, start - 0.22),
        end_sec: Math.min(durationSeconds, lastActive + 0.28) });
      start = -1;
    }
  }
  if (start >= 0 && lastActive - start >= 0.15)
    ranges.push({ start_sec: Math.max(0, start - 0.22),
      end_sec: Math.min(durationSeconds, lastActive + 0.28) });
  const merged: SpeechRange[] = [];
  for (const range of ranges) {
    const previous = merged.at(-1);
    if (previous && range.start_sec - previous.end_sec <= 0.35) previous.end_sec = range.end_sec;
    else merged.push(range);
  }
  return merged.map((range) => ({ start_sec: Math.round(range.start_sec * 10) / 10,
    end_sec: Math.round(range.end_sec * 10) / 10 }));
}
