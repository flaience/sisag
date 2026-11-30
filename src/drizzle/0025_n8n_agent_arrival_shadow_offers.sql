CREATE TABLE public.n8n_agent_arrival_shadow_offers (
  company_id uuid NOT NULL REFERENCES public.companies(id) ON DELETE CASCADE,
  whatsapp_account_id uuid NOT NULL REFERENCES public.whatsapp_accounts(id) ON DELETE CASCADE,
  sender_key text NOT NULL CHECK (sender_key ~ '^[0-9a-f]{64}$'),
  attendance_date date NOT NULL,
  period_ids uuid[] NOT NULL CHECK (
    cardinality(period_ids) = 0 OR (
    array_ndims(period_ids) = 1
    AND array_lower(period_ids, 1) = 1
    AND cardinality(period_ids) BETWEEN 1 AND 5
    AND array_position(period_ids, NULL::uuid) IS NULL
    )
  ),
  offered_at timestamptz NOT NULL,
  expires_at timestamptz NOT NULL CHECK (
    expires_at > offered_at
    AND expires_at <= offered_at + interval '30 minutes'
  ),
  PRIMARY KEY (company_id, whatsapp_account_id, sender_key)
);
--> statement-breakpoint
ALTER TABLE public.n8n_agent_arrival_shadow_offers ENABLE ROW LEVEL SECURITY;
--> statement-breakpoint
CREATE INDEX n8n_agent_arrival_shadow_offers_expiry_idx
  ON public.n8n_agent_arrival_shadow_offers (expires_at);
