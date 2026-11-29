import { router, useFocusEffect } from 'expo-router';
import { useCallback, useState } from 'react';
import { api, Banner, Button, Card, Chip, Loader, Row, Screen, Text, uid, useApi, useAuth } from '@gym/ui';

const DAYS = ['Sun', 'Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat'];
const WINDOWS: Array<[string, number, number]> = [
  ['Morning 6–10', 360, 600],
  ['Midday 11–14', 660, 840],
  ['Evening 17–21', 1020, 1260],
];

/** Post-approval onboarding (PRD §07): agreement, payout verification and availability. */
export default function Account() {
  const { signOut } = useAuth();
  const { data, error, reload } = useApi<any>('/trainer/application');
  const [days, setDays] = useState<number[]>([1, 3, 5]);
  const [windowIdx, setWindowIdx] = useState(0);
  const [msg, setMsg] = useState<{ tone: 'error' | 'success'; text: string } | null>(null);
  useFocusEffect(useCallback(() => void reload(), [reload]));
  if (!data) return <Loader error={error} onRetry={reload} />;
  const approved = data.application.status === 'APPROVED';
  const profile = data.profile;

  async function act(fn: () => Promise<unknown>, success: string) {
    setMsg(null);
    try {
      await fn();
      setMsg({ tone: 'success', text: success });
      reload();
    } catch (e) {
      setMsg({ tone: 'error', text: (e as Error).message });
    }
  }

  return (
    <Screen safeTop tabBarSpace>
      {approved ? (
        <>
          <Card>
            <Text variant="heading">1. Trainer agreement</Text>
            <Text variant="caption">
              Coach only inside the app, never request off-platform payments, and keep member information private.
            </Text>
            {profile?.agreementAcceptedAt ? (
              <Text>Accepted ✓</Text>
            ) : (
              <Button title="I accept the trainer agreement" onPress={() => act(() => api('/trainer/onboarding/agreement', { body: { accept: true } }), 'Agreement accepted')} />
            )}
          </Card>
          <Card>
            <Text variant="heading">2. Payout details</Text>
            <Text variant="caption">Bank or UPI details are verified by our payout partner. Only a masked version is stored.</Text>
            {profile?.payoutVerifiedAt && <Text>Verified ✓</Text>}
            <Button title={profile?.payoutVerifiedAt ? 'Earnings & payout details' : 'Add payout details'} variant="secondary" onPress={() => router.push('/earnings')} />
          </Card>
          <Card>
            <Text variant="heading">Weekly availability</Text>
            <Text variant="caption">Set detailed windows per day. Members book 60-minute sessions inside them.</Text>
            <Button title="Edit availability" variant="secondary" onPress={() => router.push('/availability')} />
          </Card>
          <Card>
            <Text variant="heading">3. Weekly availability</Text>
            <Row>
              {DAYS.map((d, i) => (
                <Chip key={d} label={d} selected={days.includes(i)} onPress={() => setDays((cur) => (cur.includes(i) ? cur.filter((x) => x !== i) : [...cur, i]))} />
              ))}
            </Row>
            <Row>
              {WINDOWS.map(([label], i) => <Chip key={label} label={label} selected={windowIdx === i} onPress={() => setWindowIdx(i)} />)}
            </Row>
            <Button
              title="Save availability"
              disabled={days.length === 0}
              onPress={() =>
                act(
                  () =>
                    api('/trainer/availability', {
                      method: 'PUT',
                      body: { slots: days.map((weekday) => ({ weekday, startMin: WINDOWS[windowIdx][1], endMin: WINDOWS[windowIdx][2] })) },
                    }),
                  'Availability saved',
                )
              }
            />
            {data.onboardingBlockers.length === 0 && <Text>You're ready to receive members ✓</Text>}
          </Card>
        </>
      ) : (
        <Banner text="Agreement, payout and availability setup unlock after your application is approved." />
      )}
      {msg && <Banner tone={msg.tone} text={msg.text} />}
      <Button title="Sign out" variant="secondary" onPress={() => signOut().then(() => router.replace('/sign-in'))} />
    </Screen>
  );
}
