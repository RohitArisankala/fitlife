import { router, Stack, useSegments } from 'expo-router';
import { useEffect } from 'react';
import { StatusBar } from 'expo-status-bar';
import { AuthProvider, colors, useAuth, usePushNotifications } from '@gym/ui';

/** Opens an in-app link from a notification. */
function openLink(link: string) {
  const [, first, id] = link.split('/');
  if (first === 'chat' && id) router.push({ pathname: '/chat/[id]', params: { id } });
  else if (first === 'session' && id) router.push({ pathname: '/session/[id]', params: { id } });
  else if (['coaching', 'community', 'challenges', 'badges', 'safety', 'inbox', 'chat'].includes(first)) router.push(`/${first === 'community' ? '(tabs)/community' : first}` as never);
  else router.push('/inbox');
}

/** Sends signed-out users to sign-in from any screen, including deep links. */
function AuthGuard() {
  const { token } = useAuth();
  const segments = useSegments();
  const onSignIn = segments[0] === 'sign-in';
  useEffect(() => {
    if (!token && !onSignIn) router.replace('/sign-in');
  }, [token, onSignIn]);
  // Push: register this phone and open the right screen when a notification is tapped.
  usePushNotifications('member', !!token, openLink);
  return null;
}

export default function RootLayout() {
  return (
    <AuthProvider app="member">
      <StatusBar style="dark" />
      <Stack
        screenOptions={{
          headerTintColor: colors.ink,
          headerStyle: { backgroundColor: colors.canvas },
          headerTitleStyle: { fontWeight: '500' },
          headerShadowVisible: false,
          contentStyle: { backgroundColor: colors.canvas },
          animation: 'slide_from_right',
        }}
      >
        <Stack.Screen name="index" options={{ headerShown: false, animation: 'fade' }} />
        <Stack.Screen name="sign-in" options={{ headerShown: false, animation: 'fade' }} />
        <Stack.Screen name="onboarding" options={{ title: 'About you', headerBackVisible: false, animation: 'fade' }} />
        <Stack.Screen name="(tabs)" options={{ headerShown: false, animation: 'fade' }} />
        <Stack.Screen name="workout/[slug]" options={{ title: '' }} />
        <Stack.Screen name="player/[slug]" options={{ headerShown: false, animation: 'fade_from_bottom', gestureEnabled: false }} />
        <Stack.Screen name="plans" options={{ title: 'Plans', presentation: 'modal', animation: 'slide_from_bottom' }} />
        <Stack.Screen name="billing-history" options={{ title: 'Payment history' }} />
        <Stack.Screen name="nutrition/index" options={{ title: 'Food diary' }} />
        <Stack.Screen name="nutrition/add" options={{ title: 'Add food', presentation: 'modal', animation: 'slide_from_bottom' }} />
        <Stack.Screen name="water" options={{ title: 'Water' }} />
        <Stack.Screen name="steps" options={{ title: 'Steps' }} />
        <Stack.Screen name="targets" options={{ title: 'Daily targets' }} />
        <Stack.Screen name="privacy" options={{ title: 'Privacy & data' }} />
        <Stack.Screen name="body" options={{ title: 'Body & measurements' }} />
        <Stack.Screen name="coach" options={{ title: 'AI coach' }} />
        <Stack.Screen name="coaching/index" options={{ title: 'My coaching' }} />
        <Stack.Screen name="coaching/book" options={{ title: 'Book a session', presentation: 'modal', animation: 'slide_from_bottom' }} />
        <Stack.Screen name="session/[id]" options={{ headerShown: false, animation: 'fade_from_bottom', gestureEnabled: false }} />
        <Stack.Screen name="inbox" options={{ title: 'Inbox' }} />
        <Stack.Screen name="support" options={{ title: 'Support' }} />
        <Stack.Screen name="post/[id]" options={{ title: 'Post' }} />
        <Stack.Screen name="chat/index" options={{ title: 'Messages' }} />
        <Stack.Screen name="chat/[id]" options={{ title: 'Chat' }} />
        <Stack.Screen name="challenges/index" options={{ title: 'Challenges' }} />
        <Stack.Screen name="challenges/[id]" options={{ title: 'Challenge' }} />
        <Stack.Screen name="badges" options={{ title: 'Badges' }} />
        <Stack.Screen name="safety" options={{ title: 'Safety' }} />
      </Stack>
      <AuthGuard />
    </AuthProvider>
  );
}
