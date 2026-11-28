import { router, Stack, useLocalSearchParams } from 'expo-router';
import { useEffect, useRef, useState } from 'react';
import { Alert, Animated, KeyboardAvoidingView, Platform, ScrollView, TextInput, View } from 'react-native';
import { useSafeAreaInsets } from 'react-native-safe-area-context';
import { api, ApiError, Badge, Banner, Button, Card, Chip, EASE, FadeIn, NATIVE, PressableScale, Row, Text, colors, radius, uid, useApi } from '@gym/ui';
import { localDay } from '../lib/day';
import { MEAL_LABEL, type MealType } from '../lib/tracking';

interface Suggestion {
  type: 'WORKOUT' | 'MEAL';
  id: string;
  slug: string;
  title: string;
  reason: string;
  locked: boolean;
  mealType?: MealType;
}
interface Message {
  id: string;
  role: 'user' | 'assistant';
  content: string;
  suggestions: Suggestion[];
  assumptions: string[];
  safety: 'ESCALATED' | 'FILTERED' | null;
  fallback: boolean;
  aiGenerated: boolean;
  feedback: string | null;
}
interface Usage {
  used: number;
  limit: number;
  remaining: number;
  premium: boolean;
}

const STARTERS = [
  'A 20-minute workout I can do at home',
  'High-protein vegetarian breakfast ideas',
  "I'm tired today. What should I do?",
  'How do I do a squat with good form?',
];

