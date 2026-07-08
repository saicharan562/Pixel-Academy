import { z } from 'zod';
import {
  GSTIN_REGEX, GST_RATES, CLIENT_STATUS, PROJECT_STATUS, MILESTONE_STATUS, TASK_STATUS, PRIORITY,
  ATTENDANCE_SOURCE, ATTENDANCE_STATUS, LEAVE_STATUS, TIMESHEET_STATUS, DEAL_STAGE,
  INVOICE_STATUS, PAYMENT_METHOD, EXPENSE_STATUS, CONTRACT_STATUS, TICKET_STATUS,
  TICKET_EVENT_TYPE, KB_STATUS, KB_AUDIENCE, RECURRENCE_FREQ,
  CONTENT_STATUS, CONTENT_PLATFORM, CONTENT_AGENT, CAMPAIGN_STATUS, CAMPAIGN_DEFAULT_SCRIPT_COUNT,
  PUBLISH_PROVIDER, EDIT_PROVIDER, EDIT_FEATURE, EDIT_ANALYSIS_PROVIDER, ANALYSIS_STATUS, ANALYSIS_GATE,
  AVATAR_CREATE_METHOD, COURSE_STATUS,
  type ContentAgent, type EditFeature, type EditProvider, type EditAnalysisProvider,
} from './enums.js';

/**
 * Shared Zod schemas — the single source of truth for request validation (§0.4).
 * Backend validates with these; frontend reuses them for form validation + types.
 */

// ---- Auth ----
export const LoginSchema = z.object({
  email: z.string().email(),
  password: z.string().min(1),
});
export type LoginInput = z.infer<typeof LoginSchema>;

export const RefreshSchema = z.object({
  refreshToken: z.string().min(1),
});
export type RefreshInput = z.infer<typeof RefreshSchema>;

export const ForgotPasswordSchema = z.object({
  email: z.string().email(),
});

export const ResetPasswordSchema = z.object({
  token: z.string().min(1),
  newPassword: z.string().min(10, 'Password must be at least 10 characters'),
});

// ---- Users ----
export const CreateUserSchema = z.object({
  email: z.string().email(),
  fullName: z.string().min(1),
  roleId: z.string().uuid(),
  clientId: z.string().uuid().optional(),
  phone: z.string().optional(),
});
export type CreateUserInput = z.infer<typeof CreateUserSchema>;

export const UpdateUserSchema = z
  .object({
    fullName: z.string().min(1).optional(),
    phone: z.string().optional(),
    roleId: z.string().uuid().optional(),
    status: z.enum(['active', 'suspended', 'invited']).optional(),
  })
  .strict();
export type UpdateUserInput = z.infer<typeof UpdateUserSchema>;

// ---- Roles ----
export const SetRolePermissionsSchema = z.object({
  permissionIds: z.array(z.string().uuid()),
});

// ---- Common ----
export const PaginationSchema = z.object({
  cursor: z.string().optional(),
  limit: z.coerce.number().int().min(1).max(100).default(25),
});
export type PaginationInput = z.infer<typeof PaginationSchema>;

// ---- GST helpers (reused by invoice schemas in later phases) ----
export const GstinSchema = z
  .string()
  .regex(GSTIN_REGEX, 'Invalid GSTIN format');

export const GstRateSchema = z
  .number()
  .refine((r) => (GST_RATES as readonly number[]).includes(r), {
    message: `GST rate must be one of ${GST_RATES.join(', ')}`,
  });

export const StateCodeSchema = z
  .string()
  .regex(/^[0-9]{2}$/, 'State code must be a 2-digit GST state code');

// ---- Clients ----
export const BillingAddressSchema = z.object({
  line1: z.string().min(1),
  line2: z.string().optional(),
  city: z.string().min(1),
  state: z.string().min(1),
  pincode: z.string().regex(/^[0-9]{6}$/, 'PIN code must be 6 digits'),
});
export type BillingAddress = z.infer<typeof BillingAddressSchema>;

export const CreateClientSchema = z.object({
  legalName: z.string().min(1),
  displayName: z.string().min(1),
  gstin: GstinSchema.optional(),
  stateCode: StateCodeSchema,
  billingAddress: BillingAddressSchema,
  email: z.string().email().optional(),
  phone: z.string().optional(),
  ownerUserId: z.string().uuid().optional(),
  status: z.enum(CLIENT_STATUS).default('prospect'),
});
export type CreateClientInput = z.infer<typeof CreateClientSchema>;

export const UpdateClientSchema = CreateClientSchema.partial().strict();
export type UpdateClientInput = z.infer<typeof UpdateClientSchema>;

export const ClientListQuerySchema = PaginationSchema.extend({
  status: z.enum(CLIENT_STATUS).optional(),
  search: z.string().trim().min(1).optional(),
});
export type ClientListQuery = z.infer<typeof ClientListQuerySchema>;

// ---- Client contacts ----
export const CreateContactSchema = z.object({
  name: z.string().min(1),
  email: z.string().email().optional(),
  phone: z.string().optional(),
  isPrimary: z.boolean().default(false),
});
export type CreateContactInput = z.infer<typeof CreateContactSchema>;

export const UpdateContactSchema = CreateContactSchema.partial().strict();
export type UpdateContactInput = z.infer<typeof UpdateContactSchema>;

// ---- Money (shared by projects, invoices, expenses, deals) ----
/** Non-negative rupee amount with at most 2 decimal places. Stored as NUMERIC(14,2). */
export const MoneySchema = z
  .number()
  .nonnegative()
  .refine((n) => Number.isFinite(n) && Math.round(n * 100) === n * 100, {
    message: 'Amount may have at most 2 decimal places',
  });

const IsoDateSchema = z.string().regex(/^\d{4}-\d{2}-\d{2}$/, 'Expected YYYY-MM-DD');

// ---- Projects ----
export const CreateProjectSchema = z.object({
  clientId: z.string().uuid(),
  name: z.string().min(1),
  code: z.string().min(1).optional(),
  status: z.enum(PROJECT_STATUS).default('planned'),
  startDate: IsoDateSchema.optional(),
  endDate: IsoDateSchema.optional(),
  budgetInr: MoneySchema.optional(),
  managerId: z.string().uuid(),
});
export type CreateProjectInput = z.infer<typeof CreateProjectSchema>;

export const UpdateProjectSchema = CreateProjectSchema.partial().omit({ clientId: true }).strict();
export type UpdateProjectInput = z.infer<typeof UpdateProjectSchema>;

export const ProjectListQuerySchema = PaginationSchema.extend({
  status: z.enum(PROJECT_STATUS).optional(),
  clientId: z.string().uuid().optional(),
  search: z.string().trim().min(1).optional(),
});
export type ProjectListQuery = z.infer<typeof ProjectListQuerySchema>;

