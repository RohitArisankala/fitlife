import { router, useFocusEffect } from 'expo-router';
import { useCallback, useState } from 'react';
import { api, Badge, Banner, Button, Card, Joined, ListItem, Loader, Screen, Text, TopBar, useApi, useAuth } from '@gym/ui';
import { shortDate, tierLabel, WORDMARK } from '../../lib/format';

export default function Profile() {
  const { signOut } = useAuth();
  const { data, error, reload } = useApi<any>('/me');
  const [msg, setMsg] = useState<{ tone: 'info' | 'error'; text: string } | null>(null);
  useFocusEffect(useCallback(() => void reload(), [reload]));
  if (!data) return <Loader error={error} onRetry={reload} />;
  const e = data.entitlement;

  async function cancel() {
    try {
      const r = await api<{ message: string }>('/billing/subscription/cancel', { body: {} });
      setMsg({ tone: 'info', text: r.message });
      reload();
    } catch (err) {
      setMsg({ tone: 'error', text: (err as Error).message });
    }
  }
  async function restore() {
    await api('/billing/restore', { body: {} });
    setMsg({ tone: 'info', text: 'Purchases restored.' });
    reload();
  }

  return (
    <Screen safeTop tabBarSpace>
      <TopBar wordmark={WORDMARK} badge={tierLabel(e)} />
      <Joined>
        <Card style={{ paddingVertical: 22 }}>
          <Text variant="title">{data.user.displayName ?? 'Your profile'}</Text>
          <Text variant="caption">{data.user.email ?? data.user.phone}</Text>
        </Card>
        <Card>
          <Text style={{ fontWeight: '500' }}>Membership</Text>
          <Badge label={tierLabel(e)} tone="accent" />
          {e.premiumUntil && <Text variant="caption">Access until {shortDate(e.premiumUntil)}</Text>}
          {!e.premium && <Button title="Upgrade" onPress={() => router.push('/plans')} />}
          {e.sources.includes('SUBSCRIPTION') && <Button title="Cancel Premium" variant="secondary" onPress={cancel} />}
          <Button title="Restore purchases" variant="ghost" compact onPress={restore} />
        </Card>
      </Joined>
      {msg && <Banner tone={msg.tone} text={msg.text} />}

      <Card tone="light">
        <ListItem title="Plans" onPress={() => router.push('/plans')} />
        <ListItem title="Payment history & receipts" onPress={() => router.push('/billing-history')} />
        <ListItem title="Privacy & data" subtitle="Consents, export, delete account" onPress={() => router.push('/privacy')} />
        <ListItem title="Badges" subtitle="Earned from challenges" onPress={() => router.push('/badges')} />
        <ListItem title="Safety" subtitle="Guidelines, reports, appeals and blocked people" onPress={() => router.push('/safety')} />
        <ListItem title="Help & support" subtitle="Complaints, session issues, trainer changes" onPress={() => router.push('/support')} last />
      </Card>

      <Button title="Sign out" variant="secondary" onPress={() => signOut().then(() => router.replace('/sign-in'))} />
      <Text variant="caption" style={{ textAlign: 'center' }}>Version 0.1 · Phase 1</Text>
    </Screen>
  );
}
