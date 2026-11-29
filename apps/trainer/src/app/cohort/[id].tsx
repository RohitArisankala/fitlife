import { router, Stack, useFocusEffect, useLocalSearchParams } from 'expo-router';
import { useCallback, useState } from 'react';
import { View } from 'react-native';
import { api, Banner, Button, Card, Input, Joined, Loader, Row, Screen, SegmentBar, Text, colors, useApi } from '@gym/ui';

interface CohortDetail {
  cohort: { id: string; name: string; startsAt: string; endsAt: string; capacity: number; enrolled: number; status: string };
  members: Array<{ userId: string; name: string; status: string; attended: number }>;
  progress: { completedSessions: number; totalSessions: number };
  upcoming: Array<{ id: string; startsAt: string; durationMin: number; status: string }>;
  checkIns: Array<{ id: string; name: string; week: string; energy: number; adherence: number; note: string | null; trainerReply: string | null }>;
  announcements: Array<{ id: string; body: string; createdAt: string }>;
  plan: null | { currentVersion: number };
}

const d = (iso: string) => new Date(iso).toLocaleDateString('en-IN', { day: 'numeric', month: 'short' });

/** Group cohort workspace (PRD §08): schedule, attendance, check-ins, announcements and the group plan. */
export default function CohortScreen() {
  const { id } = useLocalSearchParams<{ id: string }>();
  const { data, error, reload } = useApi<CohortDetail>(`/trainer/cohorts/${id}`);
  const [post, setPost] = useState('');
  const [replies, setReplies] = useState<Record<string, string>>({});
  const [msg, setMsg] = useState<{ tone: 'error' | 'success'; text: string } | null>(null);
  useFocusEffect(useCallback(() => void reload(), [reload]));
  if (!data) return <Loader error={error} onRetry={reload} />;
  const c = data.cohort;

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
      <Stack.Screen options={{ headerShown: true, title: c.name }} />
      <Joined>
        <Card>
          <Text variant="label">Group cohort</Text>
          <Text variant="title">{c.name}</Text>
          <Text variant="caption">{d(c.startsAt)} – {d(c.endsAt)} · {c.enrolled}/{c.capacity} members</Text>
        </Card>
        <Card>
          <Text style={{ fontWeight: '500' }}>Programme completion</Text>
          <View style={{ flexDirection: 'row' }}>
            <SegmentBar progress={data.progress.totalSessions ? data.progress.completedSessions / data.progress.totalSessions : 0} segments={24} height={12} />
          </View>
          <Text variant="caption">{data.progress.completedSessions} of {data.progress.totalSessions} sessions held</Text>
        </Card>
      </Joined>
      {msg && <Banner tone={msg.tone} text={msg.text} />}

      <Card tone="light">
        <Text variant="label">Announcement to the group</Text>
        <Input label="Message" value={post} onChangeText={setPost} multiline maxLength={2000} style={{ minHeight: 70, textAlignVertical: 'top', paddingTop: 12 }} placeholder="e.g. Bring a mat and water on Tuesday" />
        <Button title="Post" compact disabled={post.trim().length < 2} onPress={() => act(async () => { await api(`/trainer/cohorts/${c.id}/announcements`, { body: { body: post.trim() } }); setPost(''); }, 'Posted. Members are notified.')} />
        {data.announcements.slice(0, 5).map((a) => (
          <View key={a.id} style={{ paddingVertical: 6, borderTopWidth: 1, borderTopColor: colors.line }}>
            <Text>{a.body}</Text>
            <Text variant="caption">{d(a.createdAt)}</Text>
          </View>
        ))}
      </Card>

      <Card tone="light">
        <Text variant="label">Upcoming sessions</Text>
        {data.upcoming.length === 0 && <Text variant="caption">Operations publish the schedule; sessions appear here and on your calendar.</Text>}
        {data.upcoming.map((s) => (
          <Button key={s.id} title={new Date(s.startsAt).toLocaleString('en-IN', { weekday: 'short', day: 'numeric', month: 'short', hour: 'numeric', minute: '2-digit' })} variant="ghost" compact onPress={() => router.push({ pathname: '/session/[id]', params: { id: s.id } })} />
        ))}
      </Card>

      <Card tone="light">
        <Text variant="label">Members ({data.members.length})</Text>
        {data.members.map((m) => (
          <Row key={m.userId} style={{ justifyContent: 'space-between', paddingVertical: 4 }}>
            <Text>{m.name}{m.status === 'WAITLISTED' ? ' (waitlist)' : ''}</Text>
            <Text variant="caption">attended {m.attended}</Text>
          </Row>
        ))}
        <Text variant="caption">Members see you, not each other's profiles.</Text>
      </Card>

      <Card tone="light">
        <Text variant="label">Check-ins</Text>
        {data.checkIns.length === 0 && <Text variant="caption">No check-ins yet.</Text>}
        {data.checkIns.slice(0, 15).map((ci) => (
          <View key={ci.id} style={{ paddingVertical: 8, borderTopWidth: 1, borderTopColor: colors.line, gap: 4 }}>
            <Row style={{ justifyContent: 'space-between' }}>
              <Text style={{ fontWeight: '500' }}>{ci.name} · week of {d(ci.week)}</Text>
              <Text variant="caption">energy {ci.energy} · plan {ci.adherence}</Text>
            </Row>
            {ci.note ? <Text>{ci.note}</Text> : null}
            {ci.trainerReply ? (
              <Text variant="caption">You replied: {ci.trainerReply}</Text>
            ) : (
              <Row style={{ flexWrap: 'nowrap', alignItems: 'flex-end' }}>
                <View style={{ flex: 1 }}>
                  <Input label="Reply" value={replies[ci.id] ?? ''} onChangeText={(t) => setReplies({ ...replies, [ci.id]: t })} maxLength={1000} />
                </View>
                <Button title="Send" compact disabled={!(replies[ci.id] ?? '').trim()} onPress={() => act(() => api(`/trainer/check-ins/${ci.id}/reply`, { body: { reply: replies[ci.id].trim() } }), 'Reply sent.')} />
              </Row>
            )}
          </View>
        ))}
      </Card>

      <Button title={data.plan ? `Edit group plan (v${data.plan.currentVersion})` : 'Create group plan'} variant="secondary" onPress={() => router.push({ pathname: '/plan', params: { cohortId: c.id } })} />
    </Screen>
  );
}
