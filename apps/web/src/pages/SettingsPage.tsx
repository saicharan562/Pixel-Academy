import { useEffect, useState, type FormEvent } from 'react';
import { KeyRound, CheckCircle2, CircleSlash, Sparkles, Video, Send, Wand2, RotateCcw } from 'lucide-react';
import { CONTENT_AGENT_META, type ContentSettingsInput, type PublishProvider, type SecretSettingView } from '@pixel/shared';
import { ApiRequestError } from '../lib/api.js';
import { useToast } from '../components/ui/toast.js';
import { Badge, Button, ErrorNote, Input, PageHeader, Select, Textarea } from '../components/ui.js';
import { useContentSettings, useUpdateContentSettings } from '../features/settings/api.js';

/**
 * Settings → Content agent. Admin-only. Secret API keys are write-only: the page shows only
 * whether each is configured (+ last-4 + where it comes from), never the value itself.
 */
export function SettingsPage() {
  const toast = useToast();
  const { data, isLoading, error } = useContentSettings();
  const update = useUpdateContentSettings();
  const [err, setErr] = useState<string | null>(null);

  // Non-secret fields (prefilled from the server view, always sent).
  const [llmProvider, setLlmProvider] = useState<'gemini' | 'stub'>('stub');
  const [geminiModel, setGeminiModel] = useState('');
  const [heygenAvatarId, setHeygenAvatarId] = useState('');
  const [heygenVoiceId, setHeygenVoiceId] = useState('');
  const [publishProvider, setPublishProvider] = useState<PublishProvider>('stub');
  const [metaIgUserId, setMetaIgUserId] = useState('');
  // Per-agent prompt drafts, keyed by agent.
  const [promptDrafts, setPromptDrafts] = useState<Record<string, string>>({});
  // Secret fields (empty unless the user is entering a new value).
  const [geminiApiKey, setGeminiApiKey] = useState('');
  const [heygenApiKey, setHeygenApiKey] = useState('');
  const [ayrshareApiKey, setAyrshareApiKey] = useState('');
  const [metaAccessToken, setMetaAccessToken] = useState('');
  const [youtubeAccessToken, setYoutubeAccessToken] = useState('');

  useEffect(() => {
    if (!data) return;
    setLlmProvider(data.llmProvider);
    setGeminiModel(data.geminiModel);
    setHeygenAvatarId(data.heygenAvatarId);
    setHeygenVoiceId(data.heygenVoiceId);
    setPublishProvider(data.publishProvider);
    setMetaIgUserId(data.metaIgUserId);
    setPromptDrafts(Object.fromEntries(data.agentPrompts.map((a) => [a.agent, a.prompt])));
  }, [data]);

  async function submit(e: FormEvent) {
    e.preventDefault();
    setErr(null);
    const input: ContentSettingsInput = {
      llmProvider,
      geminiModel: geminiModel || undefined,
      heygenAvatarId,
      heygenVoiceId,
      publishProvider,
      metaIgUserId,
    };
    // Only send secrets the user actually typed (empty = leave untouched).
    if (geminiApiKey) input.geminiApiKey = geminiApiKey;
    if (heygenApiKey) input.heygenApiKey = heygenApiKey;
    if (ayrshareApiKey) input.ayrshareApiKey = ayrshareApiKey;
    if (metaAccessToken) input.metaAccessToken = metaAccessToken;
    if (youtubeAccessToken) input.youtubeAccessToken = youtubeAccessToken;
    // Only send agent prompts the user actually edited (compared to the loaded value).
    const editedPrompts: Record<string, string> = {};
    for (const a of data?.agentPrompts ?? []) {
      const draft = promptDrafts[a.agent] ?? '';
      if (draft !== a.prompt && draft.trim().length > 0) editedPrompts[a.agent] = draft;
    }
    if (Object.keys(editedPrompts).length) input.agentPrompts = editedPrompts as ContentSettingsInput['agentPrompts'];
    try {
      await update.mutateAsync(input);
      setGeminiApiKey('');
      setHeygenApiKey('');
      setAyrshareApiKey('');
      setMetaAccessToken('');
      setYoutubeAccessToken('');
      toast.success('Settings saved', 'New config applies to the next video.');
    } catch (e2) {
      setErr(e2 instanceof ApiRequestError ? e2.displayMessage : 'Failed to save settings');
    }
  }

  async function clearSecret(patch: Partial<ContentSettingsInput>) {
    try {
      await update.mutateAsync(patch);
      toast.success('Key removed');
    } catch (e2) {
      toast.error('Failed to remove key', e2 instanceof ApiRequestError ? e2.displayMessage : undefined);
    }
  }

  async function resetPrompt(agent: string) {
    try {
      // Empty string clears the override → the built-in default resumes.
      await update.mutateAsync({ agentPrompts: { [agent]: '' } as ContentSettingsInput['agentPrompts'] });
      toast.success('Reset to default');
    } catch (e2) {
      toast.error('Reset failed', e2 instanceof ApiRequestError ? e2.displayMessage : undefined);
    }
  }

  return (
    <div className="max-w-2xl">
      <PageHeader title="Settings" subtitle="Content agent — scripts, avatar video & publishing" />

      {error ? (
        <ErrorNote message={(error as ApiRequestError).displayMessage} />
      ) : isLoading || !data ? (
        <div className="h-64 rounded-xl border border-line bg-surface-2/40" />
      ) : (
        <form onSubmit={submit} className="space-y-6">
          {/* Render-readiness banner */}
          <div className={`flex items-center gap-2 rounded-xl border p-3 text-sm ${
            data.renderReady ? 'border-success/30 bg-success/[0.06] text-content' : 'border-line bg-surface-2/40 text-content-secondary'
          }`}>
            {data.renderReady ? <CheckCircle2 className="h-4 w-4 text-success" /> : <CircleSlash className="h-4 w-4 text-content-tertiary" />}
            {data.renderReady
              ? 'Ready — real avatar videos will render (HeyGen key + avatar set).'
              : 'Stub mode — add a HeyGen key + Avatar ID below to render real videos.'}
          </div>

          {/* Script writer */}
          <Section icon={Sparkles} title="Script writer" desc="Which model writes the video scripts.">
            <Select label="Provider" value={llmProvider} onChange={(e) => setLlmProvider(e.target.value as 'gemini' | 'stub')}>
              <option value="gemini">Gemini (your API key)</option>
              <option value="stub">Stub (built-in template, no key)</option>
            </Select>
            <SecretField
              label="Gemini API key" placeholder="AIza…" status={data.geminiApiKey}
              value={geminiApiKey} onChange={setGeminiApiKey} onClear={() => void clearSecret({ geminiApiKey: '' })}
            />
            <Input label="Gemini model" hint="Optional" value={geminiModel} onChange={(e) => setGeminiModel(e.target.value)} placeholder="gemini-2.5-flash" />
          </Section>

          {/* Avatar video */}
          <Section icon={Video} title="Avatar video (HeyGen)" desc="Your avatar + voice for the rendered videos.">
            <SecretField
              label="HeyGen API key" placeholder="Paste your HeyGen key" status={data.heygenApiKey}
              value={heygenApiKey} onChange={setHeygenApiKey} onClear={() => void clearSecret({ heygenApiKey: '' })}
            />
            <Input label="HeyGen Avatar ID" value={heygenAvatarId} onChange={(e) => setHeygenAvatarId(e.target.value)} placeholder="e.g. Daisy-inshirt-20220818" />
            <Input label="HeyGen Voice ID" hint="Optional" value={heygenVoiceId} onChange={(e) => setHeygenVoiceId(e.target.value)} placeholder="Leave blank for the avatar's default voice" />
          </Section>

          {/* Agent prompts */}
          <Section icon={Wand2} title="Agent prompts" desc="Tune how each agent writes — structure, tone, length. Edit and save, or reset to default.">
            {data.agentPrompts.map((a) => (
              <div key={a.agent}>
                <div className="mb-1.5 flex items-center justify-between">
                  <span className="text-sm font-medium text-content">{CONTENT_AGENT_META[a.agent].label}</span>
                  <div className="flex items-center gap-2">
                    <Badge tone={a.isDefault ? 'slate' : 'blue'}>{a.isDefault ? 'Default' : 'Custom'}</Badge>
                    {!a.isDefault && (
                      <button type="button" onClick={() => void resetPrompt(a.agent)}
                        className="inline-flex items-center gap-1 text-xs text-content-tertiary hover:text-content">
                        <RotateCcw className="h-3 w-3" />Reset
                      </button>
                    )}
                  </div>
                </div>
                <Textarea value={promptDrafts[a.agent] ?? ''} rows={5}
                  onChange={(e) => setPromptDrafts((d) => ({ ...d, [a.agent]: e.target.value }))} />
              </div>
            ))}
          </Section>

          {/* Publishing */}
          <div className={`flex items-center gap-2 rounded-xl border p-3 text-sm ${
            data.publishReady ? 'border-success/30 bg-success/[0.06] text-content' : 'border-line bg-surface-2/40 text-content-secondary'
          }`}>
            {data.publishReady ? <CheckCircle2 className="h-4 w-4 text-success" /> : <CircleSlash className="h-4 w-4 text-content-tertiary" />}
            {data.publishReady
              ? 'Ready — scheduled posts will publish for real.'
              : 'Stub mode — scheduled posts are logged only. Configure a provider below to go live.'}
          </div>
          <Section icon={Send} title="Publishing" desc="How scheduled videos get posted to Instagram & YouTube.">
            <Select label="Provider" value={publishProvider} onChange={(e) => setPublishProvider(e.target.value as PublishProvider)}>
              <option value="stub">Stub (log only, no posting)</option>
              <option value="ayrshare">Ayrshare (one API for IG + YouTube)</option>
              <option value="meta_youtube">Direct Meta + YouTube APIs</option>
            </Select>
            {publishProvider === 'ayrshare' && (
              <SecretField label="Ayrshare API key" placeholder="Paste your Ayrshare key" status={data.ayrshareApiKey}
                value={ayrshareApiKey} onChange={setAyrshareApiKey} onClear={() => void clearSecret({ ayrshareApiKey: '' })} />
            )}
            {publishProvider === 'meta_youtube' && (
              <>
                <SecretField label="Meta access token" placeholder="IG/FB Graph long-lived token" status={data.metaAccessToken}
                  value={metaAccessToken} onChange={setMetaAccessToken} onClear={() => void clearSecret({ metaAccessToken: '' })} />
                <Input label="Instagram Business account ID" value={metaIgUserId} onChange={(e) => setMetaIgUserId(e.target.value)} placeholder="17841…" />
                <SecretField label="YouTube access token" placeholder="OAuth access token" status={data.youtubeAccessToken}
                  value={youtubeAccessToken} onChange={setYoutubeAccessToken} onClear={() => void clearSecret({ youtubeAccessToken: '' })} />
              </>
            )}
          </Section>

          {err && <ErrorNote message={err} />}
          <div className="flex justify-end gap-2 border-t border-line pt-4">
            <Button type="submit" loading={update.isPending}>Save settings</Button>
          </div>
        </form>
      )}
    </div>
  );
}

