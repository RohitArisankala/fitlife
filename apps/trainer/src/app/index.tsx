import { Redirect } from 'expo-router';
import { Loader, useAuth } from '@gym/ui';

export default function Index() {
  const { ready, token } = useAuth();
  if (!ready) return <Loader />;
  return <Redirect href={token ? '/(tabs)' : '/sign-in'} />;
}