export const SetProjectMembersSchema = z.object({
  userIds: z.array(z.string().uuid()),
});

// ---- Milestones ----
export const CreateMilestoneSchema = z.object({
  name: z.string().min(1),
  dueDate: IsoDateSchema.optional(),
  status: z.enum(MILESTONE_STATUS).default('open'),
  orderIndex: z.number().int().min(0).default(0),
});
export type CreateMilestoneInput = z.infer<typeof CreateMilestoneSchema>;

export const UpdateMilestoneSchema = CreateMilestoneSchema.partial().strict();
export type UpdateMilestoneInput = z.infer<typeof UpdateMilestoneSchema>;

// ---- Tasks ----
export const CreateTaskSchema = z.object({
  projectId: z.string().uuid(),
  milestoneId: z.string().uuid().optional(),
  parentTaskId: z.string().uuid().optional(),
  title: z.string().min(1),
  description: z.string().optional(),
  assigneeId: z.string().uuid().optional(),
  status: z.enum(TASK_STATUS).default('todo'),
  priority: z.enum(PRIORITY).default('medium'),
  dueDate: IsoDateSchema.optional(),
  estimateMinutes: z.number().int().min(0).optional(),
});
export type CreateTaskInput = z.infer<typeof CreateTaskSchema>;

export const UpdateTaskSchema = z
  .object({
    title: z.string().min(1).optional(),
    description: z.string().nullable().optional(),
    milestoneId: z.string().uuid().nullable().optional(),
    assigneeId: z.string().uuid().nullable().optional(),
    status: z.enum(TASK_STATUS).optional(),
    priority: z.enum(PRIORITY).optional(),
    dueDate: IsoDateSchema.nullable().optional(),
    estimateMinutes: z.number().int().min(0).nullable().optional(),
  })
  .strict();
export type UpdateTaskInput = z.infer<typeof UpdateTaskSchema>;

export const TaskListQuerySchema = PaginationSchema.extend({
  projectId: z.string().uuid().optional(),
  assigneeId: z.string().uuid().optional(),
  status: z.enum(TASK_STATUS).optional(),
  search: z.string().trim().min(1).optional(),
});
export type TaskListQuery = z.infer<typeof TaskListQuerySchema>;

export const TaskDependencySchema = z.object({
  dependsOnTaskId: z.string().uuid(),
});

/**
 * Allowed task status transitions (§ task status guard). Empty target list = terminal-ish.
 * Moving INTO `done` additionally requires all dependencies to be `done` (checked server-side).
 */
export const TASK_TRANSITIONS: Record<string, readonly string[]> = {
  todo: ['in_progress', 'blocked'],
  in_progress: ['blocked', 'review', 'done', 'todo'],
  blocked: ['todo', 'in_progress'],
  review: ['in_progress', 'done'],
  done: ['in_progress'],
};

// ---- Shared primitives for the Phase 1–3 modules ----
/** Strictly positive rupee amount (≤2dp). Used for line prices and payments. */
export const PositiveMoneySchema = MoneySchema.refine((n) => n > 0, {
  message: 'Amount must be greater than 0',
});
/** ISO-8601 datetime string (with offset/Z), e.g. payment timestamp, check-in. */
export const IsoDateTimeSchema = z.string().datetime({ offset: true });

// ---- Recurrence (embedded by recurring tasks/invoices) ----
export const RecurrenceRuleSchema = z
  .object({
    freq: z.enum(RECURRENCE_FREQ),
    interval: z.number().int().min(1).max(365).default(1),
    byWeekday: z.array(z.number().int().min(0).max(6)).default([]),
    dayOfMonth: z.number().int().min(1).max(31).nullable().optional(),
    endsOn: IsoDateSchema.nullable().optional(),
  })
  .refine((r) => (r.freq === 'weekly' ? r.byWeekday.length > 0 : true), {
    message: 'Weekly recurrence requires at least one weekday',
    path: ['byWeekday'],
  })
  .refine((r) => (r.freq === 'monthly' ? r.dayOfMonth != null : true), {
    message: 'Monthly recurrence requires dayOfMonth',
    path: ['dayOfMonth'],
  });
export type RecurrenceRuleInput = z.infer<typeof RecurrenceRuleSchema>;

// ───────────────────────── Attendance ─────────────────────────
export const AttendanceCheckInSchema = z.object({
  source: z.enum(ATTENDANCE_SOURCE).default('web'),
});
export const AttendanceCheckOutSchema = z.object({}).strict();

/** Manual upsert (Manager/Admin): set/override a day's attendance for a user. */
export const UpsertAttendanceSchema = z.object({
  userId: z.string().uuid(),
  workDate: IsoDateSchema,
  checkInAt: IsoDateTimeSchema.nullable().optional(),
  checkOutAt: IsoDateTimeSchema.nullable().optional(),
  status: z.enum(ATTENDANCE_STATUS).nullable().optional(),
  source: z.enum(ATTENDANCE_SOURCE).default('manual'),
});
export type UpsertAttendanceInput = z.infer<typeof UpsertAttendanceSchema>;

export const AttendanceListQuerySchema = PaginationSchema.extend({
  userId: z.string().uuid().optional(),
  status: z.enum(ATTENDANCE_STATUS).optional(),
  from: IsoDateSchema.optional(),
  to: IsoDateSchema.optional(),
});
export type AttendanceListQuery = z.infer<typeof AttendanceListQuerySchema>;

// ───────────────────────── Leave ─────────────────────────
export const CreateLeaveTypeSchema = z.object({
  name: z.string().min(1),
  annualQuota: z.number().min(0).max(366).multipleOf(0.5),
  isPaid: z.boolean(),
});
export type CreateLeaveTypeInput = z.infer<typeof CreateLeaveTypeSchema>;
export const UpdateLeaveTypeSchema = CreateLeaveTypeSchema.partial().strict();
export type UpdateLeaveTypeInput = z.infer<typeof UpdateLeaveTypeSchema>;

export const CreateLeaveRequestSchema = z
  .object({
    leaveTypeId: z.string().uuid(),
    startDate: IsoDateSchema,
    endDate: IsoDateSchema,
    reason: z.string().trim().min(1).max(500).optional(),
  })
  .refine((r) => r.endDate >= r.startDate, {
    message: 'endDate must be on or after startDate',
    path: ['endDate'],
  });
export type CreateLeaveRequestInput = z.infer<typeof CreateLeaveRequestSchema>;

