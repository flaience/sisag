# Flaience Core → SISAG: registro de provisionamento v1

A API da Core registra a solicitação e permite consultar seu estado. Uma operação nova fica em `accepted`; o HTTP 202 confirma apenas o registro. O [executor operacional](./flaience-operational-provisioning.md) é separado, acionado manualmente por administrador da plataforma SISAG. Ele não é chamado pelo POST da Core. Operações antigas em `blocked / OPERATIONAL_PROVISIONING_NOT_CONFIGURED` não mudam sem ação explícita.

O provisionamento comercial atual do SISAG exige tenant preexistente e trata assinaturas locais. O aceite legado de convite cria uma identidade Supabase antes de gravar vínculos em operações separadas. Nenhum dos dois é reutilizado para conceder acesso. O executor operacional, a associação legada auditada, o aceite atômico e a autorização comercial no painel e APIs são pré-requisitos para ativar operações efetivas. Os estados desta API são independentes dos estados da assinatura comercial.

## Autenticação

- Somente HTTPS na borda. Configurar **duas** credenciais aleatórias exclusivas, base64url, com pelo menos 32 bytes de entropia: `FLAIENCE_CORE_PROVISIONING_CREATE_TOKEN` e `FLAIENCE_CORE_PROVISIONING_READ_TOKEN` (ou os respectivos `_FILE`). Não compartilhar com login, n8n, webhooks ou licenciamento. Ambas devem ser distintas.
- O token de criação tem escopo `provisioning:create`; o de leitura tem `provisioning:read`. O namespace `flaience-core` é estável e determinado pelo servidor. O serviço Core é autorizado para os tenants sob sua responsabilidade; a Core deve autorizar a operação do seu lado antes de chamar o SISAG. O identificador no corpo/URL não é credencial, nem concede acesso de usuário.
- A consulta exige origem, `coreTenantId` e `operationId` no mesmo predicado; use o `Location` devolvido pelo POST. Consulta em outro tenant retorna o mesmo 404 de uma operação ausente. Esta API não deve ser exposta como proxy para usuários da Core.

## Exemplo

```http
POST /api/v1/integrations/flaience/provisionings
Authorization: Bearer <token-de-criacao>
Idempotency-Key: 513b6a65-5029-4f65-9d65-5ad17994003d
Content-Type: application/json

{
  "coreTenantId": "9a4288e8-adf9-41a8-a6cc-d00847e09c46",
  "coreCompanyId": "a98c379e-0263-4696-a6e3-785c47d40649",
  "tenant": { "legalName": "Empresa Exemplo Ltda", "taxIdentifier": "12345678000195" },
  "company": { "displayName": "Empresa Exemplo" },
  "initialAdministrator": { "email": "admin@example.com", "displayName": "Administrador" }
}
```

```http
HTTP/1.1 202 Accepted
Location: /api/v1/integrations/flaience/provisionings/a08c96ba-4dc3-44a8-a246-dff92aa2e646?coreTenantId=9a4288e8-adf9-41a8-a6cc-d00847e09c46
Cache-Control: no-store

{
  "operationId": "a08c96ba-4dc3-44a8-a246-dff92aa2e646",
  "coreTenantId": "9a4288e8-adf9-41a8-a6cc-d00847e09c46",
  "coreCompanyId": "a98c379e-0263-4696-a6e3-785c47d40649",
  "tenantId": null,
  "companyId": null,
  "state": "accepted",
  "reasonCode": null,
  "contractVersion": "1",
  "commercialActivation": "not_performed",
  "createdAt": "2026-12-10T15:00:00.000Z",
  "updatedAt": "2026-12-10T15:00:00.000Z"
}
```

Faça `GET` no caminho exato de `Location`, com o token de leitura. A consulta retorna 200 com a mesma representação; não retorna dados do convite, do administrador ou o corpo persistido.

## Validação, repetição e falhas

Aceita apenas JSON UTF-8 de até 16 KiB, com o formato acima, campos estritos, UUIDs e CNPJ numérico de 14 dígitos com verificadores válidos. UUIDs/e-mail são normalizados em minúsculas e nomes têm espaços externos removidos antes do hash. Os campos do exemplo inválido com final `99` seriam rejeitados. O contrato de entrada segue o corpo v1 da Core, sem exigir campo adicional de versão no pedido.

- Mesma origem, chave e conteúdo normalizado: 200 com a mesma operação. Após timeout ou 503, repetir com a mesma chave.
- Mesma chave com conteúdo diferente: 409 `IDEMPOTENCY_KEY_REUSED`. Outra chave para empresa já registrada: 409 `EXTERNAL_ACCOUNT_CONFLICT`, inclusive quando se tenta mudar o tenant.
- 400 para entrada inválida; 401 para credencial ausente/incorreta; 403 para escopo errado; 413 para tamanho excedido; 415 para tipo incorreto; 503 se faltar configuração ou a persistência estiver indisponível. Erros têm formato `{"error":{"code":"...","retryable":false}}`; 503 é retentável.
- Dois índices únicos no PostgreSQL arbitram concorrência; a consulta do vencedor roda em um novo comando na transação READ COMMITTED. Não excluir registros de idempotência sem manter a reserva externa da empresa.
- A tabela usa RLS e não define políticas para usuários/web. Verificar privilégios do papel PostgreSQL usado pelo backend em homologação antes de habilitar os tokens. Restringir a leitura do payload, que contém dados de contato.

## Validação e habilitação futura

A migração aditiva `src/drizzle/0026_flaience_provisioning_operations.sql` segue o padrão SQL versionado da instalação; não é executada pelo endpoint. Verificar numeração na main atual e aplicar primeiro apenas em banco descartável. Para rodar o teste concorrente, configure `SISAG_PROVISIONING_TEST_DATABASE_URL` somente para PostgreSQL **local** em `127.0.0.1`, com porta explícita e banco `sisag_provisioning_test`. O teste cria e remove exclusivamente um schema isolado de nome aleatório. Sem essa variável, ele é ignorado; os testes HTTP e do repositório rodam com mocks.

Vocabulário de estados: `accepted`, `processing`, `awaiting_operator`, `awaiting_administrator`, `completed`, `blocked` e `failed`. O executor manual avança para `awaiting_operator`. A emissão individual e o [aceite do administrador](./flaience-initial-admin.md) avançam para `awaiting_administrator` e `completed`, sem ativar o produto. A Core não recebe credencial para executar essas ações.
