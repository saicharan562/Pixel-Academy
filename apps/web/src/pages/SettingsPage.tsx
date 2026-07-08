import { useEffect, useState, type FormEvent } from 'react';
import { KeyRound, CheckCircle2, CircleSlash, Sparkles, Video, Send, Wand2, RotateCcw, Scissors, Upload, ShieldAlert, Loader2, Mic, Palette, Pencil, Plus, Trash2 } from 'lucide-react';
import {
  CONTENT_AGENT_META, EDIT_FEATURE, EDIT_FEATURE_META, AVATAR_CREATE_METHOD, AVATAR_METHOD_META, PERMISSIONS,
  type ContentSettingsInput, type PublishProvider, type EditProvider, type EditFeature, type SecretSettingView,
  type AvatarCreateMethod,
} from '@pixel/shared';
import { ApiRequestError } from '../lib/api.js';
import { useAuth } from '../lib/auth.js';
import { useToast } from '../components/ui/toast.js';
import { Badge, Button, ErrorNote, Input, PageHeader, Select, Textarea } from '../components/ui.js';
import {
  useContentSettings, useUpdateContentSettings, useHeygenAssets, useCreateAvatarFromPhoto, useAvatarTrainingStatus, useCloneVoice,
  type HeygenAvatarOption, type HeygenVoiceOption,
} from '../features/settings/api.js';
import {
  useBrandKits, useCreateBrandKit, useUpdateBrandKit, useDeleteBrandKit, uploadBrandLogo, type BrandKit,
} from '../features/assets/api.js';

/**
 * Settings → Content agent. Admin-only. Secret API keys are write-only: the page shows only
 * whether each is configured (+ last-4 + where it comes from), never the value itself.
 */
