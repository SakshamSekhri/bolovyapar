import { AccessToken, AgentDispatchClient, EgressClient, EncodedFileOutput, EncodedFileType, RoomServiceClient, S3Upload } from 'livekit-server-sdk';
import { env } from '../config/env.js';

export function livekitConfigured() {
  return Boolean(env.LIVEKIT_URL && env.LIVEKIT_API_KEY && env.LIVEKIT_API_SECRET);
}

export function recordingConfigured() {
  return livekitConfigured() && Boolean(env.CALL_RECORDING_S3_ENDPOINT && env.CALL_RECORDING_S3_REGION &&
    env.CALL_RECORDING_S3_BUCKET && env.CALL_RECORDING_S3_ACCESS_KEY && env.CALL_RECORDING_S3_SECRET_KEY);
}

function host() {
  if (!env.LIVEKIT_URL || !env.LIVEKIT_API_KEY || !env.LIVEKIT_API_SECRET) throw new Error('LiveKit is not configured');
  return env.LIVEKIT_URL.replace(/^wss:/, 'https:').replace(/^ws:/, 'http:');
}

function rooms() { return new RoomServiceClient(host(), env.LIVEKIT_API_KEY, env.LIVEKIT_API_SECRET); }
export async function callHasBothParticipants(roomId: string) {
  try { return (await rooms().listParticipants(roomId)).filter((participant) => participant.kind !== 4).length >= 2; }
  catch (error) {
    if (error instanceof Error && /room.*not found|not found.*room/i.test(error.message)) return false;
    throw error;
  }
}
function egress() { return new EgressClient(host(), env.LIVEKIT_API_KEY, env.LIVEKIT_API_SECRET); }
function agents() { return new AgentDispatchClient(host(), env.LIVEKIT_API_KEY, env.LIVEKIT_API_SECRET); }
export function captionsConfigured() { return livekitConfigured() && Boolean(env.CAPTIONS_AGENT_NAME); }
export async function startCallCaptions(roomId: string) {
  if (!env.CAPTIONS_AGENT_NAME) throw new Error('Live captions are not configured');
  return agents().createDispatch(roomId, env.CAPTIONS_AGENT_NAME);
}
export async function stopCallCaptions(roomId: string, dispatchId: string) {
  await agents().deleteDispatch(dispatchId, roomId);
  // Deleting a dispatch prevents new assignments but does not disconnect its running agent.
  // LiveKit reports agent participants with kind 4; leave both human participants connected.
  const service = rooms();
  const participants = await service.listParticipants(roomId);
  await Promise.all(participants.filter((participant) => participant.kind === 4)
    .map((participant) => service.removeParticipant(roomId, participant.identity)));
}

export async function createCallRoom(callId: string) {
  const room = await rooms().createRoom({ name: `bolovyapar-${callId}`, emptyTimeout: 120,
    departureTimeout: 30, maxParticipants: 3 });
  return { id: room.name };
}

export async function participantToken(roomId: string, userId: string, role: 'supplier' | 'retailer', name: string) {
  if (!livekitConfigured()) throw new Error('LiveKit is not configured');
  const token = new AccessToken(env.LIVEKIT_API_KEY, env.LIVEKIT_API_SECRET,
    { identity: userId, name, ttl: '2h', metadata: role });
  token.addGrant({ roomJoin: true, room: roomId, canPublish: true, canSubscribe: true, canPublishData: false });
  return token.toJwt();
}

function storage() {
  if (!recordingConfigured()) throw new Error('Call recording storage is not configured');
  return new S3Upload({ endpoint: env.CALL_RECORDING_S3_ENDPOINT, region: env.CALL_RECORDING_S3_REGION,
    bucket: env.CALL_RECORDING_S3_BUCKET, accessKey: env.CALL_RECORDING_S3_ACCESS_KEY,
    secret: env.CALL_RECORDING_S3_SECRET_KEY, forcePathStyle: true });
}

export async function startCallRecording(roomId: string) {
  const output = new EncodedFileOutput({ fileType: EncodedFileType.MP4,
    filepath: `calls/${roomId}.mp4`, output: { case: 's3', value: storage() } });
  return egress().startRoomCompositeEgress(roomId, output, { audioOnly: true });
}

export async function stopCallRecording(roomId: string) {
  const active = await egress().listEgress({ roomName: roomId, active: true });
  await Promise.all(active.map((item) => egress().stopEgress(item.egressId)));
}

export function listCallRecordings(roomId: string) {
  return egress().listEgress({ roomName: roomId });
}
