import { DeleteObjectCommand, GetObjectCommand, S3Client } from '@aws-sdk/client-s3';
import { getSignedUrl } from '@aws-sdk/s3-request-presigner';
import { EgressStatus } from 'livekit-server-sdk';
import { pool } from '../database/pool.js';
import { env } from '../config/env.js';
import { logger } from '../config/logger.js';
import { listCallRecordings, recordingConfigured, stopCallRecording } from './livekit.js';
import { notifyCall } from './callPush.js';
import { processVoiceOrder } from './processVoiceOrder.js';

type Pending = { id: string; room_id: string; supplier_business_id: string;
  retailer_business_id: string; supplier_user_id: string; ended_at: Date | null;
  updated_at: Date; supplier_consent_at: Date | null; retailer_consent_at: Date | null };
const maxAudioBytes = 25 * 1024 * 1024;
const cleanupPrefix = '[audio cleanup pending] ';

function storage() {
  return new S3Client({ endpoint: env.CALL_RECORDING_S3_ENDPOINT, region: env.CALL_RECORDING_S3_REGION,
    forcePathStyle: true, credentials: { accessKeyId: env.CALL_RECORDING_S3_ACCESS_KEY!,
      secretAccessKey: env.CALL_RECORDING_S3_SECRET_KEY! } });
}

async function deleteRecordingFiles(roomId: string, knownEgressIds?: string[]) {
  const client = storage();
  await client.send(new DeleteObjectCommand({ Bucket: env.CALL_RECORDING_S3_BUCKET,
    Key: `calls/${roomId}.mp4` }));
  const egressIds = knownEgressIds ?? (await listCallRecordings(roomId)).map((item) => item.egressId);
  for (const id of egressIds) {
    await client.send(new DeleteObjectCommand({ Bucket: env.CALL_RECORDING_S3_BUCKET,
      Key: `calls/${id}.json` }));
  }
}

async function readRecording(roomId: string) {
  const key = `calls/${roomId}.mp4`;
  const client = storage();
  const object = await client.send(new GetObjectCommand({ Bucket: env.CALL_RECORDING_S3_BUCKET, Key: key }));
  if (!object.Body) throw new Error('Call recording is empty');
  if (object.ContentLength && object.ContentLength > maxAudioBytes) throw new Error('Call recording exceeds 25 MB');
  const chunks: Buffer[] = [];
  let total = 0;
  const body = object.Body as AsyncIterable<Uint8Array>;
  for await (const chunk of body) {
    const bytes = Buffer.from(chunk);
    total += bytes.length;
    if (total > maxAudioBytes) throw new Error('Call recording exceeds 25 MB');
    chunks.push(bytes);
  }
  if (!total) throw new Error('Call recording is empty');
  return { buffer: Buffer.concat(chunks) };
}

