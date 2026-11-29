import * as Notifications from 'expo-notifications';
import { useEffect } from 'react';
import { Platform } from 'react-native';
import { api } from './api';
import type { AppKind } from './auth';

Notifications.setNotificationHandler({
  handleNotification: async () => ({ shouldShowBanner: true, shouldShowList: true, shouldPlaySound: true, shouldSetBadge: false }),
});

/**
 * Registers this phone for push (Firebase Cloud Messaging) once signed in, and opens the in-app
 * link when a notification is tapped. If the app was built without Firebase config, getting a
 * token fails quietly and the in-app inbox still works.
 */
export function usePushNotifications(app: AppKind, signedIn: boolean, open: (link: string) => void) {
  useEffect(() => {
    if (!signedIn) return;
    let cancelled = false;
    (async () => {
      try {
        if (Platform.OS === 'android') {
          // On Android 13+ the permission prompt only appears once a channel exists.
          await Notifications.setNotificationChannelAsync('default', { name: 'Messages and reminders', importance: Notifications.AndroidImportance.HIGH });
        }
        const current = await Notifications.getPermissionsAsync();
        const granted = current.granted || (current.canAskAgain && (await Notifications.requestPermissionsAsync()).granted);
        if (!granted || cancelled) return;
        const token = await Notifications.getDevicePushTokenAsync();
        if (typeof token.data === 'string' && !cancelled) {
          await api('/me/push-tokens', { body: { token: token.data, platform: Platform.OS === 'ios' ? 'ios' : 'android', app } });
        }
      } catch {
        // No Firebase config in this build, or offline: skip; the in-app inbox still works.
      }
    })();
    return () => {
      cancelled = true;
    };
  }, [app, signedIn]);

  useEffect(() => {
    const handle = (r: Notifications.NotificationResponse | null) => {
      const link = r?.notification.request.content.data?.link;
      if (typeof link === 'string') open(link);
    };
    void Notifications.getLastNotificationResponseAsync().then((r) => {
      if (r) {
        handle(r);
        void Notifications.clearLastNotificationResponseAsync();
      }
    });
    const sub = Notifications.addNotificationResponseReceivedListener(handle);
    return () => sub.remove();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);
}
