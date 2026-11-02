import { Room, RoomEvent, Track } from 'livekit-client';
import type { CallAudio } from './callAudio';

let active: Room | null = null;

export async function joinAudioCall(url: string, token: string, onState: (state: string) => void): Promise<CallAudio> {
  if (active) throw new Error('Already connected to an audio call');
  const room = new Room();
  const elements = new Set<HTMLMediaElement>();
  active = room;
  room.on(RoomEvent.Connected, () => onState('Connected'));
  room.on(RoomEvent.Reconnecting, () => onState('Reconnecting…'));
  room.on(RoomEvent.Reconnected, () => onState('Connected'));
  room.on(RoomEvent.Disconnected, () => onState('Disconnected'));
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
    await room.localParticipant.setMicrophoneEnabled(true);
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
    async mute(muted) { await room.localParticipant.setMicrophoneEnabled(!muted); }
  };
}
