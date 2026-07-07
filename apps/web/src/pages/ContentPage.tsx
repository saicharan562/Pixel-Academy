import { useEffect, useMemo, useState } from 'react';
import { useNavigate } from 'react-router-dom';
import { motion } from 'motion/react';
import { Clapperboard, Rocket, Plus, Check, X, RefreshCw, Trash2, Loader2, Download, Folder, FolderPlus } from 'lucide-react';
import { CONTENT_AGENT_META, PERMISSIONS, type ContentStatus } from '@pixel/shared';
import { useAuth } from '../lib/auth.js';
import { ApiRequestError } from '../lib/api.js';
import { useToast } from '../components/ui/toast.js';
import { titleCase } from '../lib/format.js';
import {
  Badge, Button, EmptyState, ErrorNote, Input, Modal, PageHeader, SegmentedControl, type Tone,
} from '../components/ui.js';
import {
  useContentJobs, useApproveContentJob, useRejectContentJob,
  useRegenerateContentJob, useDeleteContentJob, fetchContentVideoUrl, type ContentJobRow,
} from '../features/content/api.js';
import {
  useCampaigns, useFolders, useCreateFolder, useDeleteFolder,
} from '../features/campaigns/api.js';
import { CampaignCard } from '../features/campaigns/CampaignCard.js';
import { CampaignBriefModal } from '../features/campaigns/CampaignBriefModal.js';

const statusTone: Record<ContentStatus, Tone> = {
  draft: 'slate', scripting: 'blue', rendering: 'violet', editing: 'violet', review: 'amber',
  approved: 'green', publishing: 'blue', published: 'green', rejected: 'red', failed: 'red',
};
const LIVE: ContentStatus[] = ['draft', 'scripting', 'rendering', 'editing', 'publishing'];

type Tab = 'campaigns' | 'videos';

export function ContentPage() {
  const { can } = useAuth();
  const nav = useNavigate();
  const [tab, setTab] = useState<Tab>('campaigns');
  const [creating, setCreating] = useState(false);
  const [folderId, setFolderId] = useState<string | null>(null);

  return (
    <div>
      <PageHeader
        title="Content studio"
        subtitle="Brief → scripts → render → schedule, all in one place"
        action={can(PERMISSIONS.CONTENT_CREATE) && <Button icon={Plus} onClick={() => setCreating(true)}>New</Button>}
      />

      <div className="mb-5">
        <SegmentedControl<Tab>
          ariaLabel="Content studio tabs"
          value={tab}
          onChange={setTab}
          options={[
            { value: 'campaigns', label: <span className="inline-flex items-center gap-1.5"><Rocket className="h-3.5 w-3.5" />Campaigns</span> },
            { value: 'videos', label: <span className="inline-flex items-center gap-1.5"><Clapperboard className="h-3.5 w-3.5" />Videos</span> },
          ]}
        />
      </div>

      {tab === 'campaigns'
        ? <CampaignsTab canCreate={can(PERMISSIONS.CONTENT_CREATE)} folderId={folderId} onFolderChange={setFolderId} onNew={() => setCreating(true)} onOpen={(id) => nav(`/campaigns/${id}`)} />
        : <VideosTab />}

      {creating && (
        <CampaignBriefModal
          title="New content — scripts first"
          folderId={folderId}
          onClose={() => setCreating(false)}
          onCreated={(id) => nav(`/campaigns/${id}`)}
        />
      )}
    </div>
  );
}

