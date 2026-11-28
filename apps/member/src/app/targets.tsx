import { router, Stack } from 'expo-router';
import { useEffect, useState } from 'react';
import { View } from 'react-native';
import { api, Banner, Button, Card, Input, Loader, Row, Screen, Text, useApi } from '@gym/ui';
import type { Targets } from '../lib/tracking';

const FIELDS: Array<{ key: keyof Omit<Targets, 'isCustom' | 'basis'>; label: string; unit: string }> = [
  { key: 'calories', label: 'Calories', unit: 'kcal' },
  { key: 'proteinG', label: 'Protein', unit: 'g' },
  { key: 'carbsG', label: 'Carbs', unit: 'g' },
  { key: 'fatG', label: 'Fat', unit: 'g' },
  { key: 'waterMl', label: 'Water', unit: 'ml' },
  { key: 'steps', label: 'Steps', unit: 'steps' },
];

/** Daily targets. Starts from a conservative estimate; the member confirms or edits (PRD §04). */
export default function TargetsScreen() {
  const { data, error, reload } = useApi<{ targets: Targets; limits: Record<string, [number, number]> }>('/me/targets');
  const [v, setV] = useState<Record<string, string>>({});
  const [busy, setBusy] = useState(false);
  const [msg, setMsg] = useState<{ tone: 'error' | 'success'; text: string } | null>(null);

  useEffect(() => {
    if (data) setV(Object.fromEntries(FIELDS.map((f) => [f.key, String(data.targets[f.key])])));
  }, [data]);

  if (!data) return <Loader error={error} onRetry={reload} />;

  async function save() {
    setBusy(true);
    setMsg(null);
    try {
      await api('/me/targets', { method: 'PUT', body: Object.fromEntries(FIELDS.map((f) => [f.key, Math.round(Number(v[f.key]))])) });
      setMsg({ tone: 'success', text: 'Targets saved.' });
      setTimeout(() => router.back(), 600);
    } catch (e) {
      setMsg({ tone: 'error', text: (e as Error).message });
    } finally {
      setBusy(false);
    }
  }

  const kcalFromMacros = Number(v.proteinG) * 4 + Number(v.carbsG) * 4 + Number(v.fatG) * 9;
  const kcal = Number(v.calories);

  return (
    <Screen>
      <Stack.Screen options={{ title: 'Daily targets' }} />
      <Banner text={data.targets.basis} />
      <Card tone="light">
        {FIELDS.map((f) => (
          <View key={f.key}>
            <Input
              label={`${f.label} (${f.unit})`}
              keyboardType="number-pad"
              value={v[f.key] ?? ''}
              onChangeText={(t) => setV({ ...v, [f.key]: t.replace(/[^0-9]/g, '') })}
              hint={data.limits[f.key] ? `Between ${data.limits[f.key][0].toLocaleString('en-IN')} and ${data.limits[f.key][1].toLocaleString('en-IN')}` : undefined}
            />
          </View>
        ))}
        {kcal > 0 && Math.abs(kcalFromMacros - kcal) > kcal * 0.1 && (
          <Text variant="caption">
            Your macros add up to about {Math.round(kcalFromMacros).toLocaleString('en-IN')} kcal, which differs from your calorie target. That's fine, but you may want them to match.
          </Text>
        )}
      </Card>
      {msg && <Banner tone={msg.tone} text={msg.text} />}
      <Row style={{ flexWrap: 'nowrap' }}>
        <Button title="Save targets" loading={busy} onPress={save} style={{ flex: 1 }} />
      </Row>
      <Text variant="caption" style={{ textAlign: 'center' }}>
        The app never sets calorie targets below 1,200 kcal. If you are pregnant, have a medical condition or need a very low target, ask a doctor or dietitian.
      </Text>
    </Screen>
  );
}
