import { router, Stack, useFocusEffect } from 'expo-router';
import { useCallback, useRef, useState } from 'react';
import { Alert, Platform, Text as RNText, View } from 'react-native';
import { api, ApiError, Badge, Banner, Button, Card, Chip, CountUp, Input, Joined, Loader, numberStyle, PressableScale, Row, Screen, Text, colors, uid, useApi } from '@gym/ui';
import { LineChart } from '../components/LineChart';
import { shortDate } from '../lib/format';

type Kind = 'weight' | 'height' | 'waist' | 'chest' | 'hips' | 'arms' | 'body_fat';
const KIND_LABEL: Record<Kind, string> = { weight: 'Weight', height: 'Height', waist: 'Waist', chest: 'Chest', hips: 'Hips', arms: 'Arms', body_fat: 'Body fat' };
const METHOD_LABEL: Record<string, string> = { scale: 'Scale', smart_scale: 'Smart scale', tape: 'Tape', caliper: 'Caliper', estimate: 'Estimate', other: 'Other' };
const DEFAULT_METHOD: Record<Kind, string> = { weight: 'scale', height: 'tape', waist: 'tape', chest: 'tape', hips: 'tape', arms: 'tape', body_fat: 'estimate' };

interface Measurement {
  id: string;
  kind: Kind;
  value: number;
  unit: string;
  valueMetric: number;
  method: string | null;
  note: string | null;
  measuredAt: string;
}
interface Data {
  entries: Measurement[];
  latest: Record<Kind, Measurement | null>;
  bmi: { value: number; band: string | null; label: string; context: string[] } | null;
  days: number;
  historyLimited: boolean;
  kinds: Array<{ kind: Kind; units: string[] }>;
  methods: string[];
}

/** Metric value shown in the unit the member uses for that measurement. */
const fromMetric = (v: number, unit: string) => (unit === 'lb' ? v / 0.45359237 : unit === 'in' ? v / 2.54 : v);
const nice = (n: number) => String(+n.toFixed(1));

