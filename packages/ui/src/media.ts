import { ImageManipulator, SaveFormat } from 'expo-image-manipulator';
import * as ImagePicker from 'expo-image-picker';
import { api, ApiError } from './api';

export interface PickedPhoto {
  mediaId: string;
  localUri: string;
}

/**
 * Pick a photo, shrink it on the phone (max 1600 px wide, JPEG), upload it straight to private
 * storage with a one-time link, then ask the API to check it. Returns null if the person cancels.
 */
export async function pickAndUploadPhoto(purpose: 'CHAT' | 'POST' | 'PROGRESS_PHOTO'): Promise<PickedPhoto | null> {
  const picked = await ImagePicker.launchImageLibraryAsync({ mediaTypes: ['images'], quality: 1, allowsEditing: false });
  if (picked.canceled || !picked.assets?.[0]) return null;
  const asset = picked.assets[0];

  const ctx = ImageManipulator.manipulate(asset.uri);
  if (asset.width > 1600) ctx.resize({ width: 1600, height: null });
  const rendered = await ctx.renderAsync();
  const saved = await rendered.saveAsync({ compress: 0.8, format: SaveFormat.JPEG });

  const start = await api<{ mediaId: string; upload: { method: 'PUT'; url: string; headers: Record<string, string> }; maxBytes: number }>('/media/uploads', {
    body: { purpose, mimeType: 'image/jpeg' },
  });
  const file = await (await fetch(saved.uri)).blob();
  if (file.size > start.maxBytes) throw new ApiError(400, 'TOO_LARGE', 'That photo is too large even after resizing. Try another one.');
  const put = await fetch(start.upload.url, { method: 'PUT', headers: start.upload.headers, body: file });
  if (!put.ok) throw new ApiError(put.status, 'UPLOAD_FAILED', 'The photo did not upload. Check your connection and try again.');
  await api(`/media/${start.mediaId}/confirm`, { body: {} });
  return { mediaId: start.mediaId, localUri: saved.uri };
}