/** Approver decision. Cancellation is a separate self-action (no body). */
export const DecideLeaveRequestSchema = z.object({
  decision: z.enum(['approved', 'rejected']),
  note: z.string().trim().max(500).optional(),
});
export type DecideLeaveRequestInput = z.infer<typeof DecideLeaveRequestSchema>;

export const LeaveListQuerySchema = PaginationSchema.extend({
  userId: z.string().uuid().optional(),
  status: z.enum(LEAVE_STATUS).optional(),
  from: IsoDateSchema.optional(),
  to: IsoDateSchema.optional(),
});
export type LeaveListQuery = z.infer<typeof LeaveListQuerySchema>;

// ───────────────────────── Timesheets ─────────────────────────
export const CreateTimesheetSchema = z
  .object({
    taskId: z.string().uuid().optional(),
    projectId: z.string().uuid().optional(),
    workDate: IsoDateSchema,
    minutes: z.number().int().min(1).max(24 * 60),
    note: z.string().trim().max(500).optional(),
  })
  .refine((t) => t.taskId || t.projectId, {
    message: 'A timesheet entry must reference a task or a project',
    path: ['projectId'],
  });
export type CreateTimesheetInput = z.infer<typeof CreateTimesheetSchema>;

export const UpdateTimesheetSchema = z
  .object({
    taskId: z.string().uuid().nullable().optional(),
    projectId: z.string().uuid().nullable().optional(),
    workDate: IsoDateSchema.optional(),
    minutes: z.number().int().min(1).max(24 * 60).optional(),
    note: z.string().trim().max(500).nullable().optional(),
  })
  .strict();
export type UpdateTimesheetInput = z.infer<typeof UpdateTimesheetSchema>;

/** Approver decision on a submitted timesheet. */
export const DecideTimesheetSchema = z.object({
  decision: z.enum(['approved', 'rejected']),
});
export type DecideTimesheetInput = z.infer<typeof DecideTimesheetSchema>;

export const TimesheetListQuerySchema = PaginationSchema.extend({
  userId: z.string().uuid().optional(),
  projectId: z.string().uuid().optional(),
  status: z.enum(TIMESHEET_STATUS).optional(),
  from: IsoDateSchema.optional(),
  to: IsoDateSchema.optional(),
});
export type TimesheetListQuery = z.infer<typeof TimesheetListQuerySchema>;

/** Timesheet status transitions (mirrors the task-guard pattern). */
export const TIMESHEET_TRANSITIONS: Record<string, readonly string[]> = {
  draft: ['submitted'],
  submitted: ['approved', 'rejected', 'draft'],
  approved: [],
  rejected: ['draft'],
};

// ───────────────────────── CRM / Deals ─────────────────────────
export const CreateDealSchema = z.object({
  clientId: z.string().uuid().optional(),
  title: z.string().min(1),
  stage: z.enum(DEAL_STAGE).default('lead'),
  valueInr: MoneySchema.optional(),
  probability: z.number().int().min(0).max(100).optional(),
  ownerUserId: z.string().uuid(),
  expectedClose: IsoDateSchema.optional(),
  lostReason: z.string().trim().max(500).optional(),
});
export type CreateDealInput = z.infer<typeof CreateDealSchema>;
export const UpdateDealSchema = CreateDealSchema.partial().strict();
export type UpdateDealInput = z.infer<typeof UpdateDealSchema>;
export const DealListQuerySchema = PaginationSchema.extend({
  stage: z.enum(DEAL_STAGE).optional(),
  ownerUserId: z.string().uuid().optional(),
  clientId: z.string().uuid().optional(),
  search: z.string().trim().min(1).optional(),
});
export type DealListQuery = z.infer<typeof DealListQuerySchema>;

// ───────────────────────── Content agent (AI avatar videos) ─────────────────────────
/**
 * Create a content job. The caller supplies a topic/brief; the pipeline (Gemini → HeyGen)
 * fills in the script and video. `script` is optional — if provided, the script step is
 * skipped and the given text is used verbatim (lets a human write/paste their own).
 */
export const CreateContentJobSchema = z.object({
  topic: z.string().trim().min(3).max(500),
  agent: z.enum(CONTENT_AGENT).default('social_reel'),
  script: z.string().trim().max(5000).optional(),
  platforms: z.array(z.enum(CONTENT_PLATFORM)).min(1).default(['instagram']),
  /** Optional per-job overrides; fall back to env defaults when omitted. */
  avatarId: z.string().trim().min(1).optional(),
  voiceId: z.string().trim().min(1).optional(),
  /** Free-form guidance for the script writer (tone, CTA, audience). */
  brief: z.string().trim().max(2000).optional(),
});
export type CreateContentJobInput = z.infer<typeof CreateContentJobSchema>;

export const ContentJobListQuerySchema = PaginationSchema.extend({
  status: z.enum(CONTENT_STATUS).optional(),
  search: z.string().trim().min(1).optional(),
});
export type ContentJobListQuery = z.infer<typeof ContentJobListQuerySchema>;

/** Approve/reject a job that is in `review`. */
export const ContentReviewSchema = z.object({
  note: z.string().trim().max(1000).optional(),
});
export type ContentReviewInput = z.infer<typeof ContentReviewSchema>;

// ───────────────────────── Content campaigns ─────────────────────────
/**
 * Create a campaign. Brief it EITHER with a topic (+ optional CTA) OR a landing-page URL —
 * at least one is required. The agent writes `scriptCount` variations to choose from.
 */
export const CreateCampaignSchema = z
  .object({
    agent: z.enum(CONTENT_AGENT).default('social_reel'),
    topic: z.string().trim().max(500).optional(),
    cta: z.string().trim().max(300).optional(),
    landingUrl: z.string().trim().url().max(2000).optional(),
    // Structured brief questions (folded into the script-writer guidance).
    audience: z.string().trim().max(300).optional(),
    tone: z.string().trim().max(200).optional(),
    goal: z.string().trim().max(300).optional(),
    keyPoints: z.string().trim().max(1500).optional(),
    brief: z.string().trim().max(2000).optional(),
    platforms: z.array(z.enum(CONTENT_PLATFORM)).min(1).default(['instagram']),
    scriptCount: z.number().int().min(1).max(20).default(CAMPAIGN_DEFAULT_SCRIPT_COUNT),
    // Avatar-first (Jogg pattern): pick the HeyGen avatar/voice in the brief; every video this
    // campaign renders uses it. Blank → the account default configured in Settings.
    avatarId: z.string().trim().min(1).max(200).optional(),
    voiceId: z.string().trim().min(1).max(200).optional(),
    // Organization: file into a folder, and optionally save as a draft (no scripts generated
    // yet, no spend) so a brief can be parked and generated later.
    folderId: z.string().uuid().optional(),
    draft: z.boolean().optional(),
    // Brand Kit: apply a saved brand (logo/colors/voice + default CTA/tone/audience) to this campaign.
    brandId: z.string().uuid().optional(),
  })
  .strict()
  .refine((v) => Boolean(v.topic?.length) || Boolean(v.landingUrl?.length), {
    message: 'Provide a topic or a landing-page URL',
    path: ['topic'],
  });
