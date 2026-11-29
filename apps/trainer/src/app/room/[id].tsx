import { router, Stack, useLocalSearchParams } from 'expo-router';
import { useState } from 'react';
import { api, Button, VideoRoom } from '@gym/ui';

/** Trainer in the session room (host). "End session" records the outcome and earnings. */
export default function TrainerRoom() {
  const { id, kind } = useLocalSearchParams<{ id: string; kind?: 'interview' }>();
  const [ending, setEnding] = useState(false);
  const back = () => (router.canGoBack() ? router.back() : router.replace('/calendar'));

  if (kind === 'interview') {
    return (
      <>
        <Stack.Screen options={{ headerShown: false }} />
        <VideoRoom kind="interview" id={id} title="Your interview" onLeave={back} />
      </>
    );
  }
  return (
    <>
      <Stack.Screen options={{ headerShown: false }} />
      <VideoRoom
        kind="session"
        id={id}
        title="Coaching session"
        onLeave={back}
        hostActions={(role) =>
          role === 'trainer' ? (
            <Button
              title="End session for everyone"
              variant="secondary"
              loading={ending}
              onPress={async () => {
                setEnding(true);
                try {
                  await api(`/trainer/sessions/${id}/complete`, { body: {} });
                } finally {
                  setEnding(false);
                  back();
                }
              }}
            />
          ) : null
        }
      />
    </>
  );
}
