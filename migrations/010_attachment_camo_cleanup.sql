-- Removal remains a durable cleanup intent until both Blob and GitHub's image
-- proxy stop serving bytes. Checkpoint discovery before any external PURGE.
ALTER TABLE metro_attachments ADD COLUMN github_camo_urls text[];
-- Previously completed removals may still be visible in GitHub's separate cache.
UPDATE metro_attachments SET status='removed'
 WHERE status='deleted' AND image_url IS NOT NULL AND preview_url IS NOT NULL;
