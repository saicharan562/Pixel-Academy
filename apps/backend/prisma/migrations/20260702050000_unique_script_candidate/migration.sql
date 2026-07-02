-- One video per script candidate (blocks double-approve race). NULLs stay distinct.
CREATE UNIQUE INDEX "content_jobs_script_candidate_id_key" ON "content_jobs"("script_candidate_id");