export type CreateCampaignInput = z.infer<typeof CreateCampaignSchema>;

export const CampaignListQuerySchema = PaginationSchema.extend({
  status: z.enum(CAMPAIGN_STATUS).optional(),
  folderId: z.string().uuid().optional(),
  search: z.string().trim().min(1).optional(),
});
export type CampaignListQuery = z.infer<typeof CampaignListQuerySchema>;

// ---- Content folders ----
export const CreateFolderSchema = z.object({ name: z.string().trim().min(1).max(100) });
export type CreateFolderInput = z.infer<typeof CreateFolderSchema>;
/** Move a campaign into a folder (null = remove from any folder). */
export const MoveCampaignSchema = z.object({ folderId: z.string().uuid().nullable() });
export type MoveCampaignInput = z.infer<typeof MoveCampaignSchema>;

/** Approve one script candidate (spawns a video) or reject it. */
export const ScriptDecisionSchema = z.object({
  note: z.string().trim().max(1000).optional(),
});
export type ScriptDecisionInput = z.infer<typeof ScriptDecisionSchema>;

/**
 * Approve a script → render. Optionally pin the HeyGen avatar/voice for THIS video; blank means
 * fall back to the account default configured in Settings.
 */
export const ApproveScriptSchema = z
  .object({
    avatarId: z.string().trim().min(1).max(200).optional(),
    voiceId: z.string().trim().min(1).max(200).optional(),
  })
  .strict();
export type ApproveScriptInput = z.infer<typeof ApproveScriptSchema>;

/**
 * Schedule an approved video to post. One call can target several platforms at the same time;
 * the server creates one ScheduledPost per platform. `scheduledAt` is an ISO datetime; if in
 * the past the post fires immediately.
 */
export const ScheduleContentSchema = z.object({
  platforms: z.array(z.enum(CONTENT_PLATFORM)).min(1),
  scheduledAt: z.string().datetime(),
});
export type ScheduleContentInput = z.infer<typeof ScheduleContentSchema>;

/** Edit a proposed script candidate before approving it. */
export const EditScriptSchema = z
  .object({
    script: z.string().trim().min(1).max(5000).optional(),
    caption: z.string().trim().max(1000).optional(),
  })
  .strict()
  .refine((v) => v.script !== undefined || v.caption !== undefined, { message: 'Nothing to update' });
export type EditScriptInput = z.infer<typeof EditScriptSchema>;

// ───────────────────────── Course Creation ─────────────────────────
/**
 * Create a course. Brief it with a topic, a pasted outline, OR a landing-page URL — at least one
 * is required. The generator turns it into ordered modules → lessons (§ Course Creation). Mirrors
 * CreateCampaignSchema (avatar-first, brand kit, folder, draft), minus platforms — courses render
 * every lesson into an in-app player and never auto-post to social.
 */
export const CreateCourseSchema = z
  .object({
    agent: z.enum(CONTENT_AGENT).default('social_reel'),
    topic: z.string().trim().max(500).optional(),
    landingUrl: z.string().trim().url().max(2000).optional(),
    // A pasted course outline the generator structures into modules/lessons.
    outline: z.string().trim().max(10000).optional(),
    // Structured brief questions (folded into the generator guidance, same as campaigns).
    audience: z.string().trim().max(300).optional(),
    tone: z.string().trim().max(200).optional(),
    goal: z.string().trim().max(300).optional(),
    keyPoints: z.string().trim().max(1500).optional(),
    brief: z.string().trim().max(2000).optional(),
    // Avatar-first: pin the HeyGen avatar/voice for every lesson. Blank → account default.
    avatarId: z.string().trim().min(1).max(200).optional(),
    voiceId: z.string().trim().min(1).max(200).optional(),
    // Organization + brand, same as campaigns. `draft` parks the brief (no outline, no spend).
    folderId: z.string().uuid().optional(),
    brandId: z.string().uuid().optional(),
    draft: z.boolean().optional(),
  })
  .strict()
  .refine((v) => Boolean(v.topic?.length) || Boolean(v.landingUrl?.length) || Boolean(v.outline?.length), {
    message: 'Provide a topic, an outline, or a landing-page URL',
    path: ['topic'],
  });
export type CreateCourseInput = z.infer<typeof CreateCourseSchema>;

export const CourseListQuerySchema = PaginationSchema.extend({
  status: z.enum(COURSE_STATUS).optional(),
  folderId: z.string().uuid().optional(),
  search: z.string().trim().min(1).optional(),
});
export type CourseListQuery = z.infer<typeof CourseListQuerySchema>;

/**
 * Edit/reorder the generated outline before approval. The full desired outline is sent back as an
 * ordered array of modules, each with an ordered array of lessons — array order IS the new `idx`,
 * so reordering is just reordering the arrays. An item with an `id` updates the existing row; one
 * without is treated as new. Applied by the course service (PR #3) while status is outline_ready.
 */
export const EditOutlineSchema = z
  .object({
    modules: z
      .array(
        z.object({
          id: z.string().uuid().optional(),
          title: z.string().trim().min(1).max(200),
          summary: z.string().trim().max(1000).optional(),
          lessons: z
            .array(
              z.object({
                id: z.string().uuid().optional(),
                title: z.string().trim().min(1).max(200),
                objective: z.string().trim().max(1000).optional(),
              }),
            )
            .min(1, 'Each module needs at least one lesson'),
        }),
      )
      .min(1, 'A course needs at least one module'),
  })
  .strict();
export type EditOutlineInput = z.infer<typeof EditOutlineSchema>;

// ───────────────────────── App settings (content-agent config) ─────────────────────────
/**
 * Update the content-agent runtime config from the UI. Only provided fields change.
 * For the two secret fields (API keys), send a new value to set it, or an empty string
 * to clear it; omit the field to leave it untouched. Secrets are stored encrypted and
 * never read back — the GET view returns only a "configured" flag + last-4.
 */
