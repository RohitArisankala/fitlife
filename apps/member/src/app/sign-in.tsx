import { Redirect } from 'expo-router';
import { SignIn, useAuth } from '@gym/ui';
import { WORDMARK } from '../lib/format';

export default function SignInScreen() {
  const { token } = useAuth();
  if (token) return <Redirect href="/" />;
  return <SignIn wordmark={WORDMARK} title={'Train smarter,\nevery day.'} subtitle="Free workouts and meals to start. Upgrade only when you want more." />;
}
