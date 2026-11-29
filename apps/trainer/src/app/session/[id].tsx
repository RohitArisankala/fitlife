import { router, Stack, useFocusEffect, useLocalSearchParams } from 'expo-router';
import { useCallback, useState } from 'react';
import { Alert, Platform, View } from 'react-native';
import { SESSION_STATUS_LABEL, type SessionStatus } from '@gym/shared';
import { api, Badge, Banner, Button, Card, Chip, Input, Joined, Loader, Row, Screen, Text, colors, useApi } from '@gym/ui';

interface Detail {
  session: { id: string; kind: 'PT' | 'GROUP'; startsAt: string; durationMin: number; status: SessionStatus; summary: string | null; cohortName: string | null; assignmentId: string | null; cohortId: string | null; trainerJoinedAt: string | null };
  participants: Array<{ userId: string; name: string; attendance: string | null }>;
  notes: Array<{ id: string; body: string; visibility: 'PRIVATE' | 'SHARED'; createdAt: string }>;
}

/** Session workspace (PRD §08): join the room, mark attendance, record notes, complete or cancel. */
export default function SessionDetail() {
  const { id } = useLocalSearchParams<{ id: string }>();
  const { data, error, reload } = useApi<Detail>(`/trainer/sessions/${id}`);
  const [msg, setMsg] = useState<{ tone: 'error' | 'success'; text: string } | null>(null);
  const [summary, setSummary] = useState('');
  const [note, setNote] = useState('');
  const [shared, setShared] = useState(false);
  const [busy, setBusy] = useState<string | null>(null);
  useFocusEffect(useCallback(() => void reload(), [reload]));
  if (!data) return <Loader error={error} onRetry={reload} />;
  const s = data.session;
  const start = new Date(s.startsAt).getTime();
  const now = Date.now();
  const open = ['SCHEDULED', 'LIVE'].includes(s.status) && now >= start - 15 * 60000 && now <= start + (s.durationMin + 30) * 60000;
  const started = now >= start;
  const active = ['SCHEDULED', 'LIVE'].includes(s.status);

  async function run(key: string, fn: () => Promise<unknown>, ok: string) {
    setBusy(key);
    setMsg(null);
    try {
      await fn();
      setMsg({ tone: 'success', text: ok });
      await reload();
    } catch (e) {
      setMsg({ tone: 'error', text: (e as Error).message });
    } finally {
      setBusy(null);
    }
  }

  function cancel() {
    const go = () => run('cancel', () => api(`/trainer/sessions/${s.id}/cancel`, { body: { reason: 'Cancelled by trainer' } }), 'Session cancelled. Members have been told.');
    const late = start - now < 12 * 3600000;
    const text = late ? 'This is inside 12 hours, so the member gets a session credit and operations are notified.' : 'Members are notified in the app.';
    if (Platform.OS === 'web') return void (globalThis.confirm?.(text) && go());
    Alert.alert('Cancel this session?', text, [{ text: 'Keep it', style: 'cancel' }, { text: 'Cancel session', style: 'destructive', onPress: () => void go() }]);
  }

  return (
    <Screen>
      <Stack.Screen options={{ headerShown: true, title: s.kind === 'PT' ? 'Personal session' : s.cohortName ?? 'Group session' }} />
      <Joined>
        <Card>
          <Row style={{ justifyContent: 'space-between' }}>
            <Text variant="label">{s.kind === 'PT' ? '1:1' : 'Group'}</Text>
            <Badge label={SESSION_STATUS_LABEL[s.status]} tone={s.status === 'COMPLETED' ? 'success' : s.status === 'LIVE' ? 'accent' : 'neutral'} />
          </Row>
          <Text variant="title">{new Date(s.startsAt).toLocaleString('en-IN', { weekday: 'short', day: 'numeric', month: 'short', hour: 'numeric', minute: '2-digit' })}</Text>
          <Text variant="caption">{s.durationMin} minutes · in-app video · not recorded</Text>
        </Card>
        {active && (
          <Card>
            {open ? (
              <Button title={s.trainerJoinedAt ? 'Rejoin room' : 'Start session'} onPress={() => router.push({ pathname: '/room/[id]', params: { id: s.id } })} />
            ) : (
              <Text variant="caption">{started ? 'The room has closed.' : 'The room opens 15 minutes before the start.'}</Text>
            )}
          </Card>
        )}
      </Joined>
      {msg && <Banner tone={msg.tone} text={msg.text} />}

      <Card tone="light">
        <Text variant="label">Participants ({data.participants.length})</Text>
        {data.participants.map((p) => (
          <View key={p.userId} style={{ paddingVertical: 8, borderTopWidth: 1, borderTopColor: colors.line, gap: 6 }}>
            <Row style={{ justifyContent: 'space-between' }}>
              <Text style={{ fontWeight: '500' }}>{p.name}</Text>
              <Text variant="caption">{p.attendance ? p.attendance.toLowerCase() : 'not joined'}</Text>
            </Row>
            {started && (
              <Row>
                {(['PRESENT', 'LATE', 'ABSENT'] as const).map((st) => (
                  <Chip key={st} label={st.toLowerCase()} selected={p.attendance === st} onPress={() => run(`att-${p.userId}`, () => api(`/trainer/sessions/${s.id}/attendance`, { body: { userId: p.userId, status: st } }), 'Attendance saved.')} />
                ))}
              </Row>
            )}
          </View>
        ))}
      </Card>

      {active && started && (
        <Card tone="light">
          <Text variant="label">Finish session</Text>
          <Input label="Summary for the member (optional)" value={summary} onChangeText={setSummary} multiline maxLength={2000} style={{ minHeight: 90, textAlignVertical: 'top', paddingTop: 12 }} placeholder="What you worked on and what to practise" />
          <Button title="Mark completed" loading={busy === 'complete'} onPress={() => run('complete', () => api(`/trainer/sessions/${s.id}/complete`, { body: summary.trim() ? { summary: summary.trim() } : {} }), 'Session completed.')} />
          <Text variant="caption">If the member never joined, it's recorded as missed. Your earnings are added after the session.</Text>
        </Card>
      )}

      <Card tone="light">
        <Text variant="label">Coaching notes</Text>
        <Input label="New note" value={note} onChangeText={setNote} multiline maxLength={2000} style={{ minHeight: 70, textAlignVertical: 'top', paddingTop: 12 }} />
        <Row>
          <Chip label="Private" selected={!shared} onPress={() => setShared(false)} />
          <Chip label="Share with member" selected={shared} onPress={() => setShared(true)} />
        </Row>
        <Button title="Save note" compact disabled={!note.trim()} loading={busy === 'note'} onPress={() => run('note', async () => { await api(`/trainer/sessions/${s.id}/notes`, { body: { body: note.trim(), visibility: shared ? 'SHARED' : 'PRIVATE' } }); setNote(''); }, 'Note saved.')} />
        {data.notes.map((n) => (
          <View key={n.id} style={{ paddingVertical: 6, borderTopWidth: 1, borderTopColor: colors.line }}>
            <Text>{n.body}</Text>
            <Text variant="caption">{n.visibility === 'SHARED' ? 'Shared' : 'Private'} · {new Date(n.createdAt).toLocaleDateString('en-IN')}</Text>
          </View>
        ))}
      </Card>

      {active && !started && <Button title="Cancel session" variant="danger" loading={busy === 'cancel'} onPress={cancel} />}
      {s.assignmentId && <Button title="Open member" variant="ghost" compact onPress={() => router.push({ pathname: '/member/[id]', params: { id: s.assignmentId! } })} />}
      {s.cohortId && <Button title="Open cohort" variant="ghost" compact onPress={() => router.push({ pathname: '/cohort/[id]', params: { id: s.cohortId! } })} />}
    </Screen>
  );
}
