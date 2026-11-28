import { Badge, Card, EmptyState, ListItem, Loader, Screen, Text, useApi } from '@gym/ui';
import { inr, shortDate } from '../lib/format';

export default function BillingHistory() {
  const { data, error, reload } = useApi<{ orders: any[] }>('/billing/history');
  if (!data) return <Loader error={error} onRetry={reload} />;
  return (
    <Screen>
      {data.orders.length === 0 ? (
        <EmptyState title="No payments yet" />
      ) : (
        <Card>
          {data.orders.map((o) => (
            <ListItem
              key={o.id}
              title={`${o.product} · ${inr(o.amountPaise)}`}
              subtitle={`${shortDate(o.createdAt)}${o.receipts[0] ? ` · Receipt ${o.receipts[0].number}` : ''}`}
              right={<Badge label={o.status.toLowerCase()} tone={o.status === 'PAID' ? 'success' : o.status === 'REFUNDED' || o.status === 'FAILED' ? 'danger' : 'neutral'} />}
            />
          ))}
        </Card>
      )}
      <Text variant="caption">Need help with a payment? Contact support from your profile.</Text>
    </Screen>
  );
}
