import { Redirect } from 'expo-router';
import { SignIn, useAuth } from '@gym/ui';

export default function SignInScreen() {
  const { token } = useAuth();
  if (token) return <Redirect href="/(tabs)" />;
  return (
    <SignIn
      wordmark="FITLIFE COACH"
      title={'Coach\nwith us.'}
      subtitle="Anyone can apply. After a short in-app interview, approved trainers get matched with members and earn per assignment."
    />
  );
}
