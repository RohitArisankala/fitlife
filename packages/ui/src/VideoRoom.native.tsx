import {
  AudioSession,
  isTrackReference,
  LiveKitRoom,
  useConnectionState,
  useLocalParticipant,
  useParticipants,
  useTracks,
  VideoTrack,
  type TrackReferenceOrPlaceholder,
} from '@livekit/react-native';
import { ConnectionState, Track, type LocalVideoTrack } from 'livekit-client';
import { useCallback, useEffect, useState } from 'react';
import { ActivityIndicator, PermissionsAndroid, Platform, Pressable, ScrollView, Text as RNText, View } from 'react-native';
import { useSafeAreaInsets } from 'react-native-safe-area-context';
import { api, ApiError } from './api';
import { Button, Card, colors, Text } from './components';
import type { VideoRoomProps } from './VideoRoom.types';

export type { VideoRoomProps } from './VideoRoom.types';

interface Join {
  url: string;
  token: string;
  role: string;
}

async function askForCameraAndMic() {
  if (Platform.OS !== 'android') return true;
  const r = await PermissionsAndroid.requestMultiple([PermissionsAndroid.PERMISSIONS.CAMERA, PermissionsAndroid.PERMISSIONS.RECORD_AUDIO]);
  return r['android.permission.RECORD_AUDIO'] === PermissionsAndroid.RESULTS.GRANTED;
}

/**
 * In-app video room (PRD §09): authorised token from the API, camera/mic toggles, participant
 * list, network-adaptive video (audio is kept when video degrades), automatic reconnect, and a
 * clear rejoin path if the connection drops. Nothing is recorded.
 */
export function VideoRoom({ kind, id, title, onLeave, hostActions }: VideoRoomProps) {
  const [join, setJoin] = useState<Join | null>(null);
  const [error, setError] = useState<{ code: string; message: string } | null>(null);
  const [left, setLeft] = useState(false);

  const fetchToken = useCallback(async () => {
    setError(null);
    setJoin(null);
    try {
      if (!(await askForCameraAndMic())) {
        setError({ code: 'PERMISSION', message: 'Allow microphone access to join. You can turn your camera off once inside.' });
        return;
      }
      setJoin(await api<Join>('/video/token', { body: { kind, id } }));
      setLeft(false);
    } catch (e) {
      const err = e as ApiError;
      setError({ code: err.code ?? 'ERROR', message: err.message });
    }
  }, [kind, id]);

  useEffect(() => {
    void AudioSession.startAudioSession();
    void fetchToken();
    return () => {
      void AudioSession.stopAudioSession();
    };
  }, [fetchToken]);

  if (error || left) {
    return (
      <Shell title={title}>
        <Card>
          <Text variant="heading">{left ? 'You left the room' : error!.code === 'TOO_EARLY' ? 'Not open yet' : "Can't join right now"}</Text>
          <Text>{left ? 'Rejoin any time while the session is running.' : error!.message}</Text>
          {(left || ['CONNECTION', 'OFFLINE', 'PERMISSION', 'ERROR', 'TOO_EARLY'].includes(error!.code)) && <Button title={left ? 'Rejoin' : 'Try again'} onPress={fetchToken} />}
        </Card>
        <Button title="Back" variant="secondary" onPress={onLeave} />
      </Shell>
    );
  }
  if (!join) {
    return (
      <Shell title={title}>
        <View style={{ alignItems: 'center', gap: 12, paddingTop: 40 }}>
          <ActivityIndicator color={colors.onBrick} />
          <RNText style={{ color: colors.onBrickMuted }}>Getting your room ready…</RNText>
        </View>
      </Shell>
    );
  }
  return (
    <LiveKitRoom
      serverUrl={join.url}
      token={join.token}
      connect
      audio
      video
      options={{ adaptiveStream: { pixelDensity: 'screen' }, dynacast: true }}
      onError={(e) => setError({ code: 'CONNECTION', message: e.message || 'The connection failed.' })}
      onDisconnected={() => setLeft(true)}
    >
      <Stage title={title} role={join.role} onLeave={onLeave} hostActions={hostActions} />
    </LiveKitRoom>
  );
}

