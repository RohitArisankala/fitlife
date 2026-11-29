import { useCallback, useEffect, useRef, useState } from 'react';
import { ActivityIndicator, Image, Modal, Pressable, ScrollView, Switch, Text as RNText, TextInput, View } from 'react-native';
import { useSafeAreaInsets } from 'react-native-safe-area-context';
import { api, ApiError, uid } from './api';
import { Badge, Banner, Button, Card, Chip, colors, EmptyState, Loader, radius, Row, Text } from './components';
import { useApi } from './hooks';
import { pickAndUploadPhoto } from './media';
import { FadeIn, PressableScale } from './motion';

const ago = (iso: string) => {
  const s = (Date.now() - new Date(iso).getTime()) / 1000;
  if (s < 60) return 'now';
  if (s < 3600) return `${Math.floor(s / 60)}m`;
  if (s < 86400) return `${Math.floor(s / 3600)}h`;
  return new Date(iso).toLocaleDateString('en-IN', { day: 'numeric', month: 'short' });
};

// ───────── Report sheet ─────────

const REASONS: Array<[string, string]> = [
  ['harassment', 'Harassment or bullying'],
  ['off_platform', 'Asking to pay or talk outside the app'],
  ['spam', 'Spam or selling'],
  ['inappropriate', 'Inappropriate content'],
  ['unsafe', 'Unsafe advice'],
  ['other', 'Something else'],
];

export function ReportSheet({ target, onClose }: { target: { kind: 'POST' | 'COMMENT' | 'MESSAGE' | 'USER'; id: string } | null; onClose: () => void }) {
  const insets = useSafeAreaInsets();
  const [reason, setReason] = useState<string | null>(null);
  const [details, setDetails] = useState('');
  const [busy, setBusy] = useState(false);
  const [done, setDone] = useState<string | null>(null);
  const close = () => {
    setReason(null);
    setDetails('');
    setDone(null);
    onClose();
  };
  async function send() {
    if (!target || !reason) return;
    setBusy(true);
    try {
      const r = await api<{ message: string }>('/reports', { body: { targetKind: target.kind, targetId: target.id, reason, ...(details.trim() ? { details: details.trim() } : {}) } });
      setDone(r.message);
    } catch (e) {
      setDone((e as Error).message);
    } finally {
      setBusy(false);
    }
  }
  return (
    <Modal visible={!!target} transparent animationType="slide" onRequestClose={close}>
      <Pressable style={{ flex: 1, backgroundColor: 'rgba(0,0,0,0.35)' }} onPress={close} />
      <View style={{ backgroundColor: colors.canvas, borderTopLeftRadius: 24, borderTopRightRadius: 24, padding: 18, paddingBottom: insets.bottom + 18, gap: 10 }}>
        <Text variant="heading">Report</Text>
        {done ? (
          <>
            <Text>{done}</Text>
            <Button title="Done" onPress={close} />
          </>
        ) : (
          <>
            <Text variant="caption">Reports are private. Moderators review them against the community guidelines.</Text>
            <Row>{REASONS.map(([k, l]) => <Chip key={k} label={l} selected={reason === k} onPress={() => setReason(k)} />)}</Row>
            <TextInput value={details} onChangeText={setDetails} placeholder="Anything else we should know? (optional)" placeholderTextColor={colors.muted} maxLength={500}
              style={{ borderWidth: 1, borderColor: colors.line, borderRadius: radius.md, padding: 12, color: colors.ink }} />
            <Button title="Send report" loading={busy} disabled={!reason} onPress={send} />
            <Button title="Cancel" variant="ghost" compact onPress={close} />
          </>
        )}
      </View>
    </Modal>
  );
}

// ───────── Chat ─────────

interface ConversationRow { id: string; kind: 'DIRECT' | 'COHORT'; title: string; canPost: boolean; unread: number; last: null | { body: string; at: string; mine: boolean } }

