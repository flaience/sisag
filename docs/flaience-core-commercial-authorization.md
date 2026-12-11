# Autorização comercial SISAG pela Flaience Core

O SISAG exige identidade Supabase validada, uma única associação operacional ativa
com papel `owner` ou `admin` e bindings Core de empresa e tenant correspondentes.
Para empresas gerenciadas pela Core, o fallback comercial legado nunca é usado.
As empresas legadas sem bindings continuam no fluxo anterior. O endpoint de
contexto e os guards de sessão compartilham a mesma decisão.

A Core responde a `GET /internal/entitlements/sisag?coreTenantId=<uuid>&coreCompanyId=<uuid>`.
O tenant externo é o ID do cliente Core, como no provisionamento. A empresa deve
pertencer a esse cliente. A Core consulta o contrato SISAG em
`flaience_cliente_produtos`: só concede para uma contratação única, ativa e
dentro das datas de vigência quando preenchidas. A licença é por cliente;
uma empresa somente é elegível quando a Core confirma que pertence a ele.
O estado do provisionamento não é condição comercial, nem altera a licença.

A resposta HTTP 200 tem `product`, `coreTenantId`, `coreCompanyId` e `allowed`.
O SISAG confere o escopo retornado, não armazena concessões, limita a consulta a
2,5 s e rejeita redirecionamentos. Falha, ausência ou negação mantêm o bloqueio.
Revogação entra em vigor na próxima verificação; não cancela trabalho já em curso.
O log do SISAG registra empresa local e resultado sem tokens ou dados pessoais.

Configure `FLAIENCE_CORE_ENTITLEMENT_URL` no SISAG com a origem HTTPS da Core e
`FLAIENCE_SISAG_ENTITLEMENT_TOKEN_FILE` em cada serviço com o caminho de um
segredo dedicado e compartilhado **apenas** entre essas duas pontas.
Na Core, o backend de licenças deve ser `postgres` e seu papel precisa ler
`flaience_cliente_produtos` (cliente, produto, situação e datas) e
`flaience_empresas` (empresa e cliente) sob as políticas existentes.
Sem migração, escrita comercial, ativação automática, mudanças em convites
ou substituição de credenciais de WhatsApp/n8n.
