import { Platform } from 'react-native';
import * as Notifications from 'expo-notifications';
import { callsApi } from './callsApi';

Notifications.setNotificationHandler({ handleNotification: async () => ({
  shouldShowBanner: true, shouldShowList: true, shouldPlaySound: true, shouldSetBadge: false
}) });

export async function registerCallNotifications(token: string, onCall: (id: string) => void) {
  if (Platform.OS === 'android') await Notifications.setNotificationChannelAsync('bolovyapar-calls-v4', {
    name: 'BoloVyapar calls', importance: Notifications.AndroidImportance.MAX,
    sound: 'call_ring.wav', enableVibrate: true, vibrationPattern: [0, 250, 200, 250]
  });
  const permission = await Notifications.getPermissionsAsync();
  const status = permission.granted ? permission : await Notifications.requestPermissionsAsync();
  if (status.granted && Platform.OS === 'android') {
    try {
      const device = await Notifications.getDevicePushTokenAsync();
      if (typeof device.data === 'string') await callsApi.pushToken(token, device.data);
    } catch { /* Firebase/APNs may not be configured yet. Polling remains available. */ }
  }
  const subscription = Notifications.addNotificationResponseReceivedListener((event) => {
    const callId = event.notification.request.content.data?.call_id;
    if (typeof callId === 'string') onCall(callId);
  });
  void Notifications.getLastNotificationResponseAsync().then((event) => {
    const callId = event?.notification.request.content.data?.call_id;
    if (typeof callId === 'string') onCall(callId);
  });
  return () => subscription.remove();
}

export async function unregisterCallNotifications(token: string) {
  if (Platform.OS !== 'android') return;
  const device = await Notifications.getDevicePushTokenAsync();
  if (typeof device.data === 'string') await callsApi.removePushToken(token, device.data);
}
