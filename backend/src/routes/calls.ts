import { randomUUID } from 'node:crypto';
import { waitUntil } from '@vercel/functions';
import { Router, type Request, type Response } from 'express';
import { z } from 'zod';
import type { PoolClient } from 'pg';
import { pool } from '../database/pool.js';
import { env } from '../config/env.js';
import { logger } from '../config/logger.js';
import { callHasBothParticipants, captionsConfigured, createCallRoom, livekitConfigured, participantToken, recordingConfigured, startCallCaptions, stopCallCaptions, startCallRecording, stopCallRecording } from '../services/livekit.js';
import { notifyCall, pushConfigured } from '../services/callPush.js';
import { processCallDraftNow, releaseCallAudio, signedCallAudioUrl } from '../services/callDraftWorker.js';

export const callsRouter = Router();
const uuid = z.uuid();
const pushSchema = z.object({ token: z.string().min(20).max(4096), platform: z.literal('android') }).strict();
const consentSchema = z.object({ consent: z.boolean() }).strict();
const callChoices = z.object({ call_consent: z.literal(true), recording_consent: z.boolean().default(false), captions_consent: z.boolean().default(false) });
class CallError extends Error { constructor(public status: number, message: string) { super(message); } }
const userId = (response: Response) => response.locals.account.user.id as string;
function db() { if (!pool) throw new CallError(503, 'Database is not configured'); return pool; }
function handle(work: (request: Request, response: Response) => Promise<void>) {
  return (request: Request, response: Response) => { void work(request, response).catch((error) => {
    const status = error instanceof CallError ? error.status : 502;
    response.status(status).json({ error: { code: status === 502 ? 'CALL_FAILED' : 'CALL_UNAVAILABLE',
      message: status === 502 ? 'Call service unavailable. Use voice memo or manual order and try again.' : error.message } });
  }); };
}
async function ownBusiness(client: PoolClient, ownerId: string) {
  const result = await client.query<{ id: string; kind: 'supplier' | 'retailer'; name: string }>(
    'select id,kind,name from public.businesses where owner_id=$1', [ownerId]);
  if (!result.rows[0]) throw new CallError(403, 'Complete business onboarding first');
  return result.rows[0];
}
async function callForUser(client: PoolClient, id: string, ownerId: string, lock = false) {
  const result = await client.query(`select c.*,s.name supplier_name,r.name retailer_name,
    s.owner_id supplier_user_id,r.owner_id retailer_user_id
    from public.voice_calls c join public.businesses s on s.id=c.supplier_business_id
    join public.businesses r on r.id=c.retailer_business_id
    where c.id=$1 and (s.owner_id=$2 or r.owner_id=$2) ${lock ? 'for update of c' : ''}`, [id, ownerId]);
  if (!result.rows[0]) throw new CallError(404, 'Call not found');
  return result.rows[0] as Record<string, unknown> & { id: string; status: string; room_id: string;
    supplier_user_id: string; retailer_user_id: string; supplier_consent_at: string | null;
    retailer_consent_at: string | null; recording_status: string; captions_status: string;
    captions_dispatch_id: string | null };
}
function view(call: Record<string, unknown>, ownerId?: string) {
  const safe = { ...call };
  const supplier = safe.supplier_user_id;
  delete safe.supplier_user_id;
  delete safe.retailer_user_id;
  delete safe.room_id;
  delete safe.captions_dispatch_id;
  delete safe.recording_egress_ids;
  if (ownerId && supplier !== ownerId) return { ...safe, transcript: null, extracted_order: null,
    audio_retained_until: null, review_order_id: null };
  return safe;
}

