import { Stack, useLocalSearchParams } from 'expo-router';
import { useCallback, useState } from 'react';
import { KeyboardAvoidingView, Platform } from 'react-native';
import { ChatThread, colors } from '@gym/ui';

export default function ChatScreen() {
  const { id } = useLocalSearchParams<{ id: string }>();
  const [title, setTitle] = useState('Chat');
  const onTitle = useCallback((t: string) => t && setTitle(t), []);
  return (
    <KeyboardAvoidingView style={{ flex: 1, backgroundColor: colors.canvas }} behavior={Platform.OS === 'ios' ? 'padding' : undefined} keyboardVerticalOffset={90}>
      <Stack.Screen options={{ headerShown: true, title }} />
      <ChatThread conversationId={id} onTitle={onTitle} />
    </KeyboardAvoidingView>
  );
}
