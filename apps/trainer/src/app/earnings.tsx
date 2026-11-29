import { Stack, useFocusEffect } from 'expo-router';
import { useCallback, useState } from 'react';
import { Text as RNText, View } from 'react-native';
import { formatInr } from '@gym/shared';
import { api, Badge, Banner, Button, Card, Chip, Input, Joined, Loader, numberStyle, Row, Screen, Text, colors, useApi } from '@gym/ui';

interface Statement {
  policyNote: string;
  totals: { gross: number; commission: number; adjustments: number; tax: number; net: number; pending: number; eligible: number; held: number; paid: number; failed: number };
  entries: Array<{ id: string; kind: string; description: string; grossPaise: number; commissionPaise: number; adjustmentPaise: number; netPaise: number; status: string; eligibleAt: string | null; heldReason: string | null; createdAt: string }>;
  payouts: Array<{ id: string; amountPaise: number; status: string; paidAt: string | null; failureReason: string | null; createdAt: string }>;
  account: null | { method: string; maskedLabel: string; verifiedAt: string };
}

const STATUS_TONE: Record<string, 'success' | 'danger' | 'accent' | 'neutral'> = { PAID: 'success', FAILED: 'danger', HELD: 'danger', REVERSED: 'neutral', ELIGIBLE: 'accent', PENDING: 'neutral', PROCESSING: 'accent' };

/** Earnings and payouts (PRD §08): gross, commission, adjustments, net, payout status, disputes. */
export default function Earnings() {
  const { data, error, reload } = useApi<Statement>('/trainer/earnings');
  const [editing, setEditing] = useState(false);
  const [disputeFor, setDisputeFor] = useState<string | null>(null);
  const [disputeText, setDisputeText] = useState('');
  const [msg, setMsg] = useState<{ tone: 'error' | 'success'; text: string } | null>(null);
  useFocusEffect(useCallback(() => void reload(), [reload]));
  if (!data) return <Loader error={error} onRetry={reload} />;
  const t = data.totals;

  async function dispute(entryId: string) {
    setMsg(null);
    try {
      await api('/trainer/support', { body: { kind: 'PAYOUT_DISPUTE', subject: 'Earnings query', body: disputeText.trim(), ledgerEntryId: entryId } });
      setMsg({ tone: 'success', text: 'Dispute raised. That amount is held until finance replies.' });
      setDisputeFor(null);
      setDisputeText('');
      await reload();
    } catch (e) {
      setMsg({ tone: 'error', text: (e as Error).message });
    }
  }

  return (
    <Screen>
      <Stack.Screen options={{ headerShown: true, title: 'Earnings' }} />
      <Joined>
        <Card>
          <Text variant="label">Net earnings</Text>
          <RNText style={[numberStyle, { fontSize: 38, lineHeight: 42 }]}>{formatInr(t.net)}</RNText>
          <Text variant="caption">Gross {formatInr(t.gross)} · commission −{formatInr(t.commission)}{t.adjustments ? ` · adjustments ${formatInr(t.adjustments)}` : ''}{t.tax ? ` · tax −${formatInr(t.tax)}` : ''}</Text>
        </Card>
        <Card style={{ flexDirection: 'row', flexWrap: 'wrap', rowGap: 12 }}>
          {([['Pending', t.pending], ['Ready to pay', t.eligible], ['Held', t.held], ['Paid', t.paid]] as const).map(([label, v]) => (
            <View key={label} style={{ width: '50%' }}>
              <Text variant="caption">{label}</Text>
              <RNText style={[numberStyle, { fontSize: 22, lineHeight: 26 }]}>{formatInr(v)}</RNText>
            </View>
          ))}
        </Card>
      </Joined>
      <Banner text={data.policyNote} />
      {msg && <Banner tone={msg.tone} text={msg.text} />}

      <Card tone="light">
        <Text variant="label">Payout details</Text>
        {data.account && !editing ? (
          <Row style={{ justifyContent: 'space-between' }}>
            <Text>{data.account.maskedLabel}</Text>
            <Button title="Change" variant="ghost" compact onPress={() => setEditing(true)} />
          </Row>
        ) : (
          <PayoutForm onSaved={() => { setEditing(false); void reload(); }} />
        )}
        <Text variant="caption">Only a masked version is stored. Payouts go to this account after the 7-day hold.</Text>
      </Card>

      <Card tone="light">
        <Text variant="label">Payouts</Text>
        {data.payouts.length === 0 && <Text variant="caption">No payouts yet.</Text>}
        {data.payouts.map((p) => (
          <Row key={p.id} style={{ justifyContent: 'space-between', paddingVertical: 6 }}>
            <View>
              <Text style={{ fontWeight: '500' }}>{formatInr(p.amountPaise)}</Text>
              <Text variant="caption">{new Date(p.paidAt ?? p.createdAt).toLocaleDateString('en-IN')}{p.failureReason ? ` · ${p.failureReason}` : ''}</Text>
            </View>
            <Badge label={p.status.toLowerCase()} tone={STATUS_TONE[p.status] ?? 'neutral'} />
          </Row>
        ))}
      </Card>

      <Card tone="light">
        <Text variant="label">Statement</Text>
        {data.entries.length === 0 && <Text variant="caption">Earnings are added after each completed session.</Text>}
        {data.entries.map((e) => (
          <View key={e.id} style={{ paddingVertical: 8, borderTopWidth: 1, borderTopColor: colors.line, gap: 4 }}>
            <Row style={{ justifyContent: 'space-between' }}>
              <Text style={{ flex: 1, fontWeight: '500' }}>{e.description}</Text>
              <Text style={{ fontWeight: '600' }}>{formatInr(e.netPaise)}</Text>
            </Row>
            <Row style={{ justifyContent: 'space-between' }}>
              <Text variant="caption">
                {e.kind === 'ADJUSTMENT' ? 'Adjustment' : `${formatInr(e.grossPaise)} − ${formatInr(e.commissionPaise)} commission`}
                {e.status === 'PENDING' && e.eligibleAt ? ` · payable from ${new Date(e.eligibleAt).toLocaleDateString('en-IN')}` : ''}
                {e.heldReason ? ` · ${e.heldReason}` : ''}
              </Text>
              <Badge label={e.status.toLowerCase()} tone={STATUS_TONE[e.status] ?? 'neutral'} />
            </Row>
            {['PENDING', 'ELIGIBLE', 'PAID', 'FAILED'].includes(e.status) && disputeFor !== e.id && (
              <Button title="Question this" variant="ghost" compact onPress={() => setDisputeFor(e.id)} />
            )}
            {disputeFor === e.id && (
              <View style={{ gap: 6 }}>
                <Input label="What's wrong?" value={disputeText} onChangeText={setDisputeText} maxLength={2000} />
                <Row>
                  <Button title="Raise dispute" compact disabled={disputeText.trim().length < 5} onPress={() => dispute(e.id)} />
                  <Button title="Cancel" variant="ghost" compact onPress={() => setDisputeFor(null)} />
                </Row>
              </View>
            )}
          </View>
        ))}
      </Card>
    </Screen>
  );
}