function finishEndedCall(call: Awaited<ReturnType<typeof callForUser>>, callId: string, actorId: string) {
  const job = (async () => {
    await Promise.allSettled([
      call.captions_dispatch_id ? stopCallCaptions(call.room_id, call.captions_dispatch_id) : Promise.resolve(),
      ['recording', 'starting'].includes(call.recording_status)
        ? stopCallRecording(call.room_id) : Promise.resolve(),
      notifyCall(call.supplier_user_id === actorId ? call.retailer_user_id : call.supplier_user_id,
        'cancelled', callId, 'Call ended')
    ]);
    if (call.recording_status !== 'recording' && call.recording_status !== 'starting') return;
    for (let attempt = 0; attempt < 6; attempt++) {
      await processCallDraftNow(callId);
      const current = await db().query<{ recording_status: string }>(
        'select recording_status from public.voice_calls where id=$1', [callId]);
      if (current.rows[0]?.recording_status !== 'stopping') return;
      await new Promise((resolve) => setTimeout(resolve, 5000));
    }
  })().catch((error) => logger.warn({ err: error, callId }, 'Call finalization will be retried by the app'));
  if (process.env.VERCEL) {
    try { waitUntil(job); return; }
    catch { /* A local server has no Vercel request context. */ }
  }
  void job;
}

async function reconcileAbandonedCalls(ownerId: string) {
  await db().query(`update public.voice_calls set status='missed',ended_at=now()
    where status='ringing' and created_at<now()-interval '90 seconds'`);
  const stale = await db().query<{ id: string; room_id: string }>(`select c.id,c.room_id
    from public.voice_calls c join public.businesses s on s.id=c.supplier_business_id
    join public.businesses r on r.id=c.retailer_business_id
    where c.status='active' and c.answered_at<now()-interval '2 minutes'
      and (s.owner_id=$1 or r.owner_id=$1) order by c.answered_at limit 3`, [ownerId]);
  for (const item of stale.rows) {
    try {
      if (await callHasBothParticipants(item.room_id)) continue;
      const client = await db().connect();
      try {
        const call = await callForUser(client, item.id, ownerId);
        const ended = await client.query(`update public.voice_calls set status='ended',ended_at=now(),
          recording_status=case when recording_status in ('recording','starting') then 'stopping' else recording_status end,
          captions_status=case when captions_status='active' then 'stopped' else captions_status end
          where id=$1 and status='active' and answered_at<now()-interval '2 minutes' returning id`, [item.id]);
        if (ended.rowCount) finishEndedCall(call, item.id, ownerId);
      } finally { client.release(); }
    } catch (error) { logger.warn({ err: error, callId: item.id }, 'Could not reconcile abandoned call'); }
  }
}

callsRouter.get('/status', handle(async (_request, response) => {
  response.json({ configured: livekitConfigured(), recording_configured: recordingConfigured(),
    push_configured: pushConfigured(), captions_configured: captionsConfigured() });
}));

callsRouter.put('/push-token', handle(async (request, response) => {
  const data = pushSchema.safeParse(request.body);
  if (!data.success) throw new CallError(400, 'Invalid device push token');
  await db().query(`insert into public.call_push_tokens(user_id,token,platform) values($1,$2,$3)
    on conflict(user_id,token) do update set platform=excluded.platform,updated_at=now()`,
    [userId(response), data.data.token, data.data.platform]);
  response.status(204).end();
}));

callsRouter.delete('/push-token', handle(async (request, response) => {
  const token = z.string().min(20).max(4096).safeParse(request.body?.token);
  if (!token.success) throw new CallError(400, 'Invalid device push token');
  await db().query('delete from public.call_push_tokens where user_id=$1 and token=$2',
    [userId(response), token.data]);
  response.status(204).end();
}));

callsRouter.get('/retailers', handle(async (_request, response) => {
  const client = await db().connect();
  try {
    const business = await ownBusiness(client, userId(response));
    if (business.kind !== 'supplier') throw new CallError(403, 'Supplier account required');
    const result = await client.query(`select r.id,r.name from public.retailer_links l
      join public.businesses r on r.id=l.retailer_business_id
      where l.supplier_business_id=$1 and l.status='active' order by r.name`, [business.id]);
    response.json({ retailers: result.rows });
  } finally { client.release(); }
}));

callsRouter.get('/suppliers', handle(async (_request, response) => {
  const client = await db().connect();
  try {
    const business = await ownBusiness(client, userId(response));
    if (business.kind !== 'retailer') throw new CallError(403, 'Retailer account required');
    const result = await client.query(`select s.id,s.name from public.retailer_links l
      join public.businesses s on s.id=l.supplier_business_id and s.kind='supplier'
      where l.retailer_business_id=$1 and l.status='active' order by s.name`, [business.id]);
    response.json({ suppliers: result.rows });
  } finally { client.release(); }
}));

