import { router, Stack, useLocalSearchParams } from 'expo-router';
import { useEffect, useState } from 'react';
import { View } from 'react-native';
import { api, Banner, Button, Card, Chip, Input, Loader, PressableScale, Row, Screen, Text, colors } from '@gym/ui';

type ItemType = 'WORKOUT' | 'MEAL' | 'NOTE';
interface Item { type: ItemType; id?: string; slug?: string; title: string; note?: string }
interface Day { weekday: number; items: Item[] }
interface Content { focus: string; days: Day[] }

const ORDER = [1, 2, 3, 4, 5, 6, 0];
const NAMES = ['Sunday', 'Monday', 'Tuesday', 'Wednesday', 'Thursday', 'Friday', 'Saturday'];

/** Plan builder (PRD §08): library workouts and meals only, a schedule by weekday, and version history. */
export default function PlanEditor() {
  const { assignmentId, cohortId } = useLocalSearchParams<{ assignmentId?: string; cohortId?: string }>();
  const base = assignmentId ? `/trainer/members/${assignmentId}` : `/trainer/cohorts/${cohortId}`;
  const [content, setContent] = useState<Content | null>(null);
  const [version, setVersion] = useState(0);
  const [adding, setAdding] = useState<{ weekday: number; type: ItemType } | null>(null);
  const [changeNote, setChangeNote] = useState('');
  const [busy, setBusy] = useState(false);
  const [msg, setMsg] = useState<string | null>(null);

  useEffect(() => {
    void api<{ plan: null | { currentVersion: number; versions: Array<{ version: number; content: Content }> } }>(base)
      .then((r) => {
        const latest = r.plan?.versions[0];
        setVersion(r.plan?.currentVersion ?? 0);
        setContent(latest ? { focus: latest.content.focus ?? '', days: latest.content.days } : { focus: '', days: [] });
      })
      .catch((e) => setMsg((e as Error).message));
  }, [base]);

  if (!content) return <Loader error={msg} />;

  const dayOf = (w: number) => content.days.find((d) => d.weekday === w) ?? { weekday: w, items: [] };
  const setDay = (w: number, items: Item[]) => {
    const others = content.days.filter((d) => d.weekday !== w);
    setContent({ ...content, days: items.length ? [...others, { weekday: w, items }] : others });
  };

  async function save() {
    setBusy(true);
    setMsg(null);
    try {
      await api(`${base}/plan`, { method: 'PUT', body: { content, ...(changeNote.trim() ? { changeNote: changeNote.trim() } : {}) } });
      router.back();
    } catch (e) {
      setMsg((e as Error).message);
    } finally {
      setBusy(false);
    }
  }

  return (
    <Screen>
      <Stack.Screen options={{ headerShown: true, title: version ? `Edit plan (v${version})` : 'New plan' }} />
      <Card tone="light">
        <Input label="Focus for this block" value={content.focus} onChangeText={(focus) => setContent({ ...content, focus })} maxLength={300} placeholder="e.g. Build a strength base, 3 sessions a week" />
      </Card>
      {ORDER.map((w) => {
        const day = dayOf(w);
        return (
          <Card key={w} tone="light">
            <Text variant="label">{NAMES[w]}</Text>
            {day.items.map((it, i) => (
              <Row key={i} style={{ flexWrap: 'nowrap', paddingVertical: 4, borderTopWidth: 1, borderTopColor: colors.line }}>
                <Text variant="caption" style={{ width: 62 }}>{it.type.toLowerCase()}</Text>
                <View style={{ flex: 1 }}>
                  {it.type === 'NOTE' ? (
                    <Input label="Note" value={it.title} onChangeText={(t) => setDay(w, day.items.map((x, j) => (j === i ? { ...x, title: t } : x)))} maxLength={120} />
                  ) : (
                    <Text>{it.title}</Text>
                  )}
                </View>
                <PressableScale accessibilityRole="button" accessibilityLabel={`Remove ${it.title}`} onPress={() => setDay(w, day.items.filter((_, j) => j !== i))} style={{ padding: 8 }}>
                  <Text muted>✕</Text>
                </PressableScale>
              </Row>
            ))}
            {adding?.weekday === w ? (
              adding.type === 'NOTE' ? null : <LibraryPicker type={adding.type} onPick={(it) => { setDay(w, [...day.items, it]); setAdding(null); }} onClose={() => setAdding(null)} />
            ) : (
              <Row>
                <Chip label="+ Workout" onPress={() => setAdding({ weekday: w, type: 'WORKOUT' })} />
                <Chip label="+ Meal" onPress={() => setAdding({ weekday: w, type: 'MEAL' })} />
                <Chip label="+ Note" onPress={() => setDay(w, [...day.items, { type: 'NOTE', title: 'Rest or walk 20 min' }])} />
              </Row>
            )}
          </Card>
        );
      })}
      <Card tone="light">
        <Input label="What changed? (shown to the member)" value={changeNote} onChangeText={setChangeNote} maxLength={300} placeholder="e.g. Added a mobility day" />
        {msg && <Banner tone="error" text={msg} />}
        <Button title="Save new version" loading={busy} onPress={save} />
        <Text variant="caption">Earlier versions are kept. Only published library workouts and meals can be used.</Text>
      </Card>
    </Screen>
  );
}

function LibraryPicker({ type, onPick, onClose }: { type: 'WORKOUT' | 'MEAL'; onPick: (it: Item) => void; onClose: () => void }) {
  const [q, setQ] = useState('');
  const [items, setItems] = useState<Array<{ id: string; slug: string; title: string; subtitle: string }> | null>(null);
  useEffect(() => {
    const t = setTimeout(() => {
      void api<{ items: Array<{ id: string; slug: string; title: string; subtitle: string }> }>(`/trainer/library?type=${type}&q=${encodeURIComponent(q.trim())}`).then((r) => setItems(r.items)).catch(() => setItems([]));
    }, 250);
    return () => clearTimeout(t);
  }, [q, type]);
  return (
    <View style={{ gap: 6 }}>
      <Input label={`Search ${type === 'WORKOUT' ? 'workouts' : 'meals'}`} value={q} onChangeText={setQ} autoFocus />
      {!items ? <Text variant="caption">Searching…</Text> : items.length === 0 ? <Text variant="caption">No matches.</Text> : null}
      {items?.slice(0, 8).map((it) => (
        <PressableScale key={it.id} accessibilityRole="button" onPress={() => onPick({ type, id: it.id, slug: it.slug, title: it.title })} style={{ paddingVertical: 8, borderTopWidth: 1, borderTopColor: colors.line }}>
          <Text style={{ fontWeight: '500' }}>{it.title}</Text>
          <Text variant="caption">{it.subtitle}</Text>
        </PressableScale>
      ))}
      <Button title="Close" variant="ghost" compact onPress={onClose} />
    </View>
  );
}
