import { router, Stack, useLocalSearchParams } from 'expo-router';
import { VideoRoom } from '@gym/ui';

/** Live coaching session inside the app (no external links or meeting apps). */
export default function SessionRoom() {
  const { id } = useLocalSearchParams<{ id: string }>();
  return (
    <>
      <Stack.Screen options={{ headerShown: false }} />
      <VideoRoom kind="session" id={id} title="Coaching session" onLeave={() => (router.canGoBack() ? router.back() : router.replace('/coaching'))} />
    </>
  );
}
