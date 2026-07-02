import { useState, type FormEvent } from 'react';
import { Type, Link2 } from 'lucide-react';
import {
  CONTENT_PLATFORM, CONTENT_AGENT, CONTENT_AGENT_META,
  type ContentPlatform, type ContentAgent, type CreateCampaignInput,
} from '@pixel/shared';
import { ApiRequestError } from '../../lib/api.js';
import { useToast } from '../../components/ui/toast.js';
import { titleCase } from '../../lib/format.js';
import { Button, ErrorNote, Input, Modal, Textarea } from '../../components/ui.js';
import { useCreateCampaign } from './api.js';

/**
 * Script-first brief. Collects the agent, source (topic+CTA or landing URL), a short set of
 * brief questions, and how many scripts to write — then starts a campaign. Shared by the
 * Content studio ("New video") and the Campaigns page so both flows are script-first.
 */
export function CampaignBriefModal({
  onClose, onCreated, title = 'New — write scripts first',
}: {
  onClose: () => void;
  onCreated: (id: string) => void;
  title?: string;
}) {
  const create = useCreateCampaign();
  const toast = useToast();
  const [err, setErr] = useState<string | null>(null);
  const [agent, setAgent] = useState<ContentAgent>('social_reel');
  const [mode, setMode] = useState<'topic' | 'landing'>('topic');
  const [topic, setTopic] = useState('');
  const [cta, setCta] = useState('');
  const [landingUrl, setLandingUrl] = useState('');
  const [audience, setAudience] = useState('');
  const [tone, setTone] = useState('');
  const [goal, setGoal] = useState('');
  const [keyPoints, setKeyPoints] = useState('');
  const [scriptCount, setScriptCount] = useState(5);
  const [platforms, setPlatforms] = useState<ContentPlatform[]>(['instagram']);

  const toggle = (p: ContentPlatform) =>
    setPlatforms((cur) => (cur.includes(p) ? cur.filter((x) => x !== p) : [...cur, p]));

  async function submit(e: FormEvent) {
    e.preventDefault();
    setErr(null);
    if (platforms.length === 0) { setErr('Pick at least one platform'); return; }
    const input: CreateCampaignInput = {
      agent, platforms,
      scriptCount: Math.max(1, Math.min(20, scriptCount || 1)),
      ...(mode === 'topic' ? { topic, cta: cta || undefined } : { landingUrl }),
      ...(audience ? { audience } : {}),
      ...(tone ? { tone } : {}),
      ...(goal ? { goal } : {}),
      ...(keyPoints ? { keyPoints } : {}),
    };
    try {
      const res = await create.mutateAsync(input);
      toast.success('Writing scripts…', `Generating ${input.scriptCount} to choose from`);
      onClose();
      onCreated(res.id);
    } catch (e2) {
      setErr(e2 instanceof ApiRequestError ? e2.displayMessage : 'Failed to start');
    }
  }

  return (
    <Modal open onClose={onClose} title={title} description="Answer a few questions — the agent writes scripts for you to edit & approve before any video is made." size="lg">
      <form onSubmit={submit} className="space-y-4">
        {/* Agent */}
        <div>
          <p className="mb-1.5 text-xs font-medium text-content-secondary">Agent</p>
          <div className="grid grid-cols-1 gap-2 sm:grid-cols-2">
            {CONTENT_AGENT.map((a) => {
              const on = agent === a;
              return (
                <button key={a} type="button" onClick={() => setAgent(a)}
                  className={`rounded-lg border p-3 text-left transition-colors duration-1 ${
                    on ? 'border-accent/50 bg-accent/[0.08]' : 'border-line hover:border-line-strong'
                  }`}>
                  <p className="text-sm font-medium text-content">{CONTENT_AGENT_META[a].label}</p>
                  <p className="mt-0.5 text-2xs text-content-tertiary">{CONTENT_AGENT_META[a].description}</p>
                </button>
              );
            })}
          </div>
        </div>

        {/* Source */}
        <div className="grid grid-cols-2 gap-2">
          <ModeBtn active={mode === 'topic'} icon={Type} label="Topic + CTA" onClick={() => setMode('topic')} />
          <ModeBtn active={mode === 'landing'} icon={Link2} label="Landing page" onClick={() => setMode('landing')} />
        </div>
        {mode === 'topic' ? (
          <>
            <Input label="Topic" value={topic} onChange={(e) => setTopic(e.target.value)}
              placeholder="e.g. How to get your first 1000 webinar signups" required />
            <Input label="Call-to-action" hint="What should viewers do?" value={cta} onChange={(e) => setCta(e.target.value)}
              placeholder="e.g. Join the free masterclass" />
          </>
        ) : (
          <Input label="Landing-page URL" type="url" value={landingUrl} onChange={(e) => setLandingUrl(e.target.value)}
            placeholder="https://…" required />
        )}

        {/* Brief questions */}
        <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
          <Input label="Target audience" hint="Optional" value={audience} onChange={(e) => setAudience(e.target.value)}
            placeholder="e.g. first-time creators in India" />
          <Input label="Tone / style" hint="Optional" value={tone} onChange={(e) => setTone(e.target.value)}
            placeholder="e.g. energetic, bold, friendly" />
        </div>
        <Input label="Goal / desired action" hint="Optional" value={goal} onChange={(e) => setGoal(e.target.value)}
          placeholder="e.g. get sign-ups for the webinar" />
        <Textarea label="Key points to cover" hint="Optional — offer details, must-say lines" value={keyPoints}
          onChange={(e) => setKeyPoints(e.target.value)} rows={2} />

        {/* Count + platforms */}
        <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
          <Input label="Number of scripts" type="number" min={1} max={20} value={scriptCount}
            onChange={(e) => setScriptCount(Number(e.target.value))} />
          <div>
            <p className="mb-1.5 text-xs font-medium text-content-secondary">Platforms</p>
            <div className="flex flex-wrap gap-2">
              {CONTENT_PLATFORM.map((p) => {
                const on = platforms.includes(p);
                return (
                  <button key={p} type="button" onClick={() => toggle(p)}
                    className={`rounded-lg border px-3 py-1.5 text-sm transition-colors duration-1 ${
                      on ? 'border-accent/50 bg-accent/[0.08] text-content' : 'border-line text-content-secondary hover:border-line-strong'
                    }`}>
                    {titleCase(p)}
                  </button>
                );
              })}
            </div>
          </div>
        </div>

        {err && <ErrorNote message={err} />}
        <div className="flex justify-end gap-2 border-t border-line pt-4">
          <Button type="button" variant="secondary" onClick={onClose}>Cancel</Button>
          <Button type="submit" loading={create.isPending}>Write {scriptCount} script{scriptCount === 1 ? '' : 's'}</Button>
        </div>
      </form>
    </Modal>
  );
}

function ModeBtn({ active, icon: Icon, label, onClick }: {
  active: boolean; icon: typeof Type; label: string; onClick: () => void;
}) {
  return (
    <button type="button" onClick={onClick}
      className={`flex items-center justify-center gap-2 rounded-lg border px-3 py-2 text-sm transition-colors duration-1 ${
        active ? 'border-accent/50 bg-accent/[0.08] text-content' : 'border-line text-content-secondary hover:border-line-strong'
      }`}>
      <Icon className="h-4 w-4" />{label}
    </button>
  );
}
