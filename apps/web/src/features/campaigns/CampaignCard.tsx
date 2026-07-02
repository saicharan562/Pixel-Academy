import { motion } from 'motion/react';
import { Loader2, Link2, Type } from 'lucide-react';
import { CONTENT_AGENT_META, type CampaignStatus } from '@pixel/shared';
import { titleCase } from '../../lib/format.js';
import { Badge, type Tone } from '../../components/ui.js';
import type { CampaignRow } from './api.js';

export const campaignStatusTone: Record<CampaignStatus, Tone> = {
  scripting: 'blue', scripts_ready: 'amber', producing: 'violet', scheduled: 'blue', done: 'green', failed: 'red',
};
const LIVE: CampaignStatus[] = ['scripting', 'producing'];

export function CampaignCard({ c, onOpen }: { c: CampaignRow; onOpen: () => void }) {
  const busy = LIVE.includes(c.status);
  return (
    <motion.div layout onClick={onOpen}
      className="cursor-pointer rounded-xl border border-line bg-surface-2 p-4 shadow-xs transition-colors duration-1 hover:border-line-strong">
      <div className="flex items-start justify-between gap-2">
        <p className="text-sm font-medium leading-snug text-content">{c.topic || c.landingUrl || 'Campaign'}</p>
        <Badge tone={campaignStatusTone[c.status]} dot={!busy}>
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
