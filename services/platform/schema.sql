CREATE TABLE IF NOT EXISTS platform_meta (key text PRIMARY KEY, value text NOT NULL);
CREATE TABLE IF NOT EXISTS platform_rulesets (digest text PRIMARY KEY, manifest jsonb NOT NULL, created_at timestamptz NOT NULL DEFAULT now());
CREATE TABLE IF NOT EXISTS platform_rooms (id text PRIMARY KEY, ruleset_digest text NOT NULL REFERENCES platform_rulesets(digest), command_seq bigint NOT NULL DEFAULT 0);
CREATE TABLE IF NOT EXISTS platform_pairings (
 id text PRIMARY KEY, user_code text NOT NULL UNIQUE, poll_hash text NOT NULL,
 device_name text NOT NULL, client_version text NOT NULL, expires_at timestamptz NOT NULL,
 device_id text, token_cipher text, created_at timestamptz NOT NULL DEFAULT now()
);
CREATE TABLE IF NOT EXISTS platform_devices (
 id text PRIMARY KEY, token_hash text NOT NULL UNIQUE, account_id text NOT NULL, room_id text NOT NULL,
 player_id text NOT NULL, device_name text NOT NULL, client_version text NOT NULL, account_proof_cipher text,
 revoked_at timestamptz, created_at timestamptz NOT NULL DEFAULT now()
);
ALTER TABLE platform_devices ADD COLUMN IF NOT EXISTS native_account boolean NOT NULL DEFAULT false;
CREATE TABLE IF NOT EXISTS platform_native_sessions (
 id text PRIMARY KEY, token_hash text NOT NULL UNIQUE, account_id text NOT NULL, account_name text NOT NULL,
 account_proof_cipher text NOT NULL, device_name text NOT NULL, client_version text NOT NULL,
 privacy_version text NOT NULL, expires_at timestamptz NOT NULL, revoked_at timestamptz,
 created_at timestamptz NOT NULL DEFAULT now(), last_seen_at timestamptz NOT NULL DEFAULT now()
);
CREATE TABLE IF NOT EXISTS platform_native_session_resume_tokens (
 token_hash text PRIMARY KEY, session_id text NOT NULL REFERENCES platform_native_sessions(id),
 created_at timestamptz NOT NULL DEFAULT clock_timestamp()
);
CREATE INDEX IF NOT EXISTS platform_native_session_resume_order ON platform_native_session_resume_tokens(session_id,created_at DESC);
CREATE TABLE IF NOT EXISTS platform_native_authorizations (
 id text PRIMARY KEY, user_code_hash text NOT NULL UNIQUE, poll_hash text NOT NULL,
 device_name text NOT NULL, client_version text NOT NULL, privacy_version text NOT NULL, requested_name text,
 previous_session_cipher text, resume_device_cipher text, account_id text, result_cipher text,
 created_at timestamptz NOT NULL DEFAULT clock_timestamp(), expires_at timestamptz NOT NULL,
 approved_at timestamptz,
 CHECK (previous_session_cipher IS NULL OR resume_device_cipher IS NULL),
 CHECK ((approved_at IS NULL AND account_id IS NULL AND result_cipher IS NULL)
   OR (approved_at IS NOT NULL AND account_id IS NOT NULL AND result_cipher IS NOT NULL))
);
CREATE INDEX IF NOT EXISTS platform_native_authorization_expiry ON platform_native_authorizations(expires_at);
ALTER TABLE platform_native_authorizations ADD COLUMN IF NOT EXISTS poll_window_started_at timestamptz;
ALTER TABLE platform_native_authorizations ADD COLUMN IF NOT EXISTS poll_count integer NOT NULL DEFAULT 0;
CREATE TABLE IF NOT EXISTS platform_native_authorization_rates (
 kind text NOT NULL CHECK (kind IN ('create','poll','approve')),
 bucket integer NOT NULL CHECK (bucket >= 0 AND bucket < 4096),
 count integer NOT NULL, expires_at timestamptz NOT NULL, PRIMARY KEY(kind,bucket)
);
ALTER TABLE platform_devices ADD COLUMN IF NOT EXISTS native_session_id text REFERENCES platform_native_sessions(id);
CREATE INDEX IF NOT EXISTS platform_native_devices_session ON platform_devices(native_session_id);
UPDATE platform_devices d SET native_session_id=s.id FROM platform_native_sessions s
 WHERE d.native_account AND d.native_session_id IS NULL AND d.account_id=s.account_id AND d.account_proof_cipher=s.account_proof_cipher;
