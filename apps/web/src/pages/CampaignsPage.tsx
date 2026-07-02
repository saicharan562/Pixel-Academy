import { useState } from 'react';
import { useNavigate } from 'react-router-dom';
import { motion } from 'motion/react';
import { Rocket, Plus, Loader2, Link2, Type } from 'lucide-react';
import { CONTENT_AGENT_META, PERMISSIONS, type CampaignStatus } from '@pixel/shared';
import { useAuth } from '../lib/auth.js';
import { ApiRequestError } from '../lib/api.js';
import { titleCase } from '../lib/format.js';
import { Badge, Button, EmptyState, ErrorNote, PageHeader, type Tone } from '../components/ui.js';
import { useCampaigns, type CampaignRow } from '../features/campaigns/api.js';
import { CampaignBriefModal } from '../features/campaigns/CampaignBriefModal.js';

const statusTone: Record<CampaignStatus, Tone> = {
  scripting: 'blue', scripts_ready: 'amber', producing: 'violet', scheduled: 'blue', done: 'green', failed: 'red',
};
const LIVE: CampaignStatus[] = ['scripting', 'producing'];

export function CampaignsPage() {
  const { can } = useAuth();
  const nav = useNavigate();
  const [creating, setCreating] = useState(false);
  const { data, isLoading, error } = useCampaigns();
  const rows = data?.data ?? [];

  return (
    <div>
      <PageHeader
        title="Content campaigns"
        subtitle="Topic or landing page in → scripts → pick & edit → videos → schedule"
        action={can(PERMISSIONS.CONTENT_CREATE) && <Button icon={Plus} onClick={() => setCreating(true)}>New campaign</Button>}
      />

      {error ? (
        <ErrorNote message={(error as ApiRequestError).displayMessage} />
      ) : isLoading ? (
        <div className="grid grid-cols-1 gap-3 sm:grid-cols-2 xl:grid-cols-3">
          {[0, 1, 2].map((i) => <div key={i} className="h-32 rounded-xl border border-line bg-surface-2/40" />)}
        </div>
      ) : rows.length === 0 ? (
        <EmptyState
          icon={Rocket} title="No campaigns yet"
          description="Start from a topic + CTA or a landing-page link. The agent writes scripts for you to edit and approve."
          action={can(PERMISSIONS.CONTENT_CREATE) ? <Button icon={Plus} onClick={() => setCreating(true)}>New campaign</Button> : undefined}
        />
      ) : (
        <div className="grid grid-cols-1 gap-3 sm:grid-cols-2 xl:grid-cols-3">
          {rows.map((c) => <CampaignCard key={c.id} c={c} onOpen={() => nav(`/campaigns/${c.id}`)} />)}
        </div>
      )}

      {creating && (
        <CampaignBriefModal
          title="New campaign"
          onClose={() => setCreating(false)}
          onCreated={(id) => nav(`/campaigns/${id}`)}
        />
      )}
    </div>
  );
}

function CampaignCard({ c, onOpen }: { c: CampaignRow; onOpen: () => void }) {
  const busy = LIVE.includes(c.status);
  return (
    <motion.div layout onClick={onOpen}
      className="cursor-pointer rounded-xl border border-line bg-surface-2 p-4 shadow-xs transition-colors duration-1 hover:border-line-strong">
      <div className="flex items-start justify-between gap-2">
        <p className="text-sm font-medium leading-snug text-content">{c.topic || c.landingUrl || 'Campaign'}</p>
        <Badge tone={statusTone[c.status]} dot={!busy}>
          {busy && <Loader2 className="mr-1 inline h-3 w-3 animate-spin" />}{titleCase(c.status)}
        </Badge>
      </div>
      <div className="mt-2 flex items-center gap-1.5 text-2xs text-content-tertiary">
        {c.source === 'landing' ? <Link2 className="h-3 w-3" /> : <Type className="h-3 w-3" />}
        <span>{c.source === 'landing' ? 'Landing page' : 'Topic'} · {c.scriptCount} scripts</span>
      </div>
      <div className="mt-2.5 flex flex-wrap gap-1.5">
        <Badge tone="violet">{CONTENT_AGENT_META[c.agentType].label}</Badge>
        {c.platforms.map((p) => <Badge key={p} tone="blue">{titleCase(p)}</Badge>)}
      </div>
    </motion.div>
  );
}