export function ChatList({ onOpen, emptyText }: { onOpen: (id: string) => void; emptyText: string }) {
  const { data, error, reload } = useApi<{ conversations: ConversationRow[] }>('/chat/conversations');
  useEffect(() => {
    const t = setInterval(() => void reload(), 15000);
    return () => clearInterval(t);
  }, [reload]);
  if (!data) return <Loader error={error} onRetry={reload} />;
  if (data.conversations.length === 0) return <EmptyState title="No conversations yet" body={emptyText} />;
  return (
    <View style={{ gap: 8 }}>
      {data.conversations.map((c, i) => (
        <FadeIn key={c.id} delay={i * 30} distance={6}>
          <PressableScale accessibilityRole="button" onPress={() => onOpen(c.id)} scaleTo={0.98}
            style={{ flexDirection: 'row', alignItems: 'center', gap: 12, padding: 14, borderRadius: 18, borderWidth: 1, borderColor: c.unread ? colors.brick : colors.line, backgroundColor: colors.canvas }}>
            <View style={{ width: 44, height: 44, borderRadius: 22, backgroundColor: c.kind === 'COHORT' ? colors.accent : colors.brick, alignItems: 'center', justifyContent: 'center' }}>
              <RNText style={{ color: c.kind === 'COHORT' ? colors.accentInk : colors.onBrick, fontWeight: '700', fontSize: 16 }}>{c.kind === 'COHORT' ? '👥' : c.title.slice(0, 1).toUpperCase()}</RNText>
            </View>
            <View style={{ flex: 1, gap: 2 }}>
              <Row style={{ justifyContent: 'space-between', flexWrap: 'nowrap' }}>
                <Text style={{ fontWeight: c.unread ? '700' : '500', flex: 1 }} numberOfLines={1}>{c.title}</Text>
                {c.last && <Text variant="caption">{ago(c.last.at)}</Text>}
              </Row>
              <Text variant="caption" numberOfLines={1}>{c.last ? `${c.last.mine ? 'You: ' : ''}${c.last.body}` : c.canPost ? 'Say hello 👋' : 'Closed'}</Text>
            </View>
            {c.unread > 0 && (
              <View style={{ minWidth: 22, height: 22, borderRadius: 11, backgroundColor: colors.brick, alignItems: 'center', justifyContent: 'center', paddingHorizontal: 6 }}>
                <RNText style={{ color: colors.onBrick, fontSize: 12, fontWeight: '700' }}>{c.unread}</RNText>
              </View>
            )}
          </PressableScale>
        </FadeIn>
      ))}
    </View>
  );
}

interface Msg { id: string; kind: 'TEXT' | 'IMAGE' | 'SYSTEM'; body: string; removed: boolean; imageUrl: string | null; senderId: string; senderName: string; mine: boolean; createdAt: string; status?: 'sent' | 'delivered' | 'read'; pending?: boolean; failed?: string }
interface Thread { conversation: { id: string; kind: 'DIRECT' | 'COHORT'; title: string | null; membersCanPost: boolean }; access: { role: 'MEMBER' | 'TRAINER'; canRead: boolean; canPost: boolean }; messages: Msg[] }

