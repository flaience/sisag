DO $$
BEGIN
  ASSERT (SELECT count(*) = 4 FROM pg_class
    WHERE relnamespace = 'public'::regnamespace AND relrowsecurity AND relname IN (
      'flaience_provisioning_operations','flaience_provisioning_tenant_bindings',
      'flaience_provisioning_company_bindings','flaience_initial_admin_invites'));
  ASSERT NOT (SELECT rolsuper OR rolbypassrls FROM pg_roles WHERE rolname = 'sisag_runtime');
  ASSERT (SELECT count(*) = 1 AND bool_and(NOT is_active) FROM tenants);
  ASSERT (SELECT count(*) = 1 FROM companies);
  ASSERT (SELECT count(*) = 1 FROM flaience_provisioning_tenant_bindings);
  ASSERT (SELECT count(*) = 1 FROM flaience_provisioning_company_bindings);
  ASSERT (SELECT count(*) = 1 AND bool_and(state = 'completed') FROM flaience_provisioning_operations);
  ASSERT (SELECT count(*) = 1 FROM profiles);
  ASSERT (SELECT count(*) = 1 AND bool_and(role = 'owner' AND is_active) FROM company_users);
  ASSERT (SELECT count(*) = 1 AND bool_and(consumed_at IS NOT NULL AND consumed_by_user_id IS NOT NULL)
    FROM flaience_initial_admin_invites);
  ASSERT EXISTS (
    SELECT 1 FROM company_users u JOIN flaience_provisioning_operations o
    ON u.company_id = o.company_id AND u.tenant_id = o.tenant_id
    JOIN flaience_initial_admin_invites i ON i.operation_id = o.id AND i.consumed_by_user_id = u.user_id);
END $$;
SET ROLE lab_rls_probe;
DO $$
BEGIN
  ASSERT (SELECT count(*) = 0 FROM flaience_provisioning_operations);
  ASSERT (SELECT count(*) = 0 FROM flaience_provisioning_tenant_bindings);
  ASSERT (SELECT count(*) = 0 FROM flaience_provisioning_company_bindings);
  ASSERT (SELECT count(*) = 0 FROM flaience_initial_admin_invites);
  BEGIN
    INSERT INTO flaience_provisioning_tenant_bindings (origin, core_tenant_id, tenant_id)
    VALUES ('lab-rls-probe', gen_random_uuid(), gen_random_uuid());
    RAISE EXCEPTION 'RLS write unexpectedly accepted';
  EXCEPTION WHEN insufficient_privilege THEN NULL;
  END;
END $$;
RESET ROLE;
