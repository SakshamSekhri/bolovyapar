import { NativeModules, Platform } from 'react-native';

type NativePlaybackRoute = { prepareMediaPlayback: () => Promise<void>;
  playReviewAudio: (uri: string, ranges: { start_sec: number; end_sec: number }[]) => Promise<void>;
  stopReviewAudio: () => Promise<void>; getReviewAudioRoute: () => Promise<string> };

function reviewModule() {
  const native = NativeModules.BoloOngoingCall as NativePlaybackRoute | undefined;
  if (!native?.playReviewAudio) throw new Error('Audio playback requires the latest BoloVyapar APK');
  return native;
}

export async function prepareMediaPlayback() {
  if (Platform.OS !== 'android') return;
  const native = NativeModules.BoloOngoingCall as NativePlaybackRoute | undefined;
  if (!native?.prepareMediaPlayback) throw new Error('Audio playback requires the latest BoloVyapar APK');
  await native.prepareMediaPlayback();
}

export function playReviewAudio(uri: string, ranges: { start_sec: number; end_sec: number }[]) {
  return reviewModule().playReviewAudio(uri, ranges);
}

export function stopReviewAudio() {
  return reviewModule().stopReviewAudio();
}
