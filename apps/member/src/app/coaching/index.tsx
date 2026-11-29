import { router, Stack, useFocusEffect } from 'expo-router';
import { useCallback, useEffect, useState } from 'react';
import { Alert, Platform, View } from 'react-native';
import { SESSION_STATUS_LABEL, type SessionStatus } from '@gym/shared';
import { api, Badge, Banner, Button, Card, Chip, EmptyState, Input, Joined, Loader, Row, Screen, SegmentBar, Text, colors, useApi } from '@gym/ui';

interface Session {
  id: string;
  kind: 'PT' | 'GROUP';
  startsAt: string;
  durationMin: number;
  status: SessionStatus;
  usesCredit: boolean;
  lateCancel: boolean;
  summary: string | null;
}
interface PlanItem { type: 'WORKOUT' | 'MEAL' | 'NOTE'; id?: string; slug?: string; title: string; note?: string }
interface Plan { version: number; content: { focus?: string; days: Array<{ weekday: number; items: PlanItem[] }> }; changeNote: string | null; updatedAt: string }
interface CheckIn { energy: number; adherence: number; note: string | null; trainerReply: string | null }
interface Overview {
  rules: { sessionsPerWeek: number; cancelWindowHours: number; bookingNoticeHours: number; roomOpensBeforeMin: number };
  awaitingTrainer: { status: string } | null;
  personal: null | {
    assignmentId: string;
    startsAt: string;
    endsAt: string;
    trainer: { name: string; bio: string | null; languages: string[]; specialities: string[]; yearsExperience: number | null };
    allowance: { perWeek: number; used: number; remaining: number; credits: number };
    nextWeek?: { used: number; remaining: number };
    upcoming: Session[];
    past: Session[];
    plan: Plan | null;
    notes: Array<{ id: string; body: string; createdAt: string }>;
    checkIn: CheckIn | null;
  };
  groups: Array<{
    cohortId: string;
    name: string;
    startsAt: string;
    endsAt: string;
    trainerName: string;
    members: number;
    capacity: number;
    progress: { completedSessions: number; totalSessions: number; attended: number; completion: number; daysLeft: number };
    upcoming: Session[];
    announcements: Array<{ id: string; body: string; author: string; createdAt: string }>;
    plan: Plan | null;
    checkIn: CheckIn | null;
  }>;
}

const DAYS = ['Sun', 'Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat'];
const fmtWhen = (iso: string) => new Date(iso).toLocaleString('en-IN', { weekday: 'short', day: 'numeric', month: 'short', hour: 'numeric', minute: '2-digit' });
const shortDate = (iso: string) => new Date(iso).toLocaleDateString('en-IN', { day: 'numeric', month: 'short' });

/** A clock that ticks every 30 s so Join buttons appear when rooms open. */
function useNow() {
  const [now, setNow] = useState(() => Date.now());
  useEffect(() => {
    const t = setInterval(() => setNow(Date.now()), 30000);
    return () => clearInterval(t);
  }, []);
  return now;
}

/** Human coaching home (PRD §06): trainer, calendar, plan, progress reviews and support. */
export default function Coaching() {
  const { data, error, reload } = useApi<Overview>('/me/coaching');
  useFocusEffect(useCallback(() => void reload(), [reload]));
  const now = useNow();
  if (!data) return <Loader error={error} onRetry={reload} />;
  const { personal, groups } = data;

  return (
    <Screen>
      <Stack.Screen options={{ title: 'My coaching' }} />
      {!personal && groups.length === 0 && (
        data.awaitingTrainer ? (
          <Card tone="accent">
            <Text variant="heading">Matching you with a trainer</Text>
            <Text>We're choosing a trainer who fits your goals, language and schedule. You'll get a message in your inbox as soon as they accept.</Text>
          </Card>
        ) : (
          <>
            <EmptyState title="No coaching yet" body="Personal training and group cohorts include live in-app sessions with a real coach." />
            <Button title="See coaching plans" onPress={() => router.push('/plans')} />
          </>
        )
      )}

      {personal && <Personal p={personal} rules={data.rules} now={now} onChange={reload} />}
      {groups.map((g) => <Group key={g.cohortId} g={g} now={now} onChange={reload} />)}

      {(personal || groups.length > 0) && (
        <Card tone="light">
          <Text variant="label">Need help?</Text>
          <Text variant="caption">Report a problem with a session, raise a complaint or ask for a different trainer. All coaching stays inside the app.</Text>
          <Button title="Contact support" variant="secondary" compact onPress={() => router.push('/support')} />
        </Card>
      )}
    </Screen>
  );
}

