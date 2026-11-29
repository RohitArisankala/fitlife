import { router, Stack, useLocalSearchParams } from 'expo-router';
import { useMemo, useState } from 'react';
import { ScrollView, View } from 'react-native';
import { api, ApiError, Banner, Button, Card, Chip, EmptyState, FadeIn, Loader, PressableScale, Row, Screen, Text, colors, useApi } from '@gym/ui';
import { addDays, localDay } from '../../lib/day';

interface Slots { from: string; days: number; slots: Array<{ startsAt: string; endsAt: string }>; rules: { bookingNoticeHours: number; sessionMinutes: number } }

const dayKey = (iso: string) => localDay(new Date(iso));
const time = (iso: string) => new Date(iso).toLocaleTimeString('en-IN', { hour: 'numeric', minute: '2-digit' });

/** Pick an open slot from the trainer's availability (PRD §06). With `moveId`, reschedules a session. */
export default function Book() {
  const { moveId } = useLocalSearchParams<{ moveId?: string }>();
  const today = localDay();
  const { data, error, reload } = useApi<Slots>(`/me/coaching/slots?from=${today}&days=21`);
  const [day, setDay] = useState<string | null>(null);
  const [pick, setPick] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const [msg, setMsg] = useState<{ text: string; credit?: boolean } | null>(null);

  const byDay = useMemo(() => {
    const m = new Map<string, Slots['slots']>();
    for (const s of data?.slots ?? []) m.set(dayKey(s.startsAt), [...(m.get(dayKey(s.startsAt)) ?? []), s]);
    return m;
  }, [data]);
  const days = Array.from({ length: 21 }, (_, i) => addDays(today, i)).filter((d) => byDay.has(d));
  const selectedDay = day ?? days[0] ?? null;

  async function book(useCredit = false) {
    if (!pick) return;
    setBusy(true);
    setMsg(null);
    try {
      if (moveId) await api(`/me/coaching/sessions/${moveId}/reschedule`, { body: { startsAt: pick } });
      else await api('/me/coaching/sessions', { body: { startsAt: pick, ...(useCredit ? { useCredit: true } : {}) } });
      router.back();
    } catch (e) {
      const err = e as ApiError;
      setMsg({ text: err.message, credit: err.code === 'WEEKLY_LIMIT' && err.message.includes('credit') });
      if (err.code === 'SLOT_UNAVAILABLE') {
        setPick(null);
        void reload();
      }
    } finally {
      setBusy(false);
    }
  }

  if (!data) return <Loader error={error} onRetry={reload} />;
  return (
    <Screen>
      <Stack.Screen options={{ title: moveId ? 'Move session' : 'Book a session' }} />
      {days.length === 0 ? (
        <EmptyState title="No open times" body="Your trainer has no free slots in the next three weeks. Try again later or contact support." />
      ) : (
        <>
          <Text variant="caption">{data.rules.sessionMinutes}-minute sessions · book at least {data.rules.bookingNoticeHours} hours ahead · times in your timezone</Text>
          <ScrollView horizontal showsHorizontalScrollIndicator={false} contentContainerStyle={{ gap: 8 }}>
            {days.map((d) => {
              const date = new Date(`${d}T00:00:00`);
              return (
                <PressableScale key={d} accessibilityRole="button" accessibilityState={{ selected: d === selectedDay }} onPress={() => { setDay(d); setPick(null); }} scaleTo={0.94}
                  style={{ width: 64, paddingVertical: 10, borderRadius: 18, alignItems: 'center', backgroundColor: d === selectedDay ? colors.brick : 'transparent', borderWidth: 1, borderColor: d === selectedDay ? colors.brick : colors.line }}>
                  <Text style={{ fontSize: 12, color: d === selectedDay ? colors.onBrickMuted : colors.muted }}>{date.toLocaleDateString('en-IN', { weekday: 'short' })}</Text>
                  <Text style={{ fontSize: 22, color: d === selectedDay ? colors.onBrick : colors.ink }}>{date.getDate()}</Text>
                  <Text style={{ fontSize: 11, color: d === selectedDay ? colors.onBrickMuted : colors.muted }}>{byDay.get(d)!.length} open</Text>
                </PressableScale>
              );
            })}
          </ScrollView>
          {selectedDay && (
            <Card tone="light">
              <Text variant="label">{new Date(`${selectedDay}T00:00:00`).toLocaleDateString('en-IN', { weekday: 'long', day: 'numeric', month: 'long' })}</Text>
              <Row>
                {byDay.get(selectedDay)!.map((s, i) => (
                  <FadeIn key={s.startsAt} delay={i * 25} distance={4}>
                    <Chip label={time(s.startsAt)} selected={pick === s.startsAt} onPress={() => setPick(s.startsAt)} />
                  </FadeIn>
                ))}
              </Row>
            </Card>
          )}
          {msg && (
            <View style={{ gap: 8 }}>
              <Banner tone="error" text={msg.text} />
              {msg.credit && <Button title="Use a session credit" variant="secondary" onPress={() => book(true)} loading={busy} />}
            </View>
          )}
          <Button title={pick ? `${moveId ? 'Move to' : 'Book'} ${time(pick)}` : 'Choose a time'} disabled={!pick} loading={busy} onPress={() => book()} />
        </>
      )}
    </Screen>
  );
}
