import { router, Stack, useSegments } from 'expo-router';
import { useEffect } from 'react';
import { StatusBar } from 'expo-status-bar';
import { AuthProvider, colors, useAuth } from '@gym/ui';

/** Sends signed-out users to sign-in from any screen, including deep links. */
function AuthGuard() {
  const { token } = useAuth();
  const segments = useSegments();
  const onSignIn = segments[0] === 'sign-in';
  useEffect(() => {
    if (!token && !onSignIn) router.replace('/sign-in');
  }, [token, onSignIn]);
  return null;
}

export default function RootLayout() {
  return (
    <AuthProvider app="trainer">
      <StatusBar style="dark" />
      <Stack screenOptions={{ headerShown: false, animation: 'fade', contentStyle: { backgroundColor: colors.canvas } }} />
      <AuthGuard />
    </AuthProvider>
  );
}