function Shell({ title, children }: { title: string; children: React.ReactNode }) {
  const insets = useSafeAreaInsets();
  return (
    <View style={{ flex: 1, backgroundColor: colors.brick, paddingTop: insets.top + 12, paddingHorizontal: 14, gap: 12 }}>
      <RNText style={{ color: colors.onBrick, fontSize: 17, fontWeight: '500' }}>{title}</RNText>
      {children}
    </View>
  );
}

function Stage({ title, role, onLeave, hostActions }: { title: string; role: string; onLeave: () => void; hostActions?: (role: string) => React.ReactNode }) {
  const insets = useSafeAreaInsets();
  const state = useConnectionState();
  const participants = useParticipants();
  const { localParticipant, isMicrophoneEnabled, isCameraEnabled } = useLocalParticipant();
  const tracks = useTracks([{ source: Track.Source.Camera, withPlaceholder: true }], { onlySubscribed: false });
  const [front, setFront] = useState(true);
  const [showPeople, setShowPeople] = useState(false);
  const local = tracks.find((t) => t.participant.isLocal);
  const remote = tracks.filter((t) => !t.participant.isLocal);

  async function flip() {
    const pub = localParticipant.getTrackPublication(Track.Source.Camera);
    const track = pub?.track as LocalVideoTrack | undefined;
    await track?.restartTrack({ facingMode: front ? 'environment' : 'user' });
    setFront(!front);
  }

  const status =
    state === ConnectionState.Connected ? 'Live' : state === ConnectionState.Reconnecting || state === ConnectionState.SignalReconnecting ? 'Reconnecting…' : state === ConnectionState.Connecting ? 'Connecting…' : 'Disconnected';

  return (
    <View style={{ flex: 1, backgroundColor: '#0B1416' }}>
      <View style={{ paddingTop: insets.top + 8, paddingHorizontal: 14, paddingBottom: 8, flexDirection: 'row', alignItems: 'center', gap: 10 }}>
        <View style={{ flex: 1 }}>
          <RNText style={{ color: colors.onBrick, fontSize: 16, fontWeight: '500' }} numberOfLines={1}>{title}</RNText>
          <RNText style={{ color: status === 'Live' ? colors.accent : '#F2C879', fontSize: 12 }}>{status} · not recorded</RNText>
        </View>
        <Pressable accessibilityRole="button" accessibilityLabel="Participants" onPress={() => setShowPeople(!showPeople)} style={{ paddingHorizontal: 12, paddingVertical: 8, borderRadius: 14, backgroundColor: colors.brickRaised }}>
          <RNText style={{ color: colors.onBrick, fontWeight: '600' }}>👥 {participants.length}</RNText>
        </Pressable>
      </View>

      <View style={{ flex: 1, padding: 8, gap: 8 }}>
        {remote.length === 0 ? (
          <View style={{ flex: 1, alignItems: 'center', justifyContent: 'center', gap: 8 }}>
            <RNText style={{ color: colors.onBrickMuted, fontSize: 15, textAlign: 'center' }}>{role === 'trainer' || role === 'reviewer' ? 'Waiting for others to join…' : 'Waiting for your coach to join…'}</RNText>
          </View>
        ) : (
          <View style={{ flex: 1, flexDirection: 'row', flexWrap: 'wrap', gap: 8 }}>
            {remote.map((t) => (
              <Tile key={`${t.participant.identity}`} trackRef={t} style={{ width: remote.length === 1 ? '100%' : '48.6%', height: remote.length <= 2 ? (remote.length === 1 ? '100%' : '49%') : '32%' }} />
            ))}
          </View>
        )}
        {local && (
          <View style={{ position: 'absolute', right: 16, bottom: 16, width: 110, height: 150, borderRadius: 16, overflow: 'hidden', borderWidth: 2, borderColor: colors.brickRaised }}>
            <Tile trackRef={local} mirror={front} style={{ width: '100%', height: '100%' }} />
          </View>
        )}
      </View>

      {showPeople && (
        <View style={{ position: 'absolute', top: insets.top + 60, right: 12, left: 12, maxHeight: 260, borderRadius: 16, backgroundColor: colors.brick, padding: 12 }}>
          <ScrollView>
            {participants.map((p) => (
              <View key={p.identity} style={{ flexDirection: 'row', justifyContent: 'space-between', paddingVertical: 8 }}>
                <RNText style={{ color: colors.onBrick }}>{p.name || 'Guest'}{p.isLocal ? ' (you)' : ''}</RNText>
                <RNText style={{ color: colors.onBrickMuted }}>{p.isMicrophoneEnabled ? '🎙' : '🔇'} {p.isCameraEnabled ? '📷' : '—'}</RNText>
              </View>
            ))}
          </ScrollView>
        </View>
      )}

      <View style={{ flexDirection: 'row', justifyContent: 'center', gap: 12, paddingTop: 10, paddingBottom: insets.bottom + 14, paddingHorizontal: 12, flexWrap: 'wrap' }}>
        <Control label={isMicrophoneEnabled ? 'Mute' : 'Unmute'} active={isMicrophoneEnabled} onPress={() => localParticipant.setMicrophoneEnabled(!isMicrophoneEnabled)} />
        <Control label={isCameraEnabled ? 'Camera off' : 'Camera on'} active={isCameraEnabled} onPress={() => localParticipant.setCameraEnabled(!isCameraEnabled)} />
        {isCameraEnabled && <Control label="Flip" active onPress={flip} />}
        <Control label="Leave" danger onPress={onLeave} />
      </View>
      {hostActions && <View style={{ paddingHorizontal: 14, paddingBottom: insets.bottom + 10 }}>{hostActions(role)}</View>}
    </View>
  );
}

