import { router, Stack, useLocalSearchParams } from 'expo-router';
import { useEffect, useRef, useState } from 'react';
import { ScrollView, View } from 'react-native';
import { api, Badge, Banner, Button, Card, Chip, EmptyState, FadeIn, Input, Loader, PressableScale, Row, Screen, Text, colors, uid, useApi } from '@gym/ui';
import { usePaged } from '../../lib/usePaged';
import { fmt, MEAL_LABEL, type MealType } from '../../lib/tracking';

type Tab = 'foods' | 'favourites' | 'saved' | 'meals' | 'recent' | 'custom';
const TAB_LABEL: Record<Tab, string> = { foods: 'Foods', favourites: '★ Favourites', saved: 'My meals', meals: 'Recipes', recent: 'Recent', custom: 'Custom' };

interface Portion {
  id: string;
  label: string;
  grams: number;
}

interface Pick {
  kind: 'food' | 'meal';
  id: string;
  name: string;
  /** Per 100 g for foods, per serving for meals. */
  calories: number;
  proteinG: number;
  carbsG: number;
  fatG: number;
  portions: Portion[];
  /** Selected household measure, or null for grams / servings. */
  portionId: string | null;
  /** Count of the measure, grams, or servings. */
  amount: number;
}

const GRAM_CHIPS = [50, 100, 150, 200, 250];
const COUNT_CHIPS = [0.5, 1, 1.5, 2, 3, 4];
const SERVING_CHIPS = [0.5, 1, 1.5, 2];

const nice = (n: number) => String(+n.toFixed(2));

function useDebounced<T>(v: T, ms = 300) {
  const [d, setD] = useState(v);
  useEffect(() => {
    const t = setTimeout(() => setD(v), ms);
    return () => clearTimeout(t);
  }, [v, ms]);
  return d;
}

/** Grams represented by the current selection (foods only). */
function gramsOf(p: Pick) {
  if (p.kind !== 'food') return 0;
  const portion = p.portions.find((x) => x.id === p.portionId);
  return portion ? portion.grams * p.amount : p.amount;
}

/** Add to the diary (or change an entry's amount when opened with editId). */
export default function AddFood() {
  const p = useLocalSearchParams<{
    day: string;
    mealType: MealType;
    editId?: string;
    editName?: string;
    editQty?: string;
    editUnit?: string;
    editPortionLabel?: string;
    editPortionCount?: string;
  }>();
  const mealType = (p.mealType ?? 'snack') as MealType;
  const [tab, setTab] = useState<Tab>('foods');
  const [pick, setPick] = useState<Pick | null>(null);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const clientId = useRef(uid());
  const favs = useApi<{ items: any[] }>(p.editId ? null : '/me/diary/favourites');
  const favIds = new Set((favs.data?.items ?? []).map((f) => f.id));

  if (p.editId) return <EditAmount {...p} editId={p.editId} />;

  async function toggleFavourite(foodId: string) {
    const on = favIds.has(foodId);
    try {
      await api('/catalog/favourites', { method: on ? 'DELETE' : 'POST', body: { kind: 'FOOD', itemId: foodId } });
      await favs.reload();
    } catch (e) {
      setError((e as Error).message);
    }
  }

  async function add(body: Record<string, unknown>, path = '/me/diary') {
    setBusy(true);
    setError(null);
    try {
      await api(path, { body: { clientId: clientId.current, day: p.day, mealType, ...body } });
      router.back();
    } catch (e) {
      setError((e as Error).message);
      clientId.current = uid();
    } finally {
      setBusy(false);
    }
  }

  const bodyFor = (x: Pick) =>
    x.kind === 'meal'
      ? { mealId: x.id, servings: x.amount }
      : x.portionId
        ? { foodId: x.id, portionId: x.portionId, portionCount: x.amount }
        : { foodId: x.id, grams: x.amount };

  return (
    <Screen>
      <Stack.Screen options={{ title: `Add to ${MEAL_LABEL[mealType].toLowerCase()}` }} />
      <ScrollView horizontal showsHorizontalScrollIndicator={false} contentContainerStyle={{ gap: 8 }}>
        {(Object.keys(TAB_LABEL) as Tab[]).map((t) => (
          <Chip key={t} label={TAB_LABEL[t]} selected={tab === t} onPress={() => { setTab(t); setPick(null); }} />
        ))}
      </ScrollView>
      {error && <Banner tone="error" text={error} />}
      {pick ? (
        <Amount
          pick={pick}
          setPick={setPick}
          busy={busy}
          onAdd={() => add(bodyFor(pick))}
          favourite={pick.kind === 'food' ? { on: favIds.has(pick.id), toggle: () => toggleFavourite(pick.id) } : undefined}
        />
      ) : tab === 'foods' ? (
        <FoodSearch onPick={setPick} />
      ) : tab === 'favourites' ? (
        !favs.data ? (
          <Loader error={favs.error} onRetry={favs.reload} />
        ) : favs.data.items.length === 0 ? (
          <EmptyState title="No favourites yet" body="Open any food and tap ☆ Favourite to keep it here for quick adding." />
        ) : (
          <FoodList items={favs.data.items} onPick={setPick} />
        )
      ) : tab === 'saved' ? (
        <SavedMeals busy={busy} onLog={(id) => add({}, `/me/saved-meals/${id}/log`)} />
      ) : tab === 'meals' ? (
        <MealSearch onPick={setPick} />
      ) : tab === 'recent' ? (
        <Recent
          busy={busy}
          onQuickAdd={(r) =>
            add(r.mealId ? { mealId: r.mealId, servings: r.quantity } : r.portionId ? { foodId: r.foodId, portionId: r.portionId, portionCount: r.portionCount } : { foodId: r.foodId, grams: r.quantity })
          }
        />
      ) : (
        <Custom busy={busy} onAdd={(c) => add({ custom: c })} />
      )}
    </Screen>
  );
}

