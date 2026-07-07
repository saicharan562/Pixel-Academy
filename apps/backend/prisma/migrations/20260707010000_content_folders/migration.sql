-- Content folders + draft campaigns (organize + park briefs).
ALTER TABLE "content_campaigns" ADD COLUMN "folder_id" UUID;
CREATE INDEX "idx_campaign_folder" ON "content_campaigns"("folder_id");

CREATE TABLE "content_folders" (
    "id" UUID NOT NULL,
    "name" TEXT NOT NULL,
    "created_by_user_id" UUID NOT NULL,
    "created_at" TIMESTAMPTZ NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updated_at" TIMESTAMPTZ NOT NULL,
    "deleted_at" TIMESTAMPTZ,
    CONSTRAINT "content_folders_pkey" PRIMARY KEY ("id")
);
CREATE INDEX "idx_folder_creator" ON "content_folders"("created_by_user_id");