/** Body measurements and BMI with context (PRD §04). Health data: recorded only with consent. */
export default function Body() {
  const { data, error, reload } = useApi<Data>('/me/measurements?days=365');
  const [kind, setKind] = useState<Kind>('weight');
  const [showBmiInfo, setShowBmiInfo] = useState(false);
  useFocusEffect(useCallback(() => void reload(), [reload]));
  if (!data) return <Loader error={error} onRetry={reload} />;

  const latest = data.latest[kind];
  const unitFor = (k: Kind) => data.latest[k]?.unit ?? data.kinds.find((x) => x.kind === k)?.units[0] ?? 'cm';
  const unit = unitFor(kind);
  const series = data.entries.filter((e) => e.kind === kind).map((e) => ({ at: e.measuredAt, value: fromMetric(e.valueMetric, unit), id: e.id, method: e.method, note: e.note }));
  const first = series[0];
  const last = series[series.length - 1];

  return (
    <Screen>
      <Stack.Screen options={{ title: 'Body & measurements' }} />
      <Joined>
        <Card>
          <Row style={{ justifyContent: 'space-between' }}>
            <Text variant="label">BMI</Text>
            {data.bmi && <Badge label={data.bmi.label} tone={data.bmi.band === 'healthy' ? 'success' : 'accent'} />}
          </Row>
          {data.bmi ? (
            <>
              <CountUp value={data.bmi.value} format={(v) => v.toFixed(1)} style={[numberStyle, { fontSize: 44, lineHeight: 48 }]} />
              <PressableScale accessibilityRole="button" onPress={() => setShowBmiInfo(!showBmiInfo)}>
                <Text variant="caption" style={{ textDecorationLine: 'underline' }}>{showBmiInfo ? 'Hide' : 'What BMI does and does not tell you'}</Text>
              </PressableScale>
              {showBmiInfo && data.bmi.context.map((c) => <Text key={c} variant="caption">• {c}</Text>)}
            </>
          ) : (
            <Text variant="caption">Add your weight and height to see your BMI, with context.</Text>
          )}
        </Card>
        <Card>
          <View style={{ flexDirection: 'row', flexWrap: 'wrap', rowGap: 14 }}>
            {(Object.keys(KIND_LABEL) as Kind[]).map((k) => {
              const m = data.latest[k];
              return (
                <View key={k} style={{ width: '33.33%' }}>
                  <PressableScale accessibilityRole="button" accessibilityLabel={`${KIND_LABEL[k]} ${m ? `${nice(m.value)} ${m.unit}` : 'not set'}`} onPress={() => setKind(k)} scaleTo={0.95} style={{ gap: 2, opacity: kind === k ? 1 : 0.7 }}>
                    <Text variant="caption">{KIND_LABEL[k]}</Text>
                    <RNText style={[numberStyle, { fontSize: 22, lineHeight: 26 }]}>{m ? nice(m.value) : '—'}</RNText>
                    <Text variant="caption">{m ? m.unit : 'not set'}</Text>
                  </PressableScale>
                </View>
              );
            })}
          </View>
        </Card>
      </Joined>

      <Row>
        {(Object.keys(KIND_LABEL) as Kind[]).map((k) => (
          <Chip key={k} label={KIND_LABEL[k]} selected={kind === k} onPress={() => setKind(k)} />
        ))}
      </Row>

      <Card tone="light">
        <Row style={{ justifyContent: 'space-between' }}>
          <Text variant="heading">{KIND_LABEL[kind]}</Text>
          {first && last && series.length > 1 && (
            <Text variant="caption">
              {last.value - first.value === 0 ? 'No change' : `${last.value > first.value ? '+' : '−'}${nice(Math.abs(last.value - first.value))} ${unit}`} since {shortDate(first.at)}
            </Text>
          )}
        </Row>
        {series.length >= 2 ? (
          <LineChart points={series} unit={unit} />
        ) : (
          <Text variant="caption">{series.length === 1 ? 'Add another entry to see a trend.' : `No ${KIND_LABEL[kind].toLowerCase()} entries yet.`}</Text>
        )}
        {kind === 'weight' && series.length >= 2 && (
          <Text variant="caption">Day-to-day weight moves with water, salt and sleep. Weekly trends say more than single days.</Text>
        )}
      </Card>

      {data.historyLimited && <Banner text="Free shows your last 30 days. Premium keeps your full history and trends." />}

      <AddMeasurement kind={kind} unit={unit} units={data.kinds.find((x) => x.kind === kind)?.units ?? [unit]} methods={data.methods} onSaved={reload} key={kind} />

      {series.length > 0 && (
        <Card tone="light">
          <Text variant="label">History</Text>
          {[...series].reverse().slice(0, 20).map((e, i, arr) => (
            <HistoryRow key={e.id} id={e.id} last={i === arr.length - 1} title={`${nice(e.value)} ${unit}`} subtitle={`${shortDate(e.at)}${e.method ? ` · ${METHOD_LABEL[e.method] ?? e.method}` : ''}${e.note ? ` · ${e.note}` : ''}`} onRemoved={reload} />
          ))}
        </Card>
      )}

      <Text variant="caption" style={{ textAlign: 'center' }}>Measurements are private. Progress photos and sharing with a trainer each need their own permission.</Text>
      {latest == null && kind === 'body_fat' && <Text variant="caption" style={{ textAlign: 'center' }}>Body-fat numbers from scales and calculators are rough estimates.</Text>}
    </Screen>
  );
}

function HistoryRow({ id, title, subtitle, last, onRemoved }: { id: string; title: string; subtitle: string; last: boolean; onRemoved: () => void }) {
  async function remove() {
    const run = async () => {
      await api(`/me/measurements/${id}`, { method: 'DELETE' }).catch(() => undefined);
      onRemoved();
    };
    if (Platform.OS === 'web') return void (globalThis.confirm?.(`Delete ${title}?`) && run());
    Alert.alert('Delete entry?', title, [{ text: 'Cancel', style: 'cancel' }, { text: 'Delete', style: 'destructive', onPress: () => void run() }]);
  }
  return (
    <View style={{ flexDirection: 'row', alignItems: 'center', paddingVertical: 10, borderBottomWidth: last ? 0 : 1, borderBottomColor: colors.line }}>
      <View style={{ flex: 1, gap: 2 }}>
        <Text style={{ fontWeight: '500' }}>{title}</Text>
        <Text variant="caption">{subtitle}</Text>
      </View>
      <PressableScale accessibilityRole="button" accessibilityLabel={`Delete ${title}`} onPress={remove} scaleTo={0.85} style={{ padding: 8 }}>
        <Text muted>✕</Text>
      </PressableScale>
    </View>
  );
}

