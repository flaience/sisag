const assert = require('node:assert/strict');
const { randomBytes, randomUUID } = require('node:crypto');
const { readFileSync } = require('node:fs');
const { setTimeout: sleep } = require('node:timers/promises');
require('/app/node_modules/reflect-metadata');
const { Pool } = require('/app/node_modules/pg');
const base = '/app/dist/provisioning/';
const { getProvisioningPostgresConfig } = require(base + 'provisioning-postgres.config');
const { PostgresProvisioningRepository } = require(base + 'postgres-provisioning.repository');
const { ProvisioningService } = require(base + 'provisioning.service');
const { PostgresProvisioningDispatchStore } = require(base + 'postgres-provisioning-dispatch.store');
const { ProvisioningDispatchService } = require(base + 'provisioning-dispatch.service');
const { readSisagHttpConfig, SisagProvisioningHttpClient } = require(base + 'sisag-provisioning-http');

const api = 'https://gateway:8443';
const auth = 'http://gateway:8080/auth/v1';
const provisionings = '/api/v1/integrations/flaience/provisionings';
const clientA = '10000000-0000-4000-8000-000000000001';
const clientB = '10000000-0000-4000-8000-000000000002';
const companyA = '20000000-0000-4000-8000-000000000001';
const companyB = '20000000-0000-4000-8000-000000000002';
const create = readFileSync('/lab/create-token', 'utf8').trim();
const read = readFileSync('/lab/read-token', 'utf8').trim();
let stage = 'readiness';

async function ready(url) {
  for (let i = 0; i < 60; i++) {
    try {
      const r = await fetch(url, { redirect: 'error', signal: AbortSignal.timeout(1500) });
      if (r.ok) { await r.arrayBuffer(); return; }
    } catch { /* containers may not have started yet */ }
    await sleep(1000);
  }
  throw new Error('readiness timeout');
}

async function call(url, token, method, payload, status, headers = {}) {
  const response = await fetch(url, {
    method, redirect: 'error', signal: AbortSignal.timeout(5000),
    headers: { authorization: `Bearer ${token}`, 'content-type': 'application/json', ...headers },
    body: payload === undefined ? undefined : JSON.stringify(payload),
  });
  assert.equal(response.status, status, `unexpected HTTP response in ${stage}: ${response.status}`);
  return { location: response.headers.get('location'), body: await response.json() };
}

async function testIdentity(email, operator = false) {
  const serviceRole = process.env.LAB_SERVICE_ROLE_KEY;
  assert.ok(serviceRole);
  const password = randomBytes(24).toString('hex') + 'Aa#';
  const options = { email, password, email_confirm: true };
  if (operator) options.app_metadata = { platform_role: 'admin' };
  const creation = await fetch(auth + '/admin/users', {
    method: 'POST', redirect: 'error', signal: AbortSignal.timeout(5000),
    headers: { authorization: `Bearer ${serviceRole}`, 'content-type': 'application/json' },
    body: JSON.stringify(options),
  });
  assert.ok([200, 201].includes(creation.status), `Auth admin status ${creation.status}`);
  await creation.arrayBuffer();
  const login = await fetch(auth + '/token?grant_type=password', {
    method: 'POST', redirect: 'error', signal: AbortSignal.timeout(5000),
    headers: { 'content-type': 'application/json' }, body: JSON.stringify({ email, password }),
  });
  assert.equal(login.status, 200);
  const body = await login.json();
  assert.equal(body.user.email, email);
  assert.ok(body.user.email_confirmed_at);
  assert.ok(body.access_token);
  return body.access_token;
}

