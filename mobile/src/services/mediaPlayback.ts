import { NativeModules, Platform } from 'react-native';

type NativePlaybackRoute = { prepareMediaPlayback: () => Promise<void> };

export async function prepareMediaPlayback() {
  if (Platform.OS !== 'android') return;
  const native = NativeModules.BoloOngoingCall as NativePlaybackRoute | undefined;
  if (!native?.prepareMediaPlayback) throw new Error('Audio playback requires the latest BoloVyapar APK');
  await native.prepareMediaPlayback();
}
