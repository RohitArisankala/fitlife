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
      </Stack>
      <AuthGuard />
    </AuthProvider>
  );
}