async function main() {
  await ready(auth + '/health');
  await ready(api + '/api/health');
  await ready('http://127.0.0.1:3000/health');

  const pool = new Pool(getProvisioningPostgresConfig());
  const repo = new PostgresProvisioningRepository();
  const prepare = new ProvisioningService(repo);
  const store = new PostgresProvisioningDispatchStore(pool);
  const config = readSisagHttpConfig();
  const dispatch = new ProvisioningDispatchService(store, new SisagProvisioningHttpClient(config));
  try {
    stage = 'commercial eligibility and least privilege';
    const connection = await pool.query('SELECT current_database() AS db, current_user AS role, ssl FROM pg_stat_ssl WHERE pid = pg_backend_pid()');
    assert.deepEqual(connection.rows, [{ db: 'core_lab', role: 'core_runtime', ssl: true }]);
    await assert.rejects(pool.query("UPDATE flaience_cliente_produtos SET situacao = 'ativo' WHERE false"), { code: '42501' });
    const payload = {
      coreTenantId: clientA, coreCompanyId: companyA,
      tenant: { legalName: 'Fixture Ltda', taxIdentifier: '12345678000195' },
      company: { displayName: 'Fixture A' },
      initialAdministrator: { email: 'owner@example.test', displayName: 'Pessoa Ficticia' },
    };
    await assert.rejects(prepare.prepare({ ...payload, coreTenantId: clientB, coreCompanyId: companyB }, randomUUID()), { status: 403 });
    await assert.rejects(prepare.prepare({ ...payload, coreCompanyId: companyB }, randomUUID()), { status: 403 });
    const key = randomUUID();
    const pending = await prepare.prepare(payload, key);
    const scope = { requestId: pending.id, clienteId: clientA, empresaId: companyA };
    assert.equal(await dispatch.advance({ ...scope, empresaId: companyB }), 'not_claimed');
    assert.equal((await prepare.prepare(payload, key)).id, pending.id);

    stage = 'service credentials, lost response and replay';
    const headers = { 'idempotency-key': key };
    await call(api + provisionings, read, 'POST', payload, 403, headers);
    await call(api + provisionings, randomBytes(32).toString('hex'), 'POST', payload, 401, headers);
    let firstOperationId;
    let firstStatus;
    const lossy = new ProvisioningDispatchService(store, new SisagProvisioningHttpClient(config, async (url, init) => {
      assert.equal(init.headers['Idempotency-Key'], key);
      const response = await fetch(url, init);
      firstStatus = response.status;
      const remote = await response.json();
      firstOperationId = remote.operationId;
      throw new Error('simulated lost response after real SISAG commit');
    }));
    assert.equal(await lossy.advance(scope), 'persisted');
    assert.equal(firstStatus, 202);
    assert.ok(firstOperationId);
    const pendingAfterLoss = await dispatch.status(scope);
    assert.equal(pendingAfterLoss.status, 'pending');
    assert.equal(pendingAfterLoss.sisag_operation_id, null);
    await sleep(5500);
    assert.equal(await dispatch.advance(scope), 'persisted');
    const registered = await dispatch.status(scope);
    assert.equal(registered.last_http_status, 200);
    assert.equal(registered.status, 'accepted');
    assert.equal(registered.sisag_operation_id, firstOperationId);
    const getPath = `${provisionings}/${firstOperationId}?coreTenantId=${clientA}`;
    assert.equal(registered.sisag_location, getPath);
    await call(api + getPath, create, 'GET', undefined, 403);
    await call(api + getPath.replace(clientA, clientB), read, 'GET', undefined, 404);
    await call(api + provisionings, create, 'POST', { ...payload, company: { displayName: 'Alterada' } }, 409, headers);
    await call(api + provisionings, create, 'POST', payload, 409, { 'idempotency-key': randomUUID() });

    stage = 'operator and concurrent tenant setup';
    const operator = await testIdentity('operator@example.test', true);
    const recipient = await testIdentity(payload.initialAdministrator.email);
    const outsider = await testIdentity('other@example.test');
    const operatorPath = `/api/platform/provisioning/flaience/${firstOperationId}`;
    await call(api + operatorPath + '/execute', operator, 'POST', { coreTenantId: clientB }, 404);
    const executions = await Promise.all([1, 2].map(() =>
      call(api + operatorPath + '/execute', operator, 'POST', { coreTenantId: clientA }, 200)));
    const [one, two] = executions.map(result => result.body);
    assert.equal(Number(one.executed) + Number(two.executed), 1);
    assert.equal(one.state, 'awaiting_operator');
    assert.equal(one.reasonCode, 'ADMIN_INVITE_REQUIRES_OPERATOR');
    assert.ok(one.tenantId && one.companyId);
    assert.equal(one.tenantId, two.tenantId);
    assert.equal(one.companyId, two.companyId);

    stage = 'verified invite and acceptance';
    const inv = await call(api + operatorPath + '/initial-admin-invite', operator, 'POST', { coreTenantId: clientA }, 201);
    assert.equal(inv.body.state, 'awaiting_administrator');
    const duplicate = await call(api + operatorPath + '/initial-admin-invite', operator, 'POST', { coreTenantId: clientA }, 409);
    assert.equal(duplicate.body.token, undefined);
    const accept = api + '/api/v1/provisioning/flaience/initial-admin/accept';
    const claim = { operationId: firstOperationId, token: inv.body.token };
    await call(accept, outsider, 'POST', claim, 404);
    const receipts = await Promise.all([1, 2].map(() => call(accept, recipient, 'POST', claim, 200)));
    for (const receipt of receipts) {
      assert.equal(receipt.body.state, 'completed');
      assert.equal(receipt.body.commercialActivation, 'not_performed');
    }
    await call(api + '/api/v1/people', recipient, 'GET', undefined, 401);

    stage = 'manual reconciliation and commercial block';
    const unavailable = new ProvisioningDispatchService(store, new SisagProvisioningHttpClient(config, async () => {
      throw new Error('simulated transport failure');
    }));
    assert.equal(await unavailable.reconcile(scope), 'check_failed');
    assert.equal((await dispatch.status(scope)).status, 'accepted');
    assert.equal(await dispatch.reconcile({ ...scope, clienteId: clientB }), 'not_claimed');
    assert.equal(await dispatch.reconcile(scope), 'reconciled');
    const final = await dispatch.status(scope);
    assert.equal(final.status, 'completed');
    assert.equal(final.sisag_operation_id, firstOperationId);
    assert.equal(final.last_error_code, null);
    assert.equal(final.next_poll_at, null);
    const remote = await call(api + getPath, read, 'GET', undefined, 200);
    assert.equal(remote.body.commercialActivation, 'not_performed');
    assert.equal(remote.body.state, 'completed');
    assert.equal(remote.body.token, undefined);
    console.log('PASS: authorized request, HTTP replay, scoped execution, invite, acceptance, reconciliation, commercial block');
  } finally {
    await Promise.all([pool.end(), repo.onModuleDestroy()]);
  }
}

main().catch(error => {
  // Handler errors are not logged: responses/configuration can include secrets.
  const detail = /^unexpected HTTP response in [a-zA-Z ,]+: \d+$/.test(error.message) ? error.message : error.code ?? error.name;
  console.error(`FAIL [${stage}]: ${detail}`);
  process.exitCode = 1;
});
