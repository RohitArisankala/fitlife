import { AccessToken } from 'livekit-server-sdk';
import { env } from '../env';
import { HttpError } from '../lib/http';

/**
 * In-app video (PRD §09): LiveKit rooms. The API decides who may join which room; the apps never
 * see LiveKit credentials. Tokens are short-lived and carry only an opaque user id and a first name.
 */
export const videoConfigured = () => !!(env.livekitUrl && env.livekitApiKey && env.livekitApiSecret);

export async function roomToken(opts: { room: string; identity: string; name: string; host: boolean; metadata?: Record<string, string> }) {
  if (!videoConfigured()) {
    throw new HttpError(503, 'VIDEO_NOT_CONFIGURED', 'In-app video is not switched on yet. Ask the team to add the LiveKit settings.');
  }
  const at = new AccessToken(env.livekitApiKey, env.livekitApiSecret, {
    identity: opts.identity,
    name: opts.name,
    // Short-lived join token; connected participants are refreshed by LiveKit automatically.
    ttl: '15m',
    metadata: JSON.stringify({ role: opts.host ? 'host' : 'participant', ...(opts.metadata ?? {}) }),
  });
  at.addGrant({
    roomJoin: true,
    room: opts.room,
    canPublish: true,
    canSubscribe: true,
    canPublishData: true,
    // Omitted permissions are granted by default, so admin rights are set explicitly.
    roomAdmin: opts.host,
    roomCreate: false,
    roomList: false,
    roomRecord: false,
    hidden: false,
  });
  return { url: env.livekitUrl, token: await at.toJwt(), room: opts.room };
}

/** First name only: what other participants see in the room. */
export const firstName = (displayName: string | null | undefined, fallback: string) => (displayName?.trim().split(/\s+/)[0] || fallback).slice(0, 40);