function ResultRow({ title, subtitle, right, onPress, onLongPress, index }: { title: string; subtitle: string; right?: React.ReactNode; onPress: () => void; onLongPress?: () => void; index: number }) {
  return (
    <FadeIn delay={Math.min(index % 30, 10) * 30} distance={8}>
      <PressableScale
        accessibilityRole="button"
        onPress={onPress}
        onLongPress={onLongPress}
        scaleTo={0.98}
        style={{ flexDirection: 'row', alignItems: 'center', gap: 10, borderWidth: 1, borderColor: colors.line, borderRadius: 16, paddingHorizontal: 14, paddingVertical: 12, backgroundColor: colors.canvas }}
      >
        <View style={{ flex: 1, gap: 2 }}>
          <Text numberOfLines={2} style={{ fontWeight: '500' }}>{title}</Text>
          <Text variant="caption">{subtitle}</Text>
        </View>
        {right}
        <Text muted>+</Text>
      </PressableScale>
    </FadeIn>
  );
}

function FoodSearch({ onPick }: { onPick: (p: Pick) => void }) {
  const [q, setQ] = useState('');
  const search = useDebounced(q.trim());
  return (
    <View style={{ gap: 10 }}>
      <Input label="Search foods" value={q} onChangeText={setQ} placeholder="e.g. roti, dal, idli, banana, chicken" autoFocus returnKeyType="search" />
      {search.length < 2 ? (
        <Text variant="caption">Indian dishes (roti, dal, sabzi, biryani, idli, chai…) and 7,400+ foods. Log by roti, katori, cup, piece or grams.</Text>
      ) : (
        <FoodResults q={search} onPick={onPick} />
      )}
    </View>
  );
}

function FoodResults({ q, onPick }: { q: string; onPick: (p: Pick) => void }) {
  const list = usePaged<any>(`/catalog/foods?q=${encodeURIComponent(q)}`, 25);
  if (list.loading && !list.items.length) return <Loader />;
  if (!list.items.length) return <EmptyState title="No foods found" body="Try a simpler word, or add it as a custom entry." />;
  return (
    <View style={{ gap: 6 }}>
      <FoodList items={list.items} onPick={onPick} />
      {list.hasMore && <Button title="Show more" variant="secondary" compact loading={list.loading} onPress={list.more} />}
    </View>
  );
}

/** Saved meals: the member's own groups of foods, logged in one tap (long-press to delete). */
function SavedMeals({ onLog, busy }: { onLog: (id: string) => void; busy: boolean }) {
  const { data, error, reload } = useApi<{ savedMeals: any[] }>('/me/saved-meals');
  async function remove(id: string) {
    await api(`/me/saved-meals/${id}`, { method: 'DELETE' }).catch(() => undefined);
    await reload();
  }
  if (!data) return <Loader error={error} onRetry={reload} />;
  if (!data.savedMeals.length)
    return <EmptyState title="No saved meals yet" body="In the food diary, tap “Save as my meal” under any meal to reuse it here in one tap." />;
  return (
    <View style={{ gap: 6 }}>
      {data.savedMeals.map((m, i) => (
        <ResultRow
          key={m.id}
          index={i}
          title={m.name}
          subtitle={`${m.items.map((x: any) => (x.portionLabel ? `${nice(x.portionCount)} ${x.portionLabel} ${x.name}` : `${x.quantity} g ${x.name}`)).join(', ')} · ${fmt(m.totals.calories)} kcal`}
          right={busy ? undefined : <Badge label="Log all" />}
          onPress={() => !busy && onLog(m.id)}
          onLongPress={() => remove(m.id)}
        />
      ))}
      <Text variant="caption" style={{ textAlign: 'center' }}>Long-press a saved meal to delete it.</Text>
    </View>
  );
}

