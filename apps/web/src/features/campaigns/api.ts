import { useInfiniteQuery, useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import type {
  CampaignStatus, ContentPlatform, ContentAgent, ScriptStatus, ContentStatus, CreateCampaignInput,
} from '@pixel/shared';
import { api } from '../../lib/api.js';

export interface CampaignRow {
  id: string;
  source: 'topic' | 'landing';
  agentType: ContentAgent;
  topic: string | null;
  cta: string | null;
  landingUrl: string | null;
  brief: string | null;
  platforms: ContentPlatform[];
  scriptCount: number;
  status: CampaignStatus;
  avatarId: string | null;
  voiceId: string | null;
  folderId: string | null;
  error: string | null;
  createdByUserId: string;
  createdAt: string;
  updatedAt: string;
}

export interface ScriptCandidate {
  id: string;
  idx: number;
  script: string;
  caption: string | null;
  model: string; // 'stub' template, or a Gemini model id
  qaScore: number | null; // 0-100 auto QA score
  qaNotes: string | null; // one-line reason
  status: ScriptStatus;
}

export interface CampaignVideo {
  id: string;
  status: ContentStatus;
  scriptCandidateId: string | null;
  videoStorageKey: string | null;
  caption: string | null;
  error: string | null;
}

export interface ScheduledPostRow {
  id: string;
  contentJobId: string;
  platform: ContentPlatform;
  scheduledAt: string;
  status: 'scheduled' | 'publishing' | 'posted' | 'failed' | 'canceled';
  externalUrl: string | null;
  error: string | null;
}

export interface CampaignDetail extends CampaignRow {
  candidates: ScriptCandidate[];
  videos: CampaignVideo[];
  scheduledPosts: ScheduledPostRow[];
}

interface Page<T> { data: T[]; nextCursor: string | null }

const LIVE: CampaignStatus[] = ['scripting', 'producing'];
const CAMPAIGN_PAGE_SIZE = 30;

/** Paginated, newest-first campaign list. Polls while anything is scripting/producing. */
export function useCampaigns(folderId?: string | null) {
  return useInfiniteQuery({
    queryKey: ['campaigns', folderId ?? null],
    initialPageParam: null as string | null,
    queryFn: ({ pageParam }) => {
      const qs = new URLSearchParams({ limit: String(CAMPAIGN_PAGE_SIZE) });
      if (pageParam) qs.set('cursor', pageParam);
      if (folderId) qs.set('folderId', folderId);
      return api.get<Page<CampaignRow>>(`/campaigns?${qs}`);
    },
    getNextPageParam: (last) => last.nextCursor,
    refetchInterval: (q) => {
      const pages = q.state.data?.pages ?? [];
      return pages.some((p) => p.data.some((c) => LIVE.includes(c.status))) ? 4000 : false;
    },
  });
}

export interface FolderRow { id: string; name: string; createdAt: string }

export function useFolders() {
  return useQuery({ queryKey: ['folders'], queryFn: () => api.get<FolderRow[]>('/campaigns/folders') });
}

export function useCreateFolder() {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: (name: string) => api.post<FolderRow>('/campaigns/folders', { name }),
    onSuccess: () => void qc.invalidateQueries({ queryKey: ['folders'] }),
  });
}

export function useDeleteFolder() {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: (id: string) => api.del<void>(`/campaigns/folders/${id}`),
    onSuccess: () => {
      void qc.invalidateQueries({ queryKey: ['folders'] });
      void qc.invalidateQueries({ queryKey: ['campaigns'] });
    },
  });
}

/** Start generating scripts for a parked draft. */
export function useGenerateDraft() {
  return useCampaignMutation((id: string) => api.post<CampaignDetail>(`/campaigns/${id}/generate`, {}));
}

/** Move a campaign into a folder (folderId=null unfiles it). */
export function useMoveCampaign() {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: ({ id, folderId }: { id: string; folderId: string | null }) =>
      api.patch<CampaignDetail>(`/campaigns/${id}/folder`, { folderId }),
    onSuccess: () => void qc.invalidateQueries({ queryKey: ['campaigns'] }),
  });
}

export function useCampaign(id: string | null) {
  return useQuery({
    queryKey: ['campaign', id],
    enabled: !!id,
    queryFn: () => api.get<CampaignDetail>(`/campaigns/${id}`),
    // Poll while scripts are being written or videos are rendering.
    refetchInterval: (q) => {
      const c = q.state.data;
      if (!c) return false;
      const videosLive = c.videos.some((v) => ['draft', 'scripting', 'rendering', 'editing'].includes(v.status));
      const postsLive = c.scheduledPosts.some((p) => p.status === 'publishing');
      return LIVE.includes(c.status) || videosLive || postsLive ? 4000 : false;
    },
  });
}

export function useCreateCampaign() {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: (input: CreateCampaignInput) => api.post<CampaignRow>('/campaigns', input),
    onSuccess: () => void qc.invalidateQueries({ queryKey: ['campaigns'] }),
  });
}

function useCampaignMutation<T>(fn: (id: string) => Promise<T>) {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: fn,
    onSuccess: (_d, id) => {
      void qc.invalidateQueries({ queryKey: ['campaign', id] });
      void qc.invalidateQueries({ queryKey: ['campaigns'] });
    },
  });
}

export function useRegenerateScripts() {
  return useCampaignMutation((id: string) => api.post<CampaignDetail>(`/campaigns/${id}/regenerate`, {}));
}

export function useApproveScript(campaignId: string) {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: ({ candidateId, avatarId, voiceId }: { candidateId: string; avatarId?: string; voiceId?: string }) =>
      api.post<CampaignDetail>(`/campaigns/${campaignId}/scripts/${candidateId}/approve`, { avatarId, voiceId }),
    onSuccess: (data) => qc.setQueryData(['campaign', campaignId], data),
  });
}

export function useEditScript(campaignId: string) {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: ({ candidateId, script, caption }: { candidateId: string; script?: string; caption?: string }) =>
      api.patch<CampaignDetail>(`/campaigns/${campaignId}/scripts/${candidateId}`, { script, caption }),
    onSuccess: (data) => qc.setQueryData(['campaign', campaignId], data),
  });
}

export function useRejectScript(campaignId: string) {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: (candidateId: string) => api.post<CampaignDetail>(`/campaigns/${campaignId}/scripts/${candidateId}/reject`, {}),
    onSuccess: (data) => qc.setQueryData(['campaign', campaignId], data),
  });
}

export function useScheduleContent(campaignId: string) {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: (v: { contentJobId: string; platforms: ContentPlatform[]; scheduledAt: string }) =>
      api.post<{ scheduled: number }>(`/content/${v.contentJobId}/schedule`, { platforms: v.platforms, scheduledAt: v.scheduledAt }),
    onSuccess: () => void qc.invalidateQueries({ queryKey: ['campaign', campaignId] }),
  });
}

export function useCancelPost(campaignId: string) {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: (postId: string) => api.post<void>(`/content/posts/${postId}/cancel`, {}),
    onSuccess: () => void qc.invalidateQueries({ queryKey: ['campaign', campaignId] }),
  });
}

/** Re-queue a failed post to publish now. */
export function useRetryPost(campaignId: string) {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: (postId: string) => api.post<{ retried: boolean }>(`/content/posts/${postId}/retry`, {}),
    onSuccess: () => void qc.invalidateQueries({ queryKey: ['campaign', campaignId] }),
  });
}

export function useDeleteCampaign() {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: (id: string) => api.del<void>(`/campaigns/${id}`),
    onSuccess: () => void qc.invalidateQueries({ queryKey: ['campaigns'] }),
  });
}
