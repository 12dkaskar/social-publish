-- One in-flight or unresolved ambiguous publication per approved draft version.
CREATE UNIQUE INDEX "publication_jobs_active_draft_version_uidx"
ON "publication_jobs" ("draft_id", "version")
WHERE "status" IN ('executing', 'ambiguous');

-- One in-flight or ambiguous publication per content hash and destination account.
CREATE UNIQUE INDEX "publication_jobs_active_content_dest_uidx"
ON "publication_jobs" ("body_sha256", "platform_account_id")
WHERE "status" IN ('executing', 'ambiguous');