function roomOpen(s: Session, now: number, opensBeforeMin = 15) {
  const start = new Date(s.startsAt).getTime();
  return (s.status === 'SCHEDULED' || s.status === 'LIVE') && now >= start - opensBeforeMin * 60000 && now <= start + (s.durationMin + 30) * 60000;
}

function SessionRow({ s, now, onCancel, onMove, last }: { s: Session; now: number; onCancel?: () => void; onMove?: () => void; last?: boolean }) {
  const open = roomOpen(s, now);
  return (
    <View style={{ paddingVertical: 10, gap: 6, borderBottomWidth: last ? 0 : 1, borderBottomColor: colors.line }}>
      <Row style={{ justifyContent: 'space-between' }}>
        <View style={{ flex: 1, gap: 2 }}>
          <Text style={{ fontWeight: '500' }}>{fmtWhen(s.startsAt)}</Text>
          <Text variant="caption">{s.durationMin} min · {s.kind === 'PT' ? 'personal' : 'group'}{s.usesCredit ? ' · credit' : ''}</Text>
        </View>
        {s.status === 'LIVE' ? <Badge label="Live" tone="success" /> : null}
      </Row>
      <Row>
        {open ? (
          <Button title="Join video" compact onPress={() => router.push({ pathname: '/session/[id]', params: { id: s.id } })} style={{ flex: 1 }} />
        ) : (
          <>
            {onMove && <Button title="Reschedule" variant="secondary" compact onPress={onMove} style={{ flex: 1 }} />}
            {onCancel && <Button title="Cancel" variant="ghost" compact onPress={onCancel} style={{ flex: 1 }} />}
          </>
        )}
      </Row>
    </View>
  );
}

function confirm(title: string, body: string, action: string, run: () => void) {
  if (Platform.OS === 'web') return void (globalThis.confirm?.(`${title}\n\n${body}`) && run());
  Alert.alert(title, body, [{ text: 'Keep it', style: 'cancel' }, { text: action, style: 'destructive', onPress: run }]);
}

