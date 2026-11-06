import { Room, RoomEvent, Track } from 'livekit-client';
import type { CallAudio, CallCaption } from './callAudio';

let active: Room | null = null;
let toneContext: AudioContext | null = null;
let toneTimer: ReturnType<typeof setInterval> | null = null;

export async function startOutgoingTone(): Promise<void> {
  if (toneContext) return;
  await stopOutgoingTone();
  try {
    const context = new AudioContext();
    toneContext = context;
    await context.resume();
    const pulse = () => {
      const oscillator = context.createOscillator();
      const gain = context.createGain();
      oscillator.frequency.value = 425;
      gain.gain.value = 0.035;
      oscillator.connect(gain).connect(context.destination);
      oscillator.start();
      oscillator.stop(context.currentTime + 0.8);
    };
    pulse();
    toneTimer = setInterval(pulse, 3600);
  } catch { await stopOutgoingTone(); }
}

export async function stopOutgoingTone(): Promise<void> {
  if (toneTimer) clearInterval(toneTimer);
  toneTimer = null;
  const context = toneContext;
  toneContext = null;
  if (context) await context.close().catch(() => {});
}

export async function joinAudioCall(url: string, token: string, onState: (state: string) => void,
  onSpeaker: (name: string | null) => void, onCaption: (caption: CallCaption) => void,
  _callId: string, _caller: string): Promise<CallAudio> {
  void _callId; void _caller;
  if (active) throw new Error('Already connected to an audio call');
  const room = new Room();
  const elements = new Set<HTMLMediaElement>();
  active = room;
  room.on(RoomEvent.Connected, () => onState('Connected'));
  room.on(RoomEvent.Reconnecting, () => onState('Reconnecting…'));
  room.on(RoomEvent.Reconnected, () => onState('Connected'));
  room.on(RoomEvent.Disconnected, () => onState('Disconnected'));
  room.on(RoomEvent.ActiveSpeakersChanged, (speakers) => onSpeaker(speakers[0]?.name ?? null));
  room.registerTextStreamHandler('bolovyapar.captions', (reader) => {
    void reader.readAll().then((text) => {
      if (text.trim()) onCaption({ speaker: reader.info.attributes?.speaker_name ?? 'Speaker',
        text: text.trim(), final: true, id: reader.info.id });
    }).catch(() => {});
  });
  room.on(RoomEvent.TrackSubscribed, (track) => {
    if (track.kind !== Track.Kind.Audio) return;
    const element = track.attach() as HTMLMediaElement;
    element.autoplay = true;
    document.body.appendChild(element);
    elements.add(element);
  });
  room.on(RoomEvent.TrackUnsubscribed, (track) => {
    for (const element of track.detach()) { element.remove(); elements.delete(element as HTMLMediaElement); }
  });
  try {
    await room.connect(url, token, { autoSubscribe: true });
    await room.startAudio();
    await room.localParticipant.setMicrophoneEnabled(true, {
      echoCancellation: true, noiseSuppression: true, autoGainControl: true
    });
  } catch (error) {
    await room.disconnect();
    for (const element of elements) element.remove();
    if (active === room) active = null;
    throw error;
  }
  return {
    async leave() {
      try { await room.disconnect(); }
      finally { for (const element of elements) element.remove(); if (active === room) active = null; }
    },
    async mute(muted) { await room.localParticipant.setMicrophoneEnabled(!muted); },
    async getAudioRoute() { return { current: 'unknown', available: [] }; },
    supportsSpeaker: false,
    supportsBluetooth: false,
    async setSpeaker() { throw new Error('Use your device audio controls to change the output'); },
    async setBluetooth() { throw new Error('Use your device audio controls to change the output'); }
  };
}