CREATE TABLE IF NOT EXISTS platform_native_bindings (
 session_id text NOT NULL REFERENCES platform_native_sessions(id), room_id text NOT NULL,
 player_id text NOT NULL, device_id text NOT NULL REFERENCES platform_devices(id), token_cipher text NOT NULL,
 PRIMARY KEY(session_id,room_id,player_id)
);
CREATE TABLE IF NOT EXISTS platform_native_game_bindings (
 session_id text NOT NULL REFERENCES platform_native_sessions(id), game_session_id text NOT NULL,
 device_id text NOT NULL REFERENCES platform_devices(id), token_cipher text NOT NULL,
 PRIMARY KEY(session_id,game_session_id)
);
CREATE TABLE IF NOT EXISTS platform_captures (
 id text PRIMARY KEY, device_id text NOT NULL REFERENCES platform_devices(id), room_id text NOT NULL REFERENCES platform_rooms(id),
 profile_digest text NOT NULL, raw_bytes bigint NOT NULL DEFAULT 0, compressed_bytes bigint NOT NULL DEFAULT 0,
 input_seq bigint NOT NULL DEFAULT 0, planned_control_seq bigint NOT NULL DEFAULT 0, sealed boolean NOT NULL DEFAULT false,
 created_at timestamptz NOT NULL DEFAULT now(), updated_at timestamptz NOT NULL DEFAULT now()
);
ALTER TABLE platform_captures ADD COLUMN IF NOT EXISTS game_active boolean;
ALTER TABLE platform_captures ADD COLUMN IF NOT EXISTS game_session_id text;
ALTER TABLE platform_captures ADD COLUMN IF NOT EXISTS game_presence_at timestamptz;
CREATE TABLE IF NOT EXISTS platform_sources (
 capture_id text NOT NULL REFERENCES platform_captures(id), epoch text NOT NULL, kind text NOT NULL,
 initial_offset bigint NOT NULL, first_seq bigint NOT NULL, initial_coverage jsonb NOT NULL,
 accepted_offset bigint NOT NULL, accepted_seq bigint NOT NULL, planned_offset bigint NOT NULL, planned_seq bigint NOT NULL,
 closed boolean NOT NULL DEFAULT false, final_offset bigint, PRIMARY KEY(capture_id,epoch)
);
CREATE TABLE IF NOT EXISTS platform_frames (
 capture_id text NOT NULL, source_epoch text NOT NULL, frame_seq bigint NOT NULL, offset_start bigint NOT NULL, offset_end bigint NOT NULL,
 raw_sha256 text NOT NULL, metadata jsonb NOT NULL, compressed bytea NOT NULL, receipt jsonb NOT NULL,
 input_seq bigint, created_at timestamptz NOT NULL DEFAULT now(), PRIMARY KEY(capture_id,source_epoch,frame_seq),
 FOREIGN KEY(capture_id,source_epoch) REFERENCES platform_sources(capture_id,epoch)
);
CREATE INDEX IF NOT EXISTS platform_frame_ranges ON platform_frames(capture_id,source_epoch,offset_start,offset_end);
CREATE TABLE IF NOT EXISTS platform_observations (
 capture_id text NOT NULL REFERENCES platform_captures(id), id text NOT NULL, control_seq bigint NOT NULL, digest text NOT NULL,
 body jsonb NOT NULL, receipt jsonb NOT NULL, input_seq bigint, PRIMARY KEY(capture_id,id), UNIQUE(capture_id,control_seq)
);
ALTER TABLE platform_captures ADD COLUMN IF NOT EXISTS event_bytes bigint NOT NULL DEFAULT 0;
CREATE TABLE IF NOT EXISTS platform_game_events (
 event_num bigserial PRIMARY KEY, capture_id text NOT NULL REFERENCES platform_captures(id),
 event_id text NOT NULL, room_id text NOT NULL, observer_player_id text NOT NULL,
 body jsonb NOT NULL, digest text NOT NULL, transport_bytes integer NOT NULL,
 received_at timestamptz NOT NULL DEFAULT now(), UNIQUE(capture_id,event_id)
);
CREATE INDEX IF NOT EXISTS platform_game_events_room ON platform_game_events(room_id,event_num DESC);
CREATE TABLE IF NOT EXISTS platform_game_event_states (
 capture_id text PRIMARY KEY REFERENCES platform_captures(id), room_id text NOT NULL, body jsonb NOT NULL
);
CREATE TABLE IF NOT EXISTS platform_inputs (
 capture_id text NOT NULL REFERENCES platform_captures(id), input_seq bigint NOT NULL, kind text NOT NULL,
 source_epoch text, frame_seq bigint, observation_id text, PRIMARY KEY(capture_id,input_seq)
);
CREATE TABLE IF NOT EXISTS platform_parser_runs (
 id text PRIMARY KEY, capture_id text NOT NULL REFERENCES platform_captures(id), interpretation_id text NOT NULL UNIQUE,
 parser_build_digest text NOT NULL, card_data_digest text NOT NULL,
 worker_id text, fencing_token bigint NOT NULL DEFAULT 0, lease_until timestamptz,
 committed_seq bigint NOT NULL DEFAULT 0, checkpoint_state jsonb NOT NULL DEFAULT '{}',
 UNIQUE(capture_id,parser_build_digest,card_data_digest)
);
CREATE TABLE IF NOT EXISTS platform_facts (
 run_id text NOT NULL REFERENCES platform_parser_runs(id), id text NOT NULL, body jsonb NOT NULL, digest text NOT NULL,
 input_seq bigint NOT NULL, PRIMARY KEY(run_id,id)
);
CREATE TABLE IF NOT EXISTS platform_parser_commits (
 run_id text NOT NULL REFERENCES platform_parser_runs(id), through_seq bigint NOT NULL, digest text NOT NULL,
 PRIMARY KEY(run_id,through_seq)
);
CREATE TABLE IF NOT EXISTS platform_parser_continuations (
 id text PRIMARY KEY, run_id text NOT NULL REFERENCES platform_parser_runs(id),
 from_parser_digest text NOT NULL, from_card_digest text NOT NULL,
 to_parser_digest text NOT NULL, to_card_digest text NOT NULL,
 contract text NOT NULL, verified_through_seq bigint NOT NULL, verified_facts bigint NOT NULL,
 prefix_digest text NOT NULL, continued_at timestamptz NOT NULL DEFAULT clock_timestamp()
);
CREATE TABLE IF NOT EXISTS platform_tasks (
 id text PRIMARY KEY, room_id text NOT NULL REFERENCES platform_rooms(id), account_id text NOT NULL, player_id text NOT NULL,
 action_key text NOT NULL, revision integer NOT NULL DEFAULT 1, status text NOT NULL DEFAULT 'open',
 deadline timestamptz, description jsonb NOT NULL, result jsonb, created_at timestamptz NOT NULL DEFAULT now()
);
CREATE TABLE IF NOT EXISTS platform_commands (
 id text PRIMARY KEY, account_id text NOT NULL, player_id text NOT NULL, room_id text NOT NULL,
 task_id text NOT NULL, digest text NOT NULL, receipt jsonb NOT NULL, received_at timestamptz NOT NULL DEFAULT now()
);
CREATE TABLE IF NOT EXISTS platform_outbox (
 id text PRIMARY KEY, account_id text, room_id text, kind text NOT NULL, body jsonb NOT NULL,
 created_at timestamptz NOT NULL DEFAULT now()
);
CREATE TABLE IF NOT EXISTS platform_live_test_deliveries (id text PRIMARY KEY REFERENCES platform_outbox(id), delivered_at timestamptz NOT NULL DEFAULT now());
CREATE TABLE IF NOT EXISTS platform_room_delivery_retries (
 id text PRIMARY KEY REFERENCES platform_outbox(id), attempts integer NOT NULL CHECK(attempts>0),
 next_attempt_at timestamptz NOT NULL, last_status integer CHECK(last_status BETWEEN 100 AND 599),
 last_code text NOT NULL CHECK(length(last_code) BETWEEN 1 AND 80)
);