callsRouter.get('/', handle(async (_request, response) => {
  await reconcileAbandonedCalls(userId(response));
  const result = await db().query(`select c.id,c.status,c.created_at,c.answered_at,c.ended_at,
    c.initiator_kind,
    c.supplier_call_consent_at,c.retailer_call_consent_at,
    c.audio_retained_until,c.review_order_id,
    c.supplier_consent_at,c.retailer_consent_at,c.recording_status,c.recording_error,
    c.supplier_captions_consent_at,c.retailer_captions_consent_at,c.captions_status,
    c.transcript,c.extracted_order,s.name supplier_name,r.name retailer_name,
    s.owner_id supplier_user_id,r.owner_id retailer_user_id
    from public.voice_calls c join public.businesses s on s.id=c.supplier_business_id
    join public.businesses r on r.id=c.retailer_business_id
    where (s.owner_id=$1 or r.owner_id=$1) and c.created_at>now()-interval '30 days'
    order by c.created_at desc limit 50`, [userId(response)]);
  response.json({ calls: result.rows.map((call) => view(call, userId(response))) });
}));

callsRouter.post('/', handle(async (request, response) => {
  const choices = callChoices.safeParse(request.body);
  if (!choices.success) throw new CallError(400, 'Agree to the audio call before placing it');
  if (!livekitConfigured()) throw new CallError(503, 'LiveKit calling is not configured yet');
  const ownerId = userId(response);
  await reconcileAbandonedCalls(ownerId);
  const first = await db().connect();
  let caller: Awaited<ReturnType<typeof ownBusiness>>;
  let recipientOwner: string;
  let recipientName: string;
  let targetId: string;
  try {
    caller = await ownBusiness(first, ownerId);
    const target = uuid.safeParse(request.body?.[caller.kind === 'supplier' ? 'retailer_business_id' : 'supplier_business_id']);
    if (!target.success) throw new CallError(400, `Choose a connected ${caller.kind === 'supplier' ? 'retailer' : 'supplier'}`);
    targetId = target.data;
    const link = await first.query<{ owner_id: string; name: string }>(caller.kind === 'supplier'
      ? `select r.owner_id,r.name from public.retailer_links l
          join public.businesses r on r.id=l.retailer_business_id and r.kind='retailer'
          where l.supplier_business_id=$1 and l.retailer_business_id=$2 and l.status='active'`
      : `select s.owner_id,s.name from public.retailer_links l
          join public.businesses s on s.id=l.supplier_business_id and s.kind='supplier'
          where l.retailer_business_id=$1 and l.supplier_business_id=$2 and l.status='active'`,
      [caller.id, targetId]);
    if (!link.rows[0]) throw new CallError(403, 'Business is not connected');
    recipientOwner = link.rows[0].owner_id;
    recipientName = link.rows[0].name;
  } finally { first.release(); }
  const callId = randomUUID();
  const room = await createCallRoom(callId);
  const client = await db().connect();
  try {
    await client.query('begin');
    await client.query('select id from public.businesses where id=any($1::uuid[]) order by id for update',
      [[caller.id, targetId]]);
    const busy = await client.query(`select id from public.voice_calls where status in ('ringing','active') and
      (supplier_business_id=any($1::uuid[]) or retailer_business_id=any($1::uuid[])) limit 1`, [[caller.id, targetId]]);
    if (busy.rows.length) throw new CallError(409, 'Supplier or retailer is already in a call');
    const inserted = await client.query(`insert into public.voice_calls
      (id,supplier_business_id,retailer_business_id,room_id,initiator_kind,
       ${caller.kind}_call_consent_at,${caller.kind}_consent_at,${caller.kind}_captions_consent_at)
      values($1,$2,$3,$4,$5,now(),case when $6 then now() end,case when $7 then now() end) returning *`,
      [callId, caller.kind === 'supplier' ? caller.id : targetId,
        caller.kind === 'retailer' ? caller.id : targetId, room.id, caller.kind,
        choices.data.recording_consent, choices.data.captions_consent]);
    await client.query('commit');
    await notifyCall(recipientOwner, 'incoming', callId, `Call from ${caller.name}`);
    response.status(201).json({ call: view({ ...inserted.rows[0],
      supplier_name: caller.kind === 'supplier' ? caller.name : recipientName,
      retailer_name: caller.kind === 'retailer' ? caller.name : recipientName }) });
  } catch (error) { await client.query('rollback'); throw error; }
  finally { client.release(); }
}));