export function SettingsPage() {
  const toast = useToast();
  const { data, isLoading, error } = useContentSettings();
  const update = useUpdateContentSettings();
  const assets = useHeygenAssets(Boolean(data?.heygenApiKey.configured));
  const [err, setErr] = useState<string | null>(null);

  // Non-secret fields (prefilled from the server view, always sent).
  const [llmProvider, setLlmProvider] = useState<'gemini' | 'stub'>('stub');
  const [geminiModel, setGeminiModel] = useState('');
  const [heygenAvatarId, setHeygenAvatarId] = useState('');
  const [heygenVoiceId, setHeygenVoiceId] = useState('');
  const [publishProvider, setPublishProvider] = useState<PublishProvider>('stub');
  const [metaIgUserId, setMetaIgUserId] = useState('');
  // Spend controls
  const [dailySpendCap, setDailySpendCap] = useState(0);
  const [globalSpendCap, setGlobalSpendCap] = useState(0);
  const [spendKillSwitch, setSpendKillSwitch] = useState(false);
  // Per-agent prompt drafts, keyed by agent.
  const [promptDrafts, setPromptDrafts] = useState<Record<string, string>>({});
  // Video editing
  const [editProvider, setEditProvider] = useState<EditProvider>('stub');
  const [editFeatures, setEditFeatures] = useState<EditFeature[]>([]);
  const [remotionRenderUrl, setRemotionRenderUrl] = useState('');
  const [editMusicUrl, setEditMusicUrl] = useState('');
  const [shotstackApiKey, setShotstackApiKey] = useState('');
  const [pexelsApiKey, setPexelsApiKey] = useState('');
  const [captionsApiKey, setCaptionsApiKey] = useState('');
  const [captionsTemplateId, setCaptionsTemplateId] = useState('');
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
    setDailySpendCap(data.dailySpendCap);
    setGlobalSpendCap(data.globalSpendCap);
    setSpendKillSwitch(data.spendKillSwitch);
    setEditProvider(data.editProvider);
    setEditFeatures(data.editFeatures);
    setRemotionRenderUrl(data.remotionRenderUrl);
    setEditMusicUrl(data.editMusicUrl);
    setCaptionsTemplateId(data.captionsTemplateId);
  }, [data]);

  const toggleFeature = (f: EditFeature) =>
    setEditFeatures((cur) => (cur.includes(f) ? cur.filter((x) => x !== f) : [...cur, f]));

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
    // Video editing
    input.dailySpendCap = dailySpendCap;
    input.globalSpendCap = globalSpendCap;
    input.spendKillSwitch = spendKillSwitch;
    input.editProvider = editProvider;
    input.editFeatures = editFeatures;
    input.remotionRenderUrl = remotionRenderUrl;
    input.editMusicUrl = editMusicUrl;
    if (shotstackApiKey) input.shotstackApiKey = shotstackApiKey;
    if (pexelsApiKey) input.pexelsApiKey = pexelsApiKey;
    if (captionsApiKey) input.captionsApiKey = captionsApiKey;
    input.captionsTemplateId = captionsTemplateId;
    try {
      await update.mutateAsync(input);
      setGeminiApiKey('');
      setHeygenApiKey('');
      setAyrshareApiKey('');
      setMetaAccessToken('');
      setYoutubeAccessToken('');
      setShotstackApiKey('');
      setPexelsApiKey('');
      setCaptionsApiKey('');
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
            <AvatarVoicePicker
              avatarId={heygenAvatarId} voiceId={heygenVoiceId}
              onAvatar={setHeygenAvatarId} onVoice={setHeygenVoiceId}
              assets={assets.data} loading={assets.isFetching} error={assets.error}
              keyConfigured={data.heygenApiKey.configured}
              onRefresh={() => void assets.refetch()}
            />
            <CreateAvatarFromPhoto
              keyConfigured={data.heygenApiKey.configured}
              onCreated={(id) => { setHeygenAvatarId(id); void assets.refetch(); }}
            />
            <CloneVoice
              keyConfigured={data.heygenApiKey.configured}
              onCreated={(id) => { setHeygenVoiceId(id); void assets.refetch(); }}
            />
          </Section>

          {/* Spend controls */}
          <Section icon={ShieldAlert} title="Spend controls" desc="Cap real-money API spend. 0 = unlimited. Each paid action (scripts, render, edit, post) costs 1 credit.">
            <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
              <Input label="Daily cap per user" hint="credits/day · 0 = unlimited" type="number" min={0}
                value={dailySpendCap} onChange={(e) => setDailySpendCap(Math.max(0, Number(e.target.value)))} />
              <Input label="Daily cap — whole workspace" hint="credits/day · 0 = unlimited" type="number" min={0}
                value={globalSpendCap} onChange={(e) => setGlobalSpendCap(Math.max(0, Number(e.target.value)))} />
            </div>
            <label className="flex items-center gap-2.5 rounded-lg border border-line p-3">
              <input type="checkbox" checked={spendKillSwitch} onChange={(e) => setSpendKillSwitch(e.target.checked)} className="h-4 w-4" />
              <span className="text-sm">
                <span className="font-medium text-content">Kill switch</span>
                <span className="ml-2 text-content-tertiary">Block all paid content generation immediately.</span>
              </span>
            </label>
            {spendKillSwitch && <ErrorNote message="Kill switch is ON — no scripts, renders, or posts will run until you turn it off." />}
          </Section>

          {/* Video editing */}
          <div className={`flex items-center gap-2 rounded-xl border p-3 text-sm ${
            data.editProvider !== 'stub' && data.editReady ? 'border-success/30 bg-success/[0.06] text-content' : 'border-line bg-surface-2/40 text-content-secondary'
          }`}>
            {data.editProvider !== 'stub' && data.editReady ? <CheckCircle2 className="h-4 w-4 text-success" /> : <CircleSlash className="h-4 w-4 text-content-tertiary" />}
            {data.editProvider === 'stub'
              ? 'Editing off — videos post as the raw avatar render. Pick an engine below to add captions, hooks & music.'
              : data.editReady ? 'Editing on — rendered videos get polished before review.'
              : 'Engine selected but missing credentials — add them below.'}
          </div>
          <Section icon={Scissors} title="Video editing" desc="Polish the avatar render before review — captions, hook, music, B-roll.">
            <Select label="Engine" value={editProvider} onChange={(e) => setEditProvider(e.target.value as EditProvider)}>
              <option value="stub">Off (post the raw render)</option>
              <option value="cloud">Cloud API (Shotstack)</option>
              <option value="remotion">Remotion (self-hosted)</option>
              <option value="captions_ai">Captions.ai (auto-captions)</option>
            </Select>
            {editProvider !== 'stub' && (
              <>
                <div>
                  <p className="mb-1.5 text-xs font-medium text-content-secondary">Edits to apply</p>
                  <div className="flex flex-wrap gap-2">
                    {EDIT_FEATURE.map((f) => {
                      const on = editFeatures.includes(f);
                      return (
                        <button key={f} type="button" onClick={() => toggleFeature(f)} title={EDIT_FEATURE_META[f].description}
                          className={`rounded-lg border px-3 py-1.5 text-sm transition-colors duration-1 ${
                            on ? 'border-accent/50 bg-accent/[0.08] text-content' : 'border-line text-content-secondary hover:border-line-strong'
                          }`}>
                          {EDIT_FEATURE_META[f].label}
                        </button>
                      );
                    })}
                  </div>
                </div>
                {editProvider === 'cloud' && (
                  <SecretField label="Shotstack API key" placeholder="Paste your Shotstack key" status={data.shotstackApiKey}
                    value={shotstackApiKey} onChange={setShotstackApiKey} onClear={() => void clearSecret({ shotstackApiKey: '' })} />
                )}
                {editProvider === 'remotion' && (
                  <Input label="Remotion render service URL" value={remotionRenderUrl} onChange={(e) => setRemotionRenderUrl(e.target.value)} placeholder="https://your-remotion-render.example.com/render" />
                )}
                {editProvider === 'captions_ai' && (
                  <>
                    <SecretField label="Captions.ai (Mirage) API key" placeholder="Paste your Mirage key" status={data.captionsApiKey}
                      value={captionsApiKey} onChange={setCaptionsApiKey} onClear={() => void clearSecret({ captionsApiKey: '' })} />
                    <Input label="Caption template ID" value={captionsTemplateId} onChange={(e) => setCaptionsTemplateId(e.target.value)} placeholder="ctpl_… (from the Mirage template gallery)" />
                    <p className="text-2xs text-content-tertiary">Burns animated, template-styled subtitles onto the render. Other edit features (hook/music/B-roll) don't apply to this engine.</p>
                  </>
                )}
                {editFeatures.includes('music') && (
                  <Input label="Background music URL" hint="Public MP3 URL" value={editMusicUrl} onChange={(e) => setEditMusicUrl(e.target.value)} placeholder="https://…/track.mp3" />
                )}
                {editFeatures.includes('broll') && (
                  <>
                    <SecretField label="Pexels API key" placeholder="For B-roll stock footage" status={data.pexelsApiKey}
                      value={pexelsApiKey} onChange={setPexelsApiKey} onClear={() => void clearSecret({ pexelsApiKey: '' })} />
                    <p className="text-2xs text-content-tertiary">Stock clips are auto-matched to the script and cut over the avatar. Free key from pexels.com/api.</p>
                  </>
                )}
                <p className="text-2xs text-content-tertiary">Tip: apply a Brand Kit to a campaign and its logo is auto-overlaid on every edited video.</p>
              </>
            )}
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

      <div className="mt-6"><BrandKitManager /></div>
    </div>
  );
}

