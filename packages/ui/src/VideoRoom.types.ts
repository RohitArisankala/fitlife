import type { ReactNode } from 'react';

export interface VideoRoomProps {
  /** What the room is for; the API checks access and the time window before issuing a token. */
  kind: 'session' | 'interview';
  id: string;
  title: string;
  /** Called after leaving (or when the room cannot be joined and the user goes back). */
  onLeave: () => void;
  /** Extra controls for the host, e.g. "End session" for the trainer. */
  hostActions?: (role: string) => ReactNode;
}