function FoodList({ items, onPick }: { items: any[]; onPick: (p: Pick) => void }) {
  return (
    <View style={{ gap: 6 }}>
      {items.map((f, i) => {
        const first: Portion | undefined = f.portions?.[0];
        const per = first ? `1 ${first.label} (${Math.round(first.grams)} g) = ${fmt((f.calories * first.grams) / 100)} kcal` : `${Math.round(f.calories)} kcal per 100 g`;
        return (
          <ResultRow
            key={f.id}
            index={i}
            title={f.name}
            subtitle={`${per} · P ${f.proteinG} · C ${f.carbsG} · F ${f.fatG} /100 g`}
            right={f.region === 'India' ? <Badge label="Indian" tone="accent" /> : undefined}
            onPress={() =>
              onPick({
                kind: 'food',
                id: f.id,
                name: f.name,
                calories: f.calories,
                proteinG: f.proteinG,
                carbsG: f.carbsG,
                fatG: f.fatG,
                portions: f.portions ?? [],
                // Start in the household measure when there is one (1 roti, 1 katori…), else 100 g.
                portionId: first?.id ?? null,
                amount: first ? 1 : 100,
              })
            }
          />
        );
      })}
    </View>
  );
}

function MealSearch({ onPick }: { onPick: (p: Pick) => void }) {
  const [q, setQ] = useState('');
  const search = useDebounced(q.trim());
  const list = usePaged<any>(`/catalog/meals${search ? `?q=${encodeURIComponent(search)}` : ''}`, 25);
  return (
    <View style={{ gap: 10 }}>
      <Input label="Search meals" value={q} onChangeText={setQ} placeholder="e.g. dal, oats, bowl" returnKeyType="search" />
      {list.loading && !list.items.length ? (
        <Loader />
      ) : !list.items.length ? (
        <EmptyState title="No meals found" />
      ) : (
        list.items.map((m, i) => (
          <ResultRow
            key={m.id}
            index={i}
            title={m.title}
            subtitle={`${m.calories} kcal · P ${m.proteinG} · C ${m.carbsG} · F ${m.fatG} per serving`}
            onPress={() => onPick({ kind: 'meal', id: m.id, name: m.title, calories: m.calories, proteinG: m.proteinG, carbsG: m.carbsG, fatG: m.fatG, portions: [], portionId: null, amount: 1 })}
          />
        ))
      )}
      {list.hasMore && <Button title="Show more" variant="secondary" compact loading={list.loading} onPress={list.more} />}
    </View>
  );
}

function Recent({ onQuickAdd, busy }: { onQuickAdd: (r: any) => void; busy: boolean }) {
  const { data, error, reload } = useApi<{ items: any[] }>('/me/diary/recent');
  if (!data) return <Loader error={error} onRetry={reload} />;
  if (!data.items.length) return <EmptyState title="Nothing yet" body="Foods and meals you log appear here for one-tap adding." />;
  return (
    <View style={{ gap: 6 }}>
      {data.items.map((r, i) => (
        <ResultRow
          key={(r.foodId ?? r.mealId) + i}
          index={i}
          title={r.name}
          subtitle={`${r.portionLabel ? `${nice(r.portionCount)} × ${r.portionLabel}` : r.unit === 'g' ? `${Math.round(r.quantity)} g` : `${nice(r.quantity)} ${r.quantity === 1 ? 'serving' : 'servings'}`} · ${fmt(r.calories)} kcal`}
          right={busy ? undefined : <Badge label="Add again" />}
          onPress={() => !busy && onQuickAdd(r)}
        />
      ))}
    </View>
  );
}