function Tile({ trackRef, style, mirror }: { trackRef: TrackReferenceOrPlaceholder; style: object; mirror?: boolean }) {
  const name = trackRef.participant.name || 'Guest';
  const hasVideo = isTrackReference(trackRef) && !trackRef.publication.isMuted;
  return (
    <View style={[{ borderRadius: 16, overflow: 'hidden', backgroundColor: '#132225', alignItems: 'center', justifyContent: 'center' }, style]}>
      {hasVideo ? (
        <VideoTrack trackRef={trackRef} style={{ width: '100%', height: '100%' }} objectFit="cover" mirror={mirror} />
      ) : (
        <View style={{ width: 64, height: 64, borderRadius: 32, backgroundColor: colors.accent, alignItems: 'center', justifyContent: 'center' }}>
          <RNText style={{ color: colors.accentInk, fontSize: 26, fontWeight: '600' }}>{name.slice(0, 1).toUpperCase()}</RNText>
        </View>
      )}
      <View style={{ position: 'absolute', left: 8, bottom: 8, paddingHorizontal: 8, paddingVertical: 3, borderRadius: 8, backgroundColor: 'rgba(0,0,0,0.45)' }}>
        <RNText style={{ color: '#fff', fontSize: 12 }}>{name}{trackRef.participant.isMicrophoneEnabled ? '' : ' · muted'}</RNText>
      </View>
    </View>
  );
}

function Control({ label, onPress, active, danger }: { label: string; onPress: () => void; active?: boolean; danger?: boolean }) {
  return (
    <Pressable
      accessibilityRole="button"
      accessibilityLabel={label}
      onPress={onPress}
      style={({ pressed }) => ({
        minWidth: 78, height: 52, borderRadius: 26, paddingHorizontal: 16, alignItems: 'center', justifyContent: 'center',
        backgroundColor: danger ? colors.danger : active ? colors.accent : colors.brickRaised,
        opacity: pressed ? 0.8 : 1,
      })}
    >
      <RNText style={{ color: danger ? '#fff' : active ? colors.accentInk : colors.onBrick, fontWeight: '700', fontSize: 12, letterSpacing: 0.6, textTransform: 'uppercase' }}>{label}</RNText>
    </Pressable>
  );
}
