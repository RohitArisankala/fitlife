import type { AppKind } from './auth';

/** Web preview: no push notifications (the in-app inbox is used). */
export function usePushNotifications(_app: AppKind, _signedIn: boolean, _open: (link: string) => void) {}
