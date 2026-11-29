import { Stack } from 'expo-router';
import { useEffect, useState } from 'react';
import { View } from 'react-native';
import { api, Banner, Button, Card, Chip, Loader, PressableScale, Row, Screen, Text, colors } from '@gym/ui';

interface Slot { weekday: number; startMin: number; endMin: number; capacity: number }

const DAYS = ['Sun', 'Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat'];
const HOURS = Array.from({ length: 17 }, (_, i) => 5 + i); // 5 am – 9 pm starts
const hm = (m: number) => `${Math.floor(m / 60) % 12 || 12}${m % 60 ? `:${String(m % 60).padStart(2, '0')}` : ''} ${m < 720 ? 'am' : 'pm'}`;

/** Recurring weekly availability (PRD §08). Members book 60-minute slots inside these windows; overlaps are refused. */
export default function Availability() {
  const [slots, setSlots] = useState<Slot[] | null>(null);
  const [tz, setTz] = useState('');
  const [day, setDay] = useState(1);
  const [start, setStart] = useState(7);
  const [end, setEnd] = useState(10);
  const [msg, setMsg] = useState<{ tone: 'error' | 'success'; text: string } | null>(null);
  const [busy, setBusy] = useState(false);

  useEffect(() => {
    void api<{ slots: Slot[]; timezone: string }>('/trainer/availability').then((r) => { setSlots(r.slots); setTz(r.timezone); }).catch((e) => setMsg({ tone: 'error', text: (e as Error).message }));
  }, []);
  if (!slots) return <Loader error={msg?.text} />;

  function add() {
    if (end <= start) return setMsg({ tone: 'error', text: 'End must be after start.' });
    const s = { weekday: day, startMin: start * 60, endMin: end * 60, capacity: 1 };
    if (slots!.some((x) => x.weekday === s.weekday && x.startMin < s.endMin && s.startMin < x.endMin)) return setMsg({ tone: 'error', text: 'That overlaps an existing window.' });
    setSlots([...slots!, s].sort((a, b) => a.weekday - b.weekday || a.startMin - b.startMin));
    setMsg(null);
  }

  async function save() {
    setBusy(true);
    try {
      await api('/trainer/availability', { method: 'PUT', body: { slots } });
      setMsg({ tone: 'success', text: 'Availability saved. Members can book inside these windows.' });
    } catch (e) {
      setMsg({ tone: 'error', text: (e as Error).message });
    } finally {
      setBusy(false);
    }
  }

  return (
    <Screen>
      <Stack.Screen options={{ headerShown: true, title: 'Weekly availability' }} />
      <Text variant="caption">Times are in your timezone ({tz}). Existing bookings are not affected by changes.</Text>
      <Card tone="light">
        {[1, 2, 3, 4, 5, 6, 0].map((w) => {
          const list = slots.filter((s) => s.weekday === w);
          return (
            <View key={w} style={{ flexDirection: 'row', alignItems: 'center', gap: 8, paddingVertical: 6, borderTopWidth: w === 1 ? 0 : 1, borderTopColor: colors.line, flexWrap: 'wrap' }}>
              <Text style={{ width: 40, fontWeight: '600' }}>{DAYS[w]}</Text>
              {list.length === 0 && <Text variant="caption">Unavailable</Text>}
              {list.map((s) => (
                <PressableScale key={s.startMin} accessibilityRole="button" accessibilityLabel={`Remove ${DAYS[w]} ${hm(s.startMin)} to ${hm(s.endMin)}`} onPress={() => setSlots(slots.filter((x) => x !== s))}
                  style={{ paddingHorizontal: 10, paddingVertical: 6, borderRadius: 12, backgroundColor: colors.accentSoft }}>
                  <Text style={{ color: colors.accentInk, fontSize: 13 }}>{hm(s.startMin)}–{hm(s.endMin)} ✕</Text>
                </PressableScale>
              ))}
            </View>
          );
        })}
      </Card>
      <Card tone="light">
        <Text variant="label">Add a window</Text>
        <Row>{[1, 2, 3, 4, 5, 6, 0].map((w) => <Chip key={w} label={DAYS[w]} selected={day === w} onPress={() => setDay(w)} />)}</Row>
        <Text variant="caption">From</Text>
        <Row>{HOURS.map((h) => <Chip key={h} label={hm(h * 60)} selected={start === h} onPress={() => setStart(h)} />)}</Row>
        <Text variant="caption">To</Text>
        <Row>{HOURS.map((h) => h + 1).map((h) => <Chip key={h} label={hm(h * 60)} selected={end === h} onPress={() => setEnd(h)} />)}</Row>
        <Button title="Add window" variant="secondary" compact onPress={add} />
      </Card>
      {msg && <Banner tone={msg.tone} text={msg.text} />}
      <Button title="Save availability" loading={busy} onPress={save} />
    </Screen>
  );
}
