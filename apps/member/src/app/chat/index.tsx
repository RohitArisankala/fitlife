import { router, Stack } from 'expo-router';
import { ChatList, Screen, Text } from '@gym/ui';

/** Conversations with your trainer and your group (PRD §09). */
export default function Chats() {
  return (
    <Screen>
      <Stack.Screen options={{ title: 'Messages' }} />
      <ChatList onOpen={(id) => router.push({ pathname: '/chat/[id]', params: { id } })} emptyText="Chats open when a trainer accepts your personal training or you join a group cohort." />
      <Text variant="caption" style={{ textAlign: 'center' }}>Long-press a message to report it. Coaches never ask you to pay or talk outside the app.</Text>
    </Screen>
  );
}
