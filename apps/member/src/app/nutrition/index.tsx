import { router, Stack, useFocusEffect, useLocalSearchParams } from 'expo-router';
import { useCallback, useState } from 'react';
import { Alert, Platform, Text as RNText, View } from 'react-native';
import { api, ApiError, Banner, Button, Card, Input, Joined, Loader, numberStyle, PressableScale, Row, Screen, Text, colors, useApi } from '@gym/ui';
import { MacroBar } from '../../components/MacroBar';
import { Ring } from '../../components/Ring';
import { DaySwitcher } from '../../components/DaySwitcher';
import { addDays, localDay } from '../../lib/day';
import { fmt, MEAL_LABEL, MEAL_ORDER, type Diary, type DiaryEntry, type MealType } from '../../lib/tracking';

/** Food diary (PRD §04): calories and macros per meal against daily targets. */
export default function NutritionDiary() {
  const params = useLocalSearchParams<{ day?: string }>();
  const [day, setDay] = useState(params.day ?? localDay());
  const { data, error, reload, setData } = useApi<Diary>(`/me/diary?day=${day}`);
  const [msg, setMsg] = useState<{ tone: 'error' | 'info' | 'success'; text: string } | null>(null);
  const [saving, setSaving] = useState<{ mealType: MealType; name: string; busy?: boolean } | null>(null);
  useFocusEffect(useCallback(() => void reload(), [reload]));
  const isToday = day === localDay();

  async function saveMeal() {
    if (!saving) return;
    setSaving({ ...saving, busy: true });
    try {
      await api('/me/saved-meals', { body: { name: saving.name.trim(), fromDay: day, mealType: saving.mealType } });
      setMsg({ tone: 'success', text: `Saved “${saving.name.trim()}”. Find it under My meals when you add food.` });
      setSaving(null);
    } catch (err) {
      setMsg({ tone: 'error', text: (err as Error).message });
      setSaving({ ...saving, busy: false });
    }
  }

  async function remove(e: DiaryEntry) {
    const run = async () => {
      try {
        setData(await api<Diary>(`/me/diary/${e.id}`, { method: 'DELETE' }));
      } catch (err) {
        setMsg({ tone: 'error', text: (err as Error).message });
      }
    };
    if (Platform.OS === 'web') return void (globalThis.confirm?.(`Remove ${e.name}?`) && run());
    Alert.alert('Remove entry?', e.name, [{ text: 'Cancel', style: 'cancel' }, { text: 'Remove', style: 'destructive', onPress: () => void run() }]);
  }

  async function copyYesterday(mealType: MealType) {
    setMsg(null);
    try {
      setData(await api<Diary>('/me/diary/copy', { body: { fromDay: addDays(day, -1), toDay: day, mealType } }));
    } catch (err) {
      setMsg({ tone: 'info', text: (err as ApiError).message });
    }
  }

  if (!data) {
    if ((error ?? '').includes('Premium'))
      return (
        <Screen>
          <Stack.Screen options={{ title: 'Food diary' }} />
          <DaySwitcher day={day} setDay={setDay} />
          <Card tone="accent">
            <Text variant="heading">Full history is part of Premium</Text>
            <Text>Free shows your last 7 days.</Text>
            <Button title="See plans" onPress={() => router.push('/plans')} />
          </Card>
        </Screen>
      );
    return <Loader error={error} onRetry={reload} />;
  }

  const { totals, targets } = data;
  const left = targets.calories - totals.calories;

  return (
    <Screen>
      <Stack.Screen options={{ title: 'Food diary' }} />
      <DaySwitcher day={day} setDay={setDay} />

      <Joined>
        <Card style={{ alignItems: 'center', paddingVertical: 22 }}>
          <Ring progress={totals.calories / Math.max(targets.calories, 1)} size={170}>
            <RNText style={[numberStyle, { fontSize: 34 }]}>{fmt(Math.abs(left))}</RNText>
            <Text variant="caption">{left >= 0 ? 'kcal left' : 'kcal over'}</Text>
          </Ring>
          <Row style={{ justifyContent: 'center', gap: 28, marginTop: 6 }}>
            <Mini label="Eaten" value={fmt(totals.calories)} />
            <Mini label="Target" value={fmt(targets.calories)} />
            <Mini label="Fibre" value={`${Math.round(totals.fiberG)} g`} />
          </Row>
        </Card>
        <Card style={{ gap: 12 }}>
          <Row style={{ flexWrap: 'nowrap', gap: 12 }}>
            <MacroBar label="Protein" value={totals.proteinG} target={targets.proteinG} />
            <MacroBar label="Carbs" value={totals.carbsG} target={targets.carbsG} color="#F2C879" />
            <MacroBar label="Fat" value={totals.fatG} target={targets.fatG} color="#F29C9C" />
          </Row>
          <PressableScale accessibilityRole="button" onPress={() => router.push('/targets')}>
            <Text variant="caption" style={{ textDecorationLine: 'underline' }}>{targets.isCustom ? 'Edit my targets' : 'These are starting targets. Set your own →'}</Text>
          </PressableScale>
        </Card>
      </Joined>

      {data.activity && (data.activity.workoutKcal > 0 || data.activity.stepsKcal > 0) && (
        <Card tone="accent" style={{ gap: 4 }}>
          <Row style={{ justifyContent: 'space-between' }}>
            <Text variant="label">Activity · estimate</Text>
            <Text style={{ fontWeight: '600' }}>≈ {fmt(data.activity.workoutKcal + data.activity.stepsKcal)} kcal</Text>
          </Row>
          <Text variant="caption">
            Workouts ≈ {fmt(data.activity.workoutKcal)} · Steps ≈ {fmt(data.activity.stepsKcal)}. {data.activity.note}
          </Text>
        </Card>
      )}

      {msg && <Banner tone={msg.tone} text={msg.text} />}

      {MEAL_ORDER.map((t) => {
        const meal = data.meals[t];
        return (
          <Card key={t} tone="light">
            <Row style={{ justifyContent: 'space-between' }}>
              <Text variant="heading">{MEAL_LABEL[t]}</Text>
              <Text variant="caption">{fmt(meal.totals.calories)} kcal</Text>
            </Row>
            {meal.entries.map((e) => (
              <View key={e.id} style={{ flexDirection: 'row', alignItems: 'center', gap: 6, borderTopWidth: 1, borderTopColor: colors.line }}>
                <PressableScale
                  accessibilityRole="button"
                  accessibilityHint="Tap to change the amount, long-press to remove"
                  onPress={() => router.push({ pathname: '/nutrition/add', params: { day, mealType: t, editId: e.id, editName: e.name, editQty: String(e.quantity), editUnit: e.unit, ...(e.portionLabel && e.portionCount ? { editPortionLabel: e.portionLabel, editPortionCount: String(e.portionCount) } : {}) } })}
                  onLongPress={() => remove(e)}
                  scaleTo={0.985}
                  style={{ flex: 1, flexDirection: 'row', alignItems: 'center', gap: 10, paddingVertical: 8 }}
                >
                  <View style={{ flex: 1, gap: 2 }}>
                    <Text numberOfLines={1} style={{ fontWeight: '500' }}>{e.name}</Text>
                    <Text variant="caption">
                      {e.unit === 'entry' ? 'Custom' : e.portionLabel && e.portionCount ? `${+e.portionCount.toFixed(2)} × ${e.portionLabel} (${Math.round(e.quantity)} g)` : `${+e.quantity.toFixed(1)} ${e.unit === 'serving' ? (e.quantity === 1 ? 'serving' : 'servings') : 'g'}`} · P {Math.round(e.proteinG)} · C {Math.round(e.carbsG)} · F {Math.round(e.fatG)}
                      {e.edited && e.corrections?.length ? ` · edited (was ${fmt(e.corrections[0].calories)} kcal)` : ''}
                    </Text>
                  </View>
                  <Text style={{ fontWeight: '600' }}>{fmt(e.calories)}</Text>
                </PressableScale>
                <PressableScale accessibilityRole="button" accessibilityLabel={`Remove ${e.name}`} onPress={() => remove(e)} scaleTo={0.85} style={{ padding: 8 }}>
                  <Text muted>✕</Text>
                </PressableScale>
              </View>
            ))}
            <Row style={{ marginTop: 4 }}>
              <Button title="+ Add food" compact onPress={() => router.push({ pathname: '/nutrition/add', params: { day, mealType: t } })} style={{ flex: 1 }} />
              {meal.entries.length === 0 && (
                <Button title="Copy yesterday" variant="secondary" compact onPress={() => copyYesterday(t)} style={{ flex: 1 }} />
              )}
              {meal.entries.some((e) => e.kind === 'food') && saving?.mealType !== t && (
                <Button title="Save as my meal" variant="secondary" compact onPress={() => setSaving({ mealType: t, name: `My ${MEAL_LABEL[t].toLowerCase()}` })} style={{ flex: 1 }} />
              )}
            </Row>
            {saving?.mealType === t && (
              <View style={{ gap: 8 }}>
                <Input label="Name this meal" value={saving.name} onChangeText={(name) => setSaving({ ...saving, name })} maxLength={60} autoFocus />
                <Row style={{ flexWrap: 'nowrap' }}>
                  <Button title="Save" compact loading={saving.busy} disabled={!saving.name.trim()} onPress={saveMeal} style={{ flex: 1 }} />
                  <Button title="Cancel" variant="ghost" compact onPress={() => setSaving(null)} style={{ flex: 1 }} />
                </Row>
              </View>
            )}
          </Card>
        );
      })}

      <Text variant="caption" style={{ textAlign: 'center' }}>
        {isToday ? 'Nutrition comes from USDA FoodData Central and is an estimate. ' : ''}Targets are a guide, not medical advice.
      </Text>
    </Screen>
  );
}

function Mini({ label, value }: { label: string; value: string }) {
  return (
    <View style={{ alignItems: 'center' }}>
      <Text style={{ fontWeight: '600' }}>{value}</Text>
      <Text variant="caption">{label}</Text>
    </View>
  );
}

