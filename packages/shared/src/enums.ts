/**
 * Enums — mirror the Postgres CHECK constraints in §2.3 exactly.
 * Single source of truth; backend Zod + frontend both import these.
 */

export const ROLE = {
  ADMIN: 'Admin',
  MANAGER: 'Manager',
  STAFF: 'Staff',
  CLIENT: 'Client',
} as const;
export type Role = (typeof ROLE)[keyof typeof ROLE];
export const ROLES = Object.values(ROLE) as Role[];

export const USER_STATUS = ['active', 'suspended', 'invited'] as const;
export type UserStatus = (typeof USER_STATUS)[number];

export const ATTENDANCE_STATUS = ['present', 'half_day', 'absent', 'holiday', 'leave'] as const;
export type AttendanceStatus = (typeof ATTENDANCE_STATUS)[number];

export const ATTENDANCE_SOURCE = ['web', 'mobile', 'manual'] as const;
export type AttendanceSource = (typeof ATTENDANCE_SOURCE)[number];

export const LEAVE_STATUS = ['pending', 'approved', 'rejected', 'cancelled'] as const;
export type LeaveStatus = (typeof LEAVE_STATUS)[number];

export const TIMESHEET_STATUS = ['draft', 'submitted', 'approved', 'rejected'] as const;
export type TimesheetStatus = (typeof TIMESHEET_STATUS)[number];

export const CLIENT_STATUS = ['active', 'inactive', 'prospect'] as const;
export type ClientStatus = (typeof CLIENT_STATUS)[number];

export const DEAL_STAGE = ['lead', 'qualified', 'proposal', 'negotiation', 'won', 'lost'] as const;
export type DealStage = (typeof DEAL_STAGE)[number];

export const PROJECT_STATUS = ['planned', 'active', 'on_hold', 'completed', 'cancelled'] as const;
export type ProjectStatus = (typeof PROJECT_STATUS)[number];

export const MILESTONE_STATUS = ['open', 'in_progress', 'done'] as const;
export type MilestoneStatus = (typeof MILESTONE_STATUS)[number];

export const TASK_STATUS = ['todo', 'in_progress', 'blocked', 'review', 'done'] as const;
export type TaskStatus = (typeof TASK_STATUS)[number];

export const PRIORITY = ['low', 'medium', 'high', 'urgent'] as const;
export type Priority = (typeof PRIORITY)[number];

export const RECURRENCE_FREQ = ['daily', 'weekly', 'monthly'] as const;
export type RecurrenceFreq = (typeof RECURRENCE_FREQ)[number];

// ───────────────────────── Content agent (AI avatar videos) ─────────────────────────
/**
 * Content job lifecycle for the AI avatar-video pipeline:
 *   draft      → job created, script not yet generated
 *   scripting  → Gemini writing the script
 *   rendering  → HeyGen building the avatar video (async, polled)
 *   review     → MP4 ready in object storage, awaiting human approve/reject
 *   approved   → human approved; ready to publish
 *   publishing → being pushed to social platforms
 *   published  → live on the selected platforms
 *   rejected   → human rejected; terminal unless regenerated
 *   failed     → a pipeline step errored (see error field)
 */
export const CONTENT_STATUS = [
  'draft', 'scripting', 'rendering', 'editing', 'review', 'approved', 'publishing', 'published', 'rejected', 'failed',
] as const;
export type ContentStatus = (typeof CONTENT_STATUS)[number];

/** Legal status moves — mirrors the task-guard transition pattern. */
export const CONTENT_TRANSITIONS: Record<ContentStatus, readonly ContentStatus[]> = {
  draft: ['scripting', 'failed'],
  scripting: ['rendering', 'failed'],
  rendering: ['editing', 'review', 'failed'],
  editing: ['review', 'failed'],
  review: ['approved', 'rejected', 'failed'],
  approved: ['publishing', 'failed'],
  publishing: ['published', 'failed'],
  published: [],
  rejected: ['scripting'], // regenerate
  failed: ['scripting'], // retry
};

