import { useFocusEffect } from 'expo-router';
import { useCallback, useEffect, useState } from 'react';
import { View } from 'react-native';
import { api, Badge, Banner, Button, Card, Chip, Input, Loader, Row, Screen, Text, spacing, useApi } from '@gym/ui';

const SPECIALITIES = ['strength', 'fat-loss', 'mobility', 'yoga', 'hiit', 'nutrition', 'rehab', 'seniors', 'prenatal', 'sports'];
const csv = (s: string) => s.split(',').map((x) => x.trim()).filter(Boolean);

export default function Application() {
  const { data, error, reload } = useApi<any>('/trainer/application');
  useFocusEffect(useCallback(() => void reload(), [reload]));

  const [name, setName] = useState('');
  const [bio, setBio] = useState('');
  const [location, setLocation] = useState('');
  const [languages, setLanguages] = useState('');
  const [specialities, setSpecialities] = useState<string[]>([]);
  const [qualifications, setQualifications] = useState('');
  const [years, setYears] = useState('');
  const [busy, setBusy] = useState(false);
  const [msg, setMsg] = useState<{ tone: 'error' | 'success'; text: string } | null>(null);
  const [loaded, setLoaded] = useState(false);

  useEffect(() => {
    if (!data?.profile || loaded) return;
    const p = data.profile;
    setBio(p.bio ?? '');
    setLocation(p.location ?? '');
    setLanguages(p.languages.join(', '));
    setSpecialities(p.specialities);
    setQualifications(p.qualifications.join(', '));
    setYears(p.yearsExperience != null ? String(p.yearsExperience) : '');
    setLoaded(true);
  }, [data, loaded]);

  if (!data) return <Loader error={error} onRetry={reload} />;
  const a = data.application;
  const editable = ['REGISTERED', 'DRAFT', 'CHANGES_REQUESTED', 'REJECTED', 'APPROVED'].includes(a.status);
  const docsOpen = ['REGISTERED', 'DRAFT', 'CHANGES_REQUESTED'].includes(a.status);
  const canSubmit = a.nextActions.includes('SUBMITTED');

  async function act(fn: () => Promise<unknown>, success: string) {
    setBusy(true);
    setMsg(null);
    try {
      await fn();
      setMsg({ tone: 'success', text: success });
      await reload();
    } catch (e) {
      setMsg({ tone: 'error', text: (e as Error).message });
    } finally {
      setBusy(false);
    }
  }

  const save = () =>
    act(
      () =>
        api('/trainer/profile', {
          method: 'PUT',
          body: {
            ...(name.trim() ? { displayName: name.trim() } : {}),
            bio,
            location,
            languages: csv(languages),
            specialities,
            qualifications: csv(qualifications),
            ...(years ? { yearsExperience: Number(years) } : {}),
          },
        }),
      'Profile saved',
    );

  // File picking/upload to private storage plugs in here (signed upload URL returned by the API).
  const addDoc = (kind: 'CERTIFICATE' | 'IDENTITY') =>
    act(() => api('/trainer/documents', { body: { kind, fileName: `${kind.toLowerCase()}-${Date.now()}.pdf` } }), 'Document added');

  return (
    <Screen safeTop tabBarSpace>
      {!editable && <Banner text="Your application is under review, so editing is paused. You'll be able to edit if changes are requested." />}
      <Card>
        <Text variant="heading">About you</Text>
        <Input label="Full name" value={name} onChangeText={setName} placeholder="Shown to members after approval" editable={editable} />
        <Input label="Short bio" value={bio} onChangeText={setBio} multiline editable={editable} />
        <Input label="City" value={location} onChangeText={setLocation} editable={editable} />
        <Input label="Languages" hint="Comma separated" value={languages} onChangeText={setLanguages} editable={editable} />
        <Input label="Years of experience" keyboardType="number-pad" value={years} onChangeText={setYears} editable={editable} />
        <Input label="Qualifications" hint="Comma separated, e.g. ACE CPT, ACSM" value={qualifications} onChangeText={setQualifications} editable={editable} />
        <Text variant="label">Specialities</Text>
        <Row>
          {SPECIALITIES.map((s) => (
            <Chip
              key={s}
              label={s}
              selected={specialities.includes(s)}
              onPress={() => editable && setSpecialities((cur) => (cur.includes(s) ? cur.filter((x) => x !== s) : [...cur, s]))}
            />
          ))}
        </Row>
        {editable && <Button title="Save profile" onPress={save} loading={busy} />}
      </Card>

      <Card>
        <Text variant="heading">Verification documents</Text>
        <Text variant="caption">Stored privately and seen only by our verification team.</Text>
        {a.documents.map((d: any) => (
          <Row key={d.id} style={{ justifyContent: 'space-between', paddingVertical: spacing.xs }}>
            <View style={{ flex: 1 }}>
              <Text style={{ fontWeight: '600' }}>{d.kind.toLowerCase()}</Text>
              <Text variant="caption">{d.fileName}</Text>
            </View>
            <Badge label={d.status.toLowerCase()} tone={d.status === 'VERIFIED' ? 'success' : d.status === 'REJECTED' ? 'danger' : 'neutral'} />
          </Row>
        ))}
        {docsOpen && (
          <Row>
            <Button title="Add certificate" variant="secondary" onPress={() => addDoc('CERTIFICATE')} disabled={busy} />
            <Button title="Add ID" variant="secondary" onPress={() => addDoc('IDENTITY')} disabled={busy} />
          </Row>
        )}
      </Card>

      {msg && <Banner tone={msg.tone} text={msg.text} />}
      {canSubmit && (
        <Button title={a.status === 'CHANGES_REQUESTED' ? 'Resubmit application' : 'Submit application'} onPress={() => act(() => api('/trainer/application/submit', { body: {} }), 'Application submitted')} loading={busy} />
      )}
    </Screen>
  );
}