let running = false;
let pruning = false;
export async function pruneOldCallData() {
  if (pruning || !pool) return;
  pruning = true;
  try {
    if (recordingConfigured()) {
      const expiredAudio = await pool.query<{ id: string }>(`select id from public.voice_calls
        where audio_retained_until<=now() order by audio_retained_until limit 200`);
      for (let index = 0; index < expiredAudio.rows.length; index += 8) {
        await Promise.all(expiredAudio.rows.slice(index, index + 8).map((call) =>
          releaseCallAudio(call.id).catch((error) =>
            logger.warn({ err: error, callId: call.id }, 'Expired call audio deletion will be retried'))));
      }
    }
    // Call drafts are temporary working data. Confirmed orders and invoices live in
    // separate tables and are deliberately unaffected by this retention task.
    const expired = await pool.query(`update public.voice_calls
      set transcript=null,extracted_order=null,recording_error=null,recording_status='none'
      where ended_at<now()-interval '30 days'
        and recording_status in ('ready','failed','none')
        and (recording_error is null or recording_error not like '[audio cleanup pending] %')
        and (transcript is not null or extracted_order is not null or recording_error is not null)
      returning id`);
    const tokens = await pool.query(`delete from public.call_push_tokens
      where updated_at<now()-interval '90 days'`);
    if (expired.rowCount || tokens.rowCount)
      logger.info({ expiredCallDrafts: expired.rowCount, expiredPushTokens: tokens.rowCount },
        'Expired temporary call data removed');
  } catch (error) { logger.warn({ err: error }, 'Temporary call data cleanup failed'); }
  finally { pruning = false; }
}
async function tick(callId?: string) {
  if (running || !pool || !recordingConfigured() || !env.GROQ_API_KEY) return;
  running = true;
  try {
    const cleanup = await pool.query<{ id: string; room_id: string; recording_egress_ids: string[]; recording_status: string;
      recording_error: string }>(`select id,room_id,recording_status,recording_error
      ,recording_egress_ids from public.voice_calls where recording_error like $1 order by updated_at limit 5`,
      [`${cleanupPrefix}%`]);
    for (const call of cleanup.rows) {
      try {
        await deleteRecordingFiles(call.room_id, call.recording_egress_ids);
        await pool.query(`update public.voice_calls set recording_error=$2,audio_retained_until=null,
          recording_egress_ids='{}',extracted_order=case when extracted_order is null then null
            else jsonb_set(extracted_order,'{audio_retained}','false'::jsonb,true) end where id=$1`,
          [call.id, call.recording_status === 'ready' ? null : call.recording_error.slice(cleanupPrefix.length)]);
      } catch (error) { logger.warn({ err: error, callId: call.id }, 'Retrying call audio deletion'); }
    }
    await pool.query(`update public.voice_calls set recording_status='stopping'
      where recording_status='processing' and updated_at<now()-interval '5 minutes'`);
    const pending = await pool.query<Pending>(`select c.id,c.room_id,c.supplier_business_id,c.retailer_business_id,
      s.owner_id supplier_user_id,c.ended_at,c.updated_at,c.supplier_consent_at,c.retailer_consent_at
      from public.voice_calls c
      join public.businesses s on s.id=c.supplier_business_id
      where c.recording_status='stopping' ${callId ? 'and c.id=$1' : ''}
      order by c.updated_at limit 5`, callId ? [callId] : []);
    for (const call of pending.rows) {
      let egressIds: string[] | undefined;
      try {
        if (Date.now() - new Date(call.ended_at ?? call.updated_at).getTime() > 30 * 60_000)
          throw new Error('Recording did not become available within 30 minutes');
        try { await stopCallRecording(call.room_id); }
        catch (error) { logger.warn({ err: error, callId: call.id }, 'Retrying recording stop'); continue; }
        let recordings: Awaited<ReturnType<typeof listCallRecordings>>;
        try { recordings = await listCallRecordings(call.room_id); }
        catch (error) { logger.warn({ err: error, callId: call.id }, 'Retrying recording status'); continue; }
        egressIds = recordings.map((item) => item.egressId);
        if (recordings.some((item) => item.status === EgressStatus.EGRESS_FAILED ||
            item.status === EgressStatus.EGRESS_ABORTED)) throw new Error('Call recording failed');
        const complete = recordings.find((item) => item.status === EgressStatus.EGRESS_COMPLETE);
        if (!complete) continue;
        if (complete.fileResults.some((file) => file.size > BigInt(maxAudioBytes)))
          throw new Error('Call recording exceeds 25 MB');
        if (!call.supplier_consent_at || !call.retailer_consent_at) {
          await deleteRecordingFiles(call.room_id, egressIds);
          await pool.query(`update public.voice_calls set recording_status='failed',
            recording_error='Consent withdrawn; captured audio deleted without AI processing' where id=$1`, [call.id]);
          continue;
        }
        if (!call.ended_at) continue;
        const claimed = await pool.query(`update public.voice_calls set recording_status='processing'
          where id=$1 and recording_status='stopping' returning id`, [call.id]);
        if (!claimed.rows.length) continue;
        let audio: Awaited<ReturnType<typeof readRecording>>;
        try { audio = await readRecording(call.room_id); }
        catch (error) {
          await pool.query("update public.voice_calls set recording_status='stopping' where id=$1", [call.id]);
          logger.warn({ err: error, callId: call.id }, 'Retrying recording download');
          continue;
        }
        const order = await processVoiceOrder(call.supplier_business_id,
          { buffer: audio.buffer, mimeType: 'audio/mp4', filename: 'consented-call.mp4', source: 'call' },
          call.retailer_business_id);
        await pool.query(`update public.voice_calls set recording_status='ready',transcript=$2,
          extracted_order=$3,recording_error=null,audio_retained_until=now()+interval '24 hours',
          recording_egress_ids=$4 where id=$1`,
        [call.id, order.speech.transcript, { ...order, audio_retained: true }, egressIds]);
        await notifyCall(call.supplier_user_id, 'draft_ready', call.id, 'Your call transcript is ready');
      } catch (error) {
        const message = error instanceof Error ? error.message : 'Could not process call';
        logger.warn({ err: error, callId: call.id }, 'Call draft processing failed');
        let cleanupPending = false;
        await deleteRecordingFiles(call.room_id, egressIds).catch((cleanupError: unknown) =>
          { cleanupPending = true; logger.warn({ err: cleanupError, callId: call.id }, 'Could not remove failed call recording'); });
        await pool.query(`update public.voice_calls set recording_status='failed',recording_error=$2
          where id=$1 and recording_status<>'ready'`,
          [call.id, `${cleanupPending ? cleanupPrefix : ''}${message}`.slice(0, 240)]);
      }
    }
  } catch (error) { logger.warn({ err: error }, 'Call draft worker failed'); }
  finally { running = false; }
}