/** AI coach chat (PRD §05): labelled AI guidance, reviewed catalogue actions, feedback and reporting. */
export default function CoachChat() {
  const params = useLocalSearchParams<{ id?: string; q?: string }>();
  const insets = useSafeAreaInsets();
  const [conversationId, setConversationId] = useState<string | undefined>(params.id);
  const [messages, setMessages] = useState<Message[]>([]);
  const [text, setText] = useState('');
  const [sending, setSending] = useState(false);
  const [error, setError] = useState<{ text: string; upgrade?: boolean } | null>(null);
  const [latestUsage, setUsage] = useState<Usage | null>(null);
  const [lastQuestion, setLastQuestion] = useState<string | null>(null);
  const status = useApi<{ usage: Usage; disclaimer: string }>('/me/coach/status');
  const consents = useApi<{ consents: Record<string, boolean> }>('/me/consents');
  const scroll = useRef<React.ComponentRef<typeof ScrollView>>(null);
  const personalised = consents.data?.consents.AI_PERSONALIZATION ?? false;
  const usage = latestUsage ?? status.data?.usage ?? null;

  useEffect(() => {
    if (!params.id) return;
    void api<{ conversation: { messages: Message[] } }>(`/me/coach/conversations/${params.id}`)
      .then((r) => setMessages(r.conversation.messages))
      .catch((e) => setError({ text: (e as Error).message }));
  }, [params.id]);

  useEffect(() => {
    if (params.q && !params.id) void send(params.q);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  async function send(raw: string) {
    const q = raw.trim();
    if (!q || sending) return;
    setSending(true);
    setError(null);
    setText('');
    setLastQuestion(q);
    const pending: Message = { id: `pending-${uid()}`, role: 'user', content: q, suggestions: [], assumptions: [], safety: null, fallback: false, aiGenerated: false, feedback: null };
    setMessages((m) => [...m, pending]);
    try {
      const r = await api<{ conversationId: string; messages: Message[]; usage: Usage }>('/me/coach/messages', { body: { conversationId, text: q } });
      setConversationId(r.conversationId);
      setUsage(r.usage);
      setMessages((m) => [...m.filter((x) => x.id !== pending.id), ...r.messages]);
    } catch (e) {
      setMessages((m) => m.filter((x) => x.id !== pending.id));
      setText(q);
      const err = e as ApiError;
      setError({ text: err.message, upgrade: err.code === 'AI_FREE_LIMIT_REACHED' });
    } finally {
      setSending(false);
    }
  }

  async function togglePersonalisation() {
    await api('/me/consents', { body: { purpose: 'AI_PERSONALIZATION', granted: !personalised } }).catch(() => undefined);
    await consents.reload();
  }

  const last = messages[messages.length - 1];

  return (
    <KeyboardAvoidingView style={{ flex: 1, backgroundColor: colors.canvas }} behavior={Platform.OS === 'ios' ? 'padding' : undefined} keyboardVerticalOffset={Platform.OS === 'ios' ? 90 : 0}>
      <Stack.Screen options={{ title: 'AI coach' }} />
      <ScrollView
        ref={scroll}
        onContentSizeChange={() => scroll.current?.scrollToEnd({ animated: true })}
        contentContainerStyle={{ padding: 12, gap: 10, paddingBottom: 24 }}
        keyboardShouldPersistTaps="handled"
      >
        <Card>
          <Row style={{ justifyContent: 'space-between' }}>
            <Badge label="AI guidance" tone="accent" />
            {usage && <Text variant="caption">{usage.remaining} of {usage.limit} left today</Text>}
          </Row>
          <Text variant="caption">{status.data?.disclaimer ?? 'AI guidance can be wrong and does not replace a doctor, physiotherapist or dietitian.'}</Text>
          <PressableScale accessibilityRole="switch" accessibilityState={{ checked: personalised }} onPress={togglePersonalisation} scaleTo={0.98}>
            <Row style={{ justifyContent: 'space-between', paddingTop: 4 }}>
              <View style={{ flex: 1 }}>
                <Text style={{ fontWeight: '500' }}>Use my profile and recent activity</Text>
                <Text variant="caption">Goals, level, equipment and recent workouts. Never your name or contact details.</Text>
              </View>
              <Toggle on={personalised} />
            </Row>
          </PressableScale>
        </Card>

        {messages.length === 0 && !sending && (
          <View style={{ gap: 8, paddingTop: 6 }}>
            <Text variant="label">Try asking</Text>
            {STARTERS.map((s, i) => (
              <FadeIn key={s} delay={i * 50} distance={6}>
                <PressableScale accessibilityRole="button" onPress={() => send(s)} scaleTo={0.98} style={{ borderWidth: 1, borderColor: colors.line, borderRadius: radius.md, padding: 14 }}>
                  <Text>{s}</Text>
                </PressableScale>
              </FadeIn>
            ))}
          </View>
        )}

        {messages.map((m) => (m.role === 'user' ? <UserBubble key={m.id} text={m.content} /> : <CoachReply key={m.id} m={m} onChange={(f) => setMessages((all) => all.map((x) => (x.id === m.id ? { ...x, feedback: f } : x)))} />))}
        {sending && <Typing />}
        {last?.role === 'assistant' && last.fallback && lastQuestion && !sending && (
          <Button title="Try the AI coach again" variant="secondary" compact onPress={() => send(lastQuestion)} />
        )}
        {error && (
          <View style={{ gap: 6 }}>
            <Banner tone="error" text={error.text} />
            {error.upgrade && <Button title="See Premium" compact onPress={() => router.push('/plans')} />}
          </View>
        )}
      </ScrollView>

      <View style={{ flexDirection: 'row', gap: 8, padding: 10, paddingBottom: 10 + insets.bottom, borderTopWidth: 1, borderTopColor: colors.line, backgroundColor: colors.canvas, alignItems: 'flex-end' }}>
        <TextInput
          accessibilityLabel="Message the coach"
          value={text}
          onChangeText={setText}
          placeholder="Ask about workouts, form or meals…"
          placeholderTextColor={colors.muted}
          multiline
          maxLength={1000}
          style={{ flex: 1, minHeight: 46, maxHeight: 120, borderWidth: 1, borderColor: colors.line, borderRadius: radius.md, paddingHorizontal: 14, paddingVertical: 12, fontSize: 15, color: colors.ink, backgroundColor: colors.surface }}
          onSubmitEditing={() => send(text)}
          blurOnSubmit={false}
        />
        <Button title="Send" compact loading={sending} disabled={!text.trim() || usage?.remaining === 0} onPress={() => send(text)} />
      </View>
    </KeyboardAvoidingView>
  );
}

function Toggle({ on }: { on: boolean }) {
  const t = useRef(new Animated.Value(on ? 1 : 0)).current;
  useEffect(() => {
    Animated.timing(t, { toValue: on ? 1 : 0, duration: 220, easing: EASE, useNativeDriver: NATIVE }).start();
  }, [on, t]);
  return (
    <View style={{ width: 46, height: 28, borderRadius: 14, backgroundColor: on ? colors.accent : colors.brickRaised, padding: 3 }}>
      <Animated.View style={{ width: 22, height: 22, borderRadius: 11, backgroundColor: on ? colors.brick : colors.onBrickMuted, transform: [{ translateX: t.interpolate({ inputRange: [0, 1], outputRange: [0, 18] }) }] }} />
    </View>
  );
}

function UserBubble({ text }: { text: string }) {
  return (
    <FadeIn distance={6}>
      <View style={{ alignSelf: 'flex-end', maxWidth: '85%', backgroundColor: colors.brick, borderRadius: 18, borderBottomRightRadius: 6, paddingHorizontal: 14, paddingVertical: 10 }}>
        <Text style={{ color: colors.onBrick }}>{text}</Text>
      </View>
    </FadeIn>
  );
}

/** Three dots that rise one after another while the coach is thinking. */
function Typing() {
  const dots = useRef([0, 1, 2].map(() => new Animated.Value(0))).current;
  useEffect(() => {
    const loop = Animated.loop(
      Animated.stagger(140, dots.map((d) => Animated.sequence([
        Animated.timing(d, { toValue: 1, duration: 280, easing: EASE, useNativeDriver: NATIVE }),
        Animated.timing(d, { toValue: 0, duration: 280, easing: EASE, useNativeDriver: NATIVE }),
      ]))),
    );
    loop.start();
    return () => loop.stop();
  }, [dots]);
  return (
    <View accessibilityLabel="The coach is typing" style={{ alignSelf: 'flex-start', flexDirection: 'row', gap: 5, backgroundColor: colors.surface, borderRadius: 18, paddingHorizontal: 16, paddingVertical: 14 }}>
      {dots.map((d, i) => (
        <Animated.View key={i} style={{ width: 7, height: 7, borderRadius: 4, backgroundColor: colors.ink, opacity: d.interpolate({ inputRange: [0, 1], outputRange: [0.3, 1] }), transform: [{ translateY: d.interpolate({ inputRange: [0, 1], outputRange: [0, -4] }) }] }} />
      ))}
    </View>
  );
}

function CoachReply({ m, onChange }: { m: Message; onChange: (rating: string) => void }) {
  const [reporting, setReporting] = useState(false);
  const [reason, setReason] = useState<string | null>(null);
  const [comment, setComment] = useState('');
  const [note, setNote] = useState<string | null>(null);
  const [added, setAdded] = useState<string | null>(null);

  async function rate(rating: 'HELPFUL' | 'NOT_HELPFUL' | 'REPORT') {
    try {
      await api(`/me/coach/messages/${m.id}/feedback`, { body: { rating, ...(reason ? { reason } : {}), ...(comment.trim() ? { comment: comment.trim() } : {}) } });
      onChange(rating);
      setReporting(false);
      setNote(rating === 'REPORT' ? 'Thanks. A person on our team will review this reply.' : 'Thanks for the feedback.');
    } catch (e) {
      setNote((e as Error).message);
    }
  }

  function addMeal(s: Suggestion) {
    const mealType = (s.mealType ?? 'snack') as MealType;
    const run = async () => {
      try {
        await api('/me/diary', { body: { clientId: uid(), day: localDay(), mealType, mealId: s.id, servings: 1 } });
        setAdded(s.id);
      } catch (e) {
        setNote((e as Error).message);
      }
    };
    const msg = `Add 1 serving of ${s.title} to today's ${MEAL_LABEL[mealType].toLowerCase()}?`;
    if (Platform.OS === 'web') return void (globalThis.confirm?.(msg) && run());
    Alert.alert('Add to food diary?', msg, [{ text: 'Cancel', style: 'cancel' }, { text: 'Add', onPress: () => void run() }]);
  }

  const escalated = m.safety === 'ESCALATED';
  return (
    <FadeIn distance={8}>
      <Card tone={escalated ? 'accent' : 'light'} style={{ alignSelf: 'stretch', borderBottomLeftRadius: 8 }}>
        <Row>
          <Badge label={m.fallback ? 'Library picks' : m.aiGenerated ? 'AI coach' : 'Safety note'} tone={m.aiGenerated ? 'accent' : 'neutral'} />
          {escalated && <Badge label="Check with a professional" tone="danger" />}
        </Row>
        <Text>{m.content}</Text>
        {m.assumptions.length > 0 && <Text variant="caption">Assumed: {m.assumptions.join(' · ')}</Text>}

        {m.suggestions.map((s) => (
          <View key={`${s.type}${s.slug}`} style={{ flexDirection: 'row', alignItems: 'center', gap: 10, borderTopWidth: 1, borderTopColor: colors.line, paddingTop: 10 }}>
            <View style={{ flex: 1, gap: 2 }}>
              <Text style={{ fontWeight: '500' }}>{s.title}</Text>
              <Text variant="caption">{s.reason}</Text>
            </View>
            {s.locked ? (
              <Button title="Premium" variant="premium" compact onPress={() => router.push('/plans')} />
            ) : s.type === 'WORKOUT' ? (
              <Button title="Open" compact onPress={() => router.push(`/workout/${s.slug}`)} />
            ) : added === s.id ? (
              <Badge label="Added" tone="success" />
            ) : (
              <Button title="Add to diary" compact onPress={() => addMeal(s)} />
            )}
          </View>
        ))}

        {m.aiGenerated && (
          <Row style={{ paddingTop: 4 }}>
            <Chip label="👍 Helpful" selected={m.feedback === 'HELPFUL'} onPress={() => rate('HELPFUL')} />
            <Chip label="👎 Not helpful" selected={m.feedback === 'NOT_HELPFUL'} onPress={() => rate('NOT_HELPFUL')} />
            <Chip label="⚑ Report" selected={m.feedback === 'REPORT' || reporting} onPress={() => setReporting(!reporting)} />
          </Row>
        )}
        {reporting && (
          <View style={{ gap: 8 }}>
            <Text variant="label">What’s wrong with this reply?</Text>
            <Row>
              {[['unsafe', 'Unsafe'], ['incorrect', 'Incorrect'], ['inappropriate', 'Inappropriate'], ['other', 'Other']].map(([v, l]) => (
                <Chip key={v} label={l} selected={reason === v} onPress={() => setReason(v)} />
              ))}
            </Row>
            <TextInput
              accessibilityLabel="Details (optional)"
              value={comment}
              onChangeText={setComment}
              maxLength={500}
              placeholder="Details (optional)"
              placeholderTextColor={colors.muted}
              style={{ borderWidth: 1, borderColor: colors.line, borderRadius: radius.md, padding: 12, color: colors.ink }}
            />
            <Button title="Send report" compact disabled={!reason} onPress={() => rate('REPORT')} />
          </View>
        )}
        {note && <Text variant="caption">{note}</Text>}
      </Card>
    </FadeIn>
  );
}
