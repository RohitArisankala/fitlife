import { router, Stack, useSegments } from 'expo-router';
import { useEffect } from 'react';
import { StatusBar } from 'expo-status-bar';
import { AuthProvider, colors, useAuth, usePushNotifications } from '@gym/ui';

/** Opens an in-app link from a notification. */
function openLink(link: string) {
  const [, first, id] = link.split('/');
  if (first === 'chat' && id) router.push({ pathname: '/chat/[id]', params: { id } });
  else if (first === 'session' && id) router.push({ pathname: '/session/[id]', params: { id } });
  else if (first === 'calendar' || first === 'members') router.push(`/(tabs)/${first}` as never);
  else if (first === 'earnings' || first === 'community' || first === 'chat') router.push(`/${first}` as never);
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
  usePushNotifications('trainer', !!token, openLink);
  return null;
}

export default function RootLayout() {
  return (
    <AuthProvider app="trainer">
      <StatusBar style="dark" />
      <Stack
        screenOptions={{
          headerShown: false,
          animation: 'fade',
          contentStyle: { backgroundColor: colors.canvas },
          headerTintColor: colors.ink,
          headerStyle: { backgroundColor: colors.canvas },
          headerTitleStyle: { fontWeight: '500' },
          headerShadowVisible: false,
        }}
      >
        <Stack.Screen name="room/[id]" options={{ animation: 'fade_from_bottom', gestureEnabled: false }} />
      </Stack>
      <AuthGuard />
    </AuthProvider>
  );
}