function FolderBar({ folderId, onFolderChange, canCreate }: { folderId: string | null; onFolderChange: (id: string | null) => void; canCreate: boolean }) {
  const { data: folders = [] } = useFolders();
  const createFolder = useCreateFolder();
  const delFolder = useDeleteFolder();
  const toast = useToast();
  const [adding, setAdding] = useState(false);
  const [name, setName] = useState('');

  const chip = (active: boolean) =>
    `inline-flex items-center gap-1.5 rounded-lg border px-3 py-1 text-xs transition-colors duration-1 ${
      active ? 'border-accent/50 bg-accent/[0.08] text-content' : 'border-line text-content-secondary hover:border-line-strong'
    }`;

  const submit = () => {
    const trimmed = name.trim();
    if (!trimmed) return;
    createFolder.mutateAsync(trimmed)
      .then((f) => { onFolderChange(f.id); setName(''); setAdding(false); })
      .catch((e) => toast.error('Could not create folder', e instanceof ApiRequestError ? e.displayMessage : undefined));
  };

  return (
    <div className="mb-4 flex flex-wrap items-center gap-2">
      <button type="button" className={chip(folderId === null)} onClick={() => onFolderChange(null)}>All</button>
      {folders.map((f) => (
        <span key={f.id} className={chip(folderId === f.id)}>
          <button type="button" className="inline-flex items-center gap-1.5" onClick={() => onFolderChange(f.id)}>
            <Folder className="h-3 w-3" />{f.name}
          </button>
          {canCreate && (
            <button type="button" aria-label={`Delete folder ${f.name}`} className="text-content-tertiary hover:text-danger"
              onClick={() => {
                if (!confirm(`Delete folder "${f.name}"? Its campaigns are kept and un-filed.`)) return;
                delFolder.mutateAsync(f.id)
                  .then(() => { if (folderId === f.id) onFolderChange(null); })
                  .catch((e) => toast.error('Could not delete folder', e instanceof ApiRequestError ? e.displayMessage : undefined));
              }}>
              <X className="h-3 w-3" />
            </button>
          )}
        </span>
      ))}
      {canCreate && (adding ? (
        <span className="inline-flex items-center gap-1">
          <Input autoFocus value={name} onChange={(e) => setName(e.target.value)} placeholder="Folder name"
            className="h-7 w-32 text-xs"
            onKeyDown={(e) => { if (e.key === 'Enter') submit(); if (e.key === 'Escape') { setAdding(false); setName(''); } }} />
          <Button size="sm" loading={createFolder.isPending} onClick={submit}>Add</Button>
          <Button size="sm" variant="secondary" onClick={() => { setAdding(false); setName(''); }}>Cancel</Button>
        </span>
      ) : (
        <button type="button" className={chip(false)} onClick={() => setAdding(true)}>
          <FolderPlus className="h-3 w-3" />New folder
        </button>
      ))}
    </div>
  );
}

function CampaignsTab({ canCreate, folderId, onFolderChange, onNew, onOpen }: {
  canCreate: boolean; folderId: string | null; onFolderChange: (id: string | null) => void; onNew: () => void; onOpen: (id: string) => void;
}) {
  const { data, isLoading, error, refetch, hasNextPage, isFetchingNextPage, fetchNextPage } = useCampaigns(folderId);
  const rows = useMemo(() => (data?.pages ?? []).flatMap((p) => p.data), [data]);
  const bar = <FolderBar folderId={folderId} onFolderChange={onFolderChange} canCreate={canCreate} />;
  if (error) return <>{bar}<ErrorNote message={(error as ApiRequestError).displayMessage} onRetry={() => void refetch()} /></>;
  if (isLoading) {
    return (
      <>
        {bar}
        <div className="grid grid-cols-1 gap-3 sm:grid-cols-2 xl:grid-cols-3">
          {[0, 1, 2].map((i) => <div key={i} className="h-32 rounded-xl border border-line bg-surface-2/40" />)}
        </div>
      </>
    );
  }
  if (rows.length === 0) {
    return (
      <>
        {bar}
        <EmptyState
          icon={Rocket} title={folderId ? 'This folder is empty' : 'No campaigns yet'}
          description="Start from a topic + CTA or a landing-page link. The agent writes scripts for you to edit and approve — then renders and schedules the videos."
          action={canCreate ? <Button icon={Plus} onClick={onNew}>New campaign</Button> : undefined}
        />
      </>
    );
  }
  return (
    <>
      {bar}
      <div className="grid grid-cols-1 gap-3 sm:grid-cols-2 xl:grid-cols-3">
        {rows.map((c) => <CampaignCard key={c.id} c={c} onOpen={() => onOpen(c.id)} />)}
      </div>
      {hasNextPage && (
        <div className="mt-4 flex justify-center">
          <Button variant="secondary" loading={isFetchingNextPage} onClick={() => void fetchNextPage()}>
            Load more
          </Button>
        </div>
      )}
    </>
  );
}

