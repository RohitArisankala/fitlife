import { Stack, useLocalSearchParams } from 'expo-router';
import { PostDetail, Screen } from '@gym/ui';

export default function PostScreen() {
  const { id } = useLocalSearchParams<{ id: string }>();
  return (
    <Screen>
      <Stack.Screen options={{ headerShown: true, title: 'Post' }} />
      <PostDetail postId={id} />
    </Screen>
  );
}