export function startCallDraftWorker() {
  const timer = setInterval(() => { void tick(); }, 15000);
  timer.unref();
  const retentionTimer = setInterval(() => { void pruneOldCallData(); }, 24 * 60 * 60_000);
  retentionTimer.unref();
  void pruneOldCallData();
  void tick();
  return () => { clearInterval(timer); clearInterval(retentionTimer); };
}

export async function processCallDraftNow(callId: string) {
  await tick(callId);
}

export async function releaseCallAudio(callId: string) {
  if (!pool) throw new Error('Database is not configured');
  if (!recordingConfigured()) throw new Error('Call recording storage is not configured');
  const call = (await pool.query<{ room_id: string; recording_egress_ids: string[]; audio_retained_until: Date | null }>(
    `select room_id,recording_egress_ids,audio_retained_until from public.voice_calls where id=$1`, [callId])).rows[0];
  if (!call?.audio_retained_until) return;
  try {
    await deleteRecordingFiles(call.room_id, call.recording_egress_ids);
    await pool.query(`update public.voice_calls set audio_retained_until=null,recording_egress_ids='{}',
      extracted_order=case when extracted_order is null then null
        else jsonb_set(extracted_order,'{audio_retained}','false'::jsonb,true) end,
      recording_error=null where id=$1`, [callId]);
  } catch (error) {
    await pool.query(`update public.voice_calls set audio_retained_until=now(),
      recording_error=$2 where id=$1`, [callId, `${cleanupPrefix}release requested`]);
    throw error;
  }
}

export async function releaseCallAudioForOrder(orderId: string) {
  if (!pool) return;
  const calls = await pool.query<{ id: string }>(`select id from public.voice_calls
    where review_order_id=$1 and audio_retained_until is not null`, [orderId]);
  for (const call of calls.rows) await releaseCallAudio(call.id);
}

export async function signedCallAudioUrl(roomId: string) {
  if (!recordingConfigured()) throw new Error('Call recording storage is not configured');
  return getSignedUrl(storage(), new GetObjectCommand({ Bucket: env.CALL_RECORDING_S3_BUCKET,
    Key: `calls/${roomId}.mp4` }), { expiresIn: 120 });
}