function Personal({ p, rules, now, onChange }: { p: NonNullable<Overview['personal']>; rules: Overview['rules']; now: number; onChange: () => void }) {
  const [msg, setMsg] = useState<{ tone: 'error' | 'success' | 'info'; text: string } | null>(null);

  function cancel(s: Session) {
    const late = new Date(s.startsAt).getTime() - Date.now() < rules.cancelWindowHours * 3600000;
    confirm(
      'Cancel this session?',
      late ? `It starts within ${rules.cancelWindowHours} hours, so it will count as used.` : 'It will be returned to this week\'s allowance.',
      'Cancel session',
      async () => {
        try {
          await api(`/me/coaching/sessions/${s.id}/cancel`, { body: { reason: 'Cancelled in app' } });
          setMsg({ tone: 'success', text: 'Session cancelled.' });
          onChange();
        } catch (e) {
          setMsg({ tone: 'error', text: (e as Error).message });
        }
      },
    );
  }

  return (
    <>
      <Joined>
        <Card>
          <Text variant="label">Your trainer</Text>
          <Text variant="title">{p.trainer.name}</Text>
          <Text variant="caption">
            {[p.trainer.specialities.join(', '), p.trainer.languages.join(', '), p.trainer.yearsExperience ? `${p.trainer.yearsExperience} yrs` : null].filter(Boolean).join(' · ')}
          </Text>
          {p.trainer.bio ? <Text variant="caption">{p.trainer.bio}</Text> : null}
        </Card>
        <Card>
          <Row style={{ justifyContent: 'space-between' }}>
            <Text style={{ fontWeight: '500' }}>This week</Text>
            <Text variant="caption">Package ends {shortDate(p.endsAt)}</Text>
          </Row>
          <View style={{ flexDirection: 'row', marginTop: 4 }}>
            <SegmentBar progress={p.allowance.used / p.allowance.perWeek} segments={p.allowance.perWeek * 4} height={12} />
          </View>
          <Text variant="caption">
            {p.allowance.used} of {p.allowance.perWeek} booked this week{p.nextWeek ? ` · ${p.nextWeek.used} of ${p.allowance.perWeek} next week` : ''}{p.allowance.credits ? ` · ${p.allowance.credits} credit${p.allowance.credits === 1 ? '' : 's'}` : ''}
          </Text>
          <Button title="Book a session" onPress={() => router.push('/coaching/book')} />
          <Button title="Message your trainer" variant="secondary" onPress={() => router.push('/chat')} />
        </Card>
      </Joined>
      {msg && <Banner tone={msg.tone} text={msg.text} />}

      <Card tone="light">
        <Text variant="label">Upcoming sessions</Text>
        {p.upcoming.length === 0 ? (
          <Text variant="caption">Nothing booked yet. Book up to {rules.sessionsPerWeek} sessions a week, at least {rules.bookingNoticeHours} hours ahead.</Text>
        ) : (
          p.upcoming.map((s, i) => (
            <SessionRow key={s.id} s={s} now={now} last={i === p.upcoming.length - 1} onCancel={() => cancel(s)} onMove={() => router.push({ pathname: '/coaching/book', params: { moveId: s.id } })} />
          ))
        )}
        <Text variant="caption">Free changes up to {rules.cancelWindowHours} h before. The room opens {rules.roomOpensBeforeMin} min before the start.</Text>
      </Card>

      <PlanCard plan={p.plan} />
      {p.notes.length > 0 && (
        <Card tone="light">
          <Text variant="label">Notes from your trainer</Text>
          {p.notes.slice(0, 5).map((n) => (
            <View key={n.id} style={{ paddingVertical: 6 }}>
              <Text>{n.body}</Text>
              <Text variant="caption">{shortDate(n.createdAt)}</Text>
            </View>
          ))}
        </Card>
      )}
      <CheckInCard existing={p.checkIn} onSaved={onChange} />
      {p.past.length > 0 && (
        <Card tone="light">
          <Text variant="label">Past sessions</Text>
          {p.past.map((s) => (
            <Row key={s.id} style={{ justifyContent: 'space-between', paddingVertical: 6 }}>
              <Text variant="caption">{fmtWhen(s.startsAt)}</Text>
              <Text variant="caption">{SESSION_STATUS_LABEL[s.status]}{s.lateCancel ? ' (late)' : ''}</Text>
            </Row>
          ))}
        </Card>
      )}
    </>
  );
}