export const ContentSettingsSchema = z
  .object({
    llmProvider: z.enum(['gemini', 'stub']).optional(),
    geminiApiKey: z.string().max(400).optional(),
    geminiModel: z.string().trim().max(100).optional(),
    heygenApiKey: z.string().max(400).optional(),
    heygenAvatarId: z.string().trim().max(200).optional(),
    heygenAvatarKind: z.enum(['avatar', 'talking_photo']).optional(),
    heygenVoiceId: z.string().trim().max(200).optional(),
    // Per-agent system-prompt overrides (empty string resets to the built-in default).
    agentPrompts: z.record(z.enum(CONTENT_AGENT), z.string().trim().max(4000)).optional(),
    // Publishing
    publishProvider: z.enum(PUBLISH_PROVIDER).optional(),
    ayrshareApiKey: z.string().max(400).optional(),
    metaAccessToken: z.string().max(1000).optional(),
    metaIgUserId: z.string().trim().max(100).optional(),
    youtubeAccessToken: z.string().max(2000).optional(),
    // Video editing
    editProvider: z.enum(EDIT_PROVIDER).optional(),
    editFeatures: z.array(z.enum(EDIT_FEATURE)).optional(),
    shotstackApiKey: z.string().max(400).optional(),
    remotionRenderUrl: z.string().trim().max(500).optional(),
    editMusicUrl: z.string().trim().max(500).optional(),
    pexelsApiKey: z.string().max(400).optional(),
    // Captions.ai (Mirage) — edit engine (captions) + talking-photo generator
    captionsApiKey: z.string().max(400).optional(),
    captionsTemplateId: z.string().trim().max(100).optional(),
    // Edit-Analysis engine
    analysisProvider: z.enum(EDIT_ANALYSIS_PROVIDER).optional(),
    analysisServiceUrl: z.string().trim().max(500).optional(),
    analysisModel: z.string().trim().max(100).optional(),
    anthropicApiKey: z.string().max(400).optional(),
    // Spend controls (0 = unlimited)
    dailySpendCap: z.number().int().min(0).max(1_000_000).optional(),
    globalSpendCap: z.number().int().min(0).max(1_000_000).optional(),
    spendKillSwitch: z.boolean().optional(),
  })
  .strict();
export type ContentSettingsInput = z.infer<typeof ContentSettingsSchema>;

// ---- Create avatar (HeyGen: Photo Avatar, Avatar IV, Avatar V) ----
/**
 * Mint a presigned upload URL for the avatar source (bytes go client → bucket directly).
 * Images for Photo Avatar / Avatar IV; a short video for Avatar V.
 */
export const AvatarUploadUrlSchema = z.object({
  contentType: z
    .string()
    .regex(/^(image\/(jpeg|png|webp)|video\/(mp4|quicktime|webm))$/, 'Upload a JPEG/PNG/WebP image, or an MP4/MOV/WebM video'),
});
export type AvatarUploadUrlInput = z.infer<typeof AvatarUploadUrlSchema>;

/** Create a HeyGen avatar from an already-uploaded image/video, by method. */
export const CreateAvatarSchema = z.object({
  method: z.enum(AVATAR_CREATE_METHOD),
  storageKey: z.string().min(1),
  name: z.string().trim().min(1).max(100),
});
export type CreateAvatarInput = z.infer<typeof CreateAvatarSchema>;

/** Presigned-upload request for a voice-clone sample (a short audio clip of the speaker). */
export const VoiceUploadUrlSchema = z.object({
  contentType: z
    .string()
    .regex(/^audio\/(mpeg|mp3|wav|x-wav|webm|mp4|m4a|x-m4a)$/, 'Upload an MP3, WAV, M4A, or WebM audio clip'),
});
export type VoiceUploadUrlInput = z.infer<typeof VoiceUploadUrlSchema>;

/** Clone a HeyGen voice from an already-uploaded audio sample. */
export const CreateVoiceSchema = z.object({
  storageKey: z.string().min(1),
  name: z.string().trim().min(1).max(100),
});
export type CreateVoiceInput = z.infer<typeof CreateVoiceSchema>;

// ---- Brand Kit ----
const HEX_COLOR = /^#(?:[0-9a-fA-F]{3}|[0-9a-fA-F]{6})$/;
const brandKitFields = {
  name: z.string().trim().min(1).max(100),
  primaryColor: z.string().trim().regex(HEX_COLOR, 'Use a hex colour like #2563EB').optional().or(z.literal('')),
  accentColor: z.string().trim().regex(HEX_COLOR, 'Use a hex colour like #2563EB').optional().or(z.literal('')),
  logoStorageKey: z.string().trim().max(300).optional().or(z.literal('')),
  defaultCta: z.string().trim().max(300).optional().or(z.literal('')),
  defaultTone: z.string().trim().max(300).optional().or(z.literal('')),
  defaultAudience: z.string().trim().max(300).optional().or(z.literal('')),
  voiceDescription: z.string().trim().max(1500).optional().or(z.literal('')),
};
export const CreateBrandKitSchema = z.object(brandKitFields).strict();
export type CreateBrandKitInput = z.infer<typeof CreateBrandKitSchema>;
/** Partial update — every field optional. */
export const UpdateBrandKitSchema = z.object({
  name: brandKitFields.name.optional(),
  primaryColor: brandKitFields.primaryColor,
  accentColor: brandKitFields.accentColor,
  logoStorageKey: brandKitFields.logoStorageKey,
  defaultCta: brandKitFields.defaultCta,
  defaultTone: brandKitFields.defaultTone,
  defaultAudience: brandKitFields.defaultAudience,
  voiceDescription: brandKitFields.voiceDescription,
}).strict();
export type UpdateBrandKitInput = z.infer<typeof UpdateBrandKitSchema>;

/** Presigned upload for a brand logo (image). */
export const LogoUploadUrlSchema = z.object({
  contentType: z.string().regex(/^image\/(jpeg|png|webp|svg\+xml)$/, 'Logo must be a PNG, JPEG, WebP, or SVG'),
});
export type LogoUploadUrlInput = z.infer<typeof LogoUploadUrlSchema>;

// ---- Media library ----
export const MEDIA_KIND = ['image', 'video', 'audio'] as const;
export type MediaKind = (typeof MEDIA_KIND)[number];

/** Presigned upload for a media asset (image / video / audio). */
export const MediaUploadUrlSchema = z.object({
  contentType: z
    .string()
    .regex(
      /^(image\/(jpeg|png|webp|gif)|video\/(mp4|quicktime|webm)|audio\/(mpeg|mp3|wav|x-wav|webm|mp4|m4a|x-m4a))$/,
      'Unsupported media type',
    ),
});
export type MediaUploadUrlInput = z.infer<typeof MediaUploadUrlSchema>;

