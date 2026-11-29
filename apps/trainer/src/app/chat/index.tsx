import { router, Stack } from 'expo-router';
import { ChatList, Screen, Text } from '@gym/ui';

/** Conversations with assigned members and cohorts (PRD §09). */
export default function Chats() {
  return (
    <Screen>
      <Stack.Screen options={{ headerShown: true, title: 'Messages' }} />
      <ChatList onOpen={(id) => router.push({ pathname: '/chat/[id]', params: { id } })} emptyText="Chats open when you accept a member or lead a cohort." />
      <Text variant="caption" style={{ textAlign: 'center' }}>Keep all contact and payments inside FitLife. Phone numbers, social handles and payment details are blocked.</Text>
    </Screen>
  );
}
