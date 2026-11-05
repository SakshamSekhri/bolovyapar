import { AndroidAudioTypePresets, AudioSession, registerGlobals } from '@livekit/react-native';
import { Room, RoomEvent } from 'livekit-client';
import { Platform } from 'react-native';
import type { CallAudio, CallCaption } from './callAudio';

registerGlobals();
let active: Room | null = null;

export async function joinAudioCall(url: string, token: string, onState: (state: string) => void,
  onSpeaker: (name: string | null) => void, onCaption: (caption: CallCaption) => void): Promise<CallAudio> {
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
    if (active === room) active = null;
    throw error;
  }
  let bluetoothAvailable = false;
  try {
    const outputs = await AudioSession.getAudioOutputs();
    bluetoothAvailable = outputs.includes('bluetooth');
    if (Platform.OS === 'android' && outputs.includes('earpiece') &&
      !outputs.includes('headset') && !bluetoothAvailable) {
      await AudioSession.selectAudioOutput('earpiece');
    }
  }
  catch { /* Speaker and earpiece remain available through system routing. */ }
  return {
    async leave() {
      try { await room.disconnect(); }
      finally { await AudioSession.stopAudioSession(); if (active === room) active = null; }
    },
    async mute(muted) { await room.localParticipant.setMicrophoneEnabled(!muted); },
    supportsSpeaker: true,
    supportsBluetooth: bluetoothAvailable,
    async setSpeaker(enabled) {
      const outputs = await AudioSession.getAudioOutputs();
      const target = enabled ? (outputs.includes('speaker') ? 'speaker' : 'force_speaker')
        : (outputs.includes('earpiece') ? 'earpiece' : outputs.includes('headset') ? 'headset' : 'default');
      if (!outputs.includes(target)) throw new Error('This audio output is unavailable');
      await AudioSession.selectAudioOutput(target);
    },
    async setBluetooth(enabled) {
      const outputs = await AudioSession.getAudioOutputs();
      const target = enabled ? 'bluetooth' : (outputs.includes('earpiece') ? 'earpiece' : outputs.includes('headset') ? 'headset' : 'default');
      if (!outputs.includes(target)) throw new Error('Bluetooth audio is not connected');
      await AudioSession.selectAudioOutput(target);
    }
  };
}
