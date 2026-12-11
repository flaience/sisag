#!/usr/bin/env bash
set -euo pipefail
umask 077
root=$(cd "$(dirname "${BASH_SOURCE[0]}")/.." && pwd)
cd "$root"

[[ "${GITHUB_ACTIONS:-}" == true && "${RUNNER_ENVIRONMENT:-}" == github-hosted && "${RUNNER_OS:-}" == Linux ]]
[[ "${CORE_SHA:-}" =~ ^7b67f8e[0-9a-f]{33}$ && "${SISAG_SHA:-}" =~ ^7c51b86[0-9a-f]{33}$ ]]
test "$(git -C official-core rev-parse HEAD)" = "$CORE_SHA"
test "$(git -C official-sisag rev-parse HEAD)" = "$SISAG_SHA"
[[ "$(docker context show)" == default && -z "${DOCKER_HOST:-}" && -z "${DOCKER_CONTEXT:-}" ]]
[[ "$(docker info --format '{{.OSType}}')" == linux ]]
docker compose version
printf 'Core revision: %s\nSISAG revision: %s\n' "$CORE_SHA" "$SISAG_SHA"

export LAB_DIR=$(mktemp -d /tmp/flaience-hml.XXXXXXXX)
project="flhml-${GITHUB_RUN_ID}-${GITHUB_RUN_ATTEMPT}"
export CORE_IMAGE="$project-core:lab" SISAG_IMAGE="$project-sisag:lab"
compose() { docker compose -p "$project" -f homologation/compose.yaml "$@"; }
configured=0
cleanup() {
  local code=$?
  trap - EXIT
  if [[ "$configured" == 1 ]] && ! compose down --volumes --remove-orphans; then
    code=1
    echo 'Failed to remove disposable Compose project.' >&2
  fi
  docker image rm "$CORE_IMAGE" "$SISAG_IMAGE" >/dev/null 2>&1 || true
  if [[ "$LAB_DIR" =~ ^/tmp/flaience-hml\.[a-zA-Z0-9]+$ ]]; then rm -rf -- "$LAB_DIR" || code=1; else code=1; fi
  exit "$code"
}
trap cleanup EXIT
trap 'exit 130' INT
trap 'exit 143' TERM

for var in CORE_ADMIN_PASS SISAG_ADMIN_PASS AUTH_ADMIN_PASS CORE_RUNTIME_PASS SISAG_RUNTIME_PASS AUTH_RUNTIME_PASS LAB_JWT_SECRET; do
  printf -v "$var" '%s' "$(openssl rand -hex 32)"
  export "$var"
done
eval "$(python3 - <<'PY'
import base64, hashlib, hmac, json, os, time
def b64(value):
    return base64.urlsafe_b64encode(value).rstrip(b'=')
for name, role in [('LAB_ANON_KEY', 'anon'), ('LAB_SERVICE_ROLE_KEY', 'service_role')]:
    claims = {'role': role, 'iss': 'http://gateway:8080/auth/v1', 'iat': int(time.time()), 'exp': int(time.time()) + 7200}
    msg = b64(b'{"alg":"HS256","typ":"JWT"}') + b'.' + b64(json.dumps(claims).encode())
    jwt = msg + b'.' + b64(hmac.new(os.environ['LAB_JWT_SECRET'].encode(), msg, hashlib.sha256).digest())
    print(f'export {name}={jwt.decode()}')
PY
)"

install -d -m 755 "$LAB_DIR/client" "$LAB_DIR/sisag" "$LAB_DIR/tls"
openssl rand -hex 32 > "$LAB_DIR/client/create-token"
openssl rand -hex 32 > "$LAB_DIR/client/read-token"
cp "$LAB_DIR/client/"{create-token,read-token} "$LAB_DIR/sisag/"
printf 'postgresql://core_runtime:%s@core-db:5432/core_lab\n' "$CORE_RUNTIME_PASS" > "$LAB_DIR/client/core-url"
openssl req -x509 -newkey rsa:2048 -nodes -days 1 -subj /CN=Flaience-Lab-CA \
  -addext 'basicConstraints=critical,CA:TRUE' -keyout "$LAB_DIR/tls/ca.key" -out "$LAB_DIR/client/ca.crt" 2>/dev/null