/** Target social platforms for a piece of content. */
export const CONTENT_PLATFORM = ['instagram', 'youtube'] as const;
export type ContentPlatform = (typeof CONTENT_PLATFORM)[number];

/**
 * Credit cost per paid action — the single source of truth for both the charge (spend guard)
 * and the price shown in the UI. Flat 1/action for now; tune these weights if a render should
 * cost more than a script batch.
 */
export const CONTENT_ACTION_COST = {
  script_batch: 1,
  render: 1,
  edit: 1,
  publish: 1,
  translate: 1,
} as const;
export type ContentActionCost = typeof CONTENT_ACTION_COST;

/**
 * Content agents — the selectable "modes" of the studio. Each shapes how scripts are written
 * (structure, tone, length) and is chosen per campaign / per video. Add a new agent by
 * appending here + a prompt spec in the backend's gemini lib; everything else flows through.
 */
export const CONTENT_AGENT = ['social_reel', 'ad_video'] as const;
export type ContentAgent = (typeof CONTENT_AGENT)[number];

/** UI-facing metadata for each agent (label + one-liner). Prompt specifics live backend-side. */
export const CONTENT_AGENT_META: Record<ContentAgent, { label: string; description: string }> = {
  social_reel: {
    label: 'Social Media Reels',
    description: 'Short, value-first Reels/Shorts that grow reach and hook viewers fast.',
  },
  ad_video: {
    label: 'Ad Videos',
    description: 'Direct-response ad creatives built to convert — problem, offer, strong CTA.',
  },
};

// ───────────────────────── Content campaigns (batch → pick → render → schedule) ─────────────────────────
/** How a campaign was briefed. */
export const CAMPAIGN_SOURCE = ['topic', 'landing'] as const;
export type CampaignSource = (typeof CAMPAIGN_SOURCE)[number];

/**
 * Campaign lifecycle:
 *   scripting     → writing the N script candidates (+ fetching the landing page if given)
 *   scripts_ready → candidates written, awaiting the human to pick winners
 *   producing     → at least one picked script is rendering/awaiting video review
 *   scheduled     → at least one approved video is scheduled to post
 *   done          → all picked videos published
 *   failed        → script generation errored
 */
export const CAMPAIGN_STATUS = [
  'draft', 'scripting', 'scripts_ready', 'producing', 'scheduled', 'done', 'failed',
] as const;
export type CampaignStatus = (typeof CAMPAIGN_STATUS)[number];

/** A single script candidate's state. Approving spawns a video (ContentJob). */
export const SCRIPT_STATUS = ['proposed', 'approved', 'rejected'] as const;
export type ScriptStatus = (typeof SCRIPT_STATUS)[number];

/** How many script variations a campaign generates by default. */
export const CAMPAIGN_DEFAULT_SCRIPT_COUNT = 10;

// ───────────────────────── Scheduling & publishing ─────────────────────────
/**
 * Scheduled post lifecycle:
 *   scheduled  → queued; a delayed job will fire at scheduledAt
 *   publishing → the publisher is posting right now
 *   posted     → live on the platform (externalId/Url set)
 *   failed     → publish errored
 *   canceled   → user canceled before it fired
 */
export const SCHEDULED_POST_STATUS = ['scheduled', 'publishing', 'posted', 'failed', 'canceled'] as const;
export type ScheduledPostStatus = (typeof SCHEDULED_POST_STATUS)[number];

/** Publishing backends, chosen in Settings. `stub` logs only (safe default, no keys). */
export const PUBLISH_PROVIDER = ['stub', 'ayrshare', 'meta_youtube'] as const;
export type PublishProvider = (typeof PUBLISH_PROVIDER)[number];

/**
 * AI video-editing engines, chosen in Settings. `stub` = passthrough (no edit), so the stage
 * is safe by default. `cloud` = a JSON video API (Shotstack). `remotion` = a self-hosted
 * Remotion render service.
 */
export const EDIT_PROVIDER = ['stub', 'cloud', 'remotion', 'captions_ai'] as const;
export type EditProvider = (typeof EDIT_PROVIDER)[number];