const JOB_FILTERS: { value: ContentStatus | 'all'; label: string }[] = [
  { value: 'all', label: 'All' },
  { value: 'review', label: 'Review' },
  { value: 'approved', label: 'Approved' },
  { value: 'draft', label: 'Drafts' },
  { value: 'failed', label: 'Failed' },
];

function VideosTab() {
  const [selected, setSelected] = useState<ContentJobRow | null>(null);
  const [filter, setFilter] = useState<ContentStatus | 'all'>('all');
  const { data, isLoading, error, refetch, hasNextPage, isFetchingNextPage, fetchNextPage } =
    useContentJobs(filter === 'all' ? {} : { status: filter });
  const rows = useMemo(() => (data?.pages ?? []).flatMap((p) => p.data), [data]);

  // Keep the open detail modal in sync with polled data (status changes live).
  const live = useMemo(
    () => (selected ? rows.find((r) => r.id === selected.id) ?? selected : null),
    [rows, selected],
  );

  // Prefer whole-scope counts from the API (accurate regardless of how many pages are loaded);
  // fall back to counting loaded rows if an older API response omits them.
  const stats = useMemo(() => {
    const counts = data?.pages?.[0]?.counts;
    if (counts) {
      const n = (s: ContentStatus) => counts[s] ?? 0;
      return {
        review: n('review'),
        rendering: LIVE.reduce((sum, s) => sum + n(s), 0),
        approved: n('approved') + n('published'),
      };
    }
    return {
      review: rows.filter((r) => r.status === 'review').length,
      rendering: rows.filter((r) => LIVE.includes(r.status)).length,
      approved: rows.filter((r) => r.status === 'approved' || r.status === 'published').length,
    };
  }, [data, rows]);

  return (
    <div>
      <div className="mb-5 grid grid-cols-1 gap-3 sm:grid-cols-3">
        <SummaryTile label="Awaiting review" value={stats.review} tone="amber" />
        <SummaryTile label="In the pipeline" value={stats.rendering} tone="violet" />
        <SummaryTile label="Approved" value={stats.approved} tone="green" />
      </div>

      {/* Filter the board by status (Drafts / Review / Approved / Failed) */}
      <div className="mb-4 flex flex-wrap gap-2">
        {JOB_FILTERS.map((f) => {
          const on = filter === f.value;
          return (
            <button key={f.value} type="button" onClick={() => setFilter(f.value)}
              className={`rounded-lg border px-3 py-1 text-xs transition-colors duration-1 ${
                on ? 'border-accent/50 bg-accent/[0.08] text-content' : 'border-line text-content-secondary hover:border-line-strong'
              }`}>
              {f.label}
            </button>
          );
        })}
      </div>

      {error ? (
        <ErrorNote message={(error as ApiRequestError).displayMessage} onRetry={() => void refetch()} />
      ) : isLoading ? (
        <div className="grid grid-cols-1 gap-3 sm:grid-cols-2 xl:grid-cols-3">
          {[0, 1, 2].map((i) => <div key={i} className="h-40 rounded-xl border border-line bg-surface-2/40" />)}
        </div>
      ) : rows.length === 0 ? (
        <EmptyState
          icon={Clapperboard}
          title={filter === 'all' ? 'No videos yet' : 'Nothing here'}
          description={filter === 'all'
            ? 'Approve a script in a campaign — its avatar video renders and lands here for review.'
            : `No videos with status "${titleCase(filter)}". Try a different filter.`}
        />
      ) : (
        <>
          <div className="grid grid-cols-1 gap-3 sm:grid-cols-2 xl:grid-cols-3">
            {rows.map((job) => <JobCard key={job.id} job={job} onOpen={() => setSelected(job)} />)}
          </div>
          {hasNextPage && (
            <div className="mt-4 flex justify-center">
              <Button variant="secondary" loading={isFetchingNextPage} onClick={() => void fetchNextPage()}>
                Load more
              </Button>
            </div>
          )}
        </>
      )}

      {live && <ReviewModal job={live} onClose={() => setSelected(null)} />}
    </div>
  );
}

