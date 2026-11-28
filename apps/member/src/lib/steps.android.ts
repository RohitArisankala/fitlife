import { Linking } from 'react-native';
import {
  aggregateRecord,
  getGrantedPermissions,
  getSdkStatus,
  initialize,
  openHealthConnectSettings,
  requestPermission,
  SdkAvailabilityStatus,
} from 'react-native-health-connect';
import { startOfLocalDay } from './day';
import type { StepProvider, StepStatus } from './steps.types';

/**
 * Android: all-day step totals from Google Health Connect (where Google Fit, Samsung Health and the
 * phone's own step counter write their data). Read-only: the app never writes health data.
 */
let initialized = false;

async function ensureInit(): Promise<StepStatus | null> {
  const status = await getSdkStatus();
  if (status === SdkAvailabilityStatus.SDK_UNAVAILABLE_PROVIDER_UPDATE_REQUIRED)
    return { kind: 'unavailable', message: 'Health Connect needs an update to share your steps.', actionLabel: 'Update Health Connect' };
  if (status !== SdkAvailabilityStatus.SDK_AVAILABLE)
    return { kind: 'unavailable', message: 'Health Connect is not available on this phone. You can enter steps yourself.', actionLabel: 'Get Health Connect' };
  if (!initialized) initialized = await initialize();
  if (!initialized) return { kind: 'unavailable', message: 'Could not open Health Connect. Try again later.' };
  return null;
}

async function hasStepsPermission() {
  const granted = await getGrantedPermissions();
  return granted.some((p) => 'recordType' in p && p.recordType === 'Steps' && p.accessType === 'read');
}

const provider: StepProvider = {
  source: 'health-connect',
  name: 'Health Connect',
  async status() {
    try {
      const problem = await ensureInit();
      if (problem) return problem;
      return (await hasStepsPermission())
        ? { kind: 'ready' }
        : { kind: 'needs-permission', message: 'Allow read access to your steps in Health Connect to track them automatically.' };
    } catch {
      return { kind: 'unavailable', message: 'Health Connect could not be reached. You can enter steps yourself.' };
    }
  },
  async connect() {
    const problem = await ensureInit();
    if (problem) return problem;
    await requestPermission([{ accessType: 'read', recordType: 'Steps' }]);
    return this.status();
  },
  async readToday() {
    try {
      if ((await ensureInit()) || !(await hasStepsPermission())) return null;
      const r = await aggregateRecord({
        recordType: 'Steps',
        timeRangeFilter: { operator: 'between', startTime: startOfLocalDay().toISOString(), endTime: new Date().toISOString() },
      });
      return Math.max(0, Math.round(r.COUNT_TOTAL ?? 0));
    } catch {
      return null;
    }
  },
  openSettings() {
    getSdkStatus()
      .then((s) =>
        s === SdkAvailabilityStatus.SDK_AVAILABLE
          ? openHealthConnectSettings()
          : Linking.openURL('market://details?id=com.google.android.apps.healthdata').catch(() =>
              Linking.openURL('https://play.google.com/store/apps/details?id=com.google.android.apps.healthdata'),
            ),
      )
      .catch(() => undefined);
  },
};

export default provider;
