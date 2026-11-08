import { spawn } from 'node:child_process';
import ffmpeg from '@ffmpeg-installer/ffmpeg';
import type { AudioSample } from './voice.js';

export type PlaybackRange = { start_sec: number; end_sec: number };

// This is only for review playback. Never use energy detection to edit the
// recording sent to transcription: quiet words could otherwise be lost.
export function activeAudioRanges(pcm: Buffer, sampleRate = 16000): PlaybackRange[] {
  const frameSamples = Math.round(sampleRate * 0.02);
  const levels: number[] = [];
  for (let offset = 0; offset + frameSamples * 2 <= pcm.length; offset += frameSamples * 2) {
    let sum = 0;
    for (let index = 0; index < frameSamples; index++) {
      const value = pcm.readInt16LE(offset + index * 2) / 32768;
      sum += value * value;
    }
    levels.push(Math.sqrt(sum / frameSamples));
  }
  if (!levels.length) return [];
  const sorted = [...levels].sort((a, b) => a - b);
  const floor = sorted[Math.floor(sorted.length * 0.2)] ?? 0;
  const peak = sorted[Math.floor(sorted.length * 0.95)] ?? 0;
  const threshold = Math.max(0.003, Math.min(0.035, Math.max(floor * 2.3, peak * 0.15)));
  const active = levels.map((level) => level >= threshold);
  const ranges: PlaybackRange[] = [];
  let start = -1;
  for (let index = 0; index <= active.length; index++) {
    if (active[index] && start < 0) start = index;
    if ((!active[index] || index === active.length) && start >= 0) {
      if (index - start >= 5) {
        const begin = Math.max(0, start * 0.02 - 0.2);
        const end = Math.min(levels.length * 0.02, index * 0.02 + 0.2);
        const previous = ranges.at(-1);
        if (previous && begin - previous.end_sec < 0.4) previous.end_sec = end;
        else ranges.push({ start_sec: begin, end_sec: end });
      }
      start = -1;
    }
  }
  return ranges.map((range) => ({ start_sec: Math.round(range.start_sec * 10) / 10,
    end_sec: Math.round(range.end_sec * 10) / 10 }));
}

export async function detectAudioPlaybackRanges(sample: AudioSample): Promise<PlaybackRange[]> {
  return new Promise((resolve, reject) => {
    const child = spawn(ffmpeg.path, ['-hide_banner', '-loglevel', 'error', '-i', 'pipe:0',
      '-map', '0:a:0', '-vn', '-ac', '1', '-ar', '16000', '-f', 's16le', 'pipe:1'],
    { windowsHide: true });
    const chunks: Buffer[] = [];
    let bytes = 0;
    let error = '';
    const timeout = setTimeout(() => child.kill(), 12000);
    child.stdout.on('data', (chunk: Buffer) => {
      bytes += chunk.length;
      if (bytes > 5_000_000) child.kill();
      else chunks.push(chunk);
    });
    child.stderr.on('data', (chunk: Buffer) => { error = (error + chunk.toString()).slice(-500); });
    child.on('error', (cause) => { clearTimeout(timeout); reject(cause); });
    child.on('close', (code) => {
      clearTimeout(timeout);
      if (code !== 0 || bytes > 5_000_000) reject(new Error(`Playback analysis failed: ${error.slice(0, 100)}`));
      else resolve(activeAudioRanges(Buffer.concat(chunks, bytes)));
    });
    child.stdin.on('error', () => undefined);
    child.stdin.end(sample.buffer);
  });
}