function AddMeasurement({ kind, unit: initialUnit, units, methods, onSaved }: { kind: Kind; unit: string; units: string[]; methods: string[]; onSaved: () => void }) {
  const [value, setValue] = useState('');
  const [unit, setUnit] = useState(initialUnit);
  const [method, setMethod] = useState(DEFAULT_METHOD[kind]);
  const [when, setWhen] = useState<'today' | 'yesterday'>('today');
  const [note, setNote] = useState('');
  const [busy, setBusy] = useState(false);
  const [msg, setMsg] = useState<{ tone: 'error' | 'success'; text: string } | null>(null);
  const [needsConsent, setNeedsConsent] = useState(false);
  const clientId = useRef(uid());
  const n = Number(value.replace(',', '.'));

  async function save() {
    setBusy(true);
    setMsg(null);
    try {
      const measuredAt = new Date(Date.now() - (when === 'yesterday' ? 86400000 : 0)).toISOString();
      await api('/me/measurements', { body: { clientId: clientId.current, kind, value: n, unit, method, measuredAt, ...(note.trim() ? { note: note.trim() } : {}) } });
      clientId.current = uid();
      setValue('');
      setNote('');
      setMsg({ tone: 'success', text: 'Saved.' });
      onSaved();
    } catch (e) {
      if (e instanceof ApiError && e.code === 'CONSENT_REQUIRED') setNeedsConsent(true);
      else setMsg({ tone: 'error', text: (e as Error).message });
    } finally {
      setBusy(false);
    }
  }

  async function allow() {
    setBusy(true);
    try {
      await api('/me/consents', { body: { purpose: 'HEALTH_DATA', granted: true } });
      setNeedsConsent(false);
      setBusy(false);
      await save();
    } catch (e) {
      setMsg({ tone: 'error', text: (e as Error).message });
      setBusy(false);
    }
  }

  if (needsConsent)
    return (
      <Card tone="accent">
        <Text variant="heading">Allow health data?</Text>
        <Text>Body measurements are health data. We store them privately for your progress charts, BMI and targets. You can turn this off or delete them any time in Privacy & data.</Text>
        <Button title="Allow and save" loading={busy} onPress={allow} />
        <Button title="Not now" variant="ghost" compact onPress={() => setNeedsConsent(false)} />
        <PressableScale accessibilityRole="link" onPress={() => router.push('/privacy')}>
          <Text variant="caption" style={{ textDecorationLine: 'underline', textAlign: 'center' }}>Privacy & data</Text>
        </PressableScale>
      </Card>
    );

  return (
    <Card tone="light">
      <Text variant="label">Add {KIND_LABEL[kind].toLowerCase()}</Text>
      <Row style={{ flexWrap: 'nowrap', alignItems: 'flex-end' }}>
        <View style={{ flex: 1 }}>
          <Input label={`Value (${unit})`} keyboardType="decimal-pad" value={value} onChangeText={setValue} placeholder={kind === 'weight' ? (unit === 'kg' ? 'e.g. 68.5' : 'e.g. 151') : kind === 'body_fat' ? 'e.g. 22' : 'e.g. 82'} />
        </View>
        {units.length > 1 && (
          <Row style={{ paddingBottom: 6 }}>
            {units.map((u) => <Chip key={u} label={u} selected={unit === u} onPress={() => setUnit(u)} />)}
          </Row>
        )}
      </Row>
      <Text variant="label">Method</Text>
      <Row>
        {methods.map((m) => <Chip key={m} label={METHOD_LABEL[m] ?? m} selected={method === m} onPress={() => setMethod(m)} />)}
      </Row>
      <Row>
        <Chip label="Today" selected={when === 'today'} onPress={() => setWhen('today')} />
        <Chip label="Yesterday" selected={when === 'yesterday'} onPress={() => setWhen('yesterday')} />
      </Row>
      <Input label="Note (optional)" value={note} onChangeText={setNote} maxLength={200} placeholder="e.g. morning, before breakfast" />
      {msg && <Banner tone={msg.tone} text={msg.text} />}
      <Button title="Save" loading={busy} disabled={!(n > 0)} onPress={save} />
    </Card>
  );
}
