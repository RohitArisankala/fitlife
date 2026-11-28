export type StepSource = 'health-connect' | 'pedometer' | 'manual';

export interface StepStatus {
  /** ready: can read today's steps; needs-permission: ask the member; unavailable/unsupported: manual entry only. */
  kind: 'ready' | 'needs-permission' | 'unavailable' | 'unsupported';
  message?: string;
  /** Button label for fixing an unavailable state (e.g. install/update Health Connect). */
  actionLabel?: string;
}

export interface StepProvider {
  source: StepSource;
  /** Name shown to members, e.g. "Health Connect". */
  name: string;
  status(): Promise<StepStatus>;
  /** Ask for permission (no-op where not needed). */
  connect(): Promise<StepStatus>;
  /** Today's total steps since local midnight, or null if unavailable. */
  readToday(): Promise<number | null>;
  /** Opens the provider's settings so the member can fix access. */
  openSettings?(): void;
}
