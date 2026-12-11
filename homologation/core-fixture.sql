CREATE ROLE core_runtime LOGIN PASSWORD :'password';
GRANT USAGE ON SCHEMA public TO core_runtime;
GRANT SELECT ON flaience_cliente_produtos, flaience_empresas TO core_runtime;
GRANT SELECT, INSERT ON flaience_provisioning_requests TO core_runtime;
GRANT UPDATE (
  status, attempts, last_attempt_at, updated_at, sisag_operation_id, sisag_location,
  sisag_state, sisag_reason_code, next_poll_at, last_http_status, last_error_code,
  dispatch_lease_id, dispatch_lease_until
) ON flaience_provisioning_requests TO core_runtime;
INSERT INTO flaience_clientes (id, cnpj) VALUES
  ('10000000-0000-4000-8000-000000000001', NULL),
  ('10000000-0000-4000-8000-000000000002', NULL);
INSERT INTO flaience_cliente_produtos (id, cliente_id, produto, situacao) VALUES
  (gen_random_uuid(), '10000000-0000-4000-8000-000000000001', 'sisag', 'ativo'),
  (gen_random_uuid(), '10000000-0000-4000-8000-000000000002', 'sisag', 'inativo');
INSERT INTO flaience_empresas (id, cliente_id, nome) VALUES
  ('20000000-0000-4000-8000-000000000001', '10000000-0000-4000-8000-000000000001', 'Empresa ficticia A'),
  ('20000000-0000-4000-8000-000000000002', '10000000-0000-4000-8000-000000000002', 'Empresa ficticia B');