/** Which edits to apply, toggled in Settings. */
export const EDIT_FEATURE = ['captions', 'hook', 'music', 'broll'] as const;
export type EditFeature = (typeof EDIT_FEATURE)[number];
export const EDIT_FEATURE_META: Record<EditFeature, { label: string; description: string }> = {
  captions: { label: 'Auto-captions', description: 'Animated word-by-word subtitles.' },
  hook: { label: 'Hook overlay', description: 'Big title card from the script hook in the first seconds.' },
  music: { label: 'Background music', description: 'A music bed under the video.' },
  broll: { label: 'B-roll cutaways', description: 'Stock footage auto-matched to your script, cut over the talking head (needs a Pexels key).' },
};

/**
 * How a new HeyGen avatar is created in Content Studio. Three real HeyGen product paths that
 * differ in the media they take and the quality tier:
 *  • photo_avatar — a photo → a reusable Photo Avatar (multi-step create+train on HeyGen's side).
 *  • avatar_iv    — a single photo → Avatar IV, photorealistic, used per-render (talking photo).
 *  • avatar_v     — a ~15s video recording → Avatar V digital twin, highest realism.
 */
export const AVATAR_CREATE_METHOD = ['photo_avatar', 'avatar_iv', 'avatar_v'] as const;
export type AvatarCreateMethod = (typeof AVATAR_CREATE_METHOD)[number];

/** Which method takes a video (vs an image) as its source upload. */
export const AVATAR_METHOD_META: Record<AvatarCreateMethod, { label: string; media: 'image' | 'video'; hint: string }> = {
  avatar_iv: { label: 'Avatar IV (photo)', media: 'image', hint: 'One clear, front-facing photo. Photorealistic.' },
  avatar_v: { label: 'Avatar V — digital twin (video)', media: 'video', hint: 'A ~15-second front-facing recording of you talking naturally. Trains a digital twin that reproduces YOUR gestures, posture, and mannerisms — the most realistic option. HeyGen trains it (a few minutes).' },
  photo_avatar: { label: 'Photo Avatar (photo)', media: 'image', hint: 'One photo. Reusable avatar; HeyGen trains it (may take a few minutes).' },
};

/**
 * Edit-Analysis engine backends, chosen in Settings. `stub` returns a canned deterministic
 * bundle with no external calls (the whole pipeline runs with zero keys/GPU). `local` and
 * `cloud` both POST a video to the FastAPI analysis-service — `local` for a dev/self-hosted
 * URL, `cloud` for a managed deployment. The provider only changes WHERE measurement runs;
 * the deterministic scorecard + grounded narrative are computed the same way for all three.
 */
export const EDIT_ANALYSIS_PROVIDER = ['stub', 'local', 'cloud'] as const;
export type EditAnalysisProvider = (typeof EDIT_ANALYSIS_PROVIDER)[number];

/**
 * Lifecycle of one EditAnalysis row. queued → analyzing (measuring) → scored (bundle +
 * scorecard + narrative ready) or failed. Mirrors the CONTENT_STATUS worker-driven shape.
 */
export const ANALYSIS_STATUS = ['queued', 'analyzing', 'scored', 'failed'] as const;
export type AnalysisStatus = (typeof ANALYSIS_STATUS)[number];

/**
 * Scorecard gate — the PASS/REVISE/REJECT verdict from the weighted total (/100).
 * Mirrors the script-rubric philosophy: PASS ≥ 75, REVISE 50–74, REJECT < 50.
 */
export const ANALYSIS_GATE = ['PASS', 'REVISE', 'REJECT'] as const;
export type AnalysisGate = (typeof ANALYSIS_GATE)[number];

// ───────────────────────── Course Creation (topic/outline/landing → ordered lessons) ─────────────────────────
/** How a course was briefed: a topic, a pasted outline, or a landing-page URL. */
export const COURSE_SOURCE = ['topic', 'outline', 'landing'] as const;
export type CourseSource = (typeof COURSE_SOURCE)[number];

