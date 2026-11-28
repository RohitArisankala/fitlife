import { router } from 'expo-router';
import { useEffect, useState } from 'react';
import { ScrollView, View } from 'react-native';
import { WORKOUT_CATEGORIES } from '@gym/shared';
import { Badge, Card, Chip, EmptyState, FadeIn, Input, Loader, PressableScale, Row, Screen, Text, TopBar, Button, colors } from '@gym/ui';
import { usePaged } from '../../lib/usePaged';
import { titleCase, WORDMARK } from '../../lib/format';

type Segment = 'workouts' | 'programmes' | 'meals';

export default function Explore() {
  const [segment, setSegment] = useState<Segment>('workouts');
  return (
    <Screen safeTop tabBarSpace>
      <TopBar wordmark={WORDMARK} badge="Explore" />
      <Card style={{ paddingVertical: 22 }}>
        <Text variant="display">Find your{'\n'}next session.</Text>
        <Row style={{ marginTop: 8 }}>
          {(['workouts', 'programmes', 'meals'] as Segment[]).map((s) => (
            <Chip key={s} label={titleCase(s)} selected={segment === s} onPress={() => setSegment(s)} />
          ))}
        </Row>
      </Card>
      {segment === 'workouts' && <Workouts />}
      {segment === 'programmes' && <Programmes />}
      {segment === 'meals' && <Meals />}
    </Screen>
  );
}

/** Outlined row, as in a tappable list of bricks. Rows cascade in. */
function RowCard({
  index,
  title,
  subtitle,
  locked,
  access,
  onPress,
}: {
  index: number;
  title: string;
  subtitle: string;
  locked: boolean;
  access: string;
  onPress?: () => void;
}) {
  return (
    <FadeIn delay={Math.min(index, 10) * 40} distance={10}>
      <PressableScale
        accessibilityRole="button"
        accessibilityLabel={`${title}. ${subtitle}. ${locked ? 'Premium' : access === 'FREE' ? 'Free' : ''}`}
        onPress={onPress}
        scaleTo={0.98}
        style={{
          flexDirection: 'row',
          alignItems: 'center',
          gap: 12,
          borderWidth: 1,
          borderColor: colors.ink,
          borderRadius: 22,
          paddingHorizontal: 18,
          paddingVertical: 14,
          minHeight: 64,
        }}
      >
        <View style={{ flex: 1, gap: 2 }}>
          <Text style={{ fontWeight: '500' }}>{title}</Text>
          <Text variant="caption">{subtitle}</Text>
        </View>
        {locked ? <Badge label="Premium" tone="premium" /> : access === 'FREE' ? <Badge label="Free" /> : null}
        <Text muted>›</Text>
      </PressableScale>
    </FadeIn>
  );
}

function ChipScroller({ children }: { children: React.ReactNode }) {
  return (
    <ScrollView horizontal showsHorizontalScrollIndicator={false} contentContainerStyle={{ gap: 8, paddingHorizontal: 2 }}>
      {children}
    </ScrollView>
  );
}

/** Waits until typing pauses before searching, so each keystroke doesn't hit the API. */
function useDebounced<T>(value: T, ms = 300) {
  const [v, setV] = useState(value);
  useEffect(() => {
    const t = setTimeout(() => setV(value), ms);
    return () => clearTimeout(t);
  }, [value, ms]);
  return v;
}

/** Footer for paginated lists: count, "Show more", empty and error states. */
function ListFooter({ list, noun }: { list: ReturnType<typeof usePaged>; noun: string }) {
  if (list.error && list.items.length === 0) return <Loader error={list.error} onRetry={list.reload} />;
  if (list.loading && list.items.length === 0) return <Loader />;
  if (!list.loading && list.items.length === 0) return <EmptyState title={`No ${noun} match`} body="Try removing a filter." />;
  return (
    <View style={{ gap: 8, alignItems: 'center', marginTop: 4 }}>
      <Text variant="caption">
        Showing {list.items.length.toLocaleString('en-IN')} of {list.total.toLocaleString('en-IN')} {noun}
      </Text>
      {list.hasMore && <Button title="Show more" variant="secondary" compact loading={list.loading} onPress={list.more} />}
      {list.error && <Text variant="caption">{list.error}</Text>}
    </View>
  );
}

