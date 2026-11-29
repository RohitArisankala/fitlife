import crypto from 'node:crypto';
import { StorageClient } from '@supabase/storage-js';
import { prisma } from '../db';
import { env } from '../env';
import { HttpError } from '../lib/http';

/**
 * Private media (PRD §11: "store media separately; signed URLs for private assets"). Files live in a
 * private Supabase Storage bucket. The API issues a one-time upload link, checks the stored object
 * (type and size) before it can be used, and serves it only through short-lived signed links.
 */

export const MEDIA_RULES = { maxBytes: 5 * 1024 * 1024, types: ['image/jpeg', 'image/png', 'image/webp'] as const, viewSeconds: 3600 };

export interface MediaStore {
  createUpload(key: string): Promise<{ url: string; token: string }>;
  stat(key: string): Promise<{ size: number; contentType: string } | null>;
  signedUrl(key: string, seconds: number): Promise<string | null>;
  remove(key: string): Promise<void>;
}

function supabaseStore(): MediaStore {
  const client = new StorageClient(`${env.supabaseUrl}/storage/v1`, { apikey: env.supabaseServiceKey, Authorization: `Bearer ${env.supabaseServiceKey}` });
  const bucket = () => client.from(env.mediaBucket);
  return {
    async createUpload(key) {
      const { data, error } = await bucket().createSignedUploadUrl(key);
      if (error || !data) throw new HttpError(502, 'STORAGE_ERROR', 'Could not prepare the upload. Please try again.');
      return { url: data.signedUrl, token: data.token };
    },
    async stat(key) {
      const { data, error } = await bucket().info(key);
      if (error || !data) return null;
      const d = data as unknown as { size?: number; contentType?: string; metadata?: { size?: number; mimetype?: string } };
      return { size: d.size ?? d.metadata?.size ?? 0, contentType: d.contentType ?? d.metadata?.mimetype ?? '' };
    },
    async signedUrl(key, seconds) {
      const { data } = await bucket().createSignedUrl(key, seconds);
      return data?.signedUrl ?? null;
    },
    async remove(key) {
      await bucket().remove([key]);
    },
  };
}

let override: MediaStore | null = null;
/** Tests use an in-memory store. */
export function setMediaStore(s: MediaStore | null) {
  override = s;
}
export const mediaConfigured = () => !!override || !!(env.supabaseUrl && env.supabaseServiceKey);
function store(): MediaStore {
  if (override) return override;
  if (!mediaConfigured()) throw new HttpError(503, 'MEDIA_NOT_CONFIGURED', 'Photo uploads are not switched on yet.');
  return supabaseStore();
}

export async function createUpload(ownerId: string, purpose: 'CHAT' | 'POST' | 'PROGRESS_PHOTO', mimeType: string) {
  if (!(MEDIA_RULES.types as readonly string[]).includes(mimeType)) throw new HttpError(400, 'UNSUPPORTED_TYPE', 'Use a JPEG, PNG or WebP photo.');
  const recent = await prisma.mediaAsset.count({ where: { ownerId, createdAt: { gte: new Date(Date.now() - 3600000) } } });
  if (recent >= 40) throw new HttpError(429, 'TOO_MANY_UPLOADS', 'Too many uploads in the last hour. Please try again later.');
  const ext = mimeType === 'image/png' ? 'png' : mimeType === 'image/webp' ? 'webp' : 'jpg';
  // Opaque path: no names or other personal details in storage keys.
  const storageKey = `${purpose.toLowerCase()}/${crypto.randomBytes(16).toString('hex')}.${ext}`;
  const upload = await store().createUpload(storageKey);
  const asset = await prisma.mediaAsset.create({ data: { ownerId, purpose, storageKey, mimeType } });
  return { mediaId: asset.id, upload: { method: 'PUT' as const, url: upload.url, headers: { 'Content-Type': mimeType, 'x-upsert': 'false' } }, maxBytes: MEDIA_RULES.maxBytes };
}

/** Verify the uploaded object before it can be attached anywhere. */
export async function confirmUpload(ownerId: string, mediaId: string) {
  const asset = await prisma.mediaAsset.findUnique({ where: { id: mediaId } });
  if (!asset || asset.ownerId !== ownerId) throw new HttpError(404, 'NOT_FOUND', 'Upload not found');
  if (asset.status === 'READY') return asset;
  if (asset.status !== 'PENDING') throw new HttpError(409, 'NOT_PENDING', 'This upload can no longer be used');
  const info = await store().stat(asset.storageKey);
  const ok = info && info.size > 0 && info.size <= MEDIA_RULES.maxBytes && (MEDIA_RULES.types as readonly string[]).includes(info.contentType);
  if (!ok) {
    await prisma.mediaAsset.update({ where: { id: asset.id }, data: { status: 'REJECTED', sizeBytes: info?.size ?? null } });
    if (info) await store().remove(asset.storageKey).catch(() => undefined);
    throw new HttpError(422, 'MEDIA_REJECTED', info ? 'That photo is too large or not a supported image (max 5 MB, JPEG/PNG/WebP).' : 'The upload did not finish. Please try again.');
  }
  return prisma.mediaAsset.update({ where: { id: asset.id }, data: { status: 'READY', sizeBytes: info!.size } });
}

/** Ids the owner may attach: their own READY assets for this purpose. */
export async function assertAttachable(ownerId: string, ids: string[], purpose: string) {
  if (ids.length === 0) return;
  const n = await prisma.mediaAsset.count({ where: { id: { in: ids }, ownerId, purpose, status: 'READY' } });
  if (n !== new Set(ids).size) throw new HttpError(400, 'BAD_MEDIA', 'One of the photos is not ready or not yours');
}

/** Short-lived links for READY assets (removed media never resolves). */
export async function signedUrls(ids: string[]): Promise<Record<string, string>> {
  const unique = [...new Set(ids.filter(Boolean))];
  if (unique.length === 0 || !mediaConfigured()) return {};
  const assets = await prisma.mediaAsset.findMany({ where: { id: { in: unique }, status: 'READY' } });
  const out: Record<string, string> = {};
  await Promise.all(
    assets.map(async (a) => {
      const url = await store().signedUrl(a.storageKey, MEDIA_RULES.viewSeconds).catch(() => null);
      if (url) out[a.id] = url;
    }),
  );
  return out;
}

export async function removeMedia(ids: string[]) {
  const assets = await prisma.mediaAsset.findMany({ where: { id: { in: ids } } });
  await prisma.mediaAsset.updateMany({ where: { id: { in: ids } }, data: { status: 'REMOVED' } });
  if (mediaConfigured()) for (const a of assets) await store().remove(a.storageKey).catch(() => undefined);
}
