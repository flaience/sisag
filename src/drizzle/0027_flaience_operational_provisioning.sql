CREATE TABLE public.flaience_provisioning_tenant_bindings (
  origin text NOT NULL,
  core_tenant_id uuid NOT NULL,
  tenant_id uuid NOT NULL UNIQUE REFERENCES public.tenants(id)
);
--> statement-breakpoint
CREATE UNIQUE INDEX flaience_provisioning_tenant_binding_uq
  ON public.flaience_provisioning_tenant_bindings (origin, core_tenant_id);
--> statement-breakpoint
ALTER TABLE public.flaience_provisioning_tenant_bindings ENABLE ROW LEVEL SECURITY;
--> statement-breakpoint
CREATE TABLE public.flaience_provisioning_company_bindings (
  origin text NOT NULL,
  core_company_id uuid NOT NULL,
  company_id uuid NOT NULL UNIQUE REFERENCES public.companies(id)
);
--> statement-breakpoint
CREATE UNIQUE INDEX flaience_provisioning_company_binding_uq
  ON public.flaience_provisioning_company_bindings (origin, core_company_id);
--> statement-breakpoint
ALTER TABLE public.flaience_provisioning_company_bindings ENABLE ROW LEVEL SECURITY;
--> statement-breakpoint
ALTER TABLE public.flaience_provisioning_operations
  ADD COLUMN executed_by_user_id uuid,
  ADD COLUMN executed_at timestamptz;