/** Register an uploaded media asset in the library. */
export const CreateMediaSchema = z.object({
  storageKey: z.string().min(1),
  name: z.string().trim().min(1).max(150),
  kind: z.enum(MEDIA_KIND),
  mimeType: z.string().trim().min(1).max(120),
  sizeBytes: z.number().int().min(0).max(1024 * 1024 * 1024), // 1 GB ceiling
});
export type CreateMediaInput = z.infer<typeof CreateMediaSchema>;

export const MediaListQuerySchema = PaginationSchema.extend({
  kind: z.enum(MEDIA_KIND).optional(),
});
export type MediaListQuery = z.infer<typeof MediaListQuerySchema>;

/**
 * Generate a talking-photo video via Captions.ai (Mirage): a portrait image + an audio clip,
 * both existing media-library assets → a new video asset. Mirage needs image+audio (no TTS).
 */
export const CreateTalkingPhotoSchema = z.object({
  imageMediaId: z.string().uuid(),
  audioMediaId: z.string().uuid(),
  name: z.string().trim().min(1).max(150),
});
export type CreateTalkingPhotoInput = z.infer<typeof CreateTalkingPhotoSchema>;

// ---- Video translation ----
/** Supported target languages for HeyGen video translation (a curated, common subset). */
export const TRANSLATE_LANGUAGE = [
  'Spanish', 'Hindi', 'French', 'German', 'Portuguese', 'Arabic', 'Japanese',
  'Korean', 'Mandarin', 'Italian', 'Russian', 'Indonesian', 'Tamil', 'Telugu',
] as const;
export type TranslateLanguage = (typeof TRANSLATE_LANGUAGE)[number];

/** Translate an approved/rendered content video into another language (dubbed). */
export const TranslateVideoSchema = z.object({
  language: z.enum(TRANSLATE_LANGUAGE),
});
export type TranslateVideoInput = z.infer<typeof TranslateVideoSchema>;

/** One agent's effective prompt for the Settings editor. */
export interface AgentPromptView {
  agent: ContentAgent;
  prompt: string;
  isDefault: boolean;
}

/** Where an effective value comes from — DB setting wins over env, else unset. */
export type SettingSource = 'db' | 'env' | 'none';

/** Masked status of one secret setting (never carries the actual value). */
export interface SecretSettingView {
  configured: boolean;
  last4: string | null;
  source: SettingSource;
}

/** GET /settings/content response — safe to send to the browser. */
export interface ContentSettingsView {
  llmProvider: 'gemini' | 'stub';
  geminiModel: string;
  heygenAvatarId: string;
  heygenAvatarKind: 'avatar' | 'talking_photo';
  heygenVoiceId: string;
  geminiApiKey: SecretSettingView;
  heygenApiKey: SecretSettingView;
  /** True once a HeyGen key + avatar id are both present (real renders will run). */
  renderReady: boolean;
  // Publishing
  publishProvider: 'stub' | 'ayrshare' | 'meta_youtube';
  metaIgUserId: string;
  ayrshareApiKey: SecretSettingView;
  metaAccessToken: SecretSettingView;
  youtubeAccessToken: SecretSettingView;
  /** True once the selected publish provider has the credentials it needs. */
  publishReady: boolean;
  /** Effective per-agent prompts (override or default) for the prompt editor. */
  agentPrompts: AgentPromptView[];
  // Video editing
  editProvider: EditProvider;
  editFeatures: EditFeature[];
  remotionRenderUrl: string;
  editMusicUrl: string;
  shotstackApiKey: SecretSettingView;
  pexelsApiKey: SecretSettingView;
  captionsApiKey: SecretSettingView;
  captionsTemplateId: string;
  /** True once the selected editor has the credentials it needs (or stub). */
  editReady: boolean;
  // Edit-Analysis engine
  analysisProvider: EditAnalysisProvider;
  analysisServiceUrl: string;
  analysisModel: string;
  anthropicApiKey: SecretSettingView;
  /** True once the selected analysis provider has what it needs (stub always ready). */
  analysisReady: boolean;
  // Spend controls (0 = unlimited)
  dailySpendCap: number;
  globalSpendCap: number;
  spendKillSwitch: boolean;
}

// ---- Edit-Analysis engine (analysis-bundle.v1) ----

/**
 * analysis-bundle.v1 — the deterministic measurement bundle produced by the Python
 * analysis-service. THE ONLY input to narrative synthesis. Every numeric value in any
 * downstream output must originate from a computed field here (enforced in the synthesis
 * prompt AND a grounding test). Phase-2 fields (shots, sfx, onscreen_text, loudness,
 * motion, safe_zone) are typed as nullable seams — measured:false until Phase 2 fills them.
 *
 * `.passthrough()` on the outer object tolerates additive fields from a newer service
 * without failing validation, so a forward-compatible service never breaks the worker.
 */
export const AnalysisCutSchema = z.object({
  t: z.number(),
  type: z.literal('hard'), // Phase 1: hard cuts only; PySceneDetect ContentDetector
});

export const AnalysisWordSchema = z.object({
  w: z.string(),
  t0: z.number(),
  t1: z.number(),
});

export const AnalysisTechnicalSchema = z.object({
  fps: z.number().nullable(),
  resolution: z.string().nullable(),
  aspect: z.string().nullable(),
  black_frames: z.array(z.number()).nullable(),
  audio_clip_pct: z.number().nullable(),
});

export const AnalysisHookSchema = z.object({
  cuts_0_3s: z.number().nullable(),
  motion_0_3s: z.number().nullable(), // Phase 2
  first_word_s: z.number().nullable(),
  caption_at_0s: z.boolean().nullable(), // Phase 2
});

export const AnalysisPacingSchema = z.object({
  avg_shot_s: z.number().nullable(),
  shot_len_cv: z.number().nullable(),
  cuts_per_min: z.number().nullable(),
});

export const AnalysisDerivedSchema = z.object({
  cut_on_beat_pct: z.number().nullable(),
  mean_beat_offset_ms: z.number().nullable(),
  hook: AnalysisHookSchema,
  pacing: AnalysisPacingSchema,
  pattern_interrupts: z.array(z.number()),
  dead_air_gaps_s: z.array(z.number()),
  wpm: z.number().nullable(),
});

export const AnalysisBundleV1Schema = z
  .object({
    schema: z.literal('v1'),
    hash: z.string(),
    duration_s: z.number().nullable(),
    errors: z.array(z.string()),
    technical: AnalysisTechnicalSchema,
    cuts: z.array(AnalysisCutSchema),
    shots: z.null(), // Phase 2
    beats: z.array(z.number()).nullable(),
    tempo: z.number().nullable(),
    energy: z.array(z.number()).nullable(), // RMS @ 10Hz
    words: z.array(AnalysisWordSchema).nullable(),
    sfx: z.null(), // Phase 2
    onscreen_text: z.null(), // Phase 2
    loudness: z.null(), // Phase 2
    motion: z.null(), // Phase 2
    safe_zone: z.null(), // Phase 2
    derived: AnalysisDerivedSchema,
  })
  .passthrough();
