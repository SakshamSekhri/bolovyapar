import { AudioSession, registerGlobals } from '@livekit/react-native';
import { Room, RoomEvent } from 'livekit-client';
import type { CallAudio } from './callAudio';

registerGlobals();
let active: Room | null = null;

export async function joinAudioCall(url: string, token: string, onState: (state: string) => void): Promise<CallAudio> {
  if (active) throw new Error('Already connected to an audio call');
  const room = new Room({ adaptiveStream: false, dynacast: false });
  active = room;
  room.on(RoomEvent.Connected, () => onState('Connected'));
  room.on(RoomEvent.Reconnecting, () => onState('Reconnecting…'));
  room.on(RoomEvent.Reconnected, () => onState('Connected'));
  room.on(RoomEvent.Disconnected, () => onState('Disconnected'));
  try {
    await AudioSession.startAudioSession();
    await room.connect(url, token, { autoSubscribe: true });
    await room.localParticipant.setMicrophoneEnabled(true);
  } catch (error) {
    await room.disconnect();
    await AudioSession.stopAudioSession();
    if (active === room) active = null;
    throw error;
  }
  return {
    async leave() {
      try { await room.disconnect(); }
      finally { await AudioSession.stopAudioSession(); if (active === room) active = null; }
    },
    async mute(muted) { await room.localParticipant.setMicrophoneEnabled(!muted); }
  };
}
