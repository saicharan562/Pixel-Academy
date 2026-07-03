-- Auto QA score (LLM-as-judge) per script candidate.
ALTER TABLE "script_candidates" ADD COLUMN "qa_score" INTEGER;
ALTER TABLE "script_candidates" ADD COLUMN "qa_notes" TEXT;
