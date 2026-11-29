import { router, Stack, useFocusEffect, useLocalSearchParams } from 'expo-router';
import { useCallback, useState } from 'react';
import { View } from 'react-native';
import { SESSION_STATUS_LABEL, type SessionStatus } from '@gym/shared';
import { api, Badge, Banner, Button, Card, Chip, Input, Joined, Loader, Row, Screen, Text, colors, useApi } from '@gym/ui';

interface MemberDetail {
  member: { name: string; timezone: string; startsAt: string; endsAt: string; preferences: Record<string, unknown> };
  sharing: { progress: boolean; health: boolean };
  profile: null | { ageRange: string | null; goals: string[]; experience: string | null; workoutSetting: string | null; equipment: string[]; minutesPerDay: number | null; daysPerWeek: number | null; injuries?: string | null; limitations?: string | null; dietaryPreference?: string | null; allergies?: string[] };
  workouts: Array<{ title: string; completedAt: string; durationMin: number; effort: number | null }>;
  measurements: Array<{ kind: string; value: number; unit: string; measuredAt: string }>;
  sessions: Array<{ id: string; startsAt: string; status: SessionStatus }>;
  plan: null | { currentVersion: number; versions: Array<{ version: number; changeNote: string | null; createdAt: string }> };
  notes: Array<{ id: string; body: string; visibility: string; createdAt: string }>;
  checkIns: Array<{ id: string; week: string; energy: number; adherence: number; note: string | null; trainerReply: string | null }>;
}

const d = (iso: string) => new Date(iso).toLocaleDateString('en-IN', { day: 'numeric', month: 'short' });

