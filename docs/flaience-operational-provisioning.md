# Executor operacional Flaience → SISAG

O POST da Core apenas registra `accepted`. Um administrador da plataforma SISAG aciona **uma operação por vez**. O GET já existente da Core continua devolvendo estado, motivo e os UUIDs locais, sem devolver dados do administrador ou informações de auditoria.

```http
POST /api/platform/provisioning/flaience/<operationId>/execute
Authorization: Bearer <JWT Supabase humano de administrador da plataforma SISAG>
Content-Type: application/json

{"coreTenantId":"<UUID externo do tenant>"}
```

Não aceita token da Core, cookie implícito nem papel operacional de uma empresa. Não enviar JWT por chat ou gravá-lo em logs. A ação não é agendada. Para um registro antigo em `blocked / OPERATIONAL_PROVISIONING_NOT_CONFIGURED`, é necessário também `"confirmLegacyBlocked": true` nessa chamada individual. Outros bloqueios e estados avançados não são retomados. Operações antigas já persistidas como bloqueadas na Core podem exigir reconciliação do estado local da Core, pois seu cliente HTTP não agenda polling de um bloqueio.

O executor valida o escopo e o hash do pedido salvo. Em uma transação READ COMMITTED, bloqueia a operação e serializa empresas do mesmo tenant externo. Os índices únicos dos mapeamentos são a última proteção contra duplicação. A transação cria o tenant **inativo**, a empresa e seus mapeamentos, registra quem executou e grava `awaiting_operator / ADMIN_INVITE_REQUIRES_OPERATOR`. Repetir a mesma ação devolve os mesmos IDs. Uma falha técnica reverte os passos locais e retorna 503; o administrador pode repetir a mesma operação. Não há chamada externa dentro da transação.

Um CNPJ existente sem mapeamento nunca autoriza reaproveitamento automático. A operação fica em `awaiting_operator / LEGACY_TENANT_REVIEW_REQUIRED`, sem criar empresa. Divergências de mapeamento ou de documento também exigem análise, sem mudar propriedade ou vínculo preexistente.

**Administrador inicial:** o executor não emite convite. Após a preparação, o administrador da plataforma pode emitir um convite individual pelo [fluxo seguro de aceite](./flaience-initial-admin.md). Esse fluxo não reutiliza o aceite legado, não cria usuário, não ativa contrato e não escreve na Core.

A migração aditiva `0027_flaience_operational_provisioning.sql` depende de `0026` e não atualiza operações antigas. Conferir permissões do backend nas tabelas com RLS em homologação. O teste PostgreSQL é opt-in via `SISAG_PROVISIONING_TEST_DATABASE_URL`, somente no banco descartável local `sisag_provisioning_test` em loopback com porta explícita. Testa concorrência por operação e tenant, isolamento, rollback após falha parcial, retomada explícita de bloqueio e conflito fiscal.
