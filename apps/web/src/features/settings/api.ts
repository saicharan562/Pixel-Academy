import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import type { ContentSettingsInput, ContentSettingsView } from '@pixel/shared';
import { api } from '../../lib/api.js';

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
