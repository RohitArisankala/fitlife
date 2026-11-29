import { View } from 'react-native';
import { Button, Card, Text } from './components';
import type { VideoRoomProps } from './VideoRoom.types';

export type { VideoRoomProps } from './VideoRoom.types';

/** Web preview: live video runs in the Android/iOS apps (the admin console has its own browser room). */
export function VideoRoom({ title, onLeave }: VideoRoomProps) {
  return (
    <View style={{ flex: 1, padding: 16, justifyContent: 'center', gap: 12 }}>
      <Card>
        <Text variant="heading">{title}</Text>
        <Text>Video sessions run inside the FitLife mobile app. Open this session on your phone to join.</Text>
      </Card>
      <Button title="Back" variant="secondary" onPress={onLeave} />
    </View>
  );
}