export type AnalysisBundleV1 = z.infer<typeof AnalysisBundleV1Schema>;

/**
 * Scorecard — deterministic 0–10-per-dimension grade of a bundle, weighted to /100 with a
 * PASS/REVISE/REJECT gate. Each dimension cites the bundle value it read in `reason`.
 * Dimensions whose inputs are null (Phase 1: Captions/Audio/Composition) are EXCLUDED and
 * the weights renormalized — never scored as 0.
 */
export const ScorecardDimensionSchema = z.object({
  key: z.string(),
  label: z.string(),
  score: z.number(), // 0–10
  weight: z.number(), // relative weight before renormalization
  reason: z.string(), // cites the bundle value
});

export const ScorecardSchema = z.object({
  total: z.number(), // 0–100
  gate: z.enum(ANALYSIS_GATE),
  dimensions: z.array(ScorecardDimensionSchema),
  excluded: z.array(z.string()), // dimension keys dropped because inputs were null
});
export type Scorecard = z.infer<typeof ScorecardSchema>;
export type ScorecardDimension = z.infer<typeof ScorecardDimensionSchema>;

/** GET /content/:id/analysis response — bundle + scorecard + narrative + status. */
export interface EditAnalysisView {
  id: string;
  status: (typeof ANALYSIS_STATUS)[number];
  bundle: AnalysisBundleV1 | null;
  scorecard: Scorecard | null;
  narrative: string | null;
  error: string | null;
  createdAt: string;
  updatedAt: string;
}

// ───────────────────────── Invoices (GST) ─────────────────────────
/**
 * Line-item INPUT. `taxableValueInr` and the CGST/SGST/IGST split are NEVER taken from
 * the client — the server computes them in integer paise (round-half-up). The supplyType
 * is derived from supplier state vs place of supply, also server-side.
 */
export const InvoiceLineItemInputSchema = z.object({
  description: z.string().min(1).max(300),
  hsnSac: z.string().regex(/^[0-9]{4,8}$/, 'HSN/SAC must be 4–8 digits'),
  quantity: z.number().positive().refine((n) => Math.round(n * 100) === n * 100, {
    message: 'Quantity may have at most 2 decimal places',
  }),
  unitPriceInr: PositiveMoneySchema,
  gstRate: GstRateSchema,
  discountInr: MoneySchema.default(0),
});
export type InvoiceLineItemInput = z.infer<typeof InvoiceLineItemInputSchema>;

export const CreateInvoiceSchema = z
  .object({
    clientId: z.string().uuid(),
    projectId: z.string().uuid().optional(),
    issueDate: IsoDateSchema,
    dueDate: IsoDateSchema,
    placeOfSupply: StateCodeSchema,
    notes: z.string().trim().max(1000).optional(),
    lineItems: z.array(InvoiceLineItemInputSchema).min(1, 'At least one line item is required'),
  })
  .refine((i) => i.dueDate >= i.issueDate, {
    message: 'dueDate must be on or after issueDate',
    path: ['dueDate'],
  });
export type CreateInvoiceInput = z.infer<typeof CreateInvoiceSchema>;

/** Edits are only legal while the invoice is in `draft` (enforced server-side). */
export const UpdateInvoiceSchema = z
  .object({
    projectId: z.string().uuid().nullable().optional(),
    issueDate: IsoDateSchema.optional(),
    dueDate: IsoDateSchema.optional(),
    placeOfSupply: StateCodeSchema.optional(),
    notes: z.string().trim().max(1000).nullable().optional(),
    lineItems: z.array(InvoiceLineItemInputSchema).min(1).optional(),
  })
  .strict();
export type UpdateInvoiceInput = z.infer<typeof UpdateInvoiceSchema>;

export const RecordPaymentSchema = z.object({
  amountInr: PositiveMoneySchema,
  paidAt: IsoDateTimeSchema,
  method: z.enum(PAYMENT_METHOD),
  reference: z.string().trim().max(140).optional(),
});
export type RecordPaymentInput = z.infer<typeof RecordPaymentSchema>;

export const InvoiceListQuerySchema = PaginationSchema.extend({
  clientId: z.string().uuid().optional(),
  status: z.enum(INVOICE_STATUS).optional(),
  from: IsoDateSchema.optional(),
  to: IsoDateSchema.optional(),
  search: z.string().trim().min(1).optional(),
});
export type InvoiceListQuery = z.infer<typeof InvoiceListQuerySchema>;

/** GSTR-1-style export window (financial-period close). */
export const GstReportQuerySchema = z.object({
  from: IsoDateSchema,
  to: IsoDateSchema,
  format: z.enum(['json', 'csv']).default('json'),
});
export type GstReportQuery = z.infer<typeof GstReportQuerySchema>;

/**
 * Invoice status transitions. Payment-driven moves (issued→partially_paid→paid) are applied
 * by the payment service; `overdue` is set by the scheduler; `cancelled` voids a non-paid invoice.
 */
export const INVOICE_TRANSITIONS: Record<string, readonly string[]> = {
  draft: ['issued', 'cancelled'],
  issued: ['partially_paid', 'paid', 'overdue', 'cancelled'],
  partially_paid: ['paid', 'overdue', 'cancelled'],
  overdue: ['partially_paid', 'paid', 'cancelled'],
  paid: [],
  cancelled: [],
};

// ───────────────────────── Expenses ─────────────────────────
export const CreateExpenseSchema = z.object({
  projectId: z.string().uuid().optional(),
  category: z.string().min(1).max(80),
  amountInr: PositiveMoneySchema,
  spentOn: IsoDateSchema,
  receiptDocId: z.string().uuid().optional(),
});
export type CreateExpenseInput = z.infer<typeof CreateExpenseSchema>;
export const UpdateExpenseSchema = CreateExpenseSchema.partial().strict();
export type UpdateExpenseInput = z.infer<typeof UpdateExpenseSchema>;
export const DecideExpenseSchema = z.object({
  decision: z.enum(['approved', 'rejected', 'reimbursed']),
});
export type DecideExpenseInput = z.infer<typeof DecideExpenseSchema>;
export const ExpenseListQuerySchema = PaginationSchema.extend({
  userId: z.string().uuid().optional(),
  projectId: z.string().uuid().optional(),
  status: z.enum(EXPENSE_STATUS).optional(),
  category: z.string().trim().min(1).optional(),
});
export type ExpenseListQuery = z.infer<typeof ExpenseListQuerySchema>;
export const EXPENSE_TRANSITIONS: Record<string, readonly string[]> = {
  submitted: ['approved', 'rejected'],
  approved: ['reimbursed'],
  rejected: [],
  reimbursed: [],
};

