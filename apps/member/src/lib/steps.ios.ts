import { Linking } from 'react-native';
import { Pedometer } from 'expo-sensors';
import { startOfLocalDay } from './day';
import type { StepProvider } from './steps.types';

/** iOS: the phone's motion coprocessor keeps an all-day step count that Pedometer can read. */
const provider: StepProvider = {
  source: 'pedometer',
  name: 'Motion & Fitness',
  async status() {
    if (!(await Pedometer.isAvailableAsync())) return { kind: 'unavailable', message: 'Step counting is not available on this device.' };
    const p = await Pedometer.getPermissionsAsync();
    if (p.granted) return { kind: 'ready' };
    return p.canAskAgain
      ? { kind: 'needs-permission', message: 'Allow Motion & Fitness access to count your steps automatically.' }
      : { kind: 'unavailable', message: 'Motion & Fitness access is off for this app.', actionLabel: 'Open Settings' };
  },
  async connect() {
    await Pedometer.requestPermissionsAsync();
    return this.status();
  },
  async readToday() {
    try {
      const r = await Pedometer.getStepCountAsync(startOfLocalDay(), new Date());
      return Math.max(0, Math.round(r.steps));
    } catch {
      return null;
    }
  },
  openSettings() {
    void Linking.openSettings();
  },
};

export default provider;
