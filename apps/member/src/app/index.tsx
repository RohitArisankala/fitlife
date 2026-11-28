import { Redirect } from 'expo-router';
import { Loader, useApi, useAuth } from '@gym/ui';

/** Routes to sign-in, onboarding or the app depending on session state. */
export default function Index() {
  const { ready, token } = useAuth();
  const me = useApi<{ profile: { onboardingCompletedAt: string | null } | null }>(ready && token ? '/me' : null);

  if (!ready) return <Loader />;
  if (!token) return <Redirect href="/sign-in" />;
  if (!me.data) return <Loader error={me.error} onRetry={me.reload} />;
  if (!me.data.profile?.onboardingCompletedAt) return <Redirect href="/onboarding" />;
  return <Redirect href="/(tabs)" />;
}