callsRouter.get('/:id', handle(async (request, response) => {
  const id = uuid.safeParse(request.params.id);
  if (!id.success) throw new CallError(400, 'Invalid call ID');
  const client = await db().connect();
  try { response.json({ call: view(await callForUser(client, id.data, userId(response)), userId(response)) }); }
  finally { client.release(); }
}));

callsRouter.post('/:id/respond', handle(async (request, response) => {
  const id = uuid.safeParse(request.params.id);
  if (!id.success || typeof request.body?.accept !== 'boolean') throw new CallError(400, 'Invalid call response');
  const choices = request.body.accept ? callChoices.safeParse(request.body) : null;
  if (request.body.accept && !choices?.success) throw new CallError(400, 'Agree to the audio call before answering');
  const client = await db().connect();
  try {
    await client.query('begin');
    const call = await callForUser(client, id.data, userId(response), true);
    const recipientKind = call.initiator_kind === 'retailer' ? 'supplier' : 'retailer';
    if (call[`${recipientKind}_user_id`] !== userId(response)) throw new CallError(403, 'Only the recipient can answer');
    if (call.status !== 'ringing') throw new CallError(409, 'Call is no longer ringing');
    const status = request.body.accept ? 'active' : 'declined';
    const changed = await client.query(`update public.voice_calls set status=$2,
      answered_at=case when $2='active' then now() else null end,
      ended_at=case when $2='declined' then now() else null end,
      ${recipientKind}_call_consent_at=case when $2='active' then now() else null end,
      ${recipientKind}_consent_at=case when $3 then now() else null end,
      ${recipientKind}_captions_consent_at=case when $4 then now() else null end
      where id=$1 returning *`, [id.data, status,
        choices?.success ? choices.data.recording_consent : false,
        choices?.success ? choices.data.captions_consent : false]);
    await client.query('commit');
    if (!request.body.accept) await notifyCall(call.initiator_kind === 'retailer' ? call.retailer_user_id : call.supplier_user_id,
      'cancelled', id.data, 'Call declined');
    response.json({ call: view({ ...changed.rows[0], supplier_name: call.supplier_name,
      retailer_name: call.retailer_name }),
      ...(request.body.accept ? { join: { token: await participantToken(call.room_id, userId(response),
        recipientKind, String(call[`${recipientKind}_name`])), url: env.LIVEKIT_URL } } : {}) });
  } catch (error) { await client.query('rollback'); throw error; }
  finally { client.release(); }
}));

callsRouter.get('/:id/token', handle(async (request, response) => {
  const id = uuid.safeParse(request.params.id);
  if (!id.success) throw new CallError(400, 'Invalid call ID');
  const client = await db().connect();
  try {
    const call = await callForUser(client, id.data, userId(response));
    const supplier = call.supplier_user_id === userId(response);
    const initiator = supplier ? call.initiator_kind !== 'retailer' : call.initiator_kind === 'retailer';
    if (call.status !== 'active' && !(initiator && call.status === 'ringing')) throw new CallError(409, 'Call is not available to join');
    response.json({ token: await participantToken(call.room_id, userId(response),
      supplier ? 'supplier' : 'retailer', supplier ? String(call.supplier_name) : String(call.retailer_name)),
      url: env.LIVEKIT_URL });
  } finally { client.release(); }
}));

