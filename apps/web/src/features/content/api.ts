import { useInfiniteQuery, useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import type {
  ContentStatus,
  ContentPlatform,
  ContentAgent,
  ContentReviewInput,
  TranslateLanguage,
} from '@pixel/shared';
import { api } from '../../lib/api.js';

export interface ContentJobRow {
  id: string;
  topic: string;
  agentType: ContentAgent;
  brief: string | null;
  script: string | null;
  status: ContentStatus;
  platforms: ContentPlatform[];
  avatarId: string | null;
  voiceId: string | null;
  heygenVideoId: string | null;
  videoStorageKey: string | null;
  caption: string | null;
  publishResult: unknown;
  reviewNote: string | null;
  error: string | null;
  createdByUserId: string;
  reviewedByUserId: string | null;
  createdAt: string;
  updatedAt: string;
}

interface Page<T> { data: T[]; nextCursor: string | null }

/** Content list page also carries whole-scope status counts for the summary tiles. */
interface ContentJobsPage extends Page<ContentJobRow> {
  counts?: Partial<Record<ContentStatus, number>>;
}

/** Statuses that are still moving — while any job is in one of these we poll faster. */
const LIVE_STATUSES: ContentStatus[] = ['draft', 'scripting', 'rendering', 'editing', 'publishing'];
const PAGE_SIZE = 50;

/** Paginated + live-polling job list. Returns pages the caller flattens. */
export function useContentJobs(params: { status?: ContentStatus } = {}) {
  return useInfiniteQuery({
    queryKey: ['content', params],
    initialPageParam: null as string | null,
    queryFn: ({ pageParam }) => {
      const qs = new URLSearchParams();
      if (params.status) qs.set('status', params.status);
      qs.set('limit', String(PAGE_SIZE));
      if (pageParam) qs.set('cursor', pageParam);
      return api.get<ContentJobsPage>(`/content?${qs}`);
    },
    getNextPageParam: (last) => last.nextCursor,
    // Poll while anything is rendering so the board reflects pipeline progress live.
    refetchInterval: (query) => {
      const pages = query.state.data?.pages ?? [];
      const anyLive = pages.some((p) => p.data.some((r) => LIVE_STATUSES.includes(r.status)));
      return anyLive ? 4000 : false;
    },
  });
}

export function useApproveContentJob() {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: ({ id, input }: { id: string; input: ContentReviewInput }) =>
      api.post<ContentJobRow>(`/content/${id}/approve`, input),
    onSuccess: () => void qc.invalidateQueries({ queryKey: ['content'] }),
  });
}

export function useRejectContentJob() {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: ({ id, input }: { id: string; input: ContentReviewInput }) =>
      api.post<ContentJobRow>(`/content/${id}/reject`, input),
    onSuccess: () => void qc.invalidateQueries({ queryKey: ['content'] }),
  });
}

export function useRegenerateContentJob() {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: (id: string) => api.post<ContentJobRow>(`/content/${id}/regenerate`, {}),
    onSuccess: () => void qc.invalidateQueries({ queryKey: ['content'] }),
  });
}

export function useDeleteContentJob() {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: (id: string) => api.del<void>(`/content/${id}`),
    onSuccess: () => void qc.invalidateQueries({ queryKey: ['content'] }),
  });
}

/** Fetch a fresh presigned URL to play the rendered MP4 (only when a job has video). */
export function fetchContentVideoUrl(id: string) {
  return api.get<{ url: string }>(`/content/${id}/video-url`);
}

// ── Video translation (dubbing) ──
export interface TranslationHandle { translateId: string; language: string }
export type TranslationStatus = 'pending' | 'processing' | 'completed' | 'failed';
export interface TranslationResult { status: TranslationStatus; media: { id: string; url: string | null } | null }

/** Kick off a HeyGen dubbing of a rendered video into another language. */
export function useTranslateVideo() {
  return useMutation({
    mutationFn: ({ id, language }: { id: string; language: TranslateLanguage }) =>
      api.post<TranslationHandle>(`/content/${id}/translate`, { language }),
  });
}

/** Poll a translation job; when done the dubbed clip is in the Media library (result.media). */
export function useTranslationStatus(id: string, handle: TranslationHandle | null) {
  return useQuery({
    queryKey: ['translation', id, handle?.translateId],
    enabled: !!handle,
    refetchInterval: (q) => {
      const s = q.state.data?.status;
      return s === 'completed' || s === 'failed' ? false : 6000;
    },
    queryFn: () =>
      api.get<TranslationResult>(`/content/${id}/translate/${handle!.translateId}/status?language=${encodeURIComponent(handle!.language)}`),
  });
}
