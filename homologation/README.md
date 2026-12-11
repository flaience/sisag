# Homologação descartável Core → SISAG

Abra a PR no próprio repositório Flaience Core. O check **Core → SISAG homologation** resolve e constrói Core `7b67f8e` e SISAG `7c51b86` no runner hospedado. Se o SISAG for privado, configure `SISAG_HOMOLOGATION_SOURCE_TOKEN` com acesso **somente de leitura ao código do SISAG**, exclusivo do teste. Não use tokens de produção. Nenhuma imagem é publicada.

O Compose não publica portas nem usa volumes, redes ou serviços externos. Os bancos PostgreSQL, o Supabase Auth e os segredos são descartáveis. O teste parte de fixtures mínimas e aplica os arquivos oficiais de migração de provisionamento; não verifica a instalação integral do schema histórico. A falha de transporte é injetada após uma chamada efetiva; a identidade fictícia é confirmada no Auth descartável, sem envio de e-mail.

O resultado **APTO** vale somente para o fluxo técnico no laboratório. O vínculo concluído deve continuar sem licença comercial e sem acesso ao painel. O job sempre tenta remover containers, volumes, rede, imagens próprias e arquivos temporários. Erros de acesso às revisões, build, bootstrap, healthcheck, teste ou limpeza produzem **NÃO APTO**.
