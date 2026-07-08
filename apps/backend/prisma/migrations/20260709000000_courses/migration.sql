-- Course Creation (§ Course Creation) — courses → modules → ordered lessons; each lesson
-- renders through the existing ContentJob pipeline. New sibling to content_campaigns.

-- Link content jobs to a course + lesson. Bare columns (no FK), same self-contained pattern as
-- campaign_id. course_lesson_id is UNIQUE so a lesson spawns at most one video (blocks a
-- double-render race). NULLs stay distinct, so campaign/standalone jobs are unaffected.
ALTER TABLE "content_jobs" ADD COLUMN "course_id" UUID;
ALTER TABLE "content_jobs" ADD COLUMN "course_lesson_id" UUID;
CREATE UNIQUE INDEX "content_jobs_course_lesson_id_key" ON "content_jobs"("course_lesson_id");
CREATE INDEX "idx_contentjob_course" ON "content_jobs"("course_id");

-- CreateTable: courses
CREATE TABLE "courses" (
    "id" UUID NOT NULL,
    "source" TEXT NOT NULL,
    "agent_type" TEXT NOT NULL DEFAULT 'social_reel',
    "topic" TEXT,
    "landing_url" TEXT,
    "brief" TEXT,
    "avatar_id" TEXT,
    "voice_id" TEXT,
    "brand_id" UUID,
    "folder_id" UUID,
    "status" TEXT NOT NULL DEFAULT 'draft',
    "error" TEXT,
    "created_by_user_id" UUID NOT NULL,
    "created_at" TIMESTAMPTZ NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updated_at" TIMESTAMPTZ NOT NULL,
    "deleted_at" TIMESTAMPTZ,

    CONSTRAINT "courses_pkey" PRIMARY KEY ("id")
);
CREATE INDEX "idx_course_status" ON "courses"("status");
CREATE INDEX "idx_course_creator" ON "courses"("created_by_user_id");
CREATE INDEX "idx_course_folder" ON "courses"("folder_id");
CREATE INDEX "idx_course_brand" ON "courses"("brand_id");

-- CreateTable: course_modules
CREATE TABLE "course_modules" (
    "id" UUID NOT NULL,
    "course_id" UUID NOT NULL,
    "idx" INTEGER NOT NULL,
    "title" TEXT NOT NULL,
    "summary" TEXT,
    "created_at" TIMESTAMPTZ NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updated_at" TIMESTAMPTZ NOT NULL,

    CONSTRAINT "course_modules_pkey" PRIMARY KEY ("id")
);
CREATE INDEX "idx_coursemodule_course" ON "course_modules"("course_id");

-- CreateTable: course_lessons
CREATE TABLE "course_lessons" (
    "id" UUID NOT NULL,
    "course_id" UUID NOT NULL,
    "module_id" UUID NOT NULL,
    "idx" INTEGER NOT NULL,
    "title" TEXT NOT NULL,
    "objective" TEXT,
    "script" TEXT,
    "status" TEXT NOT NULL DEFAULT 'outlined',
    "qa_score" INTEGER,
    "created_at" TIMESTAMPTZ NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updated_at" TIMESTAMPTZ NOT NULL,

    CONSTRAINT "course_lessons_pkey" PRIMARY KEY ("id")
);
CREATE INDEX "idx_courselesson_course" ON "course_lessons"("course_id");
CREATE INDEX "idx_courselesson_module" ON "course_lessons"("module_id");

-- AddForeignKey (children cascade on a hard course delete; soft-delete leaves them intact)
ALTER TABLE "course_modules" ADD CONSTRAINT "course_modules_course_id_fkey" FOREIGN KEY ("course_id") REFERENCES "courses"("id") ON DELETE CASCADE ON UPDATE CASCADE;
ALTER TABLE "course_lessons" ADD CONSTRAINT "course_lessons_course_id_fkey" FOREIGN KEY ("course_id") REFERENCES "courses"("id") ON DELETE CASCADE ON UPDATE CASCADE;
ALTER TABLE "course_lessons" ADD CONSTRAINT "course_lessons_module_id_fkey" FOREIGN KEY ("module_id") REFERENCES "course_modules"("id") ON DELETE CASCADE ON UPDATE CASCADE;