// ───────────────────────── Contracts ─────────────────────────
export const CreateContractSchema = z
  .object({
    clientId: z.string().uuid(),
    projectId: z.string().uuid().optional(),
    title: z.string().min(1).max(200),
    documentId: z.string().uuid().optional(),
    valueInr: MoneySchema.optional(),
    startDate: IsoDateSchema,
    endDate: IsoDateSchema,
    status: z.enum(CONTRACT_STATUS).default('draft'),
    autoRenew: z.boolean().default(false),
  })
  .refine((c) => c.endDate >= c.startDate, {
    message: 'endDate must be on or after startDate',
    path: ['endDate'],
  });
export type CreateContractInput = z.infer<typeof CreateContractSchema>;
export const UpdateContractSchema = z
  .object({
    projectId: z.string().uuid().nullable().optional(),
    title: z.string().min(1).max(200).optional(),
    documentId: z.string().uuid().nullable().optional(),
    valueInr: MoneySchema.nullable().optional(),
    startDate: IsoDateSchema.optional(),
    endDate: IsoDateSchema.optional(),
    status: z.enum(CONTRACT_STATUS).optional(),
    autoRenew: z.boolean().optional(),
  })
  .strict();
export type UpdateContractInput = z.infer<typeof UpdateContractSchema>;
export const ContractListQuerySchema = PaginationSchema.extend({
  clientId: z.string().uuid().optional(),
  status: z.enum(CONTRACT_STATUS).optional(),
  expiringInDays: z.coerce.number().int().min(1).max(365).optional(),
});
export type ContractListQuery = z.infer<typeof ContractListQuerySchema>;

// ───────────────────────── SLA & Tickets ─────────────────────────
export const CreateSlaPolicySchema = z.object({
  name: z.string().min(1).max(120),
  priority: z.enum(PRIORITY),
  firstResponseMins: z.number().int().min(1).max(60 * 24 * 30),
  resolutionMins: z.number().int().min(1).max(60 * 24 * 90),
});
export type CreateSlaPolicyInput = z.infer<typeof CreateSlaPolicySchema>;
export const UpdateSlaPolicySchema = CreateSlaPolicySchema.partial().strict();
export type UpdateSlaPolicyInput = z.infer<typeof UpdateSlaPolicySchema>;

export const CreateTicketSchema = z.object({
  clientId: z.string().uuid(),
  subject: z.string().min(1).max(200),
  priority: z.enum(PRIORITY).default('medium'),
  assigneeId: z.string().uuid().optional(),
  slaPolicyId: z.string().uuid().optional(),
  description: z.string().trim().max(2000).optional(),
});
export type CreateTicketInput = z.infer<typeof CreateTicketSchema>;
export const UpdateTicketSchema = z
  .object({
    subject: z.string().min(1).max(200).optional(),
    priority: z.enum(PRIORITY).optional(),
    assigneeId: z.string().uuid().nullable().optional(),
    slaPolicyId: z.string().uuid().nullable().optional(),
  })
  .strict();
export type UpdateTicketInput = z.infer<typeof UpdateTicketSchema>;
export const TicketTransitionSchema = z.object({
  status: z.enum(TICKET_STATUS),
});
export type TicketTransitionInput = z.infer<typeof TicketTransitionSchema>;
export const CreateTicketCommentSchema = z.object({
  body: z.string().trim().min(1).max(2000),
});
export type CreateTicketCommentInput = z.infer<typeof CreateTicketCommentSchema>;
export const TicketEventTypeSchema = z.enum(TICKET_EVENT_TYPE);
export const TicketListQuerySchema = PaginationSchema.extend({
  clientId: z.string().uuid().optional(),
  status: z.enum(TICKET_STATUS).optional(),
  assigneeId: z.string().uuid().optional(),
  priority: z.enum(PRIORITY).optional(),
  search: z.string().trim().min(1).optional(),
});
export type TicketListQuery = z.infer<typeof TicketListQuerySchema>;
/** Ticket lifecycle. `escalated` is reachable from any open state (set by SLA job or human). */
export const TICKET_TRANSITIONS: Record<string, readonly string[]> = {
  open: ['in_progress', 'waiting_client', 'resolved', 'escalated'],
  in_progress: ['waiting_client', 'resolved', 'escalated'],
  waiting_client: ['in_progress', 'resolved', 'escalated'],
  escalated: ['in_progress', 'waiting_client', 'resolved'],
  resolved: ['closed', 'in_progress'],
  closed: [],
};

// ───────────────────────── Knowledge Base ─────────────────────────
export const CreateKbDocumentSchema = z.object({
  documentId: z.string().uuid().optional(),
  title: z.string().min(1).max(200),
  bodyMd: z.string().max(100_000).optional(),
  category: z.string().trim().max(80).optional(),
  status: z.enum(KB_STATUS).default('draft'),
  audience: z.enum(KB_AUDIENCE).default('internal'),
});
export type CreateKbDocumentInput = z.infer<typeof CreateKbDocumentSchema>;
export const UpdateKbDocumentSchema = CreateKbDocumentSchema.partial().strict();
export type UpdateKbDocumentInput = z.infer<typeof UpdateKbDocumentSchema>;
export const KbListQuerySchema = PaginationSchema.extend({
  status: z.enum(KB_STATUS).optional(),
  audience: z.enum(KB_AUDIENCE).optional(),
  category: z.string().trim().min(1).optional(),
  search: z.string().trim().min(1).optional(),
});
export type KbListQuery = z.infer<typeof KbListQuerySchema>;

// ───────────────────────── AI Assistant ─────────────────────────
export const AiQuerySchema = z.object({
  query: z.string().trim().min(1).max(2000),
  topK: z.number().int().min(1).max(10).default(5),
});
export type AiQueryInput = z.infer<typeof AiQuerySchema>;

// ───────────────────────── Notifications ─────────────────────────
export const NotificationListQuerySchema = PaginationSchema.extend({
  unreadOnly: z.coerce.boolean().optional(),
});
export type NotificationListQuery = z.infer<typeof NotificationListQuerySchema>;

// ───────────────────────── Reports / Exports ─────────────────────────
export const ReportQuerySchema = z.object({
  from: IsoDateSchema,
  to: IsoDateSchema,
  clientId: z.string().uuid().optional(),
  format: z.enum(['json', 'csv']).default('json'),
});
export type ReportQuery = z.infer<typeof ReportQuerySchema>;
