import { router } from 'expo-router';
import { useState } from 'react';
import { Alert, Platform, Switch, View } from 'react-native';
import { api, Banner, Button, Card, Loader, Row, Screen, Text, spacing, useApi, useAuth } from '@gym/ui';

const PURPOSES: Array<[string, string, string]> = [
  ['HEALTH_DATA', 'Use my health details', 'Height, weight, body measurements, injuries and dietary needs to tailor your plan.'],
  ['AI_PERSONALIZATION', 'Let the AI coach use my profile', 'Goals, level, equipment and recent workouts (plus allergies and injuries if health details are on). Never your name or contact details.'],
  ['TRAINER_ACCESS', 'Share progress with my trainer', 'Only your assigned trainer, only while coaching is active.'],
  ['COMMUNITY_SHARING', 'Allow community sharing', 'Nothing is posted unless you choose to share it.'],
  ['PROGRESS_PHOTOS', 'Store progress photos', 'Private by default.'],
  ['MARKETING', 'Tips and offers', 'Occasional emails or notifications.'],
];

export default function Privacy() {
  const { signOut } = useAuth();
  const { data, error, reload, setData } = useApi<{ consents: Record<string, boolean> }>('/me/consents');
  const [msg, setMsg] = useState<string | null>(null);

  async function toggle(purpose: string, granted: boolean) {
    setData((d) => (d ? { consents: { ...d.consents, [purpose]: granted } } : d));
    await api('/me/consents', { body: { purpose, granted } }).catch(() => reload());
  }

  async function exportData() {
    const r = await api('/me/export');
    setMsg(`Export ready: ${JSON.stringify(r).length.toLocaleString()} bytes. In production this is emailed as a download link.`);
  }

  function confirmDelete() {
    const run = async () => {
      await api('/me', { method: 'DELETE' });
      await signOut();
      router.replace('/sign-in');
    };
    if (Platform.OS === 'web') {
      if (globalThis.confirm?.('Delete your account? This removes your personal records and cannot be undone.')) void run();
      return;
    }
    Alert.alert('Delete account?', 'This removes your profile, logs and measurements. Payment records are kept for legal reasons, without your identity. This cannot be undone.', [
      { text: 'Cancel', style: 'cancel' },
      { text: 'Delete', style: 'destructive', onPress: () => void run() },
    ]);
  }

  if (!data) return <Loader error={error} onRetry={reload} />;
  return (
    <Screen>
      <Card>
        <Text variant="heading">Consents</Text>
        {PURPOSES.map(([key, title, body]) => (
          <Row key={key} style={{ justifyContent: 'space-between', flexWrap: 'nowrap', paddingVertical: spacing.sm }}>
            <View style={{ flex: 1, paddingRight: spacing.md }}>
              <Text style={{ fontWeight: '600' }}>{title}</Text>
              <Text variant="caption">{body}</Text>
            </View>
            <Switch value={!!data.consents[key]} onValueChange={(v) => toggle(key, v)} accessibilityLabel={title} />
          </Row>
        ))}
      </Card>
      <Card>
        <Text variant="heading">Your data</Text>
        <Button title="Export my data" variant="secondary" onPress={exportData} />
        <Button title="Delete my account" variant="danger" onPress={confirmDelete} />
      </Card>
      {msg && <Banner text={msg} />}
      <Text variant="caption">Mood check-ins are private and never shared without your permission.</Text>
    </Screen>
  );
}
