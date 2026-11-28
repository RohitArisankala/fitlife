import { router, useFocusEffect } from 'expo-router';
import { useCallback } from 'react';
import { Text as RNText, View } from 'react-native';
import { APPLICATION_STATUS_LABEL, formatInr, type ApplicationStatus } from '@gym/shared';
import {
  Banner, Button, Card, CountUp, Joined, Loader, numberStyle, Row, Screen, SegmentBar, Stat, Text, TopBar, colors, useApi,
} from '@gym/ui';

const WORDMARK = 'FITLIFE COACH';
const STEPS: ApplicationStatus[] = ['DRAFT', 'SUBMITTED', 'UNDER_REVIEW', 'INTERVIEW_SCHEDULED', 'INTERVIEW_COMPLETED', 'APPROVED'];

const NEXT_STEP: Partial<Record<ApplicationStatus, string>> = {
  REGISTERED: 'Complete your profile and upload your certificates to start your application.',
  DRAFT: 'Finish your profile, add a certificate and identity document, then submit.',
  SUBMITTED: 'Thanks! Our team will review your application shortly.',
  UNDER_REVIEW: 'Your application is being reviewed. We will invite you to an interview.',
  INTERVIEW_SCHEDULED: 'Your interview is booked. Join from this app at the scheduled time. No other app or link is needed.',
  INTERVIEW_COMPLETED: 'Interview done. A decision is on its way.',
  CHANGES_REQUESTED: 'Please update your profile or documents and resubmit.',
  REJECTED: 'Your application was not approved this time. You can update your profile and reapply.',
  SUSPENDED: 'Your account is suspended. Contact support through the app.',
  DEACTIVATED: 'Your trainer account is deactivated.',
};

export default function Home() {
  const app = useApi<any>('/trainer/application');
  const dash = useApi<any>('/trainer/dashboard');
  useFocusEffect(
    useCallback(() => {
      void app.reload();
      void dash.reload();
    }, [app.reload, dash.reload]),
  );
  if (!app.data || !dash.data) return <Loader error={app.error ?? dash.error} onRetry={app.reload} />;
  const a = app.data.application;
  const status = a.status as ApplicationStatus;

  if (status === 'APPROVED' && dash.data.approved) {
    const d = dash.data;
    const earnings = Object.entries(d.earnings as Record<string, number>);
    return (
      <Screen safeTop tabBarSpace>
        <TopBar wordmark={WORDMARK} badge="Approved" />
        <Joined>
          <Card style={{ paddingVertical: 22 }}>
            <Text variant="title">Welcome back,</Text>
            <Text variant="title" muted style={{ marginTop: -8 }}>coach</Text>
          </Card>
          <Card style={{ flexDirection: 'row' }}>
            <View style={{ flex: 1 }}>
              <Stat label="New offers" caption="Awaiting reply">
                <CountUp value={d.pendingAssignments} style={numberStyle} />
              </Stat>
            </View>
            <View style={{ flex: 1 }}>
              <Stat label="Members" caption="Active now">
                <CountUp value={d.activeMembers} style={numberStyle} />
              </Stat>
            </View>
          </Card>
        </Joined>
        {d.blockers.length > 0 && (
          <Card tone="accent">
            <Text variant="label">Finish setup to receive members</Text>
            {d.blockers.map((b: string) => <Text key={b}>· {b}</Text>)}
            <Button title="Complete setup" onPress={() => router.push('/(tabs)/account')} />
          </Card>
        )}
        {d.pendingAssignments > 0 && <Button title="Review offers" onPress={() => router.push('/(tabs)/members')} />}
        <Card tone="light">
          <Text variant="label">Group cohorts</Text>
          {d.cohorts.length === 0 && <Text variant="caption">No cohorts assigned yet.</Text>}
          {d.cohorts.map((c: any) => (
            <Text key={c.id}>{c.name} · {c.enrolled}/{c.capacity} members</Text>
          ))}
        </Card>
        <Card tone="light">
          <Text variant="label">Earnings</Text>
          {earnings.length === 0 ? (
            <Text variant="caption">Earnings appear here once you start coaching. Payouts arrive in phase 3.</Text>
          ) : (
            earnings.map(([k, v]) => <Text key={k}>{k.toLowerCase()}: {formatInr(v)}</Text>)
          )}
        </Card>
      </Screen>
    );
  }

  const stepIndex = STEPS.indexOf(status);
  const progress = stepIndex < 0 ? 0 : (stepIndex + 1) / STEPS.length;
  return (
    <Screen safeTop tabBarSpace>
      <TopBar wordmark={WORDMARK} badge={APPLICATION_STATUS_LABEL[status]} />
      <Joined>
        <Card style={{ paddingVertical: 22 }}>
          <Text variant="display">Your{'\n'}application.</Text>
          <Text muted>{NEXT_STEP[status]}</Text>
        </Card>
        <Card>
          <Text style={{ fontWeight: '500' }}>Progress</Text>
          <Row style={{ flexWrap: 'nowrap', gap: 14 }}>
            <CountUp value={Math.round(progress * 100)} format={(n) => `${Math.round(n)}%`} style={numberStyle} />
            <SegmentBar progress={progress} segments={18} />
          </Row>
        </Card>
      </Joined>
      {a.statusReason && <Banner text={`Note from our team: ${a.statusReason}`} />}
      <Card tone="light">
        {STEPS.map((s, i) => (
          <Row key={s} style={{ flexWrap: 'nowrap', paddingVertical: 5 }}>
            <View
              style={{
                width: 22, height: 22, borderRadius: 11, alignItems: 'center', justifyContent: 'center',
                backgroundColor: stepIndex >= i ? colors.brick : 'transparent',
                borderWidth: 1, borderColor: stepIndex >= i ? colors.brick : colors.line,
              }}
            >
              <RNText style={{ color: stepIndex >= i ? colors.onBrick : colors.muted, fontSize: 11, fontWeight: '700' }}>{stepIndex > i ? '✓' : i + 1}</RNText>
            </View>
            <Text muted={stepIndex < i} style={{ fontWeight: stepIndex === i ? '600' : '400' }}>{APPLICATION_STATUS_LABEL[s]}</Text>
          </Row>
        ))}
      </Card>
      {a.interviews.filter((i: any) => i.status === 'SCHEDULED').map((i: any) => (
        <Card key={i.id} tone="accent">
          <Text variant="label">Interview</Text>
          <Text variant="heading">{new Date(i.scheduledAt).toLocaleString('en-IN', { dateStyle: 'full', timeStyle: 'short' })}</Text>
          <Text>Secure in-app video. The join button appears here at interview time (phase 3).</Text>
        </Card>
      ))}
      {a.nextActions.length > 0 && <Button title="Edit profile & documents" onPress={() => router.push('/(tabs)/application')} />}
      <Banner text="Registration is not approval. You can't coach or earn until your application is approved." />
    </Screen>
  );
}