function Section({ icon: Icon, title, desc, children }: {
  icon: typeof Sparkles; title: string; desc: string; children: React.ReactNode;
}) {
  return (
    <div className="rounded-xl border border-line bg-surface-2/40 p-4">
      <div className="mb-3 flex items-start gap-2.5">
        <span className="mt-0.5 flex h-7 w-7 items-center justify-center rounded-lg bg-accent/[0.1] text-accent"><Icon className="h-4 w-4" /></span>
        <div>
          <p className="text-sm font-medium text-content">{title}</p>
          <p className="text-xs text-content-tertiary">{desc}</p>
        </div>
      </div>
      <div className="space-y-3.5">{children}</div>
    </div>
  );
}

/** A write-only secret input with a "configured / last-4 / source" status line. */
function SecretField({ label, placeholder, status, value, onChange, onClear }: {
  label: string; placeholder: string; status: SecretSettingView;
  value: string; onChange: (v: string) => void; onClear: () => void;
}) {
  return (
    <div>
      <Input label={label} type="password" icon={KeyRound} value={value}
        onChange={(e) => onChange(e.target.value)}
        placeholder={status.configured ? 'Enter a new value to replace' : placeholder} autoComplete="off" />
      <div className="mt-1.5 flex items-center gap-2 text-xs">
        {status.configured ? (
          <>
            <Badge tone="green" dot>Configured</Badge>
            <span className="text-content-tertiary">•••• {status.last4} · from {status.source === 'db' ? 'settings' : 'env'}</span>
            {status.source === 'db' && (
              <button type="button" onClick={onClear} className="text-danger hover:underline">Remove</button>
            )}
          </>
        ) : (
          <Badge tone="slate" dot>Not set</Badge>
        )}
      </div>
    </div>
  );
}
