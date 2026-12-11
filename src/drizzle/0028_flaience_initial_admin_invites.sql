CREATE TABLE public.flaience_initial_admin_invites (
  operation_id uuid PRIMARY KEY REFERENCES public.flaience_provisioning_operations(id),
  token_hash varchar(64) NOT NULL UNIQUE CHECK (token_hash ~ '^[0-9a-f]{64}$'),
  generation integer NOT NULL DEFAULT 1 CHECK (generation > 0),
  issued_by_user_id uuid NOT NULL,
  issued_at timestamptz NOT NULL,
  expires_at timestamptz NOT NULL CHECK (expires_at > issued_at),
  consumed_at timestamptz,
  consumed_by_user_id uuid,
  CHECK ((consumed_at IS NULL) = (consumed_by_user_id IS NULL))
);
--> statement-breakpoint
ALTER TABLE public.flaience_initial_admin_invites ENABLE ROW LEVEL SECURITY;