/**
 * Brand Kit — create/edit/delete reusable brand defaults (logo, colours, voice, default
 * CTA/tone/audience). Applied to campaigns from the brief so every video is on-brand. Self-contained
 * CRUD (its own queries), independent of the settings form's Save.
 */
function BrandKitManager() {
  const { can } = useAuth();
  const toast = useToast();
  const { data: kits = [], isLoading } = useBrandKits();
  const del = useDeleteBrandKit();
  const [editing, setEditing] = useState<BrandKit | 'new' | null>(null);
  const canManage = can(PERMISSIONS.CONTENT_CREATE);

  return (
    <Section icon={Palette} title="Brand Kit" desc="Reusable brand defaults — logo, colours, voice, default CTA/tone/audience. Pick a brand in the campaign brief to apply it.">
      {isLoading ? (
        <div className="h-16 rounded-lg border border-line bg-surface-2/40" />
      ) : (
        <div className="space-y-2.5">
          {kits.map((k) => (
            <div key={k.id} className="flex items-center gap-3 rounded-lg border border-line bg-surface-2/40 p-2.5">
              <div className="h-10 w-10 shrink-0 overflow-hidden rounded-md border border-line bg-surface">
                {k.logoUrl ? <img src={k.logoUrl} alt="" className="h-full w-full object-contain" /> : <div className="flex h-full w-full items-center justify-center text-content-tertiary"><Palette className="h-4 w-4" /></div>}
              </div>
              <div className="min-w-0 flex-1">
                <p className="truncate text-sm font-medium text-content">{k.name}</p>
                <p className="truncate text-2xs text-content-tertiary">{[k.defaultTone, k.defaultAudience].filter(Boolean).join(' · ') || 'No defaults set'}</p>
              </div>
              <div className="flex items-center gap-1.5">
                {k.primaryColor && <span className="h-4 w-4 rounded-full border border-line" style={{ background: k.primaryColor }} />}
                {k.accentColor && <span className="h-4 w-4 rounded-full border border-line" style={{ background: k.accentColor }} />}
              </div>
              {canManage && (
                <div className="flex items-center gap-1.5">
                  <button type="button" onClick={() => setEditing(k)} className="text-content-tertiary hover:text-content" aria-label="Edit"><Pencil className="h-3.5 w-3.5" /></button>
                  {can(PERMISSIONS.CONTENT_DELETE) && (
                    <button type="button" aria-label="Delete"
                      onClick={() => { if (confirm(`Delete brand "${k.name}"? Campaigns keep their content.`)) del.mutate(k.id, { onError: (e) => toast.error('Delete failed', e instanceof ApiRequestError ? e.displayMessage : undefined) }); }}
                      className="text-content-tertiary hover:text-danger"><Trash2 className="h-3.5 w-3.5" /></button>
                  )}
                </div>
              )}
            </div>
          ))}
          {kits.length === 0 && <p className="text-xs text-content-tertiary">No brands yet.</p>}
          {canManage && editing === null && (
            <Button type="button" variant="secondary" icon={Plus} onClick={() => setEditing('new')}>New brand</Button>
          )}
        </div>
      )}
      {editing !== null && <BrandKitForm kit={editing === 'new' ? null : editing} onClose={() => setEditing(null)} />}
    </Section>
  );
}