for entry in core:core-db gateway:gateway; do
  name=${entry%:*}
  host=${entry#*:}
  printf 'subjectAltName=DNS:%s\nextendedKeyUsage=serverAuth\n' "$host" > "$LAB_DIR/tls/$name.ext"
  openssl req -newkey rsa:2048 -nodes -subj "/CN=$host" -keyout "$LAB_DIR/tls/$name.key" -out "$LAB_DIR/tls/$name.csr" 2>/dev/null
  openssl x509 -req -in "$LAB_DIR/tls/$name.csr" -CA "$LAB_DIR/client/ca.crt" -CAkey "$LAB_DIR/tls/ca.key" \
    -CAcreateserial -days 1 -extfile "$LAB_DIR/tls/$name.ext" -out "$LAB_DIR/tls/$name.crt" 2>/dev/null
done
chmod 444 "$LAB_DIR/client/"* "$LAB_DIR/sisag/"*

echo 'STEP build official images'
docker build -t "$CORE_IMAGE" official-core/apps/api
docker build -t "$SISAG_IMAGE" official-sisag
compose config --quiet
configured=1
compose up -d core-db sisag-db auth-db

psql_lab() {
  local service=$1 database=$2
  shift 2
  compose exec -T "$service" psql -X -q -U postgres -d "$database" -v ON_ERROR_STOP=1 "$@"
}
for service in core-db sisag-db auth-db; do
  for n in {1..45}; do
    if compose exec -T "$service" pg_isready -h 127.0.0.1 -U postgres >/dev/null; then break; fi
    [[ "$n" != 45 ]]
    sleep 1
  done
done
echo 'STEP apply official provisioning migrations to disposable databases'
psql_lab core-db core_lab < official-core/apps/api/tests/sisag-provisioning-fixture.sql
for migration in 0001_sisag_provisioning_foundation.sql 0002_sisag_provisioning_http.sql; do
  psql_lab core-db core_lab < "official-core/apps/api/migrations/$migration"
done
psql_lab core-db core_lab -v password="$CORE_RUNTIME_PASS" < homologation/core-fixture.sql
psql_lab sisag-db sisag_lab < homologation/sisag-fixture.sql
for migration in 0026_flaience_provisioning_operations.sql 0027_flaience_operational_provisioning.sql 0028_flaience_initial_admin_invites.sql; do
  psql_lab sisag-db sisag_lab < "official-sisag/src/drizzle/$migration"
done
psql_lab sisag-db sisag_lab -v password="$SISAG_RUNTIME_PASS" < homologation/sisag-roles.sql
psql_lab auth-db auth_lab -v password="$AUTH_RUNTIME_PASS" <<'SQL'
CREATE ROLE auth_runtime LOGIN PASSWORD :'password';
CREATE SCHEMA auth AUTHORIZATION auth_runtime;
ALTER ROLE auth_runtime IN DATABASE auth_lab SET search_path = auth, public;
CREATE EXTENSION IF NOT EXISTS pgcrypto;
SQL
compose up -d auth sisag core gateway
echo 'STEP execute isolated HTTP end-to-end flow'
compose exec -T core node /lab-driver.cjs
echo 'STEP verify persistence and RLS'
psql_lab sisag-db sisag_lab < homologation/verify.sql
psql_lab core-db core_lab <<'SQL'
DO $$
BEGIN
  ASSERT (SELECT count(*) = 1 AND bool_and(status = 'completed' AND sisag_operation_id IS NOT NULL)
    FROM flaience_provisioning_requests);
  ASSERT (SELECT count(*) = 2 AND count(*) FILTER (WHERE situacao = 'ativo') = 1 FROM flaience_cliente_produtos);
END $$;
SQL
echo 'Laboratory checks passed.'
