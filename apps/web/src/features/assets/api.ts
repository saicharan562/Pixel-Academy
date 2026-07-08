import { useInfiniteQuery, useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import type {
  CreateBrandKitInput, UpdateBrandKitInput, CreateMediaInput, MediaKind,
} from '@pixel/shared';
import { api } from '../../lib/api.js';

// ───────────────────────── Brand Kit ─────────────────────────
export interface BrandKit {
  id: string;
  name: string;
  primaryColor: string | null;
  accentColor: string | null;
  logoStorageKey: string | null;
  logoUrl: string | null;
  defaultCta: string | null;
  defaultTone: string | null;
  defaultAudience: string | null;
  voiceDescription: string | null;
  createdByUserId: string;
  createdAt: string;
  updatedAt: string;
}

export function useBrandKits() {
  return useQuery({ queryKey: ['brand-kits'], queryFn: () => api.get<BrandKit[]>('/assets/brand-kits') });
}

export function useCreateBrandKit() {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: (input: CreateBrandKitInput) => api.post<BrandKit>('/assets/brand-kits', input),
    onSuccess: () => void qc.invalidateQueries({ queryKey: ['brand-kits'] }),
  });
}

export function useUpdateBrandKit() {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: ({ id, input }: { id: string; input: UpdateBrandKitInput }) => api.patch<BrandKit>(`/assets/brand-kits/${id}`, input),
    onSuccess: () => void qc.invalidateQueries({ queryKey: ['brand-kits'] }),
  });
}

export function useDeleteBrandKit() {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: (id: string) => api.del<void>(`/assets/brand-kits/${id}`),
    onSuccess: () => void qc.invalidateQueries({ queryKey: ['brand-kits'] }),
  });
}

/** Upload a brand logo straight to the bucket; returns the storageKey to save on the kit. */
export async function uploadBrandLogo(file: File): Promise<string> {
  const { uploadUrl, storageKey } = await api.post<{ uploadUrl: string; storageKey: string }>(
    '/assets/brand-kits/logo-upload-url',
    { contentType: file.type },
  );
  const put = await fetch(uploadUrl, { method: 'PUT', headers: { 'Content-Type': file.type }, body: file });
  if (!put.ok) throw new Error(`Logo upload failed (${put.status}).`);
  return storageKey;
}

// ───────────────────────── Media library ─────────────────────────
export interface MediaAsset {
  id: string;
  name: string;
  kind: MediaKind;
  storageKey: string;
  mimeType: string;
  sizeBytes: number;
  url: string | null;
  createdByUserId: string;
  createdAt: string;
}

interface Page<T> { data: T[]; nextCursor: string | null }
const MEDIA_PAGE_SIZE = 40;

export function useMedia(kind?: MediaKind) {
  return useInfiniteQuery({
    queryKey: ['media', kind ?? null],
    initialPageParam: null as string | null,
    queryFn: ({ pageParam }) => {
      const qs = new URLSearchParams({ limit: String(MEDIA_PAGE_SIZE) });
      if (pageParam) qs.set('cursor', pageParam);
      if (kind) qs.set('kind', kind);
      return api.get<Page<MediaAsset>>(`/assets/media?${qs}`);
    },
    getNextPageParam: (last) => last.nextCursor,
  });
}

function mediaKindOf(mime: string): MediaKind {
  if (mime.startsWith('video/')) return 'video';
  if (mime.startsWith('audio/')) return 'audio';
  return 'image';
}

/** Upload a media file to the bucket, then register it in the library. */
export async function uploadMedia(file: File, name: string): Promise<MediaAsset> {
  const { uploadUrl, storageKey } = await api.post<{ uploadUrl: string; storageKey: string }>(
    '/assets/media/upload-url',
    { contentType: file.type },
  );
  const put = await fetch(uploadUrl, { method: 'PUT', headers: { 'Content-Type': file.type }, body: file });
  if (!put.ok) throw new Error(`Upload failed (${put.status}).`);
  const input: CreateMediaInput = {
    storageKey, name: name.trim() || file.name, kind: mediaKindOf(file.type), mimeType: file.type, sizeBytes: file.size,
  };
  return api.post<MediaAsset>('/assets/media', input);
}

export function useUploadMedia() {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: ({ file, name }: { file: File; name: string }) => uploadMedia(file, name),
    onSuccess: () => void qc.invalidateQueries({ queryKey: ['media'] }),
  });
}

export function useDeleteMedia() {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: (id: string) => api.del<void>(`/assets/media/${id}`),
    onSuccess: () => void qc.invalidateQueries({ queryKey: ['media'] }),
  });
}

/** Generate a talking-photo video via Captions.ai (Mirage) from a library image + audio asset. */
export function useCreateTalkingPhoto() {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: (input: { imageMediaId: string; audioMediaId: string; name: string }) =>
      api.post<MediaAsset>('/assets/media/talking-photo', input),
    onSuccess: () => void qc.invalidateQueries({ queryKey: ['media'] }),
  });
}
