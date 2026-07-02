import { useEffect, useMemo, useState } from 'react';
import { useNavigate } from 'react-router-dom';
import { motion } from 'motion/react';
import { Clapperboard, Rocket, Plus, Check, X, RefreshCw, Trash2, Loader2 } from 'lucide-react';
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
import { useCampaigns } from '../features/campaigns/api.js';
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
        ? <CampaignsTab canCreate={can(PERMISSIONS.CONTENT_CREATE)} onNew={() => setCreating(true)} onOpen={(id) => nav(`/campaigns/${id}`)} />
        : <VideosTab />}

      {creating && (
        <CampaignBriefModal
          title="New content — scripts first"
          onClose={() => setCreating(false)}
          onCreated={(id) => nav(`/campaigns/${id}`)}
        />
      )}
    </div>
  );
}

function CampaignsTab({ canCreate, onNew, onOpen }: { canCreate: boolean; onNew: () => void; onOpen: (id: string) => void }) {
  const { data, isLoading, error } = useCampaigns();
  const rows = data?.data ?? [];
  if (error) return <ErrorNote message={(error as ApiRequestError).displayMessage} />;
  if (isLoading) {
    return (
      <div className="grid grid-cols-1 gap-3 sm:grid-cols-2 xl:grid-cols-3">
        {[0, 1, 2].map((i) => <div key={i} className="h-32 rounded-xl border border-line bg-surface-2/40" />)}
      </div>
    );
  }
  if (rows.length === 0) {
    return (
      <EmptyState
        icon={Rocket} title="No campaigns yet"
        description="Start from a topic + CTA or a landing-page link. The agent writes scripts for you to edit and approve — then renders and schedules the videos."
        action={canCreate ? <Button icon={Plus} onClick={onNew}>New campaign</Button> : undefined}
      />
    );
  }
  return (
    <div className="grid grid-cols-1 gap-3 sm:grid-cols-2 xl:grid-cols-3">
      {rows.map((c) => <CampaignCard key={c.id} c={c} onOpen={() => onOpen(c.id)} />)}
    </div>
  );
}

function VideosTab() {
  const [selected, setSelected] = useState<ContentJobRow | null>(null);
  const { data, isLoading, error, hasNextPage, isFetchingNextPage, fetchNextPage } = useContentJobs();
  const rows = useMemo(() => (data?.pages ?? []).flatMap((p) => p.data), [data]);

  // Keep the open detail modal in sync with polled data (status changes live).
  const live = useMemo(
    () => (selected ? rows.find((r) => r.id === selected.id) ?? selected : null),
    [rows, selected],
  );

  const stats = useMemo(() => ({
    review: rows.filter((r) => r.status === 'review').length,
    rendering: rows.filter((r) => LIVE.includes(r.status)).length,
    approved: rows.filter((r) => r.status === 'approved' || r.status === 'published').length,
  }), [rows]);

  return (
    <div>
      <div className="mb-5 grid grid-cols-1 gap-3 sm:grid-cols-3">
        <SummaryTile label="Awaiting review" value={stats.review} tone="amber" />
        <SummaryTile label="In the pipeline" value={stats.rendering} tone="violet" />
        <SummaryTile label="Approved" value={stats.approved} tone="green" />
      </div>

      {error ? (
        <ErrorNote message={(error as ApiRequestError).displayMessage} />
      ) : isLoading ? (
        <div className="grid grid-cols-1 gap-3 sm:grid-cols-2 xl:grid-cols-3">
          {[0, 1, 2].map((i) => <div key={i} className="h-40 rounded-xl border border-line bg-surface-2/40" />)}
        </div>
      ) : rows.length === 0 ? (
        <EmptyState
          icon={Clapperboard} title="No videos yet"
          description="Approve a script in a campaign — its avatar video renders and lands here for review."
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
        {job.error && job.status !== 'failed' && <span className="text-2xs text-content-tertiary">stub</span>}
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
          {can(PERMISSIONS.CONTENT_DELETE) ? (
            <Button type="button" variant="danger" icon={Trash2} loading={del.isPending}
              onClick={() => { if (confirm('Delete this video?')) void act(() => del.mutateAsync(job.id), 'Deleted'); }}>
              Delete
            </Button>
          ) : <span />}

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
