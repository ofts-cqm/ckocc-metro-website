-- Independent discussion accounting; map reservations and paths remain untouched.
CREATE SEQUENCE metro_attachment_paths;
CREATE TABLE metro_attachments (
 id bigint GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
 owner_id text REFERENCES "user"(id) ON DELETE SET NULL,
 draft_id text NOT NULL,
 operation_id uuid REFERENCES metro_operations(id),
 position integer,
 caption text NOT NULL DEFAULT '',
 status text NOT NULL DEFAULT 'reserved' CHECK(status IN ('reserved','ready','publishing','published','removed','deleted')),
 pathname text NOT NULL UNIQUE,
 content_type text NOT NULL,
 reserved_bytes bigint NOT NULL CHECK(reserved_bytes>0),
 charged_bytes bigint NOT NULL CHECK(charged_bytes>=0),
 daily_bytes bigint NOT NULL CHECK(daily_bytes>0),
 size bigint,
 width integer,
 height integer,
 policy jsonb NOT NULL,
 image_url text,
 preview_url text,
 publication_intent boolean NOT NULL DEFAULT false,
 publication_unknown boolean NOT NULL DEFAULT false,
 removed_at timestamptz,
 created_at timestamptz NOT NULL DEFAULT now(),
 upload_until timestamptz,
 expires_at timestamptz NOT NULL DEFAULT now()+interval '7 days'
);
CREATE INDEX metro_attachments_owner_draft ON metro_attachments(owner_id,draft_id);
CREATE INDEX metro_attachments_operation ON metro_attachments(operation_id);
CREATE INDEX metro_attachments_expiry ON metro_attachments(expires_at) WHERE status NOT IN ('published','deleted');