function Workouts() {
  const [q, setQ] = useState('');
  const [category, setCategory] = useState<string | null>(null);
  const [maxDuration, setMaxDuration] = useState<number | null>(null);
  const search = useDebounced(q.trim());
  const params = new URLSearchParams();
  if (search) params.set('q', search);
  if (category) params.set('category', category);
  if (maxDuration) params.set('maxDuration', String(maxDuration));
  const list = usePaged<any>(`/catalog/workouts?${params}`);

  return (
    <View style={{ gap: 12 }}>
      <Input label="Search" value={q} onChangeText={setQ} placeholder="HIIT, dumbbell, core…" returnKeyType="search" />
      <ChipScroller>
        {[10, 20, 30, 45].map((m) => (
          <Chip key={m} label={`≤ ${m} min`} selected={maxDuration === m} onPress={() => setMaxDuration(maxDuration === m ? null : m)} />
        ))}
        {WORKOUT_CATEGORIES.map((c) => (
          <Chip key={c} label={titleCase(c)} selected={category === c} onPress={() => setCategory(category === c ? null : c)} />
        ))}
      </ChipScroller>
      <View style={{ gap: 6 }}>
        {list.items.map((w, i) => (
          <RowCard
            key={w.id}
            index={i % 30}
            title={w.title}
            subtitle={`${w.durationMin} min · ${titleCase(w.difficulty)} · ${titleCase(w.category)}`}
            locked={w.locked}
            access={w.access}
            onPress={() => router.push(`/workout/${w.slug}`)}
          />
        ))}
      </View>
      <ListFooter list={list} noun="workouts" />
    </View>
  );
}

function Programmes() {
  const list = usePaged<any>('/catalog/programmes');
  return (
    <View style={{ gap: 6 }}>
      {list.items.map((p, i) => (
        <RowCard
          key={p.id}
          index={i % 30}
          title={p.title}
          subtitle={`${p.weeks} weeks · ${titleCase(p.difficulty)}`}
          locked={p.locked}
          access={p.access}
          onPress={p.locked ? () => router.push('/plans') : undefined}
        />
      ))}
      <ListFooter list={list} noun="programmes" />
    </View>
  );
}

function Meals() {
  const [q, setQ] = useState('');
  const [mealType, setMealType] = useState<string | null>(null);
  const [dietary, setDietary] = useState<string | null>(null);
  const search = useDebounced(q.trim());
  const params = new URLSearchParams();
  if (search) params.set('q', search);
  if (mealType) params.set('mealType', mealType);
  if (dietary) params.set('dietary', dietary);
  const list = usePaged<any>(`/catalog/meals?${params}`);
  return (
    <View style={{ gap: 12 }}>
      <Input label="Search" value={q} onChangeText={setQ} placeholder="Dal, oats, chicken…" returnKeyType="search" />
      <ChipScroller>
        {['breakfast', 'lunch', 'dinner', 'snack'].map((m) => (
          <Chip key={m} label={titleCase(m)} selected={mealType === m} onPress={() => setMealType(mealType === m ? null : m)} />
        ))}
        {['vegetarian', 'vegan', 'eggetarian'].map((d) => (
          <Chip key={d} label={titleCase(d)} selected={dietary === d} onPress={() => setDietary(dietary === d ? null : d)} />
        ))}
      </ChipScroller>
      <View style={{ gap: 6 }}>
        {list.items.map((m, i) => (
          <RowCard
            key={m.id}
            index={i % 30}
            title={m.title}
            subtitle={`${m.calories} kcal${m.isEstimate ? ' (est.)' : ''} · P ${m.proteinG}g · C ${m.carbsG}g · F ${m.fatG}g`}
            locked={m.locked}
            access={m.access}
            onPress={m.locked ? () => router.push('/plans') : undefined}
          />
        ))}
      </View>
      <ListFooter list={list} noun="meals" />
      {list.items.length > 0 && <Text variant="caption">Nutrition is calculated from USDA reference values and varies with preparation.</Text>}
    </View>
  );
}