/** Member workspace (PRD §08): only consented details; access ends if the member is reassigned. */
export default function MemberScreen() {
  const { id } = useLocalSearchParams<{ id: string }>();
  const { data, error, reload } = useApi<MemberDetail>(`/trainer/members/${id}`);
  const [note, setNote] = useState('');
  const [shared, setShared] = useState(false);
  const [replies, setReplies] = useState<Record<string, string>>({});
  const [msg, setMsg] = useState<{ tone: 'error' | 'success'; text: string } | null>(null);
  useFocusEffect(useCallback(() => void reload(), [reload]));
  if (!data) return <Loader error={error} onRetry={reload} />;
  const p = data.profile;

  async function act(fn: () => Promise<unknown>, ok: string) {
    setMsg(null);
    try {
      await fn();
      setMsg({ tone: 'success', text: ok });
      await reload();
    } catch (e) {
      setMsg({ tone: 'error', text: (e as Error).message });
    }
  }

  return (
    <Screen>
      <Stack.Screen options={{ headerShown: true, title: data.member.name }} />
      <Joined>
        <Card>
          <Text variant="label">Personal training</Text>
          <Text variant="title">{data.member.name}</Text>
          <Text variant="caption">{d(data.member.startsAt)} – {d(data.member.endsAt)} · {data.member.timezone}</Text>
        </Card>
        <Card>
          {p ? (
            <>
              <Text style={{ fontWeight: '500' }}>Goals: {p.goals.join(', ') || '—'}</Text>
              <Text variant="caption">
                {[p.ageRange && `Age ${p.ageRange}`, p.experience, p.workoutSetting, p.minutesPerDay && `${p.minutesPerDay} min`, p.daysPerWeek && `${p.daysPerWeek} days/week`].filter(Boolean).join(' · ')}
              </Text>
              {p.equipment.length > 0 && <Text variant="caption">Equipment: {p.equipment.join(', ')}</Text>}
              {data.sharing.health ? (
                <>
                  {p.injuries ? <Text>Injuries: {p.injuries}</Text> : null}
                  {p.limitations ? <Text>Limitations: {p.limitations}</Text> : null}
                  {p.dietaryPreference ? <Text variant="caption">Diet: {p.dietaryPreference}{p.allergies?.length ? ` · allergies: ${p.allergies.join(', ')}` : ''}</Text> : null}
                </>
              ) : (
                <Text variant="caption">Health details are not shared.</Text>
              )}
            </>
          ) : (
            <Text variant="caption">This member hasn't shared their profile and progress with you. Ask them to switch on "Share progress with my trainer" in Privacy. You can still coach, plan and run sessions.</Text>
          )}
        </Card>
      </Joined>
      {msg && <Banner tone={msg.tone} text={msg.text} />}

      <Card tone="light">
        <Row style={{ justifyContent: 'space-between' }}>
          <Text variant="label">Plan</Text>
          {data.plan && <Text variant="caption">v{data.plan.currentVersion}</Text>}
        </Row>
        {data.plan?.versions.slice(0, 3).map((v) => (
          <Text key={v.version} variant="caption">v{v.version} · {d(v.createdAt)}{v.changeNote ? ` · ${v.changeNote}` : ''}</Text>
        ))}
        <Button title={data.plan ? 'Edit plan' : 'Create plan'} compact onPress={() => router.push({ pathname: '/plan', params: { assignmentId: id } })} />
        <Button title="Message" variant="secondary" compact onPress={() => router.push('/chat')} />
      </Card>

      <Card tone="light">
        <Text variant="label">Weekly check-ins</Text>
        {data.checkIns.length === 0 && <Text variant="caption">No check-ins yet.</Text>}
        {data.checkIns.map((c) => (
          <View key={c.id} style={{ paddingVertical: 8, borderTopWidth: 1, borderTopColor: colors.line, gap: 6 }}>
            <Row style={{ justifyContent: 'space-between' }}>
              <Text style={{ fontWeight: '500' }}>Week of {d(c.week)}</Text>
              <Text variant="caption">energy {c.energy}/5 · plan {c.adherence}/5</Text>
            </Row>
            {c.note ? <Text>{c.note}</Text> : null}
            {c.trainerReply ? (
              <Text variant="caption">You replied: {c.trainerReply}</Text>
            ) : (
              <Row style={{ flexWrap: 'nowrap', alignItems: 'flex-end' }}>
                <View style={{ flex: 1 }}>
                  <Input label="Reply" value={replies[c.id] ?? ''} onChangeText={(t) => setReplies({ ...replies, [c.id]: t })} maxLength={1000} />
                </View>
                <Button title="Send" compact disabled={!(replies[c.id] ?? '').trim()} onPress={() => act(() => api(`/trainer/check-ins/${c.id}/reply`, { body: { reply: replies[c.id].trim() } }), 'Reply sent.')} />
              </Row>
            )}
          </View>
        ))}
      </Card>

      <Card tone="light">
        <Text variant="label">Notes</Text>
        <Input label="New note" value={note} onChangeText={setNote} multiline maxLength={2000} style={{ minHeight: 70, textAlignVertical: 'top', paddingTop: 12 }} />
        <Row>
          <Chip label="Private" selected={!shared} onPress={() => setShared(false)} />
          <Chip label="Share with member" selected={shared} onPress={() => setShared(true)} />
        </Row>
        <Button title="Save note" compact disabled={!note.trim()} onPress={() => act(async () => { await api(`/trainer/members/${id}/notes`, { body: { body: note.trim(), visibility: shared ? 'SHARED' : 'PRIVATE' } }); setNote(''); }, 'Note saved.')} />
        {data.notes.slice(0, 10).map((n) => (
          <View key={n.id} style={{ paddingVertical: 6, borderTopWidth: 1, borderTopColor: colors.line }}>
            <Text>{n.body}</Text>
            <Text variant="caption">{n.visibility === 'SHARED' ? 'Shared' : 'Private'} · {d(n.createdAt)}</Text>
          </View>
        ))}
      </Card>

      {data.sharing.progress && (
        <Card tone="light">
          <Text variant="label">Recent workouts</Text>
          {data.workouts.length === 0 && <Text variant="caption">No workouts logged yet.</Text>}
          {data.workouts.slice(0, 8).map((w, i) => (
            <Row key={i} style={{ justifyContent: 'space-between', paddingVertical: 4 }}>
              <Text style={{ flex: 1 }}>{w.title}</Text>
              <Text variant="caption">{d(w.completedAt)} · {w.durationMin} min{w.effort ? ` · ${w.effort}/10` : ''}</Text>
            </Row>
          ))}
          {data.measurements.length > 0 && (
            <>
              <Text variant="label">Measurements</Text>
              {data.measurements.slice(0, 6).map((m, i) => (
                <Text key={i} variant="caption">{m.kind}: {m.value} {m.unit} · {d(m.measuredAt)}</Text>
              ))}
            </>
          )}
        </Card>
      )}

      <Card tone="light">
        <Text variant="label">Sessions</Text>
        {data.sessions.length === 0 && <Text variant="caption">No sessions yet. The member books from your availability.</Text>}
        {data.sessions.slice(0, 10).map((s) => (
          <Row key={s.id} style={{ justifyContent: 'space-between', paddingVertical: 4 }}>
            <Text variant="caption">{new Date(s.startsAt).toLocaleString('en-IN', { day: 'numeric', month: 'short', hour: 'numeric', minute: '2-digit' })}</Text>
            <Badge label={SESSION_STATUS_LABEL[s.status]} tone={s.status === 'COMPLETED' ? 'success' : 'neutral'} />
          </Row>
        ))}
      </Card>
      <Text variant="caption" style={{ textAlign: 'center' }}>Keep all contact and payments inside the app. Never ask members for personal contact details.</Text>
    </Screen>
  );
}
