import { router, useFocusEffect } from 'expo-router';
import { useCallback } from 'react';
import { Badge, CommunityFeed, ListItem, Screen, TopBar, useApi } from '@gym/ui';
import { WORDMARK } from '../../lib/format';

/** Community (PRD §09): main community, private programme spaces, challenges and messages. */
export default function CommunityTab() {
  const unread = useApi<{ unread: number }>('/chat/unread');
  useFocusEffect(useCallback(() => void unread.reload(), [unread.reload]));
  return (
    <Screen safeTop tabBarSpace>
      <TopBar wordmark={WORDMARK} badge="Community" />
      <ListItem title="Messages" subtitle="Your trainer and group chats" onPress={() => router.push('/chat')} right={unread.data?.unread ? <Badge label={`${unread.data.unread} new`} tone="accent" /> : undefined} />
      <ListItem title="60-day challenges" subtitle="Stay consistent, earn badges and Premium days" onPress={() => router.push('/challenges')} />
      <CommunityFeed onOpenPost={(id) => router.push({ pathname: '/post/[id]', params: { id } })} initialKind="MAIN" />
    </Screen>
  );
}
