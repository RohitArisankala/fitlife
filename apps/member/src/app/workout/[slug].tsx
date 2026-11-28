import { router, Stack, useLocalSearchParams } from 'expo-router';
import { View } from 'react-native';
import { Badge, Banner, Button, Card, Joined, Loader, numberStyle, Row, Screen, Stat, Text, colors, useApi } from '@gym/ui';
import { Text as RNText } from 'react-native';
import { titleCase } from '../../lib/format';

export default function WorkoutDetail() {
  const { slug } = useLocalSearchParams<{ slug: string }>();
  const { data, error, reload } = useApi<{ workout: any }>(`/catalog/workouts/${slug}`);
  if (!data) return <Loader error={error} onRetry={reload} />;
  const w = data.workout;

  return (
    <Screen>
      <Stack.Screen options={{ title: titleCase(w.category) }} />
      <Joined>
        <Card style={{ paddingVertical: 24 }}>
          <Row gap={6}>
            <Badge label={w.access === 'FREE' ? 'Free' : 'Premium'} tone="accent" />
            <Badge label={titleCase(w.difficulty)} />
            <Badge label={`${w.impact} impact`} />
          </Row>
          <Text variant="display" style={{ marginTop: 6 }}>{w.title}</Text>
          <Text muted>{w.description}</Text>
        </Card>
        <Card style={{ flexDirection: 'row' }}>
          <View style={{ flex: 1 }}>
            <Stat label="Duration" caption="Including rest">
              <RNText style={numberStyle}>{w.durationMin} min</RNText>
            </Stat>
          </View>
          <View style={{ flex: 1 }}>
            <Stat label="Exercises" caption={w.equipment.length ? w.equipment.join(', ') : 'No equipment'}>
              <RNText style={numberStyle}>{w.exercises.length}</RNText>
            </Stat>
          </View>
        </Card>
      </Joined>

      {w.locked ? (
        <Card tone="accent">
          <Text variant="label">Part of Premium</Text>
          <Text variant="heading">See what's inside</Text>
          <Text>Premium unlocks guided steps, sets, rest timers and progress tracking for this and every workout.</Text>
          {w.exercises.map((e: any) => (
            <Text key={e.position} muted>{e.position}. {e.name}</Text>
          ))}
          <Button title="Unlock for ₹199/month" onPress={() => router.push('/plans')} />
        </Card>
      ) : (
        <>
          <Card tone="light">
            <Text variant="label">What you'll do</Text>
            {w.exercises.map((e: any, i: number) => (
              <View
                key={e.position}
                style={{ gap: 2, paddingVertical: 10, borderBottomWidth: i === w.exercises.length - 1 ? 0 : 1, borderBottomColor: colors.line }}
              >
                <Text style={{ fontWeight: '500' }}>{e.position}. {e.name}</Text>
                <Text variant="caption">
                  {e.sets ? `${e.sets} sets · ` : ''}{e.reps ? `${e.reps} reps` : e.durationSec ? `${e.durationSec}s` : ''}{e.restSec ? ` · rest ${e.restSec}s` : ''}
                </Text>
                {e.safetyCues?.length > 0 && <Text variant="caption">Safety: {e.safetyCues.join('; ')}</Text>}
              </View>
            ))}
          </Card>
          <Banner text="Warm up first. Stop if you feel sharp pain or dizziness." />
          <Button title="Start workout" onPress={() => router.push(`/player/${w.slug}`)} />
        </>
      )}
    </Screen>
  );
}
