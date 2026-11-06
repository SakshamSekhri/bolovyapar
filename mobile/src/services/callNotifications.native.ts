import { Platform } from 'react-native';
import * as Notifications from 'expo-notifications';
import { callsApi } from './callsApi';

Notifications.setNotificationHandler({ handleNotification: async () => ({
  shouldShowBanner: true, shouldShowList: true, shouldPlaySound: true, shouldSetBadge: false
}) });

export async function registerCallNotifications(token: string, onCall: (id: string, kind: string) => void) {
  if (Platform.OS === 'android') await Notifications.setNotificationChannelAsync('bolovyapar-drafts-v1', {
    name: 'Call transcripts', importance: Notifications.AndroidImportance.HIGH,
    sound: 'default', enableVibrate: true
  });
  if (Platform.OS === 'android') await Notifications.setNotificationChannelAsync('bolovyapar-bills-v1', {
    name: 'Bills received', importance: Notifications.AndroidImportance.HIGH,
    sound: 'default', enableVibrate: true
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
    const deliveryId = event.notification.request.content.data?.delivery_id;
    const kind = event.notification.request.content.data?.kind;
    if (kind === 'bill_received' && typeof deliveryId === 'string') onCall(deliveryId, kind);
    else if (typeof callId === 'string') onCall(callId, typeof kind === 'string' ? kind : 'incoming');
  });
  void Notifications.getLastNotificationResponseAsync().then((event) => {
    const callId = event?.notification.request.content.data?.call_id;
    const deliveryId = event?.notification.request.content.data?.delivery_id;
    const kind = event?.notification.request.content.data?.kind;
    if (kind === 'bill_received' && typeof deliveryId === 'string') onCall(deliveryId, kind);
    else if (typeof callId === 'string') onCall(callId, typeof kind === 'string' ? kind : 'incoming');
  });
  return () => subscription.remove();
}

export async function unregisterCallNotifications(token: string) {
  if (Platform.OS !== 'android') return;
  const device = await Notifications.getDevicePushTokenAsync();
  if (typeof device.data === 'string') await callsApi.removePushToken(token, device.data);
}
