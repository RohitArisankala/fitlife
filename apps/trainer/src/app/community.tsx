import { router, Stack } from 'expo-router';
import { CommunityFeed, Screen } from '@gym/ui';

/** Trainer community and the private spaces of cohorts you lead (PRD §09). */
export default function Community() {
  return (
    <Screen>
      <Stack.Screen options={{ headerShown: true, title: 'Community' }} />
      <CommunityFeed onOpenPost={(id) => router.push({ pathname: '/post/[id]', params: { id } })} initialKind="TRAINER" />
    </Screen>
  );
}
