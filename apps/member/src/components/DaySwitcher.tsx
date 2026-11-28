import { Button, Row, Text } from '@gym/ui';
import { addDays, dayLabel, localDay } from '../lib/day';

/** ‹ Today › header for moving between days in the trackers. */
export function DaySwitcher({ day, setDay }: { day: string; setDay: (d: string) => void }) {
  return (
    <Row style={{ justifyContent: 'space-between', flexWrap: 'nowrap' }}>
      <Button title="‹" variant="secondary" compact onPress={() => setDay(addDays(day, -1))} accessibilityLabel="Previous day" />
      <Text variant="heading">{dayLabel(day)}</Text>
      <Button title="›" variant="secondary" compact disabled={day >= localDay()} onPress={() => setDay(addDays(day, 1))} accessibilityLabel="Next day" />
    </Row>
  );
}
