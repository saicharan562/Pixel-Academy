-- CreateTable
CREATE TABLE "scheduled_posts" (
    "id" UUID NOT NULL,
    "content_job_id" UUID NOT NULL,
    "campaign_id" UUID,
    "platform" TEXT NOT NULL,
    "scheduled_at" TIMESTAMPTZ NOT NULL,
    "status" TEXT NOT NULL DEFAULT 'scheduled',
    "provider" TEXT,
    "external_id" TEXT,
    "external_url" TEXT,
    "error" TEXT,
    "created_by_user_id" UUID NOT NULL,
    "created_at" TIMESTAMPTZ NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updated_at" TIMESTAMPTZ NOT NULL,

    CONSTRAINT "scheduled_posts_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE INDEX "idx_scheduledpost_job" ON "scheduled_posts"("content_job_id");
CREATE INDEX "idx_scheduledpost_campaign" ON "scheduled_posts"("campaign_id");
CREATE INDEX "idx_scheduledpost_status" ON "scheduled_posts"("status");