/**
 * Course lifecycle:
 *   draft         → brief parked, no outline generated yet (no spend)
 *   outlining     → the generator is writing modules + lessons (+ fetching the landing page)
 *   outline_ready → outline written, awaiting the human to edit/reorder/approve
 *   producing     → approved; one ContentJob per lesson is rendering through the pipeline
 *   assembled     → every lesson rendered (ready); the course is playable in-app
 *   published     → creator marked it live in-app (no social posting — courses stay in-app)
 *   failed        → outline generation errored
 */
export const COURSE_STATUS = [
  'draft', 'outlining', 'outline_ready', 'producing', 'assembled', 'published', 'failed',
] as const;
export type CourseStatus = (typeof COURSE_STATUS)[number];

/** Legal course status moves — mirrors CONTENT_TRANSITIONS / CAMPAIGN guard pattern. */
export const COURSE_TRANSITIONS: Record<CourseStatus, readonly CourseStatus[]> = {
  draft: ['outlining', 'failed'],
  outlining: ['outline_ready', 'failed'],
  outline_ready: ['outlining', 'producing', 'failed'], // regenerate outline, or approve → produce
  producing: ['assembled', 'failed'],
  assembled: ['producing', 'published'], // re-render a lesson, or publish in-app
  published: ['producing'], // re-open to re-render
  failed: ['outlining'], // retry
};

/**
 * A single lesson's state within a course. Every lesson ships (ordered/all-kept), unlike a
 * campaign's competitive candidates. Driven by the render worker as its ContentJob advances:
 *   outlined → scripted → rendering → ready | failed
 */
export const LESSON_STATUS = ['outlined', 'scripted', 'rendering', 'ready', 'failed'] as const;
export type LessonStatus = (typeof LESSON_STATUS)[number];

export const SUPPLY_TYPE = ['intra_state', 'inter_state'] as const;
export type SupplyType = (typeof SUPPLY_TYPE)[number];

export const INVOICE_STATUS = [
  'draft', 'issued', 'partially_paid', 'paid', 'overdue', 'cancelled',
] as const;
export type InvoiceStatus = (typeof INVOICE_STATUS)[number];

export const PAYMENT_METHOD = ['upi', 'bank_transfer', 'card', 'cash', 'gateway'] as const;
export type PaymentMethod = (typeof PAYMENT_METHOD)[number];

export const EXPENSE_STATUS = ['submitted', 'approved', 'rejected', 'reimbursed'] as const;
export type ExpenseStatus = (typeof EXPENSE_STATUS)[number];

export const CONTRACT_STATUS = ['draft', 'active', 'expiring', 'expired', 'terminated'] as const;
export type ContractStatus = (typeof CONTRACT_STATUS)[number];

export const TICKET_STATUS = [
  'open', 'in_progress', 'waiting_client', 'resolved', 'closed', 'escalated',
] as const;
export type TicketStatus = (typeof TICKET_STATUS)[number];

export const TICKET_EVENT_TYPE = [
  'comment', 'status_change', 'assignment', 'escalation', 'sla_breach',
] as const;
export type TicketEventType = (typeof TICKET_EVENT_TYPE)[number];

export const DOC_VISIBILITY = ['internal', 'client_shared', 'public'] as const;
export type DocVisibility = (typeof DOC_VISIBILITY)[number];

export const KB_STATUS = ['draft', 'published', 'archived'] as const;
export type KbStatus = (typeof KB_STATUS)[number];

export const KB_AUDIENCE = ['internal', 'client'] as const;
export type KbAudience = (typeof KB_AUDIENCE)[number];

export const NOTIFICATION_CHANNEL = ['in_app', 'email', 'whatsapp'] as const;
export type NotificationChannel = (typeof NOTIFICATION_CHANNEL)[number];

/** GST rate set — §3.5 global validation. */
export const GST_RATES = [0, 5, 12, 18, 28] as const;
export type GstRate = (typeof GST_RATES)[number];

/** GSTIN format regex — §2.3 clients.gstin CHECK. */
export const GSTIN_REGEX =
  /^[0-9]{2}[A-Z]{5}[0-9]{4}[A-Z]{1}[1-9A-Z]{1}Z[0-9A-Z]{1}$/;
