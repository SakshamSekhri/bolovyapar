import { Router, type Request, type Response } from 'express';
import multer from 'multer';
import { z } from 'zod';
import { pool } from '../database/pool.js';
import { env } from '../config/env.js';
import { processVoiceOrder } from '../services/processVoiceOrder.js';
import { GroqWhisperSpeechProvider, SarvamSpeechProvider } from '../services/voice.js';

export const voiceRouter = Router();
const upload = multer({ storage: multer.memoryStorage(), limits: { fileSize: 10 * 1024 * 1024, files: 1, fields: 4 } });
const allowed = new Set(['audio/wav', 'audio/x-wav', 'audio/wave', 'audio/mpeg', 'audio/mp3', 'audio/mp4', 'audio/m4a',
  'audio/x-m4a', 'audio/aac', 'audio/webm', 'audio/ogg', 'application/ogg']);

function isAudio(buffer: Buffer) {
  if (buffer.length < 12) return false;
  const head = buffer.toString('ascii', 0, 4);
  return (head === 'RIFF' && buffer.toString('ascii', 8, 12) === 'WAVE') || head === 'OggS' || head === 'ID3' ||
    buffer.subarray(0, 4).equals(Buffer.from([0x1a, 0x45, 0xdf, 0xa3])) ||
    buffer.toString('ascii', 4, 8) === 'ftyp' || buffer[0] === 0xff && (buffer[1]! & 0xe0) === 0xe0;
}
function failure(response: Response, error: unknown) {
  const message = error instanceof Error ? error.message : 'Could not process voice sample';
  const configuration = /not configured/.test(message);
  const clientError = /audio|consent|speech was recognized/i.test(message) || error instanceof multer.MulterError;
  response.status(configuration ? 503 : clientError ? 400 : 502).json({ error: { code: configuration ? 'AI_NOT_CONFIGURED' : clientError ? 'INVALID_AUDIO' : 'AI_PROCESSING_FAILED', message } });
}

voiceRouter.post('/chunk', (request, response, next) => upload.single('audio')(request, response, (error) => {
  if (error) { failure(response, error); return; }
  next();
}), async (request: Request, response: Response) => {
  try {
    if (request.body.consent !== 'true') throw new Error('Recording consent is required');
    if (!request.file || !allowed.has(request.file.mimetype) || !isAudio(request.file.buffer))
      throw new Error('Upload a valid audio chunk');
    if (!pool) throw new Error('Database is not configured');
    const seller = (await pool.query('select id from public.businesses where owner_id=$1 and kind=$2',
      [response.locals.account.user.id, 'supplier'])).rows[0];
    if (!seller) { response.status(403).json({ error: { code: 'SUPPLIER_REQUIRED', message: 'Supplier account required' } }); return; }
    const keyterms = z.array(z.string().trim().min(1).max(60)).max(35).safeParse(
      request.body.keyterms ? JSON.parse(request.body.keyterms) : []);
    const sample = { buffer: request.file.buffer,
      mimeType: request.file.mimetype, filename: request.file.originalname.slice(0, 100) || 'chunk.wav',
      source: 'memo' as const };
    const hints = keyterms.success ? keyterms.data : [];
    const whisper = await new GroqWhisperSpeechProvider().transcribe(sample, hints);
    const quality = whisper.quality;
    const unreliable = quality?.avgLogprob !== null && quality?.avgLogprob !== undefined &&
      quality.avgLogprob < -0.7 || quality?.maxNoSpeechProb !== null &&
      quality?.maxNoSpeechProb !== undefined && quality.maxNoSpeechProb > 0.8 ||
      quality?.maxCompressionRatio !== null && quality?.maxCompressionRatio !== undefined &&
      quality.maxCompressionRatio > 2.6;
    let speech = whisper;
    if (unreliable && env.SARVAM_API_KEY) {
      try { speech = await new SarvamSpeechProvider().transcribe({ ...sample, source: undefined }, hints); }
      catch { /* Keep Whisper's result; the complete recording is checked after Finish. */ }
    }
    response.json({ transcript: speech.transcript, words: speech.words ?? [],
      language_code: speech.language_code, provider: speech.provider, quality: speech.quality });
  } catch (error) { failure(response, error); }
});

voiceRouter.post('/process', (request, response, next) => upload.single('audio')(request, response, (error) => {
  if (error) { failure(response, error); return; }
  next();
}), async (request: Request, response: Response) => {
  try {
    if (request.body.consent !== 'true') throw new Error('Explicit consent from every recorded speaker is required');
    if (!request.file || !allowed.has(request.file.mimetype) || !isAudio(request.file.buffer))
      throw new Error('Upload a valid WAV, MP3, M4A, WebM, or Ogg audio file');
    if (!pool) throw new Error('Database is not configured');
    const seller = (await pool.query('select id from public.businesses where owner_id=$1 and kind=$2',
      [response.locals.account.user.id, 'supplier'])).rows[0];
    if (!seller) { response.status(403).json({ error: { code: 'SUPPLIER_REQUIRED', message: 'Supplier account required' } }); return; }
    const comparison = request.body.comparison === 'full';
    const playbackRanges = request.body.playback_ranges ? z.array(z.object({
      start_sec: z.number().finite().min(0).max(120), end_sec: z.number().finite().min(0).max(120)
    }).refine((range) => range.end_sec > range.start_sec)).max(100)
      .parse(JSON.parse(request.body.playback_ranges)) : undefined;
    let prefetchedInput: unknown = null;
    try { if (request.body.prefetched_speech) prefetchedInput = JSON.parse(request.body.prefetched_speech); }
    catch { /* Invalid preview data uses the complete recording instead. */ }
    const prefetched = z.object({ transcript: z.string().trim().min(1).max(10000),
      words: z.array(z.object({ word: z.string().max(100), start: z.number().finite().min(0).max(120),
        end: z.number().finite().min(0).max(120) })).max(2000) }).safeParse(
      prefetchedInput);
    const result = await processVoiceOrder(seller.id, { buffer: request.file.buffer,
      mimeType: request.file.mimetype, filename: request.file.originalname.slice(0, 100) || 'sample.m4a',
      source: 'memo', forceComparison: comparison, playbackRanges }, undefined, prefetched.success ? {
        transcript: prefetched.data.transcript, words: prefetched.data.words, language_code: null,
        provider: 'groq:whisper-large-v3-turbo'
      } : undefined);
    response.json(result);
  } catch (error) { failure(response, error); }
});
