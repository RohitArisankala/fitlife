import type { StepProvider } from './steps.types';

/** Web and other platforms: no step sensor, so members enter steps themselves. */
const provider: StepProvider = {
  source: 'manual',
  name: 'Manual entry',
  async status() {
    return { kind: 'unsupported', message: 'Automatic step counting works in the Android and iPhone apps. Enter your steps here instead.' };
  },
  async connect() {
    return this.status();
  },
  async readToday() {
    return null;
  },
};

export default provider;