callsRouter.post('/:id/captions-consent', handle(async (request, response) => {
  const id = uuid.safeParse(request.params.id);
  const body = consentSchema.safeParse(request.body);
  if (!id.success || !body.success) throw new CallError(400, 'Invalid live-caption consent');
  if (body.data.consent && !captionsConfigured()) throw new CallError(503, 'Live captions are not available yet');
  const client = await db().connect();
  try {
    await client.query('begin');
    const call = await callForUser(client, id.data, userId(response), true);
    if (call.status !== 'active') throw new CallError(409, 'Call is not active');
    if (body.data.consent && call.captions_status === 'stopped')
      throw new CallError(409, 'Captions were stopped and cannot restart in this call');
    const column = call.supplier_user_id === userId(response)
      ? 'supplier_captions_consent_at' : 'retailer_captions_consent_at';
    const changed = (await client.query(`update public.voice_calls set ${column}=$2 where id=$1 returning *`,
      [id.data, body.data.consent ? new Date() : null])).rows[0];
    if (changed.supplier_captions_consent_at && changed.retailer_captions_consent_at &&
      ['none', 'failed'].includes(changed.captions_status)) {
      await client.query("update public.voice_calls set captions_status='starting' where id=$1", [id.data]);
      try {
        const dispatch = await startCallCaptions(call.room_id);
        await client.query("update public.voice_calls set captions_status='active',captions_dispatch_id=$2 where id=$1",
          [id.data, dispatch.id]);
      } catch (error) {
        logger.warn({ err: error, callId: id.data }, 'Live captions could not start');
        await client.query("update public.voice_calls set captions_status='failed' where id=$1", [id.data]);
      }
    } else if (!body.data.consent && call.captions_dispatch_id &&
      ['active', 'starting'].includes(call.captions_status)) {
      await stopCallCaptions(call.room_id, call.captions_dispatch_id);
      await client.query("update public.voice_calls set captions_status='stopped',captions_dispatch_id=null where id=$1", [id.data]);
    }
    await client.query('commit');
    response.json({ call: view(await callForUser(client, id.data, userId(response)), userId(response)) });
  } catch (error) { await client.query('rollback'); throw error; }
  finally { client.release(); }
}));

callsRouter.post('/:id/consent', handle(async (request, response) => {
  const id = uuid.safeParse(request.params.id);
  const body = consentSchema.safeParse(request.body);
  if (!id.success || !body.success) throw new CallError(400, 'Invalid recording consent');
  const client = await db().connect();
  let stopRoom: string | null = null;
  try {
    await client.query('begin');
    const call = await callForUser(client, id.data, userId(response), true);
    if (call.status !== 'active') throw new CallError(409, 'Call is not active');
    const column = call.supplier_user_id === userId(response) ? 'supplier_consent_at' : 'retailer_consent_at';
    const changed = (await client.query(`update public.voice_calls set ${column}=$2 where id=$1 returning *`,
      [id.data, body.data.consent ? new Date() : null])).rows[0];
    const both = changed.supplier_consent_at && changed.retailer_consent_at;
    if (both && changed.recording_status === 'stopping')
      throw new CallError(409, 'Recording was stopped and cannot restart in this call');
    if (both && ['none','failed'].includes(changed.recording_status)) {
      if (!recordingConfigured()) throw new CallError(503, 'Call recording storage is not configured yet');
      await client.query("update public.voice_calls set recording_status='starting',recording_error=null where id=$1", [id.data]);
      try {
        await startCallRecording(call.room_id);
        await client.query("update public.voice_calls set recording_status='recording' where id=$1", [id.data]);
      } catch {
        await client.query("update public.voice_calls set recording_status='failed',recording_error='Could not start recording' where id=$1", [id.data]);
      }
    } else if (!body.data.consent && ['recording','starting'].includes(changed.recording_status)) {
      await client.query("update public.voice_calls set recording_status='stopping' where id=$1", [id.data]);
      stopRoom = call.room_id;
    }
    await client.query('commit');
    if (stopRoom) {
      try { await stopCallRecording(stopRoom); }
      catch (error) { logger.warn({ err: error, callId: id.data }, 'Recording stop will be retried'); }
    }
    response.json({ call: view(await callForUser(client, id.data, userId(response)), userId(response)) });
  } catch (error) { await client.query('rollback'); throw error; }
  finally { client.release(); }
}));

