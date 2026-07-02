-- AI video-editing stage: keep the raw HeyGen render + record which editor produced the final.
ALTER TABLE "content_jobs" ADD COLUMN "raw_video_storage_key" TEXT;
ALTER TABLE "content_jobs" ADD COLUMN "edit_provider" TEXT;
