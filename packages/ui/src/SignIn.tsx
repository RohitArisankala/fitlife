import { useState } from 'react';
import { KeyboardAvoidingView, Platform } from 'react-native';
import { useAuth } from './auth';
import { Banner, Button, Card, Input, Screen, Text, TopBar } from './components';

/** Shared OTP sign-in screen (mobile number or email). */
export function SignIn({ wordmark, title, subtitle }: { wordmark: string; title: string; subtitle: string }) {
  const { requestCode, verifyCode } = useAuth();
  const [identifier, setIdentifier] = useState('');
  const [code, setCode] = useState('');
  const [step, setStep] = useState<'id' | 'code'>('id');
  const [devCode, setDevCode] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);

  async function send() {
    setBusy(true);
    setError(null);
    try {
      const r = await requestCode(identifier.trim());
      setDevCode(r.devCode ?? null);
      setCode('');
      setStep('code');
    } catch (e) {
      setError((e as Error).message);
    } finally {
      setBusy(false);
    }
  }

  async function verify() {
    setBusy(true);
    setError(null);
    try {
      await verifyCode(identifier.trim(), code.trim());
    } catch (e) {
      setError((e as Error).message);
    } finally {
      setBusy(false);
    }
  }

  return (
    <KeyboardAvoidingView style={{ flex: 1 }} behavior={Platform.OS === 'ios' ? 'padding' : undefined}>
      <Screen safeTop>
        <TopBar wordmark={wordmark} />
        <Card style={{ paddingVertical: 28, minHeight: 220, justifyContent: 'flex-end' }}>
          <Text variant="display">{title}</Text>
          <Text muted>{subtitle}</Text>
        </Card>
        <Card tone="light">
          {step === 'id' ? (
            <>
              <Input
                label="Mobile number or email"
                value={identifier}
                onChangeText={setIdentifier}
                autoCapitalize="none"
                autoComplete="email"
                keyboardType="email-address"
                placeholder="+919876543210 or you@example.com"
              />
              <Button title="Send code" onPress={send} loading={busy} disabled={identifier.trim().length < 5} />
            </>
          ) : (
            <>
              <Input
                label="6-digit code"
                hint={`Sent to ${identifier}`}
                value={code}
                onChangeText={setCode}
                keyboardType="number-pad"
                autoComplete="one-time-code"
                maxLength={6}
              />
              {devCode && <Banner text={`Development code: ${devCode}`} />}
              <Button title="Continue" onPress={verify} loading={busy} disabled={code.length !== 6} />
              <Button title="Use a different number or email" variant="ghost" onPress={() => setStep('id')} />
            </>
          )}
          {error && <Banner tone="error" text={error} />}
        </Card>
        <Text variant="caption" style={{ textAlign: 'center' }}>
          By continuing you agree to the Terms and Privacy Policy.
        </Text>
      </Screen>
    </KeyboardAvoidingView>
  );
}