function Custom({ onAdd, busy }: { onAdd: (c: Record<string, unknown>) => void; busy: boolean }) {
  const [v, setV] = useState({ name: '', calories: '', proteinG: '', carbsG: '', fatG: '' });
  const num = (s: string) => (s.trim() === '' ? 0 : Number(s));
  const valid = v.name.trim() && v.calories.trim() && !Number.isNaN(num(v.calories));
  return (
    <Card tone="light">
      <Text variant="caption">For home recipes or packaged food: copy the values from the label.</Text>
      <Input label="Name" value={v.name} onChangeText={(name) => setV({ ...v, name })} placeholder="e.g. Paneer bhurji (1 katori)" />
      <Input label="Calories (kcal)" keyboardType="numeric" value={v.calories} onChangeText={(calories) => setV({ ...v, calories })} />
      <Row style={{ flexWrap: 'nowrap' }}>
        <View style={{ flex: 1 }}><Input label="Protein g" keyboardType="numeric" value={v.proteinG} onChangeText={(proteinG) => setV({ ...v, proteinG })} /></View>
        <View style={{ flex: 1 }}><Input label="Carbs g" keyboardType="numeric" value={v.carbsG} onChangeText={(carbsG) => setV({ ...v, carbsG })} /></View>
        <View style={{ flex: 1 }}><Input label="Fat g" keyboardType="numeric" value={v.fatG} onChangeText={(fatG) => setV({ ...v, fatG })} /></View>
      </Row>
      <Button
        title="Add"
        loading={busy}
        disabled={!valid}
        onPress={() => onAdd({ name: v.name.trim(), calories: num(v.calories), proteinG: num(v.proteinG), carbsG: num(v.carbsG), fatG: num(v.fatG) })}
      />
    </Card>
  );
}

/** − 1 + stepper for counts of a household measure. */
function Stepper({ value, onChange, step = 0.5 }: { value: number; onChange: (n: number) => void; step?: number }) {
  return (
    <Row style={{ flexWrap: 'nowrap', gap: 14, justifyContent: 'center' }}>
      <Button title="−" variant="secondary" compact disabled={value <= step} onPress={() => onChange(Math.max(step, +(value - step).toFixed(2)))} accessibilityLabel="Less" />
      <Text style={{ fontSize: 30, minWidth: 64, textAlign: 'center' }}>{nice(value)}</Text>
      <Button title="+" variant="secondary" compact onPress={() => onChange(+(value + step).toFixed(2))} accessibilityLabel="More" />
    </Row>
  );
}

/** Choose a household measure (roti, katori, cup…) or grams, with a live preview (the server recalculates on save). */
function Amount({
  pick, setPick, onAdd, busy, favourite,
}: { pick: Pick; setPick: (p: Pick | null) => void; onAdd: () => void; busy: boolean; favourite?: { on: boolean; toggle: () => void } }) {
  const isFood = pick.kind === 'food';
  const grams = gramsOf(pick);
  const factor = isFood ? grams / 100 : pick.amount;
  const [gramText, setGramText] = useState(String(pick.portionId ? '' : pick.amount));
  const portion = pick.portions.find((x) => x.id === pick.portionId);

  return (
    <Card>
      <Row style={{ flexWrap: 'nowrap', justifyContent: 'space-between' }}>
        <Text variant="heading" style={{ flex: 1 }}>{pick.name}</Text>
        {favourite && (
          <PressableScale
            accessibilityRole="button"
            accessibilityLabel={favourite.on ? 'Remove from favourites' : 'Add to favourites'}
            onPress={favourite.toggle}
            scaleTo={0.85}
            style={{ paddingHorizontal: 8, paddingVertical: 4 }}
          >
            <Text style={{ fontSize: 15 }}>{favourite.on ? '★ Favourite' : '☆ Favourite'}</Text>
          </PressableScale>
        )}
      </Row>

      {isFood && (
        <>
          <Text variant="label">Measure</Text>
          <ScrollView horizontal showsHorizontalScrollIndicator={false} contentContainerStyle={{ gap: 8 }}>
            {pick.portions.map((x) => (
              <Chip key={x.id} label={`${x.label} · ${Math.round(x.grams)} g`} selected={pick.portionId === x.id} onPress={() => setPick({ ...pick, portionId: x.id, amount: 1 })} />
            ))}
            <Chip label="grams" selected={!pick.portionId} onPress={() => { setGramText('100'); setPick({ ...pick, portionId: null, amount: 100 }); }} />
          </ScrollView>
        </>
      )}

      {isFood && portion ? (
        <>
          <Stepper value={pick.amount} onChange={(n) => setPick({ ...pick, amount: n })} />
          <Text variant="caption" style={{ textAlign: 'center' }}>
            {nice(pick.amount)} × {portion.label} = {Math.round(grams)} g
          </Text>
          <Row style={{ justifyContent: 'center' }}>
            {COUNT_CHIPS.map((n) => <Chip key={n} label={nice(n)} selected={pick.amount === n} onPress={() => setPick({ ...pick, amount: n })} />)}
          </Row>
        </>
      ) : isFood ? (
        <>
          <Row>
            {GRAM_CHIPS.map((n) => <Chip key={n} label={`${n} g`} selected={pick.amount === n} onPress={() => { setGramText(String(n)); setPick({ ...pick, amount: n }); }} />)}
          </Row>
          <Input
            label="Amount (grams)"
            keyboardType="numeric"
            value={gramText}
            onChangeText={(t) => {
              setGramText(t);
              const n = Number(t);
              if (n > 0) setPick({ ...pick, amount: n });
            }}
          />
        </>
      ) : (
        <>
          <Stepper value={pick.amount} onChange={(n) => setPick({ ...pick, amount: n })} />
          <Row style={{ justifyContent: 'center' }}>
            {SERVING_CHIPS.map((n) => <Chip key={n} label={`${nice(n)} serving${n === 1 ? '' : 's'}`} selected={pick.amount === n} onPress={() => setPick({ ...pick, amount: n })} />)}
          </Row>
        </>
      )}

      <Row style={{ justifyContent: 'space-between', marginTop: 4 }}>
        <Stat label="kcal" value={fmt(pick.calories * factor)} />
        <Stat label="Protein" value={`${Math.round(pick.proteinG * factor)} g`} />
        <Stat label="Carbs" value={`${Math.round(pick.carbsG * factor)} g`} />
        <Stat label="Fat" value={`${Math.round(pick.fatG * factor)} g`} />
      </Row>
      <Button title="Add to diary" loading={busy} disabled={!(pick.amount > 0)} onPress={onAdd} />
      <Button title="Back to results" variant="ghost" compact onPress={() => setPick(null)} />
    </Card>
  );
}

