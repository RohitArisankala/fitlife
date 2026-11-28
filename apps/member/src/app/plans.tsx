import { router } from 'expo-router';
import { useRef, useState } from 'react';
import { Text as RNText, View } from 'react-native';
import { api, ApiError, Badge, Banner, Button, Card, Chip, Loader, numberStyle, Row, Screen, Text, colors, uid, useApi } from '@gym/ui';
import { inr, shortDate } from '../lib/format';

interface Product {
  code: 'PREMIUM_MONTHLY' | 'PT_PACKAGE' | 'GROUP_PACKAGE';
  name: string;
  pricePaise: number;
  durationDays: number;
  kind: string;
  description: string;
  purchase: { allowed: boolean; reason?: string; notices: string[] };
}

/**
 * Paywall and coaching checkout (PRD §01). Explains what changes before purchase and never offers
 * a plan that would double-bill. Payments use the mock provider in development; mobile-store billing
 * and the service payment provider plug into /billing/checkout.
 */
export default function Plans() {
  const { data, error, reload } = useApi<{ products: Product[]; cohorts: any[]; entitlement: any }>('/billing/products');
  const [cohortId, setCohortId] = useState<string | null>(null);
  const [busy, setBusy] = useState<string | null>(null);
  const [message, setMessage] = useState<{ tone: 'error' | 'success' | 'info'; text: string } | null>(null);
  // One idempotency key per product per screen visit, so a double-tap or retry can't create two orders.
  const keys = useRef<Record<string, string>>({});

  async function buy(p: Product) {
    setBusy(p.code);
    setMessage(null);
    try {
      keys.current[p.code] ??= uid();
      const checkout = await api<{ order: { id: string } }>('/billing/checkout', {
        body: { productCode: p.code, ...(p.code === 'GROUP_PACKAGE' ? { cohortId } : {}) },
        headers: { 'Idempotency-Key': keys.current[p.code] },
      });
      await api('/billing/mock/complete', { body: { orderId: checkout.order.id, outcome: 'success' } });
      setMessage({ tone: 'success', text: `${p.name} is active. Enjoy!` });
      reload();
      setTimeout(() => router.back(), 900);
    } catch (e) {
      const err = e as ApiError;
      setMessage({ tone: err.code === 'COHORT_FULL' ? 'info' : 'error', text: err.message });
      reload();
    } finally {
      setBusy(null);
    }
  }

  if (!data) return <Loader error={error} onRetry={reload} />;
  const cohort = data.cohorts.find((c) => c.id === cohortId);

  return (
    <Screen>
      <View style={{ paddingHorizontal: 6, gap: 4 }}>
        <Text variant="display">Choose{'\n'}your plan.</Text>
        <Text muted>Free stays free. Browse everything before you decide.</Text>
      </View>
      {message && <Banner tone={message.tone} text={message.text} />}

      {data.products.map((p) => {
        const featured = p.code === 'PREMIUM_MONTHLY';
        return (
          <Card key={p.code} tone={featured ? 'dark' : 'light'}>
            <Row style={{ justifyContent: 'space-between' }}>
              <Text variant="label">{p.name}</Text>
              {featured && <Badge label="Most popular" tone="accent" />}
            </Row>
            <Row style={{ alignItems: 'baseline', gap: 6 }}>
              <RNText style={[numberStyle, !featured && { color: colors.ink }]}>{inr(p.pricePaise)}</RNText>
              <Text variant="caption">{p.kind === 'SUBSCRIPTION' ? 'per month' : `for ${p.durationDays} days`}</Text>
            </Row>
            <Text muted>{p.description}</Text>

            {p.code === 'GROUP_PACKAGE' && (
              <View style={{ gap: 8 }}>
                <Text variant="label">Choose a cohort</Text>
                {data.cohorts.length === 0 && <Text variant="caption">No cohorts open right now.</Text>}
                <Row>
                  {data.cohorts.map((c) => (
                    <Chip
                      key={c.id}
                      label={`${c.name} · ${shortDate(c.startsAt)} · ${c.seatsLeft > 0 ? `${c.seatsLeft} left` : 'waitlist'}`}
                      selected={cohortId === c.id}
                      onPress={() => setCohortId(c.id)}
                    />
                  ))}
                </Row>
                {cohort && (
                  <Text variant="caption">
                    {cohort.schedule} · {cohort.sessionMinutes} min sessions · coach {cohort.trainerName}
                  </Text>
                )}
              </View>
            )}

            {p.purchase.notices.map((n) => (
              <Text key={n} variant="caption">· {n}</Text>
            ))}
            {p.purchase.allowed ? (
              <Button
                title={p.code === 'GROUP_PACKAGE' && cohort?.seatsLeft === 0 ? 'Join waitlist' : `Continue · ${inr(p.pricePaise)}`}
                loading={busy === p.code}
                disabled={!!busy || (p.code === 'GROUP_PACKAGE' && !cohortId)}
                onPress={() => buy(p)}
              />
            ) : (
              <Badge label="Included in your current plan" tone="success" />
            )}
          </Card>
        );
      })}
      <Text variant="caption" style={{ textAlign: 'center' }}>
        Payments in this build are simulated for development. Subscriptions renew monthly until cancelled from your profile.
      </Text>
    </Screen>
  );
}
