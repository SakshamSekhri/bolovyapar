import { AndroidAudioTypePresets, AudioSession, registerGlobals } from '@livekit/react-native';
import { Room, RoomEvent } from 'livekit-client';
import { NativeModules, Platform } from 'react-native';
import type { AudioRouteState, CallAudio, CallCaption } from './callAudio';

registerGlobals();
let active: Room | null = null;
const ongoingCall = Platform.OS === 'android' ? NativeModules.BoloOngoingCall as {
  start: (callId: string, caller: string) => Promise<void>; stop: () => Promise<void>;
  getAudioRoute: () => Promise<AudioRouteState>;
  setAudioRoute: (route: string) => Promise<AudioRouteState>;
  startRingback: () => Promise<void>; stopRingback: () => Promise<void>;
} | undefined : undefined;

export async function startOutgoingTone(): Promise<void> {
  await ongoingCall?.startRingback();
}

export async function stopOutgoingTone(): Promise<void> {
  await ongoingCall?.stopRingback();
}

export async function joinAudioCall(url: string, token: string, onState: (state: string) => void,
  onSpeaker: (name: string | null) => void, onCaption: (caption: CallCaption) => void,
  callId: string, caller: string): Promise<CallAudio> {
  if (active) throw new Error('Already connected to an audio call');
  const room = new Room({ adaptiveStream: false, dynacast: false });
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
  try {
    if (Platform.OS === 'android') {
      if (!ongoingCall) throw new Error('Android call service is unavailable. Install the latest APK.');
      await ongoingCall.stopRingback();
      await ongoingCall.start(callId, caller);
    }
    await AudioSession.configureAudio({
      android: { preferredOutputList: ['headset', 'bluetooth', 'earpiece', 'speaker'],
        audioTypeOptions: AndroidAudioTypePresets.communication },
      ios: { defaultOutput: 'earpiece' }
    });
    await AudioSession.startAudioSession();
    await room.connect(url, token, { autoSubscribe: true });
    await room.localParticipant.setMicrophoneEnabled(true, {
      echoCancellation: true, noiseSuppression: true, autoGainControl: true
    });
  } catch (error) {
    await room.disconnect();
    await AudioSession.stopAudioSession();
    await ongoingCall?.stop().catch(() => {});
    if (active === room) active = null;
    throw error;
  }
  let bluetoothAvailable = false;
  try {
    const outputs = await AudioSession.getAudioOutputs();
    bluetoothAvailable = outputs.includes('bluetooth');
    if (Platform.OS === 'android' && ongoingCall) {
      const route = await ongoingCall.getAudioRoute();
      bluetoothAvailable = route.available.includes('bluetooth');
      if (route.available.includes('earpiece') && !['headset', 'bluetooth'].includes(route.current)) {
        if (outputs.includes('earpiece')) await AudioSession.selectAudioOutput('earpiece');
        await ongoingCall.setAudioRoute('earpiece');
      }
    } else if (outputs.includes('earpiece') && !outputs.includes('headset') && !bluetoothAvailable) {
      await AudioSession.selectAudioOutput('earpiece');
    }
  }
  catch { /* Speaker and earpiece remain available through system routing. */ }
  return {
    async leave() {
      try { await room.disconnect(); }
      finally {
        try { await AudioSession.stopAudioSession(); }
        finally { await ongoingCall?.stop().catch(() => {}); if (active === room) active = null; }
      }
    },
    async mute(muted) { await room.localParticipant.setMicrophoneEnabled(!muted); },
    async getAudioRoute() {
      if (ongoingCall) return ongoingCall.getAudioRoute();
      return { current: 'unknown', available: await AudioSession.getAudioOutputs() } as AudioRouteState;
    },
    supportsSpeaker: true,
    supportsBluetooth: bluetoothAvailable,
    async setSpeaker(enabled) {
      const outputs = await AudioSession.getAudioOutputs();
      const target = enabled ? 'speaker' : 'earpiece';
      if (ongoingCall) {
        if (outputs.includes(target)) await AudioSession.selectAudioOutput(target);
        await ongoingCall.setAudioRoute(target);
      } else {
        const iosTarget = enabled ? 'force_speaker' : 'default';
        if (!outputs.includes(iosTarget)) throw new Error('This audio output is unavailable');
        await AudioSession.selectAudioOutput(iosTarget);
      }
    },
    async setBluetooth(enabled) {
      const outputs = await AudioSession.getAudioOutputs();
      const target = enabled ? 'bluetooth' : 'earpiece';
      if (ongoingCall) {
        if (outputs.includes(target)) await AudioSession.selectAudioOutput(target);
        await ongoingCall.setAudioRoute(target);
      } else {
        throw new Error('Bluetooth routing is managed by iOS audio controls');
      }
    }
  };
}