callsRouter.post('/:id/end', handle(async (request, response) => {
  const id = uuid.safeParse(request.params.id);
  if (!id.success) throw new CallError(400, 'Invalid call ID');
  const client = await db().connect();
  try {
    await client.query('begin');
    const call = await callForUser(client, id.data, userId(response), true);
    if (!['ringing','active'].includes(call.status)) {
      await client.query('commit');
      response.json({ call: view(call, userId(response)) });
      return;
    }
    const changed = await client.query(`update public.voice_calls set status=$2,ended_at=now(),
      recording_status=case when recording_status in ('recording','starting') then 'stopping' else recording_status end,
      captions_status=case when captions_status='active' then 'stopped' else captions_status end
      where id=$1 returning *`, [id.data, call.status === 'ringing' ? 'missed' : 'ended']);
    await client.query('commit');
    finishEndedCall(call, id.data, userId(response));
    response.json({ call: view(changed.rows[0]) });
  } catch (error) { await client.query('rollback'); throw error; }
  finally { client.release(); }
}));

callsRouter.post('/:id/process', handle(async (request, response) => {
  const id = uuid.safeParse(request.params.id);
  if (!id.success) throw new CallError(400, 'Invalid call ID');
  const client = await db().connect();
  try {
    const call = await callForUser(client, id.data, userId(response));
    if (call.supplier_user_id !== userId(response)) throw new CallError(403, 'Only the supplier can process a call draft');
    if (call.status !== 'ended') throw new CallError(409, 'End the call before processing its draft');
    if (!call.supplier_consent_at || !call.retailer_consent_at)
      throw new CallError(409, 'Both participants must have consented to recording');
    if (!['stopping', 'processing', 'ready'].includes(call.recording_status))
      throw new CallError(409, 'No consented recording is ready to process');
  } finally { client.release(); }
  await processCallDraftNow(id.data);
  const current = await db().connect();
  try { response.json({ call: view(await callForUser(current, id.data, userId(response)), userId(response)) }); }
  finally { current.release(); }
}));

callsRouter.get('/:id/audio-url', handle(async (request, response) => {
  const id = uuid.safeParse(request.params.id);
  if (!id.success) throw new CallError(400, 'Invalid call ID');
  const client = await db().connect();
  try {
    const call = await callForUser(client, id.data, userId(response));
    if (call.supplier_user_id !== userId(response)) throw new CallError(403, 'Only the supplier can review call audio');
    if (call.status !== 'ended' || call.recording_status !== 'ready' ||
      !call.supplier_consent_at || !call.retailer_consent_at ||
      !call.audio_retained_until || new Date(String(call.audio_retained_until)).getTime() <= Date.now())
      throw new CallError(410, 'Call audio is no longer available');
    response.json({ url: await signedCallAudioUrl(call.room_id), expires_in_seconds: 120 });
  } finally { client.release(); }
}));

callsRouter.post('/:id/link-order', handle(async (request, response) => {
  const id = uuid.safeParse(request.params.id), orderId = uuid.safeParse(request.body?.order_id);
  if (!id.success || !orderId.success) throw new CallError(400, 'Invalid call or order ID');
  const client = await db().connect();
  try {
    const call = await callForUser(client, id.data, userId(response));
    if (call.supplier_user_id !== userId(response) || call.recording_status !== 'ready' ||
      !call.audio_retained_until || new Date(String(call.audio_retained_until)).getTime() <= Date.now())
      throw new CallError(403, 'Call draft is unavailable');
    const order = await client.query(`select id from public.orders where id=$1 and supplier_business_id=$2 and status='draft'`,
      [orderId.data, call.supplier_business_id]);
    if (!order.rows.length) throw new CallError(404, 'Order not found');
    await client.query('update public.voice_calls set review_order_id=$2 where id=$1', [id.data, orderId.data]);
    response.json({ linked: true });
  } finally { client.release(); }
}));

callsRouter.post('/:id/audio/release', handle(async (request, response) => {
  const id = uuid.safeParse(request.params.id);
  if (!id.success) throw new CallError(400, 'Invalid call ID');
  const client = await db().connect();
  try {
    const call = await callForUser(client, id.data, userId(response));
    if (call.supplier_user_id !== userId(response)) throw new CallError(403, 'Only the supplier can release call audio');
  } finally { client.release(); }
  await releaseCallAudio(id.data);
  response.json({ released: true });
}));