function PayoutForm({ onSaved }: { onSaved: () => void }) {
  const [method, setMethod] = useState<'UPI' | 'BANK'>('UPI');
  const [upiId, setUpiId] = useState('');
  const [account, setAccount] = useState('');
  const [ifsc, setIfsc] = useState('');
  const [busy, setBusy] = useState(false);
  const [err, setErr] = useState<string | null>(null);
  async function save() {
    setBusy(true);
    setErr(null);
    try {
      await api('/trainer/payout-account', { method: 'PUT', body: method === 'UPI' ? { method, upiId: upiId.trim() } : { method, accountNumber: account.trim(), ifsc: ifsc.trim().toUpperCase() } });
      onSaved();
    } catch (e) {
      setErr((e as Error).message);
    } finally {
      setBusy(false);
    }
  }
  return (
    <View style={{ gap: 8 }}>
      <Row>
        <Chip label="UPI" selected={method === 'UPI'} onPress={() => setMethod('UPI')} />
        <Chip label="Bank account" selected={method === 'BANK'} onPress={() => setMethod('BANK')} />
      </Row>
      {method === 'UPI' ? (
        <Input label="UPI ID" value={upiId} onChangeText={setUpiId} autoCapitalize="none" placeholder="name@bank" />
      ) : (
        <>
          <Input label="Account number" value={account} onChangeText={setAccount} keyboardType="number-pad" secureTextEntry />
          <Input label="IFSC" value={ifsc} onChangeText={setIfsc} autoCapitalize="characters" placeholder="HDFC0001234" />
        </>
      )}
      {err && <Banner tone="error" text={err} />}
      <Button title="Verify and save" compact loading={busy} onPress={save} />
    </View>
  );
}
