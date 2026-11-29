import { Stack, useFocusEffect, useLocalSearchParams } from 'expo-router';
import { useCallback, useState } from 'react';
import { Switch, Text as RNText, View } from 'react-native';
import { api, Banner, Button, Card, CountUp, Input, Joined, Loader, numberStyle, Row, Screen, SegmentBar, Text, colors, useApi } from '@gym/ui';

interface Detail {
  challenge: { id: string; title: string; description: string; rules: string; startsAt: string; endsAt: string; joinBy: string; status: string; activeDaysRequired: number; rewardPremiumDays: number; totalDays: number; elapsedDays: number };
  entry: null | { status: string; activeDays: number; showOnLeaderboard: boolean; rewardGrantedAt: string | null; checkedInToday: boolean; days: Array<{ day: string; source: string }>; needed: number; daysLeft: number };
  leaderboard: Array<{ rank: number; name: string; activeDays: number; you: boolean }>;
}

const SOURCE: Record<string, string> = { WORKOUT: 'Workout', STEPS: 'Step goal', CHECK_IN: 'Check-in' };

export default function ChallengeScreen() {
  const { id } = useLocalSearchParams<{ id: string }>();
  const { data, error, reload } = useApi<Detail>(`/challenges/${id}`);
  const [msg, setMsg] = useState<{ tone: 'error' | 'success'; text: string } | null>(null);
  const [note, setNote] = useState('');
  const [board, setBoard] = useState(false);
  useFocusEffect(useCallback(() => void reload(), [reload]));
  if (!data) return <Loader error={error} onRetry={reload} />;
  const c = data.challenge;
  const e = data.entry;
  const open = c.status === 'PUBLISHED' && new Date(c.joinBy).getTime() > Date.now();

  async function act(fn: () => Promise<unknown>, ok: string) {
    setMsg(null);
    try {
      await fn();
      setMsg({ tone: 'success', text: ok });
      await reload();
    } catch (err) {
      setMsg({ tone: 'error', text: (err as Error).message });
    }
  }

  return (
    <Screen>
      <Stack.Screen options={{ title: c.title }} />
      <Joined>
        <Card>
          <Text variant="label">Challenge</Text>
          <Text variant="title">{c.title}</Text>
          <Text variant="caption">Day {Math.min(c.elapsedDays, c.totalDays)} of {c.totalDays}</Text>
          <View style={{ flexDirection: 'row' }}>
            <SegmentBar progress={c.elapsedDays / c.totalDays} segments={30} height={8} />
          </View>
        </Card>
        {e && (
          <Card style={{ flexDirection: 'row' }}>
            <View style={{ flex: 1 }}>
              <Text>Active days</Text>
              <CountUp value={e.activeDays} style={numberStyle} />
              <Text variant="caption">of {c.activeDaysRequired} needed</Text>
            </View>
            <View style={{ flex: 1 }}>
              <Text>Still needed</Text>
              <RNText style={numberStyle}>{e.needed}</RNText>
              <Text variant="caption">{e.daysLeft} days left</Text>
            </View>
          </Card>
        )}
      </Joined>
      {msg && <Banner tone={msg.tone} text={msg.text} />}

      {!e && (
        <Card tone="light">
          <Text>{c.description}</Text>
          {open ? (
            <>
              <Row style={{ justifyContent: 'space-between' }}>
                <Text style={{ flex: 1 }}>Show my first name and active days on the leaderboard</Text>
                <Switch value={board} onValueChange={setBoard} />
              </Row>
              <Button title="Join challenge" onPress={() => act(() => api(`/challenges/${c.id}/join`, { body: { showOnLeaderboard: board } }), 'You’re in! Every workout, step goal or check-in counts.')} />
            </>
          ) : (
            <Text variant="caption">Joining has closed.</Text>
          )}
        </Card>
      )}

      {e?.status === 'ACTIVE' && (
        <Card tone="accent">
          <Text variant="heading">{e.checkedInToday ? 'Today counts ✓' : 'Were you active today?'}</Text>
          <Text>Workouts and reaching your step goal count automatically. Did something else — a walk, yoga, a sport? Check in.</Text>
          {!e.checkedInToday && (
            <>
              <Input label="What did you do? (optional)" value={note} onChangeText={setNote} maxLength={200} placeholder="e.g. 30 min badminton" />
              <Button title="Check in for today" onPress={() => act(() => api(`/challenges/${c.id}/check-in`, { body: note.trim() ? { note: note.trim() } : {} }), 'Checked in. Nice work!')} />
            </>
          )}
        </Card>
      )}
      {e?.status === 'COMPLETED' && <Banner tone="success" text={`Completed! ${c.rewardPremiumDays} days of Premium were added to your account.`} />}

      {e && e.days.length > 0 && (
        <Card tone="light">
          <Text variant="label">Your active days</Text>
          <View style={{ flexDirection: 'row', flexWrap: 'wrap', gap: 6 }}>
            {e.days.map((x) => (
              <View key={x.day} accessibilityLabel={`${x.day}: ${SOURCE[x.source]}`} style={{ paddingHorizontal: 8, paddingVertical: 4, borderRadius: 8, backgroundColor: colors.accentSoft }}>
                <Text style={{ fontSize: 12, color: colors.accentInk }}>{new Date(`${x.day}T00:00:00`).toLocaleDateString('en-IN', { day: 'numeric', month: 'short' })} · {SOURCE[x.source]}</Text>
              </View>
            ))}
          </View>
        </Card>
      )}

      <Card tone="light">
        <Text variant="label">Rules</Text>
        <Text>{c.rules}</Text>
        <Text variant="caption">Rewards are for consistency only. Weight and body measurements are never used.</Text>
      </Card>

      <Card tone="light">
        <Row style={{ justifyContent: 'space-between' }}>
          <Text variant="label">Leaderboard (opt-in)</Text>
          {e && (
            <Row>
              <Text variant="caption">Show me</Text>
              <Switch value={e.showOnLeaderboard} onValueChange={(v) => act(() => api(`/challenges/${c.id}/leaderboard`, { method: 'PUT', body: { show: v } }), v ? 'You appear on the leaderboard.' : 'You are hidden from the leaderboard.')} />
            </Row>
          )}
        </Row>
        {data.leaderboard.length === 0 && <Text variant="caption">Nobody has opted in yet.</Text>}
        {data.leaderboard.map((b) => (
          <Row key={b.rank} style={{ justifyContent: 'space-between', paddingVertical: 4 }}>
            <Text style={{ fontWeight: b.you ? '700' : '400' }}>{b.rank}. {b.name}{b.you ? ' (you)' : ''}</Text>
            <Text variant="caption">{b.activeDays} active days</Text>
          </Row>
        ))}
      </Card>

      {e?.status === 'ACTIVE' && <Button title="Leave challenge" variant="ghost" compact onPress={() => act(() => api(`/challenges/${c.id}/withdraw`, { body: {} }), 'You left the challenge.')} />}
    </Screen>
  );
}