/** A conversation: polls for new messages while open, shows delivered/read ticks, photos and reporting. */
export function ChatThread({ conversationId, onTitle }: { conversationId: string; onTitle?: (t: string) => void }) {
  const insets = useSafeAreaInsets();
  const [thread, setThread] = useState<Thread | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [text, setText] = useState('');
  const [busy, setBusy] = useState(false);
  const [notice, setNotice] = useState<string | null>(null);
  const [report, setReport] = useState<{ kind: 'MESSAGE'; id: string } | null>(null);
  const scroll = useRef<React.ComponentRef<typeof ScrollView>>(null);
  const latest = useRef<string | null>(null);

  const load = useCallback(async () => {
    try {
      const r = await api<Thread>(`/chat/conversations/${conversationId}/messages?take=60`);
      setThread(r);
      latest.current = r.messages.at(-1)?.createdAt ?? null;
      onTitle?.(r.conversation.title ?? '');
      void api(`/chat/conversations/${conversationId}/read`, { body: {} }).catch(() => undefined);
    } catch (e) {
      setError((e as Error).message);
    }
  }, [conversationId, onTitle]);

  useEffect(() => {
    void load();
    // Simple polling while the conversation is open; push notifications cover the rest.
    const t = setInterval(() => void load(), 4000);
    return () => clearInterval(t);
  }, [load]);

  async function send(body: { body?: string; mediaId?: string }, preview?: string) {
    const clientId = uid();
    const optimistic: Msg = { id: clientId, kind: body.mediaId ? 'IMAGE' : 'TEXT', body: body.body ?? '', removed: false, imageUrl: preview ?? null, senderId: 'me', senderName: 'You', mine: true, createdAt: new Date().toISOString(), pending: true };
    setThread((t) => (t ? { ...t, messages: [...t.messages, optimistic] } : t));
    setNotice(null);
    try {
      await api(`/chat/conversations/${conversationId}/messages`, { body: { clientId, ...body } });
      await load();
    } catch (e) {
      const err = e as ApiError;
      setThread((t) => (t ? { ...t, messages: t.messages.filter((m) => m.id !== clientId) } : t));
      if (body.body) setText(body.body);
      setNotice(err.message);
    }
  }

  async function sendText() {
    const body = text.trim();
    if (!body) return;
    setText('');
    await send({ body });
  }

  async function sendPhoto() {
    setBusy(true);
    setNotice(null);
    try {
      const p = await pickAndUploadPhoto('CHAT');
      if (p) await send({ mediaId: p.mediaId }, p.localUri);
    } catch (e) {
      setNotice((e as Error).message);
    } finally {
      setBusy(false);
    }
  }

  if (!thread) return <Loader error={error} onRetry={load} />;
  const group = thread.conversation.kind === 'COHORT';
  return (
    <View style={{ flex: 1, backgroundColor: colors.canvas }}>
      {group && thread.access.role === 'TRAINER' && (
        <Row style={{ justifyContent: 'space-between', paddingHorizontal: 14, paddingVertical: 8, borderBottomWidth: 1, borderBottomColor: colors.line }}>
          <Text variant="caption">Members can post</Text>
          <Switch
            value={thread.conversation.membersCanPost}
            onValueChange={async (v) => {
              await api(`/chat/conversations/${conversationId}/settings`, { method: 'PUT', body: { membersCanPost: v } }).catch((e) => setNotice((e as Error).message));
              void load();
            }}
          />
        </Row>
      )}
      <ScrollView ref={scroll} onContentSizeChange={() => scroll.current?.scrollToEnd({ animated: true })} contentContainerStyle={{ padding: 12, gap: 6 }}>
        <Text variant="caption" style={{ textAlign: 'center', marginBottom: 6 }}>Messages stay inside FitLife. Never share phone numbers or pay outside the app.</Text>
        {thread.messages.map((m) =>
          m.kind === 'SYSTEM' ? (
            <Text key={m.id} variant="caption" style={{ textAlign: 'center', marginVertical: 4 }}>{m.body}</Text>
          ) : (
            <Pressable key={m.id} onLongPress={() => !m.mine && !m.removed && setReport({ kind: 'MESSAGE', id: m.id })} style={{ alignSelf: m.mine ? 'flex-end' : 'flex-start', maxWidth: '82%' }}>
              {group && !m.mine && <Text variant="caption" style={{ marginLeft: 6, marginBottom: 2 }}>{m.senderName}</Text>}
              <View style={{ backgroundColor: m.mine ? colors.brick : colors.surface, borderRadius: 18, borderBottomRightRadius: m.mine ? 6 : 18, borderBottomLeftRadius: m.mine ? 18 : 6, padding: m.imageUrl ? 4 : 12, opacity: m.pending ? 0.6 : 1 }}>
                {m.removed ? (
                  <RNText style={{ color: m.mine ? colors.onBrickMuted : colors.muted, fontStyle: 'italic', padding: 8 }}>Message removed by moderators</RNText>
                ) : (
                  <>
                    {m.imageUrl && <Image source={{ uri: m.imageUrl }} style={{ width: 220, height: 220, borderRadius: 14 }} resizeMode="cover" accessibilityLabel="Photo" />}
                    {!!m.body && <RNText style={{ color: m.mine ? colors.onBrick : colors.ink, fontSize: 15, lineHeight: 21, padding: m.imageUrl ? 8 : 0 }}>{m.body}</RNText>}
                  </>
                )}
              </View>
              <Text variant="caption" style={{ alignSelf: m.mine ? 'flex-end' : 'flex-start', marginHorizontal: 6, marginTop: 2 }}>
                {ago(m.createdAt)}{m.mine ? (m.pending ? ' · sending' : m.status === 'read' ? ' · read ✓✓' : m.status === 'delivered' ? ' · delivered ✓✓' : ' · sent ✓') : ''}
              </Text>
            </Pressable>
          ),
        )}
        {thread.messages.length === 0 && <EmptyState title="Start the conversation" body="Questions about your plan, sessions or form — your coach replies here." />}
      </ScrollView>
      {notice && <View style={{ paddingHorizontal: 12 }}><Banner tone="error" text={notice} /></View>}
      {thread.access.canPost ? (
        <View style={{ flexDirection: 'row', gap: 8, padding: 10, paddingBottom: 10 + insets.bottom, borderTopWidth: 1, borderTopColor: colors.line, alignItems: 'flex-end' }}>
          <PressableScale accessibilityRole="button" accessibilityLabel="Attach a photo" onPress={sendPhoto} disabled={busy} style={{ width: 46, height: 46, borderRadius: 23, borderWidth: 1, borderColor: colors.line, alignItems: 'center', justifyContent: 'center' }}>
            {busy ? <ActivityIndicator color={colors.ink} /> : <RNText style={{ fontSize: 20 }}>🖼</RNText>}
          </PressableScale>
          <TextInput accessibilityLabel="Message" value={text} onChangeText={setText} placeholder="Message" placeholderTextColor={colors.muted} multiline maxLength={2000}
            style={{ flex: 1, minHeight: 46, maxHeight: 120, borderWidth: 1, borderColor: colors.line, borderRadius: radius.md, paddingHorizontal: 14, paddingVertical: 12, fontSize: 15, color: colors.ink, backgroundColor: colors.surface }} />
          <Button title="Send" compact disabled={!text.trim()} onPress={sendText} />
        </View>
      ) : (
        <View style={{ padding: 14, paddingBottom: 14 + insets.bottom, borderTopWidth: 1, borderTopColor: colors.line }}>
          <Text variant="caption" style={{ textAlign: 'center' }}>{group && !thread.conversation.membersCanPost ? 'Only your trainer can post here right now.' : 'This conversation is closed. Your history stays here.'}</Text>
        </View>
      )}
      <ReportSheet target={report} onClose={() => setReport(null)} />
    </View>
  );
}

