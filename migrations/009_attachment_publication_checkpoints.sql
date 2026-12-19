-- Track each external object independently so an original checkpoint can recover
-- without making its never-attempted preview look like an uncertain write.
ALTER TABLE metro_attachments
 ADD COLUMN image_write_intent boolean NOT NULL DEFAULT false,
 ADD COLUMN preview_write_intent boolean NOT NULL DEFAULT false;
-- Preserve uncertainty for any publication begun with the earlier coarse marker.
UPDATE metro_attachments SET image_write_intent=true,preview_write_intent=true
 WHERE publication_intent AND status IN ('publishing','published','removed','deleted');