function SummaryTile({ label, value, tone }: { label: string; value: number; tone: Tone }) {
  const dot: Record<string, string> = { amber: 'bg-warning', green: 'bg-success', violet: 'bg-accent' };
  return (
    <div className="rounded-xl border border-line bg-surface-2 p-4">
      <p className="flex items-center gap-1.5 text-2xs font-medium uppercase tracking-wider text-content-tertiary">
        <span className={`h-1.5 w-1.5 rounded-full ${dot[tone] ?? 'bg-content-tertiary'}`} />{label}
      </p>
      <p className="nums mt-1.5 text-2xl font-semibold text-content">{value}</p>
    </div>
  );
}

function StatusBadge({ status }: { status: ContentStatus }) {
  const busy = LIVE.includes(status);
  return (
    <Badge tone={statusTone[status]} dot={!busy}>
      {busy && <Loader2 className="mr-1 inline h-3 w-3 animate-spin" />}
      {titleCase(status)}
    </Badge>
  );
}

function JobCard({ job, onOpen }: { job: ContentJobRow; onOpen: () => void }) {
  return (
    <motion.div
      layout onClick={onOpen}
      className="cursor-pointer rounded-xl border border-line bg-surface-2 p-4 shadow-xs transition-colors duration-1 hover:border-line-strong"
    >
      <div className="flex items-start justify-between gap-2">
        <p className="text-sm font-medium leading-snug text-content">{job.topic}</p>
        <StatusBadge status={job.status} />
      </div>
      {job.script && <p className="mt-2 line-clamp-3 text-xs text-content-tertiary">{job.script}</p>}
      <div className="mt-3 flex flex-wrap items-center gap-1.5">
        <Badge tone="violet">{CONTENT_AGENT_META[job.agentType].label}</Badge>
        {job.platforms.map((p) => <Badge key={p} tone="blue">{titleCase(p)}</Badge>)}
        {job.status === 'review' && job.videoStorageKey && <Badge tone="green">Video ready</Badge>}
        {job.error && job.status !== 'failed' && <Badge tone="amber">Template mode</Badge>}
      </div>
    </motion.div>
  );
}

