CREATE TABLE public.flaience_provisioning_operations (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  origin text NOT NULL,
  idempotency_key uuid NOT NULL,
  payload_hash varchar(64) NOT NULL,
  core_tenant_id uuid NOT NULL,
  core_company_id uuid NOT NULL,
  payload jsonb NOT NULL,
  state text NOT NULL DEFAULT 'blocked',
  reason_code text DEFAULT 'OPERATIONAL_PROVISIONING_NOT_CONFIGURED',
  tenant_id uuid REFERENCES public.tenants(id),
  company_id uuid REFERENCES public.companies(id),
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now(),
  CONSTRAINT flaience_provisioning_state_check CHECK (
    state IN ('accepted', 'processing', 'awaiting_operator', 'awaiting_administrator', 'completed', 'blocked', 'failed')
  ),
  CONSTRAINT flaience_provisioning_hash_check CHECK (payload_hash ~ '^[0-9a-f]{64}$'),
  CONSTRAINT flaience_provisioning_payload_check CHECK (jsonb_typeof(payload) = 'object')
);
--> statement-breakpoint
CREATE UNIQUE INDEX flaience_provisioning_request_uq
  ON public.flaience_provisioning_operations (origin, idempotency_key);
--> statement-breakpoint
CREATE UNIQUE INDEX flaience_provisioning_company_uq
  ON public.flaience_provisioning_operations (origin, core_company_id);
--> statement-breakpoint
ALTER TABLE public.flaience_provisioning_operations ENABLE ROW LEVEL SECURITY;