function BrandKitForm({ kit, onClose }: { kit: BrandKit | null; onClose: () => void }) {
  const toast = useToast();
  const create = useCreateBrandKit();
  const patch = useUpdateBrandKit();
  const [name, setName] = useState(kit?.name ?? '');
  const [primaryColor, setPrimaryColor] = useState(kit?.primaryColor ?? '');
  const [accentColor, setAccentColor] = useState(kit?.accentColor ?? '');
  const [defaultCta, setDefaultCta] = useState(kit?.defaultCta ?? '');
  const [defaultTone, setDefaultTone] = useState(kit?.defaultTone ?? '');
  const [defaultAudience, setDefaultAudience] = useState(kit?.defaultAudience ?? '');
  const [voiceDescription, setVoiceDescription] = useState(kit?.voiceDescription ?? '');
  const [logoStorageKey, setLogoStorageKey] = useState(kit?.logoStorageKey ?? '');
  const [logoPreview, setLogoPreview] = useState(kit?.logoUrl ?? '');
  const [uploadingLogo, setUploadingLogo] = useState(false);

  const uploadLogo = (file: File | null) => {
    if (!file) return;
    setUploadingLogo(true);
    uploadBrandLogo(file)
      .then((key) => { setLogoStorageKey(key); setLogoPreview(URL.createObjectURL(file)); })
      .catch((e) => toast.error('Logo upload failed', e instanceof ApiRequestError ? e.displayMessage : (e as Error).message))
      .finally(() => setUploadingLogo(false));
  };

  const submit = () => {
    if (!name.trim()) { toast.error('Give the brand a name'); return; }
    const input = { name, primaryColor, accentColor, defaultCta, defaultTone, defaultAudience, voiceDescription, logoStorageKey };
    const done = () => { toast.success(kit ? 'Brand updated' : 'Brand created'); onClose(); };
    const fail = (e: unknown) => toast.error('Save failed', e instanceof ApiRequestError ? e.displayMessage : (e as Error).message);
    if (kit) patch.mutate({ id: kit.id, input }, { onSuccess: done, onError: fail });
    else create.mutate(input, { onSuccess: done, onError: fail });
  };

  return (
    <div className="rounded-lg border border-line bg-surface-2/40 p-3">
      <div className="flex items-start gap-3">
        <div className="h-14 w-14 shrink-0 overflow-hidden rounded-md border border-line bg-surface">
          {logoPreview ? <img src={logoPreview} alt="" className="h-full w-full object-contain" /> : <div className="flex h-full w-full items-center justify-center text-content-tertiary"><Palette className="h-5 w-5" /></div>}
        </div>
        <div className="flex-1 space-y-2.5">
          <Input label="Brand name" value={name} onChange={(e) => setName(e.target.value)} placeholder="e.g. Fortune Academy" />
          <label className="inline-flex cursor-pointer items-center gap-2 text-xs text-content-secondary hover:text-content">
            {uploadingLogo ? <Loader2 className="h-3.5 w-3.5 animate-spin" /> : <Upload className="h-3.5 w-3.5" />}
            {logoStorageKey ? 'Replace logo' : 'Upload logo'}
            <input type="file" className="hidden" accept="image/png,image/jpeg,image/webp,image/svg+xml"
              onChange={(e) => { uploadLogo(e.target.files?.[0] ?? null); e.target.value = ''; }} />
          </label>
        </div>
      </div>
      <div className="mt-2.5 grid grid-cols-1 gap-2.5 sm:grid-cols-2">
        <Input label="Primary colour" value={primaryColor} onChange={(e) => setPrimaryColor(e.target.value)} placeholder="#2563EB" />
        <Input label="Accent colour" value={accentColor} onChange={(e) => setAccentColor(e.target.value)} placeholder="#F59E0B" />
        <Input label="Default tone" value={defaultTone} onChange={(e) => setDefaultTone(e.target.value)} placeholder="energetic, bold" />
        <Input label="Default audience" value={defaultAudience} onChange={(e) => setDefaultAudience(e.target.value)} placeholder="first-time creators" />
      </div>
      <div className="mt-2.5 space-y-2.5">
        <Input label="Default CTA" value={defaultCta} onChange={(e) => setDefaultCta(e.target.value)} placeholder="Join the free masterclass" />
        <Textarea label="Brand voice" hint="Do / don't say, personality — handed to the script writer" value={voiceDescription}
          onChange={(e) => setVoiceDescription(e.target.value)} rows={2} />
      </div>
      <div className="mt-3 flex justify-end gap-2">
        <Button type="button" variant="secondary" onClick={onClose}>Cancel</Button>
        <Button type="button" loading={create.isPending || patch.isPending} onClick={submit}>{kit ? 'Save brand' : 'Create brand'}</Button>
      </div>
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
/** Avatar + voice picker — dropdowns fed by the live HeyGen account, with a manual-ID fallback. */
function AvatarVoicePicker({ avatarId, voiceId, onAvatar, onVoice, assets, loading, error, keyConfigured, onRefresh }: {
  avatarId: string; voiceId: string;
  onAvatar: (v: string) => void; onVoice: (v: string) => void;
  assets: { avatars: HeygenAvatarOption[]; voices: HeygenVoiceOption[] } | undefined;
  loading: boolean; error: unknown; keyConfigured: boolean; onRefresh: () => void;
}) {
  const avatars = assets?.avatars ?? [];
  const voices = assets?.voices ?? [];
  const havePicker = keyConfigured && avatars.length > 0;
  const selected = avatars.find((a) => a.id === avatarId);

  if (!havePicker) {
    // Fallback to manual IDs: no key yet, still loading, or the fetch failed.
    return (
      <>
        {keyConfigured && (
          <div className="flex items-center justify-between text-xs">
            <span className="text-content-tertiary">
              {loading ? 'Loading your HeyGen avatars & voices…'
                : error ? `${error instanceof ApiRequestError ? error.displayMessage : "Couldn't reach HeyGen"} — enter IDs manually or retry.`
                : 'Save your key, then load your avatars & voices.'}
            </span>
            <button type="button" onClick={onRefresh} className="inline-flex items-center gap-1 text-accent hover:underline">
              <RotateCcw className="h-3 w-3" />{loading ? 'Loading' : 'Load list'}
            </button>
          </div>
        )}
        <Input label="HeyGen Avatar ID" value={avatarId} onChange={(e) => onAvatar(e.target.value)} placeholder="e.g. Daisy-inshirt-20220818" />
        <Input label="HeyGen Voice ID" hint="Optional" value={voiceId} onChange={(e) => onVoice(e.target.value)} placeholder="Leave blank for the avatar's default voice" />
      </>
    );
  }

  return (
    <>
      <div className="flex items-center justify-between">
        <p className="text-2xs text-content-tertiary">{avatars.length} avatars · {voices.length} voices</p>
        <button type="button" onClick={onRefresh} className="inline-flex items-center gap-1 text-2xs text-content-tertiary hover:text-content">
          <RotateCcw className={`h-3 w-3 ${loading ? 'animate-spin' : ''}`} />Refresh
        </button>
      </div>
      <div className="flex items-start gap-3">
        {selected?.preview && <img src={selected.preview} alt="" className="h-16 w-16 shrink-0 rounded-lg border border-line object-cover" />}
        <div className="flex-1">
          <Select label="Avatar" value={avatarId} onChange={(e) => onAvatar(e.target.value)}>
            <option value="">— choose an avatar —</option>
            {avatarId && !selected && <option value={avatarId}>{avatarId} (saved)</option>}
            {avatars.map((a) => <option key={a.id} value={a.id}>{a.name}{a.kind === 'talking_photo' ? ' (photo)' : ''}</option>)}
          </Select>
        </div>
      </div>
      <Select label="Voice" hint="Optional — blank uses the avatar's default" value={voiceId} onChange={(e) => onVoice(e.target.value)}>
        <option value="">Default voice</option>
        {voiceId && !voices.find((v) => v.id === voiceId) && <option value={voiceId}>{voiceId} (saved)</option>}
        {voices.map((v) => <option key={v.id} value={v.id}>{v.name}{v.language ? ` · ${v.language}` : ''}{v.gender ? ` · ${v.gender}` : ''}</option>)}
      </Select>
    </>
  );
}

const AVATAR_IMAGE_MIME = ['image/jpeg', 'image/png', 'image/webp'];
const AVATAR_VIDEO_MIME = ['video/mp4', 'video/quicktime', 'video/webm'];
const VOICE_AUDIO_MIME = ['audio/mpeg', 'audio/mp3', 'audio/wav', 'audio/x-wav', 'audio/webm', 'audio/mp4', 'audio/m4a', 'audio/x-m4a'];

/**
 * Create a new HeyGen avatar in one of three ways — Photo Avatar, Avatar IV (photo), or Avatar V
 * (a short video). Uploads the media straight to object storage (presigned PUT), then asks HeyGen
 * to build the avatar. Reusable avatars ('avatar' kind) are auto-selected above; Avatar IV
 * ('talking_photo') is used per-render and just appears in the list. Hidden until a key is set.
 */
function CreateAvatarFromPhoto({ keyConfigured, onCreated }: {
  keyConfigured: boolean; onCreated: (avatarId: string) => void;
}) {
  const toast = useToast();
  const create = useCreateAvatarFromPhoto();
  const [method, setMethod] = useState<AvatarCreateMethod>('avatar_iv');
  const [file, setFile] = useState<File | null>(null);
  const [name, setName] = useState('');
  // Track a training avatar (Avatar V twin / Photo Avatar) so we can poll + show progress.
  const [trainingId, setTrainingId] = useState<string | null>(null);
  const trainingQ = useAvatarTrainingStatus(trainingId, !!trainingId);
  const trainReady = trainingQ.data?.ready ?? false;
  const trainFailed = trainingQ.data?.status === 'failed';

  // Once the twin finishes training, select it and clear the tracker.
  useEffect(() => {
    if (trainingId && trainReady) {
      toast.success('Digital twin ready', 'It now appears in your avatar list.');
      onCreated(trainingId);
      setTrainingId(null);
    }
  }, [trainingId, trainReady, onCreated, toast]);

  if (!keyConfigured) return null;

  const meta = AVATAR_METHOD_META[method];
  const accept = meta.media === 'video' ? AVATAR_VIDEO_MIME : AVATAR_IMAGE_MIME;

  const submit = () => {
    if (!file) { toast.error(`Choose a ${meta.media} first`); return; }
    if (!accept.includes(file.type)) {
      toast.error(meta.media === 'video' ? 'Video must be MP4, MOV, or WebM' : 'Photo must be a JPEG, PNG, or WebP');
      return;
    }
    if (!name.trim()) { toast.error('Give the avatar a name'); return; }
    create.mutate({ method, file, name }, {
      onSuccess: ({ avatarId, kind, training }) => {
        setFile(null);
        setName('');
        if (training) {
          // Video twins / photo avatars train asynchronously — poll until ready.
          toast.success('Training started', 'HeyGen is building your avatar. This can take a few minutes.');
          setTrainingId(avatarId);
        } else {
          toast.success('Avatar created', 'It may take a moment to appear in the list.');
          if (kind === 'avatar') onCreated(avatarId); // reusable → select it; talking_photo is per-render
        }
      },
      onError: (e) => toast.error('Could not create avatar', e instanceof ApiRequestError ? e.displayMessage : (e as Error).message),
    });
  };

  return (
    <div className="rounded-xl border border-line bg-surface-2/40 p-3">
      <p className="text-xs font-medium text-content-secondary">Create a new avatar</p>
      <p className="mb-2.5 text-2xs text-content-tertiary">{meta.hint} Best-effort against HeyGen's API — needs your key + plan to run the live call.</p>
      <div className="flex flex-col gap-2.5">
        <Select label="Method" value={method} onChange={(e) => { setMethod(e.target.value as AvatarCreateMethod); setFile(null); }}>
          {AVATAR_CREATE_METHOD.map((m) => <option key={m} value={m}>{AVATAR_METHOD_META[m].label}</option>)}
        </Select>
        <div className="flex flex-col gap-2.5 sm:flex-row sm:items-end">
          <Input
            label="Avatar name" value={name} onChange={(e) => setName(e.target.value)}
            placeholder="e.g. Mani — studio" className="sm:flex-1"
          />
          <input
            key={method} type="file" accept={accept.join(',')}
            onChange={(e) => setFile(e.target.files?.[0] ?? null)}
            className="block w-full text-xs text-content-secondary file:mr-3 file:rounded-lg file:border-0 file:bg-surface-3 file:px-3 file:py-1.5 file:text-xs file:text-content hover:file:bg-surface-3/70 sm:w-auto sm:flex-1"
          />
          <Button type="button" icon={Upload} loading={create.isPending} onClick={submit}>Create</Button>
        </div>
      </div>
      {file && <p className="mt-1.5 text-2xs text-content-tertiary">{file.name} · {(file.size / 1024 / 1024).toFixed(1)} MB</p>}
      {trainingId && !trainReady && (
        <div className="mt-2.5 flex items-center gap-2 rounded-lg border border-line bg-surface-3/40 p-2.5 text-xs text-content-secondary">
          {trainFailed ? (
            <span className="text-danger">Training failed — try a clearer, front-facing clip.</span>
          ) : (
            <>
              <Loader2 className="h-3.5 w-3.5 animate-spin text-accent" />
              <span>Training your avatar… it’ll be selected automatically when ready. You can leave this page.</span>
            </>
          )}
        </div>
      )}
    </div>
  );
}

/**
 * Clone a HeyGen voice from a short audio sample so delivery matches the speaker. Pair with an
 * Avatar V twin for a full "sounds + looks like me" render. Best-effort against HeyGen's clone API.
 */
function CloneVoice({ keyConfigured, onCreated }: {
  keyConfigured: boolean; onCreated: (voiceId: string) => void;
}) {
  const toast = useToast();
  const clone = useCloneVoice();
  const [file, setFile] = useState<File | null>(null);
  const [name, setName] = useState('');

  if (!keyConfigured) return null;

  const submit = () => {
    if (!file) { toast.error('Choose an audio clip first'); return; }
    if (!VOICE_AUDIO_MIME.includes(file.type)) { toast.error('Audio must be MP3, WAV, M4A, or WebM'); return; }
    if (!name.trim()) { toast.error('Give the voice a name'); return; }
    clone.mutate({ file, name }, {
      onSuccess: ({ voiceId }) => {
        toast.success('Voice cloned', 'It now appears in your voice list and is selected.');
        onCreated(voiceId);
        setFile(null);
        setName('');
      },
      onError: (e) => toast.error('Could not clone voice', e instanceof ApiRequestError ? e.displayMessage : (e as Error).message),
    });
  };

  return (
    <div className="rounded-xl border border-line bg-surface-2/40 p-3">
      <p className="text-xs font-medium text-content-secondary">Clone your voice</p>
      <p className="mb-2.5 text-2xs text-content-tertiary">
        A ~30–60s clean recording of you speaking naturally — no background noise. Best-effort against HeyGen's voice-clone API; needs your key + plan to run the live call.
      </p>
      <div className="flex flex-col gap-2.5 sm:flex-row sm:items-end">
        <Input
          label="Voice name" value={name} onChange={(e) => setName(e.target.value)}
          placeholder="e.g. Mani — natural" className="sm:flex-1"
        />
        <input
          type="file" accept={VOICE_AUDIO_MIME.join(',')}
          onChange={(e) => setFile(e.target.files?.[0] ?? null)}
          className="block w-full text-xs text-content-secondary file:mr-3 file:rounded-lg file:border-0 file:bg-surface-3 file:px-3 file:py-1.5 file:text-xs file:text-content hover:file:bg-surface-3/70 sm:w-auto sm:flex-1"
        />
        <Button type="button" icon={Mic} loading={clone.isPending} onClick={submit}>Clone</Button>
      </div>
      {file && <p className="mt-1.5 text-2xs text-content-tertiary">{file.name} · {(file.size / 1024 / 1024).toFixed(1)} MB</p>}
    </div>
  );
}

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