// ───────── Community ─────────

interface Perms { read: boolean; post: boolean; comment: boolean; announce: boolean; reason?: string }
interface CommunityRow { id: string; kind: 'MAIN' | 'PROGRAMME' | 'TRAINER'; name: string; description: string | null; perms: Perms }
interface PostCardData { id: string; kind: string; body: string; images: string[]; author: { id: string; name: string; trainer: boolean; staff: boolean }; mine: boolean; underReview: boolean; cheers: number; myReaction: string | null; comments: number; createdAt: string }

export function PostCard({ post, onOpen, onChanged, onReport }: { post: PostCardData; onOpen?: () => void; onChanged: () => void; onReport: (t: { kind: 'POST'; id: string }) => void }) {
  const [cheers, setCheers] = useState(post.cheers);
  const [mine, setMine] = useState(post.myReaction);
  async function cheer() {
    const next = mine ? null : 'CHEER';
    setMine(next);
    setCheers((c) => c + (next ? 1 : -1));
    await api(`/community/posts/${post.id}/reaction`, { method: 'PUT', body: { kind: next } }).catch(() => undefined);
  }
  async function remove() {
    await api(`/community/posts/${post.id}`, { method: 'DELETE' }).catch(() => undefined);
    onChanged();
  }
  const achievement = post.kind === 'ACHIEVEMENT';
  return (
    <Card tone={achievement ? 'accent' : post.kind === 'ANNOUNCEMENT' ? 'dark' : 'light'}>
      <Row style={{ justifyContent: 'space-between', flexWrap: 'nowrap' }}>
        <Row style={{ flex: 1 }}>
          <Text style={{ fontWeight: '600' }}>{post.author.name}</Text>
          {post.author.trainer && <Badge label="Trainer" tone="accent" />}
          {post.author.staff && <Badge label="Team" />}
          {post.kind === 'ANNOUNCEMENT' && <Badge label="Announcement" tone="accent" />}
        </Row>
        <Text variant="caption">{ago(post.createdAt)}</Text>
      </Row>
      {post.underReview && <Badge label="Under review" tone="danger" />}
      <Text onPress={onOpen}>{post.body}</Text>
      {post.images.length > 0 && (
        <View style={{ flexDirection: 'row', flexWrap: 'wrap', gap: 6 }}>
          {post.images.map((u) => <Image key={u} source={{ uri: u }} style={{ width: post.images.length === 1 ? '100%' : '48.5%', aspectRatio: post.images.length === 1 ? 4 / 3 : 1, borderRadius: 14 }} resizeMode="cover" accessibilityLabel="Post photo" />)}
        </View>
      )}
      <Row style={{ justifyContent: 'space-between' }}>
        <Row>
          <Chip label={`${mine ? '💪' : '👏'} ${cheers}`} selected={!!mine} onPress={cheer} />
          {onOpen && <Chip label={`💬 ${post.comments}`} onPress={onOpen} />}
        </Row>
        {post.mine ? <Button title="Delete" variant="ghost" compact onPress={remove} /> : <Button title="Report" variant="ghost" compact onPress={() => onReport({ kind: 'POST', id: post.id })} />}
      </Row>
    </Card>
  );
}

