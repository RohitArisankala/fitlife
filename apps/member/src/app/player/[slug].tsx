import { router, useLocalSearchParams } from 'expo-router';
import { useEffect, useRef, useState } from 'react';
import { Animated, Text as RNText, View } from 'react-native';
import { useSafeAreaInsets } from 'react-native-safe-area-context';
import {
  api, Banner, Button, Card, Chip, EASE, FadeIn, Loader, NATIVE, numberStyle, Row, Screen, SegmentBar, Stat, Text, TopBar, colors, uid, useApi,
} from '@gym/ui';
import { WORDMARK } from '../../lib/format';

type Phase = 'work' | 'rest' | 'done';

const fmt = (s: number) => {
  const v = Math.max(s, 0);
  return `${Math.floor(v / 60)}:${String(v % 60).padStart(2, '0')}`;
};

/**
 * Workout player (PRD §03): start/pause/resume, skip, rest timer, effort logging.
 * Video playback plugs in where the exercise block is once the media pipeline exists.
 */
export default function Player() {
  const { slug } = useLocalSearchParams<{ slug: string }>();
  const insets = useSafeAreaInsets();
  const { data, error, reload } = useApi<{ workout: any }>(`/catalog/workouts/${slug}`);
  const [index, setIndex] = useState(0);
  const [phase, setPhase] = useState<Phase>('work');
  const [seconds, setSeconds] = useState(0);
  const [elapsed, setElapsed] = useState(0);
  const [paused, setPaused] = useState(false);
  const [effort, setEffort] = useState<number | null>(null);
  const [saving, setSaving] = useState(false);
  const [saveError, setSaveError] = useState<string | null>(null);
  /** What the member actually did per exercise: reps, added weight, a swap, or a skip. */
  const [log, setLog] = useState<Record<number, { reps?: number; weightKg?: number; swappedTo?: string; skipped?: boolean }>>({});
  const clientId = useRef(uid());

  const exercises: any[] = data?.workout.exercises ?? [];
  const current = exercises[index];
  const entry = log[index] ?? {};
  const setEntry = (patch: (typeof log)[number]) => setLog((l) => ({ ...l, [index]: { ...l[index], ...patch } }));
  const shownName = entry.swappedTo ?? current?.name;
  const timed = phase === 'rest' || !!current?.durationSec;

  // One ticker drives both the total clock and any countdown.
  useEffect(() => {
    if (!current || paused || phase === 'done') return;
    const t = setInterval(() => {
      setElapsed((e) => e + 1);
      if (timed) setSeconds((s) => s - 1);
    }, 1000);
    return () => clearInterval(t);
  }, [current, paused, phase, timed]);

  useEffect(() => {
    if (current && phase === 'work') setSeconds(current.durationSec ?? 0);
  }, [index, current, phase]);

  useEffect(() => {
    if (seconds > 0 || phase === 'done' || !current) return;
    if (phase === 'work' && current.durationSec) next();
    else if (phase === 'rest') advance();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [seconds]);

  // Cross-fade and lift the exercise block whenever the step changes.
  const swap = useRef(new Animated.Value(1)).current;
  useEffect(() => {
    swap.setValue(0);
    Animated.timing(swap, { toValue: 1, duration: 420, easing: EASE, useNativeDriver: NATIVE }).start();
  }, [index, phase, swap]);

  // Soft pulse behind the countdown while the clock is running.
  const pulse = useRef(new Animated.Value(0)).current;
  useEffect(() => {
    if (paused || phase === 'done') return;
    const loop = Animated.loop(
      Animated.sequence([
        Animated.timing(pulse, { toValue: 1, duration: 900, easing: EASE, useNativeDriver: NATIVE }),
        Animated.timing(pulse, { toValue: 0, duration: 900, easing: EASE, useNativeDriver: NATIVE }),
      ]),
    );
    loop.start();
    return () => loop.stop();
  }, [paused, phase, pulse]);

  function advance() {
    if (index + 1 >= exercises.length) setPhase('done');
    else {
      setIndex(index + 1);
      setPhase('work');
    }
  }
  function next() {
    if (current?.restSec && index + 1 < exercises.length) {
      setPhase('rest');
      setSeconds(current.restSec);
    } else advance();
  }
  function restart() {
    setIndex(0);
    setPhase('work');
    setSeconds(exercises[0]?.durationSec ?? 0);
    setElapsed(0);
    setPaused(false);
  }

  async function finish() {
    setSaving(true);
    setSaveError(null);
    try {
      await api('/me/workout-logs', {
        body: {
          clientId: clientId.current,
          workoutId: data!.workout.id,
          completedAt: new Date().toISOString(),
          durationSec: elapsed,
          ...(effort ? { perceivedEffort: effort } : {}),
          details: exercises.map((e, i) => ({
            exerciseId: e.id,
            name: e.name,
            sets: e.sets ?? 1,
            ...(e.durationSec ? { durationSec: e.durationSec } : { reps: log[i]?.reps ?? e.reps ?? null }),
            ...(log[i]?.weightKg ? { weightKg: log[i]!.weightKg } : {}),
            ...(log[i]?.swappedTo ? { swappedTo: log[i]!.swappedTo } : {}),
            completed: !log[i]?.skipped && i <= index,
            ...(log[i]?.skipped ? { skipped: true } : {}),
          })),
        },
      });
      router.replace('/(tabs)/progress');
    } catch (e) {
      // The client id makes retrying safe: the server never records the workout twice.
      setSaveError((e as Error).message);
    } finally {
      setSaving(false);
    }
  }

  if (!data) return <Loader error={error} onRetry={reload} />;
  if (data.workout.locked) {
    return (
      <Screen safeTop>
        <TopBar wordmark={WORDMARK} />
        <Card tone="accent">
          <Text variant="heading">This workout is part of Premium.</Text>
          <Button title="See plans" onPress={() => router.replace('/plans')} />
        </Card>
        <Button title="Back" variant="ghost" onPress={() => router.back()} />
      </Screen>
    );
  }

  if (phase === 'done') {
    return (
      <Screen safeTop>
        <TopBar wordmark={WORDMARK} badge="Complete" />
        <Card style={{ flexDirection: 'row' }}>
          <View style={{ flex: 1 }}>
            <Stat label="Time" caption="Total session">
              <RNText style={numberStyle}>{fmt(elapsed)}</RNText>
            </Stat>
          </View>
          <View style={{ flex: 1 }}>
            <Stat label="Exercises" caption="Completed">
              <RNText style={numberStyle}>{Math.min(index + 1, exercises.length)}/{exercises.length}</RNText>
            </Stat>
          </View>
        </Card>
        <View style={{ alignItems: 'center', paddingVertical: 28, gap: 6 }}>
          <Text variant="title">Nice work!</Text>
          <Text muted style={{ textAlign: 'center' }}>{data.workout.title} is done. How hard did that feel?</Text>
        </View>
        <Card tone="light">
          <Text variant="label">Effort · 1 very easy, 10 maximum</Text>
          <Row>
            {Array.from({ length: 10 }, (_, i) => i + 1).map((n) => (
              <Chip key={n} label={String(n)} selected={effort === n} onPress={() => setEffort(n)} />
            ))}
          </Row>
        </Card>
        {saveError && <Banner tone="error" text={`${saveError} Your workout is kept on this screen; tap save to retry.`} />}
        <Button title="Save workout" onPress={finish} loading={saving} />
        <Button title="Discard" variant="ghost" onPress={() => router.back()} />
      </Screen>
    );
  }

  const stepProgress = (index + (phase === 'rest' ? 1 : 0)) / exercises.length;

  return (
    <View style={{ flex: 1, backgroundColor: colors.canvas, paddingTop: insets.top + 12, paddingBottom: insets.bottom + 16, paddingHorizontal: 12, gap: 12 }}>
      <FadeIn>
        <TopBar wordmark={WORDMARK} badge={`${index + 1} of ${exercises.length}`} />
      </FadeIn>
      <FadeIn delay={60}>
        <Card>
          <View style={{ flexDirection: 'row' }}>
            <View style={{ flex: 1 }}>
              <Stat label="Sets">
                <RNText style={numberStyle}>{current.sets ?? 1}</RNText>
              </Stat>
            </View>
            <View style={{ flex: 1 }}>
              <Stat label={current.durationSec ? 'Hold' : 'Reps'}>
                <RNText style={numberStyle}>{current.durationSec ? `${current.durationSec}s` : entry.reps ?? current.reps ?? '—'}</RNText>
              </Stat>
            </View>
            <View style={{ flex: 1 }}>
              <Stat label="Rest">
                <RNText style={numberStyle}>{current.restSec ? `${current.restSec}s` : '—'}</RNText>
              </Stat>
            </View>
          </View>
          <View style={{ flexDirection: 'row', marginTop: 6 }}>
            <SegmentBar progress={stepProgress} segments={Math.max(exercises.length * 2, 8)} height={10} />
          </View>
        </Card>
      </FadeIn>

      <Animated.View
        style={{
          flex: 1,
          alignItems: 'center',
          justifyContent: 'center',
          paddingHorizontal: 16,
          gap: 10,
          opacity: swap,
          transform: [{ translateY: swap.interpolate({ inputRange: [0, 1], outputRange: [18, 0] }) }],
        }}
      >
        <Text variant="label">{phase === 'rest' ? 'Rest' : 'Now'}</Text>
        <Text variant="display" style={{ textAlign: 'center' }}>
          {phase === 'rest' ? `Up next: ${log[index + 1]?.swappedTo ?? exercises[index + 1]?.name}` : shownName}
        </Text>
        {phase === 'work' && !entry.swappedTo && <Text muted style={{ textAlign: 'center' }} numberOfLines={4}>{current.instructions}</Text>}
        {phase === 'work' && entry.swappedTo && <Text muted style={{ textAlign: 'center' }}>Swapped from {current.name}. Move slowly and stop if anything hurts.</Text>}
        {phase === 'work' && current.alternatives?.length > 0 && (
          <Row style={{ justifyContent: 'center' }}>
            {entry.swappedTo ? (
              <Chip label={`Back to ${current.name}`} onPress={() => setEntry({ swappedTo: undefined })} />
            ) : (
              current.alternatives.slice(0, 2).map((alt: string) => <Chip key={alt} label={`Swap: ${alt}`} onPress={() => setEntry({ swappedTo: alt })} />)
            )}
          </Row>
        )}
        {phase === 'work' && !current.durationSec && (
          <Row style={{ justifyContent: 'center', gap: 18, marginTop: 4 }}>
            <Adjust label="Reps done" value={entry.reps ?? Number(current.reps) ?? 0} step={1} min={0} max={200} onChange={(reps) => setEntry({ reps })} />
            <Adjust label="Added kg" value={entry.weightKg ?? 0} step={2.5} min={0} max={300} onChange={(weightKg) => setEntry({ weightKg })} />
          </Row>
        )}
        <View style={{ width: 88, height: 88, alignItems: 'center', justifyContent: 'center', marginTop: 8 }}>
          <Animated.View
            style={{
              position: 'absolute',
              width: 88,
              height: 88,
              borderRadius: 44,
              borderWidth: 1,
              borderColor: colors.ink,
              opacity: pulse.interpolate({ inputRange: [0, 1], outputRange: [0.5, 0] }),
              transform: [{ scale: pulse.interpolate({ inputRange: [0, 1], outputRange: [0.75, 1.15] }) }],
            }}
          />
          <View style={{ width: 56, height: 56, borderRadius: 28, backgroundColor: colors.brick, alignItems: 'center', justifyContent: 'center' }}>
            <RNText style={{ color: colors.onBrick, fontSize: 12, fontWeight: '700' }}>{paused ? 'II' : phase === 'rest' ? 'REST' : 'GO'}</RNText>
          </View>
        </View>
      </Animated.View>

      {/* Oversized, low-contrast clock: countdown when timed, otherwise the session clock. */}
      <RNText
        accessibilityLiveRegion="polite"
        accessibilityLabel={timed ? `${seconds} seconds left` : `Session time ${fmt(elapsed)}`}
        style={{ fontSize: 84, lineHeight: 88, fontWeight: '300', letterSpacing: -2, textAlign: 'center', color: timed ? colors.ink : colors.line, fontVariant: ['tabular-nums'] }}
      >
        {fmt(timed ? seconds : elapsed)}
      </RNText>

      <Row style={{ flexWrap: 'nowrap', gap: 6 }}>
        <Button title={phase === 'rest' ? 'Skip rest' : 'Done'} onPress={phase === 'rest' ? advance : next} style={{ flex: 1 }} />
        <Button title={paused ? 'Resume' : 'Pause'} variant="secondary" onPress={() => setPaused(!paused)} style={{ flex: 1 }} />
      </Row>
      <Row style={{ flexWrap: 'nowrap', gap: 6 }}>
        <Button title="Restart" variant="ghost" compact onPress={restart} style={{ flex: 1 }} />
        {phase === 'work' && (
          <Button title="Skip" variant="ghost" compact onPress={() => { setEntry({ skipped: true }); advance(); }} style={{ flex: 1 }} />
        )}
        <Button title="End workout" variant="ghost" compact onPress={() => setPhase('done')} style={{ flex: 1 }} />
      </Row>
    </View>
  );
}

/** Small − value + control for logging reps and added weight without leaving the player. */
function Adjust({ label, value, step, min, max, onChange }: { label: string; value: number; step: number; min: number; max: number; onChange: (n: number) => void }) {
  const v = Number.isFinite(value) ? value : 0;
  return (
    <View style={{ alignItems: 'center', gap: 4 }}>
      <Text variant="caption">{label}</Text>
      <Row style={{ flexWrap: 'nowrap', gap: 6 }}>
        <Button title="−" variant="secondary" compact accessibilityLabel={`Less ${label}`} disabled={v <= min} onPress={() => onChange(Math.max(min, +(v - step).toFixed(1)))} style={{ paddingHorizontal: 14 }} />
        <Text style={{ fontSize: 22, minWidth: 44, textAlign: 'center', fontVariant: ['tabular-nums'] }}>{+v.toFixed(1)}</Text>
        <Button title="+" variant="secondary" compact accessibilityLabel={`More ${label}`} disabled={v >= max} onPress={() => onChange(Math.min(max, +(v + step).toFixed(1)))} style={{ paddingHorizontal: 14 }} />
      </Row>
    </View>
  );
}
