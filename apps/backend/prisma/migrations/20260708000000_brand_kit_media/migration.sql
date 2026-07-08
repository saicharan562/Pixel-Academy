-- Brand Kit + Media library + brand link on campaigns (fill the Jogg gaps).
ALTER TABLE "content_campaigns" ADD COLUMN "brand_id" UUID;
CREATE INDEX "idx_campaign_brand" ON "content_campaigns"("brand_id");

CREATE TABLE "content_brand_kits" (
    "id" UUID NOT NULL,
    "name" TEXT NOT NULL,
    "primary_color" TEXT,
    "accent_color" TEXT,
    "logo_storage_key" TEXT,
    "default_cta" TEXT,
    "default_tone" TEXT,
    "default_audience" TEXT,
    "voice_description" TEXT,
    "created_by_user_id" UUID NOT NULL,
    "created_at" TIMESTAMPTZ NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updated_at" TIMESTAMPTZ NOT NULL,
    "deleted_at" TIMESTAMPTZ,
    CONSTRAINT "content_brand_kits_pkey" PRIMARY KEY ("id")
);
CREATE INDEX "idx_brandkit_creator" ON "content_brand_kits"("created_by_user_id");

CREATE TABLE "content_media" (
    "id" UUID NOT NULL,
    "name" TEXT NOT NULL,
    "kind" TEXT NOT NULL,
    "storage_key" TEXT NOT NULL,
    "mime_type" TEXT NOT NULL,
    "size_bytes" INTEGER NOT NULL,
    "created_by_user_id" UUID NOT NULL,
    "created_at" TIMESTAMPTZ NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "deleted_at" TIMESTAMPTZ,
    CONSTRAINT "content_media_pkey" PRIMARY KEY ("id")
);
CREATE INDEX "idx_media_creator" ON "content_media"("created_by_user_id");