function Composer({ communityId, canAnnounce, onPosted }: { communityId: string; canAnnounce: boolean; onPosted: () => void }) {
  const [body, setBody] = useState('');
  const [photos, setPhotos] = useState<Array<{ mediaId: string; localUri: string }>>([]);
  const [announce, setAnnounce] = useState(false);
  const [busy, setBusy] = useState(false);
  const [msg, setMsg] = useState<string | null>(null);
  async function addPhoto() {
    setMsg(null);
    try {
      const p = await pickAndUploadPhoto('POST');
      if (p) setPhotos((x) => [...x, p].slice(0, 4));
    } catch (e) {
      setMsg((e as Error).message);
    }
  }
  async function post() {
    setBusy(true);
    setMsg(null);
    try {
      await api(`/community/${communityId}/posts`, { body: { body: body.trim(), mediaIds: photos.map((p) => p.mediaId), kind: announce ? 'ANNOUNCEMENT' : 'POST' } });
      setBody('');
      setPhotos([]);
      setAnnounce(false);
      onPosted();
    } catch (e) {
      setMsg((e as Error).message);
    } finally {
      setBusy(false);
    }
  }
  return (
    <Card tone="light">
      <TextInput value={body} onChangeText={setBody} multiline maxLength={2000} placeholder="Share your progress, a question or some encouragement…" placeholderTextColor={colors.muted}
        style={{ minHeight: 70, textAlignVertical: 'top', color: colors.ink, fontSize: 15 }} accessibilityLabel="New post" />
      {photos.length > 0 && (
        <Row>
          {photos.map((p) => (
            <Pressable key={p.mediaId} onPress={() => setPhotos((x) => x.filter((y) => y.mediaId !== p.mediaId))} accessibilityLabel="Remove photo">
              <Image source={{ uri: p.localUri }} style={{ width: 64, height: 64, borderRadius: 10 }} />
            </Pressable>
          ))}
        </Row>
      )}
      {msg && <Banner tone="error" text={msg} />}
      <Row style={{ justifyContent: 'space-between' }}>
        <Row>
          <Chip label="🖼 Photo" onPress={addPhoto} />
          {canAnnounce && <Chip label="📣 Announcement" selected={announce} onPress={() => setAnnounce(!announce)} />}
        </Row>
        <Button title="Post" compact loading={busy} disabled={!body.trim()} onPress={post} />
      </Row>
    </Card>
  );
}

