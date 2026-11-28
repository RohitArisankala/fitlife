import { useCallback, useState } from 'react';
import { api } from '@gym/ui';
import { localDay } from './day';
import provider from './steps';
import type { StepStatus } from './steps.types';

// Avoid hammering the API when several screens refresh at once.
let lastPush = 0;
let lastValue = -1;

/**
 * Reads today's steps from the platform provider (Health Connect / Motion & Fitness) and saves
 * them to the API. Safe to call often: unchanged values within a minute are not re-sent.
 */
export function useStepSync() {
  const [status, setStatus] = useState<StepStatus | null>(null);
  const [steps, setSteps] = useState<number | null>(null);
  const [lastSynced, setLastSynced] = useState<Date | null>(null);

  const push = useCallback(async (n: number) => {
    const now = Date.now();
    if (n === lastValue && now - lastPush < 60_000) return;
    lastValue = n;
    lastPush = now;
    await api('/me/steps', { method: 'PUT', body: { day: localDay(), steps: n, source: provider.source } }).catch(() => undefined);
    setLastSynced(new Date());
  }, []);

  const refresh = useCallback(async () => {
    const s = await provider.status().catch(() => ({ kind: 'unavailable' as const }));
    setStatus(s);
    if (s.kind !== 'ready') return s;
    const n = await provider.readToday();
    if (n !== null) {
      setSteps(n);
      await push(n);
    }
    return s;
  }, [push]);

  const connect = useCallback(async () => {
    const s = await provider.connect().catch(() => ({ kind: 'unavailable' as const, message: 'Could not connect. Try again.' }));
    setStatus(s);
    if (s.kind === 'ready') await refresh();
    return s;
  }, [refresh]);

  return { status, steps, lastSynced, refresh, connect, providerName: provider.name, openSettings: provider.openSettings?.bind(provider) };
}
