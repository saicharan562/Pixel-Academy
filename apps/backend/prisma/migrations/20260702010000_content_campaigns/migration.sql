-- AlterTable: link content jobs back to a campaign + the script they came from
ALTER TABLE "content_jobs" ADD COLUMN "campaign_id" UUID;
ALTER TABLE "content_jobs" ADD COLUMN "script_candidate_id" UUID;

-- CreateIndex
CREATE INDEX "idx_contentjob_campaign" ON "content_jobs"("campaign_id");

-- CreateTable
CREATE TABLE "content_campaigns" (
    "id" UUID NOT NULL,
    "source" TEXT NOT NULL,
    "topic" TEXT,
    "cta" TEXT,
    "landing_url" TEXT,
    "brief" TEXT,
    "platforms" TEXT[],
    "script_count" INTEGER NOT NULL DEFAULT 10,
    "status" TEXT NOT NULL DEFAULT 'scripting',
    "error" TEXT,
    "created_by_user_id" UUID NOT NULL,
    "created_at" TIMESTAMPTZ NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updated_at" TIMESTAMPTZ NOT NULL,
    "deleted_at" TIMESTAMPTZ,

    CONSTRAINT "content_campaigns_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE INDEX "idx_campaign_status" ON "content_campaigns"("status");
CREATE INDEX "idx_campaign_creator" ON "content_campaigns"("created_by_user_id");

-- CreateTable
CREATE TABLE "script_candidates" (
    "id" UUID NOT NULL,
    "campaign_id" UUID NOT NULL,
    "idx" INTEGER NOT NULL,
    "script" TEXT NOT NULL,
    "caption" TEXT,
    "status" TEXT NOT NULL DEFAULT 'proposed',
    "created_at" TIMESTAMPTZ NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updated_at" TIMESTAMPTZ NOT NULL,

    CONSTRAINT "script_candidates_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE INDEX "idx_scriptcandidate_campaign" ON "script_candidates"("campaign_id");

-- AddForeignKey
ALTER TABLE "script_candidates" ADD CONSTRAINT "script_candidates_campaign_id_fkey" FOREIGN KEY ("campaign_id") REFERENCES "content_campaigns"("id") ON DELETE CASCADE ON UPDATE CASCADE;
