-- CreateTable
CREATE TABLE "content_jobs" (
    "id" UUID NOT NULL,
    "topic" TEXT NOT NULL,
    "brief" TEXT,
    "script" TEXT,
    "status" TEXT NOT NULL DEFAULT 'draft',
    "platforms" TEXT[],
    "avatar_id" TEXT,
    "voice_id" TEXT,
    "heygen_video_id" TEXT,
    "video_storage_key" TEXT,
    "caption" TEXT,
    "publish_result" JSONB,
    "review_note" TEXT,
    "error" TEXT,
    "created_by_user_id" UUID NOT NULL,
    "reviewed_by_user_id" UUID,
    "created_at" TIMESTAMPTZ NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updated_at" TIMESTAMPTZ NOT NULL,
    "deleted_at" TIMESTAMPTZ,

    CONSTRAINT "content_jobs_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE INDEX "idx_contentjob_status" ON "content_jobs"("status");

-- CreateIndex
CREATE INDEX "idx_contentjob_creator" ON "content_jobs"("created_by_user_id");