function Group({ g, now, onChange }: { g: Overview['groups'][number]; now: number; onChange: () => void }) {
  return (
    <>
      <Joined>
        <Card>
          <Text variant="label">Group training</Text>
          <Text variant="title">{g.name}</Text>
          <Text variant="caption">With {g.trainerName} · {g.members} of {g.capacity} members · ends {shortDate(g.endsAt)}</Text>
        </Card>
        <Card>
          <Row style={{ justifyContent: 'space-between' }}>
            <Text style={{ fontWeight: '500' }}>Programme progress</Text>
            <Text variant="caption">{g.progress.daysLeft} days left</Text>
          </Row>
          <View style={{ flexDirection: 'row', marginTop: 4 }}>
            <SegmentBar progress={g.progress.completion} segments={24} height={12} />
          </View>
          <Text variant="caption">
            {g.progress.completedSessions} of {g.progress.totalSessions || '—'} sessions held · you attended {g.progress.attended}
          </Text>
        </Card>
      </Joined>
      <Card tone="light">
        <Text variant="label">Live sessions</Text>
        {g.upcoming.length === 0 ? <Text variant="caption">The schedule will appear here once it's published.</Text> : g.upcoming.slice(0, 5).map((s, i, arr) => <SessionRow key={s.id} s={s} now={now} last={i === arr.length - 1} />)}
      </Card>
      {g.announcements.length > 0 && (
        <Card tone="accent">
          <Text variant="label">Announcements</Text>
          {g.announcements.map((a) => (
            <View key={a.id} style={{ paddingVertical: 4 }}>
              <Text>{a.body}</Text>
              <Text variant="caption" style={{ color: colors.accentInk }}>{a.author} · {shortDate(a.createdAt)}</Text>
            </View>
          ))}
        </Card>
      )}
      <PlanCard plan={g.plan} />
      <CheckInCard existing={g.checkIn} cohortId={g.cohortId} onSaved={onChange} />
    </>
  );
}

function PlanCard({ plan }: { plan: Plan | null }) {
  if (!plan) return null;
  return (
    <Card tone="light">
      <Row style={{ justifyContent: 'space-between' }}>
        <Text variant="label">Your plan</Text>
        <Text variant="caption">v{plan.version} · {shortDate(plan.updatedAt)}</Text>
      </Row>
      {plan.content.focus ? <Text style={{ fontWeight: '500' }}>{plan.content.focus}</Text> : null}
      {plan.changeNote ? <Text variant="caption">Latest change: {plan.changeNote}</Text> : null}
      {[...plan.content.days].sort((a, b) => ((a.weekday + 6) % 7) - ((b.weekday + 6) % 7)).map((d) => (
        <View key={d.weekday} style={{ paddingVertical: 6, borderTopWidth: 1, borderTopColor: colors.line, gap: 4 }}>
          <Text style={{ fontWeight: '600' }}>{DAYS[d.weekday]}</Text>
          {d.items.map((it, i) => (
            <Row key={i} style={{ flexWrap: 'nowrap' }}>
              <Text variant="caption" style={{ width: 62 }}>{it.type === 'WORKOUT' ? 'Workout' : it.type === 'MEAL' ? 'Meal' : 'Note'}</Text>
              <Text
                style={{ flex: 1, textDecorationLine: it.type === 'WORKOUT' && it.slug ? 'underline' : 'none' }}
                onPress={it.type === 'WORKOUT' && it.slug ? () => router.push(`/workout/${it.slug}`) : undefined}
              >
                {it.title}{it.note ? ` — ${it.note}` : ''}
              </Text>
            </Row>
          ))}
        </View>
      ))}
    </Card>
  );
}

function CheckInCard({ existing, cohortId, onSaved }: { existing: CheckIn | null; cohortId?: string; onSaved: () => void }) {
  const [energy, setEnergy] = useState(existing?.energy ?? 0);
  const [adherence, setAdherence] = useState(existing?.adherence ?? 0);
  const [note, setNote] = useState(existing?.note ?? '');
  const [busy, setBusy] = useState(false);
  const [done, setDone] = useState<string | null>(null);

  async function save() {
    setBusy(true);
    try {
      await api('/me/coaching/check-ins', { body: { energy, adherence, ...(note.trim() ? { note: note.trim() } : {}), ...(cohortId ? { cohortId } : {}) } });
      setDone('Sent to your trainer.');
      onSaved();
    } catch (e) {
      setDone((e as Error).message);
    } finally {
      setBusy(false);
    }
  }

  return (
    <Card tone="light">
      <Text variant="label">Weekly check-in</Text>
      <Text variant="caption">How was your week? Your trainer reads this before planning the next one.</Text>
      <Text style={{ fontWeight: '500' }}>Energy</Text>
      <Row>{[1, 2, 3, 4, 5].map((n) => <Chip key={n} label={String(n)} selected={energy === n} onPress={() => setEnergy(n)} />)}</Row>
      <Text style={{ fontWeight: '500' }}>Stuck to the plan</Text>
      <Row>{[1, 2, 3, 4, 5].map((n) => <Chip key={n} label={String(n)} selected={adherence === n} onPress={() => setAdherence(n)} />)}</Row>
      <Input label="Anything to share? (optional)" value={note} onChangeText={setNote} maxLength={500} placeholder="e.g. knees felt better, travelling on Friday" />
      <Button title={existing ? 'Update check-in' : 'Send check-in'} compact loading={busy} disabled={!energy || !adherence} onPress={save} />
      {done && <Text variant="caption">{done}</Text>}
      {existing?.trainerReply ? (
        <View style={{ backgroundColor: colors.accentSoft, borderRadius: 12, padding: 10 }}>
          <Text variant="caption" style={{ color: colors.accentInk }}>Trainer replied</Text>
          <Text>{existing.trainerReply}</Text>
        </View>
      ) : null}
    </Card>
  );
}
