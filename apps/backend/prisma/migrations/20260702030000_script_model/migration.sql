-- Track which writer produced each script (stub template vs a real Gemini model).
ALTER TABLE "script_candidates" ADD COLUMN "model" TEXT NOT NULL DEFAULT 'stub';
