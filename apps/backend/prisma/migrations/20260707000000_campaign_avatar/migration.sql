-- Per-campaign avatar/voice chosen in the brief (blank → account default at render).
ALTER TABLE "content_campaigns" ADD COLUMN "avatar_id" TEXT;
ALTER TABLE "content_campaigns" ADD COLUMN "voice_id" TEXT;
