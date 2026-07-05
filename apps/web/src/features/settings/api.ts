import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import type { ContentSettingsInput, ContentSettingsView } from '@pixel/shared';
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