function Stat({ label, value }: { label: string; value: string }) {
  return (
    <View style={{ alignItems: 'center' }}>
      <Text style={{ fontSize: 20 }}>{value}</Text>
      <Text variant="caption">{label}</Text>
    </View>
  );
}

function EditAmount(p: { day?: string; editId: string; editName?: string; editQty?: string; editUnit?: string; editPortionLabel?: string; editPortionCount?: string }) {
  const byPortion = !!p.editPortionLabel && !!p.editPortionCount;
  const isFood = p.editUnit === 'g';
  const isCustom = p.editUnit === 'entry';
  const [value, setValue] = useState(Number(byPortion ? p.editPortionCount : p.editQty) || 1);
  const [text, setText] = useState(String(byPortion ? p.editPortionCount : Math.round(Number(p.editQty))));
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);

  async function save() {
    setBusy(true);
    setError(null);
    try {
      const body = byPortion ? { portionCount: value } : isFood ? { grams: Number(text) } : { servings: value };
      await api(`/me/diary/${p.editId}`, { method: 'PATCH', body });
      router.back();
    } catch (e) {
      setError((e as Error).message);
    } finally {
      setBusy(false);
    }
  }

  return (
    <Screen>
      <Stack.Screen options={{ title: 'Edit entry' }} />
      <Card>
        <Text variant="heading">{p.editName}</Text>
        {isCustom ? (
          <Text>Custom entries can't be resized. Remove it from the diary and add it again if the values changed.</Text>
        ) : byPortion || !isFood ? (
          <>
            <Stepper value={value} onChange={setValue} />
            <Text variant="caption" style={{ textAlign: 'center' }}>{byPortion ? `× ${p.editPortionLabel}` : value === 1 ? 'serving' : 'servings'}</Text>
            {error && <Banner tone="error" text={error} />}
            <Button title="Save" loading={busy} onPress={save} />
          </>
        ) : (
          <>
            <Row>
              {GRAM_CHIPS.map((q) => <Chip key={q} label={`${q} g`} selected={Number(text) === q} onPress={() => setText(String(q))} />)}
            </Row>
            <Input label="Amount (grams)" keyboardType="numeric" value={text} onChangeText={setText} />
            {error && <Banner tone="error" text={error} />}
            <Button title="Save" loading={busy} disabled={!(Number(text) > 0)} onPress={save} />
          </>
        )}
      </Card>
    </Screen>
  );
}