function ReviewModal({ job, onClose }: { job: ContentJobRow; onClose: () => void }) {
  const { can } = useAuth();
  const toast = useToast();
  const approve = useApproveContentJob();
  const reject = useRejectContentJob();
  const regen = useRegenerateContentJob();
  const del = useDeleteContentJob();
  const [note, setNote] = useState('');
  const [videoUrl, setVideoUrl] = useState<string | null>(null);
  const [videoErr, setVideoErr] = useState<string | null>(null);

  // Load a fresh presigned URL whenever a job with a rendered video is opened.
  useEffect(() => {
    let cancelled = false;
    setVideoUrl(null);
    setVideoErr(null);
    if (job.videoStorageKey) {
      fetchContentVideoUrl(job.id)
        .then((r) => { if (!cancelled) setVideoUrl(r.url); })
        .catch((e) => { if (!cancelled) setVideoErr(e instanceof ApiRequestError ? e.displayMessage : 'Could not load video'); });
    }
    return () => { cancelled = true; };
  }, [job.id, job.videoStorageKey]);

  const inReview = job.status === 'review';
  const canRegen = ['rejected', 'failed'].includes(job.status);

  const act = async (fn: () => Promise<unknown>, ok: string) => {
    try { await fn(); toast.success(ok); onClose(); }
    catch (e) { toast.error('Action failed', e instanceof ApiRequestError ? e.displayMessage : undefined); }
  };

  return (
    <Modal open onClose={onClose} title={job.topic} size="lg">
      <div className="space-y-4">
        <div><StatusBadge status={job.status} /></div>
        {/* Video / render state */}
        {job.videoStorageKey ? (
          videoErr ? <ErrorNote message={videoErr} />
            : videoUrl ? (
              <video src={videoUrl} controls className="mx-auto max-h-[52vh] rounded-lg border border-line bg-black" />
            ) : <div className="flex h-40 items-center justify-center rounded-lg border border-line bg-surface-2/40 text-content-tertiary"><Loader2 className="h-5 w-5 animate-spin" /></div>
        ) : LIVE.includes(job.status) ? (
          <div className="flex h-40 flex-col items-center justify-center gap-2 rounded-lg border border-line bg-surface-2/40 text-content-tertiary">
            <Loader2 className="h-5 w-5 animate-spin" /><span className="text-xs">{titleCase(job.status)}…</span>
          </div>
        ) : job.error ? (
          <div className="rounded-lg border border-line bg-surface-2/40 p-3 text-xs text-content-tertiary">
            No video rendered — {job.error}
          </div>
        ) : null}

        {/* Script + caption */}
        {job.script && (
          <div>
            <p className="mb-1 text-2xs font-medium uppercase tracking-wider text-content-tertiary">Script</p>
            <p className="whitespace-pre-wrap rounded-lg border border-line bg-surface-2/40 p-3 text-sm text-content">{job.script}</p>
          </div>
        )}
        {job.caption && (
          <div>
            <p className="mb-1 text-2xs font-medium uppercase tracking-wider text-content-tertiary">Caption</p>
            <p className="whitespace-pre-wrap rounded-lg border border-line bg-surface-2/40 p-3 text-sm text-content">{job.caption}</p>
          </div>
        )}

        {inReview && can(PERMISSIONS.CONTENT_APPROVE) && (
          <Input label="Review note" hint="Optional" value={note} onChange={(e) => setNote(e.target.value)} placeholder="Looks great / re-shoot the hook…" />
        )}

        <div className="flex items-center justify-between border-t border-line pt-4">
          <div className="flex gap-2">
            {can(PERMISSIONS.CONTENT_DELETE) && (
              <Button type="button" variant="danger" icon={Trash2} loading={del.isPending}
                onClick={() => { if (confirm('Delete this video?')) void act(() => del.mutateAsync(job.id), 'Deleted'); }}>
                Delete
              </Button>
            )}
            {videoUrl && (
              <a href={videoUrl} download className="inline-flex items-center gap-1.5 rounded-lg border border-line px-3 py-1.5 text-sm text-content-secondary transition-colors duration-1 hover:border-line-strong hover:text-content">
                <Download className="h-4 w-4" />Download
              </a>
            )}
          </div>

          <div className="flex gap-2">
            {canRegen && can(PERMISSIONS.CONTENT_CREATE) && (
              <Button type="button" variant="secondary" icon={RefreshCw} loading={regen.isPending}
                onClick={() => void act(() => regen.mutateAsync(job.id), 'Regenerating')}>
                Regenerate
              </Button>
            )}
            {inReview && can(PERMISSIONS.CONTENT_APPROVE) && (
              <>
                <Button type="button" variant="secondary" icon={X} loading={reject.isPending}
                  onClick={() => void act(() => reject.mutateAsync({ id: job.id, input: { note: note || undefined } }), 'Rejected')}>
                  Reject
                </Button>
                <Button type="button" icon={Check} loading={approve.isPending}
                  onClick={() => void act(() => approve.mutateAsync({ id: job.id, input: { note: note || undefined } }), 'Approved')}>
                  Approve
                </Button>
              </>
            )}
            {!inReview && !canRegen && <Button type="button" variant="secondary" onClick={onClose}>Close</Button>}
          </div>
        </div>
      </div>
    </Modal>
  );
}
