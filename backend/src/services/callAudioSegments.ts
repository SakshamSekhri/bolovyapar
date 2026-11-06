import { spawn } from 'node:child_process';
import { mkdtemp, mkdir, readFile, readdir, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join, resolve, sep } from 'node:path';
import ffmpeg from '@ffmpeg-installer/ffmpeg';
import type { AudioSample } from './voice.js';

// Sarvam's synchronous endpoint accepts at most 30 seconds. Use 26-second
// mono PCM segments so the same consented call can receive a second hearing.
export async function segmentCallAudio(sample: AudioSample): Promise<AudioSample[]> {
  const base = process.env.VERCEL ? tmpdir() : join(process.cwd(), '.tmp');
  await mkdir(base, { recursive: true });
  const directory = await mkdtemp(join(base, 'bolovyapar-call-'));
  if (!resolve(directory).startsWith(resolve(base) + sep)) throw new Error('Invalid audio work directory');
  try {
    const source = join(directory, 'call.mp4');
    await writeFile(source, sample.buffer);
    await new Promise<void>((done, fail) => {
      const process = spawn(ffmpeg.path, [
        '-hide_banner', '-loglevel', 'error', '-y', '-i', source,
        '-map', '0:a:0', '-vn', '-ac', '1', '-ar', '16000', '-c:a', 'pcm_s16le',
        '-f', 'segment', '-segment_time', '26', '-reset_timestamps', '1',
        join(directory, 'part-%03d.wav')
      ], { windowsHide: true });
      let errors = '';
      process.stderr.on('data', (chunk: Buffer) => { errors = (errors + chunk.toString()).slice(-2000); });
      process.on('error', fail);
      process.on('close', (code) => code === 0 ? done() : fail(new Error(`Call audio preparation failed (${code}): ${errors.slice(0, 200)}`)));
    });
    const parts = (await readdir(directory)).filter((name) => /^part-\d{3}\.wav$/.test(name)).sort();
    if (!parts.length || parts.length > 30) throw new Error('Call audio is too long for backup transcription');
    const samples = await Promise.all(parts.map(async (name) => ({
      buffer: await readFile(join(directory, name)), mimeType: 'audio/wav', filename: name, source: 'memo' as const
    })));
    if (samples.some((part) => part.buffer.length <= 44)) throw new Error('Call audio contains an empty segment');
    return samples;
  } finally {
    await rm(directory, { recursive: true, force: true });
  }
}