/** Community feed with a switcher for the spaces this person can see. */
export function CommunityFeed({ onOpenPost, initialKind }: { onOpenPost: (id: string) => void; initialKind?: CommunityRow['kind'] }) {
  const list = useApi<{ communities: CommunityRow[]; guidelines: string[] }>('/community');
  const [selected, setSelected] = useState<string | null>(null);
  const [showRules, setShowRules] = useState(false);
  const [report, setReport] = useState<{ kind: 'POST'; id: string } | null>(null);
  const current = list.data?.communities.find((c) => c.id === selected) ?? list.data?.communities.find((c) => c.kind === initialKind) ?? list.data?.communities[0];
  const feed = useApi<{ posts: PostCardData[]; hasMore: boolean; perms: Perms }>(current ? `/community/${current.id}/posts` : null);
  if (!list.data) return <Loader error={list.error} onRetry={list.reload} />;
  if (!current) return <EmptyState title="No communities" />;
  return (
    <View style={{ gap: 10 }}>
      {list.data.communities.length > 1 && (
        <ScrollView horizontal showsHorizontalScrollIndicator={false} contentContainerStyle={{ gap: 8 }}>
          {list.data.communities.map((c) => <Chip key={c.id} label={c.name} selected={c.id === current.id} onPress={() => setSelected(c.id)} />)}
        </ScrollView>
      )}
      {current.description ? <Text variant="caption">{current.description}</Text> : null}
      {current.perms.post ? (
        <Composer communityId={current.id} canAnnounce={current.perms.announce} onPosted={feed.reload} />
      ) : current.perms.reason ? (
        <Banner text={current.perms.reason} />
      ) : null}
      <PressableScale accessibilityRole="button" onPress={() => setShowRules(!showRules)}>
        <Text variant="caption" style={{ textDecorationLine: 'underline' }}>{showRules ? 'Hide' : 'Community guidelines'}</Text>
      </PressableScale>
      {showRules && list.data.guidelines.map((g) => <Text key={g} variant="caption">• {g}</Text>)}
      {!feed.data ? (
        <Loader error={feed.error} onRetry={feed.reload} />
      ) : feed.data.posts.length === 0 ? (
        <EmptyState title="Nothing here yet" body="Be the first to share something encouraging." />
      ) : (
        feed.data.posts.map((p, i) => (
          <FadeIn key={p.id} delay={Math.min(i, 8) * 40} distance={8}>
            <PostCard post={p} onOpen={() => onOpenPost(p.id)} onChanged={feed.reload} onReport={setReport} />
          </FadeIn>
        ))
      )}
      <ReportSheet target={report} onClose={() => setReport(null)} />
    </View>
  );
}

/** A post with its comments. */
export function PostDetail({ postId }: { postId: string }) {
  const { data, error, reload } = useApi<{ post: PostCardData; perms: Perms; comments: Array<{ id: string; body: string; author: { id: string; name: string; trainer: boolean }; mine: boolean; createdAt: string }> }>(`/community/posts/${postId}`);
  const [text, setText] = useState('');
  const [msg, setMsg] = useState<string | null>(null);
  const [report, setReport] = useState<{ kind: 'POST' | 'COMMENT'; id: string } | null>(null);
  if (!data) return <Loader error={error} onRetry={reload} />;
  async function comment() {
    setMsg(null);
    try {
      await api(`/community/posts/${postId}/comments`, { body: { body: text.trim() } });
      setText('');
      await reload();
    } catch (e) {
      setMsg((e as Error).message);
    }
  }
  return (
    <View style={{ gap: 10 }}>
      <PostCard post={data.post} onChanged={reload} onReport={setReport} />
      <Card tone="light">
        <Text variant="label">Comments ({data.comments.length})</Text>
        {data.comments.map((c) => (
          <View key={c.id} style={{ paddingVertical: 8, borderTopWidth: 1, borderTopColor: colors.line, gap: 2 }}>
            <Row style={{ justifyContent: 'space-between' }}>
              <Row>
                <Text style={{ fontWeight: '600' }}>{c.author.name}</Text>
                {c.author.trainer && <Badge label="Trainer" tone="accent" />}
              </Row>
              <Text variant="caption">{ago(c.createdAt)}</Text>
            </Row>
            <Text>{c.body}</Text>
            {c.mine ? (
              <Button title="Delete" variant="ghost" compact onPress={async () => { await api(`/community/comments/${c.id}`, { method: 'DELETE' }); void reload(); }} />
            ) : (
              <Button title="Report" variant="ghost" compact onPress={() => setReport({ kind: 'COMMENT', id: c.id })} />
            )}
          </View>
        ))}
        {data.perms.comment ? (
          <>
            <TextInput value={text} onChangeText={setText} placeholder="Add an encouraging comment" placeholderTextColor={colors.muted} maxLength={1000}
              style={{ borderWidth: 1, borderColor: colors.line, borderRadius: radius.md, padding: 12, color: colors.ink }} accessibilityLabel="Comment" />
            {msg && <Banner tone="error" text={msg} />}
            <Button title="Comment" compact disabled={!text.trim()} onPress={comment} />
          </>
        ) : (
          data.perms.reason && <Text variant="caption">{data.perms.reason}</Text>
        )}
      </Card>
      <ReportSheet target={report} onClose={() => setReport(null)} />
    </View>
  );
}
