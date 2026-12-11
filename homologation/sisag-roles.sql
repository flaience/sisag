CREATE ROLE sisag_runtime LOGIN PASSWORD :'password';
CREATE ROLE lab_rls_probe NOLOGIN;
GRANT USAGE ON SCHEMA public TO sisag_runtime, lab_rls_probe;
GRANT SELECT, INSERT ON tenants, companies, profiles, company_users TO sisag_runtime;
GRANT UPDATE (name) ON companies TO sisag_runtime;
GRANT SELECT, INSERT, UPDATE ON flaience_provisioning_operations, flaience_initial_admin_invites TO sisag_runtime;
GRANT SELECT, INSERT ON flaience_provisioning_tenant_bindings, flaience_provisioning_company_bindings TO sisag_runtime;
-- PostgreSQL row-level SHARE locks also require UPDATE on at least one column.
GRANT UPDATE (origin) ON flaience_provisioning_tenant_bindings, flaience_provisioning_company_bindings TO sisag_runtime;
DO $$
DECLARE t text;
BEGIN
  FOREACH t IN ARRAY ARRAY['flaience_provisioning_operations','flaience_provisioning_tenant_bindings',
    'flaience_provisioning_company_bindings','flaience_initial_admin_invites']
  LOOP
    EXECUTE format('CREATE POLICY lab_runtime ON public.%I TO sisag_runtime USING (true) WITH CHECK (true)', t);
    EXECUTE format('GRANT SELECT, INSERT ON public.%I TO lab_rls_probe', t);
  END LOOP;
END
$$;
