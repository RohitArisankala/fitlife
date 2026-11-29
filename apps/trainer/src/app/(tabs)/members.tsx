import { router, useFocusEffect } from 'expo-router';
import { useCallback, useState } from 'react';
import { api, Badge, Banner, Button, Card, EmptyState, Loader, Row, Screen, Text, useApi } from '@gym/ui';

export default function Members() {
  const app = useApi<any>('/trainer/application');
  const approved = app.data?.application.status === 'APPROVED';
  const list = useApi<{ assignments: any[] }>(approved ? '/trainer/assignments' : null);
  const [msg, setMsg] = useState<string | null>(null);
  useFocusEffect(useCallback(() => void app.reload(), [app.reload]));

  if (!app.data) return <Loader error={app.error} onRetry={app.reload} />;
  if (!approved)
    return (
      <Screen safeTop tabBarSpace>
        <EmptyState title="Members appear after approval" body="Once your application is approved and setup is complete, our team will match members with you." />
      </Screen>
    );
  if (!list.data) return <Loader error={list.error} onRetry={list.reload} />;

  async function respond(id: string, decision: 'accept' | 'decline') {
    try {
      await api(`/trainer/assignments/${id}/${decision}`, { body: {} });
      setMsg(decision === 'accept' ? 'Member accepted. They can now book sessions from your availability.' : 'Offer declined.');
      list.reload();
    } catch (e) {
      setMsg((e as Error).message);
    }
  }

  return (
    <Screen safeTop tabBarSpace>
      {msg && <Banner text={msg} />}
      {list.data.assignments.length === 0 && <EmptyState title="No members yet" body="New offers will appear here." />}
      {list.data.assignments.map((a) => (
        <Card key={a.id}>
          <Row style={{ justifyContent: 'space-between' }}>
            <Text variant="heading">{a.member.displayName ?? 'New member'}</Text>
            <Badge label={a.status === 'OFFERED' ? 'New offer' : 'Active'} tone={a.status === 'OFFERED' ? 'accent' : 'success'} />
          </Row>
          {Object.entries(a.preferences as Record<string, unknown>).map(([k, v]) => (
            <Text key={k} variant="caption">{k}: {Array.isArray(v) ? v.join(', ') : String(v)}</Text>
          ))}
          <Text variant="caption">
            Package {new Date(a.startsAt).toLocaleDateString('en-IN')} – {new Date(a.endsAt).toLocaleDateString('en-IN')}
          </Text>
          {a.status === 'ACCEPTED' && <Button title="Open member" compact onPress={() => router.push({ pathname: '/member/[id]', params: { id: a.id } })} />}
          {a.status === 'OFFERED' && (
            <>
              {a.respondBy && <Text variant="caption">Please respond by {new Date(a.respondBy).toLocaleString('en-IN')}</Text>}
              <Row>
                <Button title="Accept" onPress={() => respond(a.id, 'accept')} style={{ flex: 1 }} />
                <Button title="Decline" variant="secondary" onPress={() => respond(a.id, 'decline')} style={{ flex: 1 }} />
              </Row>
            </>
          )}
        </Card>
      ))}
      <Text variant="caption">Only information needed for coaching is shared. Keep all contact and payments inside the app.</Text>
    </Screen>
  );
}
