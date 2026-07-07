import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import type { ContentSettingsInput, ContentSettingsView, AvatarCreateMethod } from '@pixel/shared';
import { api } from '../../lib/api.js';

export interface HeygenAvatarOption { id: string; name: string; preview: string | null; kind: 'avatar' | 'talking_photo' }
export interface HeygenVoiceOption { id: string; name: string; language: string | null; gender: string | null }

/** Live HeyGen avatars + voices for the picker. Only runs when a key is configured. */
export function useHeygenAssets(enabled: boolean) {
  return useQuery({
    queryKey: ['heygen-assets'],
    enabled,
    retry: false,
    staleTime: 5 * 60_000,
    queryFn: () => api.get<{ avatars: HeygenAvatarOption[]; voices: HeygenVoiceOption[] }>('/settings/heygen/assets'),
  });
}

/**
 * Create a HeyGen avatar from an uploaded file, in three hops so the bytes never pass through our
 * API: 1) ask the backend for a presigned PUT, 2) upload the file straight to the bucket, 3) tell
 * the backend to hand HeyGen the media and return the new avatar id + how it renders.
 */
export interface CreatedAvatarResult { avatarId: string; kind: 'avatar' | 'talking_photo'; training: boolean }

async function uploadAndCreateAvatar(
  method: AvatarCreateMethod,
  file: File,
  name: string,
): Promise<CreatedAvatarResult> {
  const { uploadUrl, storageKey } = await api.post<{ uploadUrl: string; storageKey: string }>(
    '/settings/heygen/avatar/upload-url',
    { contentType: file.type },
  );
  const put = await fetch(uploadUrl, { method: 'PUT', headers: { 'Content-Type': file.type }, body: file });
  if (!put.ok) throw new Error(`Upload failed (${put.status}). Try again.`);
  return api.post<CreatedAvatarResult>(
    '/settings/heygen/avatar',
    { method, storageKey, name: name.trim() },
  );
}

/** Upload media and create a HeyGen avatar (Photo Avatar / Avatar IV / Avatar V); refreshes the list. */
export function useCreateAvatarFromPhoto() {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: ({ method, file, name }: { method: AvatarCreateMethod; file: File; name: string }) =>
      uploadAndCreateAvatar(method, file, name),
    onSuccess: () => void qc.invalidateQueries({ queryKey: ['heygen-assets'] }),
  });
}

/**
 * Clone a voice from an audio sample, same three-hop pattern as avatars: presign → upload straight
 * to the bucket → backend hands HeyGen the clip and returns the new voice id.
 */
async function uploadAndCloneVoice(file: File, name: string): Promise<{ voiceId: string }> {
  const { uploadUrl, storageKey } = await api.post<{ uploadUrl: string; storageKey: string }>(
    '/settings/heygen/voice/upload-url',
    { contentType: file.type },
  );
  const put = await fetch(uploadUrl, { method: 'PUT', headers: { 'Content-Type': file.type }, body: file });
  if (!put.ok) throw new Error(`Upload failed (${put.status}). Try again.`);
  return api.post<{ voiceId: string }>('/settings/heygen/voice', { storageKey, name: name.trim() });
}

/** Upload an audio sample and clone a HeyGen voice; refreshes the picker. */
export function useCloneVoice() {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: ({ file, name }: { file: File; name: string }) => uploadAndCloneVoice(file, name),
    onSuccess: () => void qc.invalidateQueries({ queryKey: ['heygen-assets'] }),
  });
}

export type AvatarTrainingStatus = 'pending' | 'training' | 'ready' | 'failed' | 'unknown';

/**
 * Poll a training avatar (Avatar V digital twin / Photo Avatar) until ready. Enabled only while an
 * id is set and training hasn't finished; polls every 8s and refreshes the picker once ready.
 */
export function useAvatarTrainingStatus(avatarId: string | null, enabled: boolean) {
  const qc = useQueryClient();
  return useQuery({
    queryKey: ['avatar-status', avatarId],
    enabled: enabled && !!avatarId,
    refetchInterval: (q) => (q.state.data?.ready ? false : 8000),
    queryFn: async () => {
      const r = await api.get<{ status: AvatarTrainingStatus; ready: boolean }>(`/settings/heygen/avatar/${avatarId}/status`);
      if (r.ready) void qc.invalidateQueries({ queryKey: ['heygen-assets'] });
      return r;
    },
  });
}

export function useContentSettings() {
  return useQuery({
    queryKey: ['settings', 'content'],
    queryFn: () => api.get<ContentSettingsView>('/settings/content'),
  });
}

export function useUpdateContentSettings() {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: (input: ContentSettingsInput) => api.patch<ContentSettingsView>('/settings/content', input),
    onSuccess: (data) => {
      qc.setQueryData(['settings', 'content'], data);
      void qc.invalidateQueries({ queryKey: ['settings', 'content'] });
    },
  });
}
