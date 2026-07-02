-- Add the content-agent ("mode") to jobs and campaigns.
ALTER TABLE "content_jobs" ADD COLUMN "agent_type" TEXT NOT NULL DEFAULT 'social_reel';
ALTER TABLE "content_campaigns" ADD COLUMN "agent_type" TEXT NOT NULL DEFAULT 'social_reel';
