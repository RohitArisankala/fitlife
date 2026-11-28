import { router } from 'expo-router';
import { useState } from 'react';
import { Switch, View } from 'react-native';
import { DIFFICULTIES, GOALS, LOCATIONS } from '@gym/shared';
import { api, Banner, Button, Card, Chip, Input, Row, Screen, Text, spacing } from '@gym/ui';

const label = (s: string) => s.replace(/-/g, ' ').replace(/^./, (c) => c.toUpperCase());
const AGE = ['18-24', '25-34', '35-44', '45-54', '55-64', '65+'] as const;

/** Onboarding (PRD §02). Only name is needed; everything else can be skipped. Health data needs consent. */
export default function Onboarding() {
  const [name, setName] = useState('');
  const [ageRange, setAgeRange] = useState<string | null>(null);
  const [goals, setGoals] = useState<string[]>([]);
  const [experience, setExperience] = useState<string | null>(null);
  const [setting, setSetting] = useState<string | null>(null);
  const [minutes, setMinutes] = useState(20);
  const [healthConsent, setHealthConsent] = useState(false);
  const [height, setHeight] = useState('');
  const [weight, setWeight] = useState('');
  const [injuries, setInjuries] = useState('');
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const toggleGoal = (g: string) => setGoals((cur) => (cur.includes(g) ? cur.filter((x) => x !== g) : [...cur, g]));

  async function save(skipOptional: boolean) {
    setBusy(true);
    setError(null);
    try {
      if (!skipOptional && healthConsent) await api('/me/consents', { body: { purpose: 'HEALTH_DATA', granted: true } });
      const body: Record<string, unknown> = { displayName: name.trim(), completeOnboarding: true };
      if (!skipOptional) {
        if (ageRange) body.ageRange = ageRange;
        if (goals.length) body.goals = goals;
        if (experience) body.experience = experience;
        if (setting) body.workoutSetting = setting;
        body.minutesPerDay = minutes;
        if (healthConsent) {
          if (height) body.heightCm = Number(height);
          if (weight) body.weightKg = Number(weight);
          if (injuries.trim()) body.injuries = injuries.trim();
        }
      }
      await api('/me/profile', { method: 'PUT', body });
      router.replace('/(tabs)');
    } catch (e) {
      setError((e as Error).message);
    } finally {
      setBusy(false);
    }
  }

  return (
    <Screen>
      <Text variant="display">Let's personalise{'\n'}your plan.</Text>
      <Text muted>Takes a minute. Skip anything you'd rather not share.</Text>

      <Input label="What should we call you?" value={name} onChangeText={setName} autoComplete="name" />

      <Section title="Age range">
        {AGE.map((a) => <Chip key={a} label={a} selected={ageRange === a} onPress={() => setAgeRange(a)} />)}
      </Section>
      <Section title="Your goals">
        {GOALS.map((g) => <Chip key={g} label={label(g)} selected={goals.includes(g)} onPress={() => toggleGoal(g)} />)}
      </Section>
      <Section title="Experience">
        {DIFFICULTIES.map((d) => <Chip key={d} label={label(d)} selected={experience === d} onPress={() => setExperience(d)} />)}
      </Section>
      <Section title="Where do you usually train?">
        {LOCATIONS.map((l) => <Chip key={l} label={label(l)} selected={setting === l} onPress={() => setSetting(l)} />)}
      </Section>
      <Section title="Time per day">
        {[10, 20, 30, 45, 60].map((m) => <Chip key={m} label={`${m} min`} selected={minutes === m} onPress={() => setMinutes(m)} />)}
      </Section>

      <Card>
        <Row style={{ justifyContent: 'space-between', flexWrap: 'nowrap' }}>
          <View style={{ flex: 1, paddingRight: spacing.md }}>
            <Text style={{ fontWeight: '700' }}>Use my health details</Text>
            <Text variant="caption">Optional. Used only to tailor workouts and calorie targets. You can withdraw any time.</Text>
          </View>
          <Switch value={healthConsent} onValueChange={setHealthConsent} accessibilityLabel="Consent to use health details" />
        </Row>
        {healthConsent && (
          <View style={{ gap: spacing.md }}>
            <Input label="Height (cm)" keyboardType="numeric" value={height} onChangeText={setHeight} />
            <Input label="Weight (kg)" keyboardType="numeric" value={weight} onChangeText={setWeight} />
            <Input label="Injuries or limitations" value={injuries} onChangeText={setInjuries} multiline />
          </View>
        )}
      </Card>

      <Banner text="This app offers general fitness guidance, not medical advice. If you have a health condition, are pregnant or feel pain, check with a qualified professional first." />
      {error && <Banner tone="error" text={error} />}
      <Button title="Build my plan" onPress={() => save(false)} loading={busy} disabled={!name.trim()} />
      <Button title="Skip for now" variant="ghost" onPress={() => save(true)} disabled={!name.trim() || busy} />
    </Screen>
  );
}

function Section({ title, children }: { title: string; children: React.ReactNode }) {
  return (
    <View style={{ gap: spacing.sm }}>
      <Text variant="label">{title}</Text>
      <Row>{children}</Row>
    </View>
  );
}
