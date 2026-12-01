# Contexto do sistema (leia antes de mexer)

Sistema interno da **Lucminas Empilhadeiras** (locação de empilhadeiras, Contagem/MG).
Começou como "Envio de Faturas" e vai crescer para o sistema da empresa toda
(ordens de serviço, frota/equipamentos, operação). Quem conduz: Júlia (juliamaria@lucminas.com.br).
Toda a comunicação com o time é em **português**, sem jargão técnico, com passo a passo exato.

## Pessoas e perfis
| Pessoa | Login | Perfil | O que faz |
|---|---|---|---|
| Júlia | juliamaria@lucminas.com.br | admin | administra o sistema (Usuários e permissões) |
| Angelise ("Angeli") | lucminas@lucminas.com.br | financeiro | faturas, envio, aprova alterações de Operações |
| Júnior | locacao@lucminas.com.br | operacoes | movimentações, conferência de frotas, oficina; **não** vê somas de valores; alterações de cadastro vão para aprovação |

Técnicos (a cadastrar, perfil `tecnico`): Eduardo Silva, Eduardo DLuca ("Dudu"), Eneiton, Fabrício. Dono: perfil `diretoria`.

Permissões (desde nov/2026): tabela `perfis` (migração 13) com nível por aba — 0 não vê, 1 vê, 2 edita —
e "vê valores". Lista de abas em `api/src/permissoes.ts` (servidor, confere toda rota com `exigir(nivel, ...abas)`)
e `web/src/lib/acesso.ts` (menu, rotas, tela). A Júlia muda tudo na tela **Usuários e permissões**.
Regras: quem tem `aprovacoes` = 2 registra direto; os outros mandam para aprovação. Valor de cada frota só vai
para quem vê valores ou faz Conferência (o técnico recebe 0). O servidor nunca deixa o sistema sem administrador.

## Arquitetura
- `web/` React 19 + Vite + TypeScript + Tailwind 3, HashRouter. `VITE_API=http` usa a API real;
  sem ela roda o modo demonstração (`web/src/api/mock.ts`, usado no GitHub Pages).
- `api/` Node 22 + Fastify 5 + better-sqlite3 (SQLite). Migrações **só por acréscimo** no array
  `MIGRACOES` de `api/src/db.ts` (`PRAGMA user_version`). Nunca editar migração já publicada.
- Valores em **centavos** (inteiros). Datas como texto `AAAA-MM-DD`.
- Log de alterações: tabela `historico_clientes` (campo `area`), exibido na aba Registro.
- E-mail: UOL Mail Pro, conta financeiro@lucminas.com.br. SMTP smtps.uhserver.com:465, IMAP
  imap.uhserver.com:993, pasta "Itens Enviados". Senha **só no servidor** (`/opt/faturas-dados/email-conta.json`,
  gravada por `deploy/configurar-email.sh`). Toda conexão IMAP passa por `naFilaImap` + `comPrazo` +
  `semQuedas` (um erro de socket sem listener derrubava o servidor).
- Monitor da caixa de entrada (`api/src/monitor.ts`) a cada 5 min: devoluções e confirmações de leitura.

## Servidor e publicação
- VPS Hostinger (Ubuntu 24.04), IP 187.41.106.94, domínio **faturas.lucminas.com.br** (DNS no Registro.br).
- Código em `/opt/faturas`, dados em `/opt/faturas-dados` (banco `faturas.db`, PDFs enviados em `envios/`).
- Docker compose: `caddy` (HTTPS automático) + `api`. Timer systemd `faturas-atualizar` puxa o GitHub
  a cada 5 min e roda `deploy/atualizar.sh` (testes + build). Push na `main` = publicado em até 5 min.
- A tela se recarrega sozinha quando sai versão nova (`web/src/lib/versao.ts`).
- Comandos no terminal do servidor (Web console da Hostinger):
  - `bash /opt/faturas/deploy/atualizar.sh` — publicar agora
  - `bash /opt/faturas/deploy/usuario.sh criar email "Nome" --chamar Apelido --senha [--perfil operacoes]`
  - `bash /opt/faturas/deploy/usuario.sh listar | senha | perfil | desativar | reativar`
  - `bash /opt/faturas/deploy/configurar-email.sh` — guardar/trocar a senha do e-mail

## Como testar localmente
- `cd api && npx vitest run` / `cd web && npx vitest run && npx tsc -b`
- Ponta a ponta: API com `BANCO=<arquivo> COOKIE_SEGURO=0 npx tsx src/servidor.ts`, web com
  `VITE_API=http npx vite build && npx vite preview --port 4174` (proxy de /api para :3333), Playwright.

## Regras combinadas com a Júlia
- Não preencher datas de faturamento/locação automaticamente (só sugerir; a pessoa confirma).
- Não subir dados reais de clientes/planilhas para o repositório (é público).
- Nunca pedir senha de root nem senha de e-mail no chat.
- Commits terminam com as linhas de coautoria do Claude.
- Antes de mudanças grandes, mostrar o plano e esperar aprovação.

## Módulos hoje
Envio do mês (lote de PDFs → e-mail), Calendário (faturas + fim de locação), Frotas (relação, oficina,
relatório PDF, Excel), Clientes, Solicitações, Movimentações (locação/troca/devolução), Conferência
(mensal de frotas), Aprovações, Histórico (envios, leitura, devolução), Registro, Configurações (texto do e-mail).

## Equipamentos (fase 2, nov/2026)
Tabela `equipamentos` (ficha em JSON por frota, campos em `api/src/equipamentos.ts`) e `historico_pecas`
(Auvo; importar de novo substitui a origem 'auvo'). Locação continua em `clientes.frotas`; a situação
(locada/oficina/disponível/reservada/baixada) é calculada em `web/src/lib/equipamentos.ts`.
Importação do Quadro Geral pela tela (`components/ImportarQuadro.tsx` + `lib/quadroGeral.ts`); o leitor
`lib/xlsxLeve.ts` existe porque a aba do Auvo declara 16 mil colunas e trava o read-excel-file.
Na Programação, "DUDU" = Eduardo DLuca e "EDUARDO" = Eduardo Silva; no Auvo, "Eduardo" fica como está (não dá para saber).

## Painel de manutenção (fase 3, nov/2026)
Rota `/manutencao`, aba de permissão `manutencao` (perfis antigos ganham o nível padrão de abas novas
automaticamente em `permissoes.ts`). Regras em Configurações (`manutencao.tipos`, `manutencao.perifericos`, JSON
validado em `api/src/manutencao.ts`). Status da linha = visita (dias desde a última > intervalo) e preventiva
(horas faltam < 0); periféricos vencidos aparecem à parte. Pendências: tabela `pendencias` (migração 15);
reimportar a planilha troca só as abertas de origem 'planilha' e não reabre as resolvidas. Registrar visita
grava na ficha e lança no histórico com origem 'sistema' (a importação do Auvo não apaga).

## App do dono (fase 4, nov/2026)
Rota `/app` (fora do Layout, layout de celular com abas Hoje, Buscar, Dinheiro, Gastos, Avisos), aba de permissão
`appDono` (só Administrador e Diretoria). Quem só consulta (sem nível 2 nas abas de trabalho) abre direto em `/app`.
Busca em linguagem falada: `web/src/lib/buscaDono.ts` ("motor de partida frota 40"). Gastos por frota:
`GET /api/historico-pecas/por-frota?desde=`. Instalável no celular (manifest + ícones em `web/public`).
Dono: Arnaldo, arnaldo@lucminas.com.br, perfil diretoria.

## Ordens de serviço (fase 5, nov/2026)
Tabela `ordens` (migração 16), módulo `api/src/ordens.ts`, aba de permissão `ordens`. Fluxo: aberta → agendada →
execução (check-in com GPS) ⇄ aguardando peça → concluída (técnico) → encerrada (escritório: atualiza ficha,
histórico origem 'os', fecha a pendência; manda o PDF ao cliente pelo e-mail da empresa via `envio.enviarAvulso`).
Técnico (ordens 2 sem manutencao 2) só vê as dele e abre direto em `/campo` (celular). Escritório: `/ordens`.
Fotos e assinatura em `/opt/faturas-dados/ordens/<id>/`. PDF gerado no navegador (`web/src/lib/ordens.ts`).
Sem internet: fila no IndexedDB (`web/src/lib/filaOffline.ts`), service worker `web/public/sw.js`, e o último
usuário fica guardado para abrir sem sinal. Checklists por tipo em `CHECKLISTS` (código).
Relatório ao cliente desligado por padrão (config `os.relatorioCliente`, Configurações → Manutenção).
Modelos de OS (migração 17, `api/src/modelos.ts`, tela `/modelos-os`): cada tipo de OS com seu formulário
(seção, checklist, sim/não, texto, número, lista, múltipla, data, foto), horímetro/assinatura/fotos mínimas
configuráveis. A OS guarda uma cópia do formulário (`execucao.formulario`) e as respostas (`execucao.respostas`);
mudar o modelo não mexe nas OS já abertas. OS antigas seguem com o `checklist` fixo.
Cópias do banco: uma por dia em `/opt/faturas-dados/copias` (30 dias) + botão de baixar (Usuários e permissões).

## Serviços externos (fase 6, nov/2026)
Tabela `servicos_externos` (migração 18), módulo `api/src/externos.ts`, aba de permissão `externos`, tela `/externos`
(quadro por etapa). Etapas: pedido → orçamento → enviado → aprovado/recusado → execução → concluído (a cobrar) → cobrado.
Sem automação (nada de e-mail ou boleto): só etapa, responsável, previsão, nº da OS e histórico de quem mudou.
Valor do orçamento só para quem vê valores (os outros recebem null e não conseguem mudar).

## Movimentações e reajustes (nov/2026)
Tela `/movimentacoes` em linha do tempo: resumo do mês (quantas locações/trocas/devoluções/reajustes e o efeito na
receita mensal, só para quem vê valores), aviso de contratos vencendo (ficha `contratoVencimento`, próximos 30 dias
ou vencidos há até 3 meses) e lista por mês; o formulário abre num painel lateral (sem "colar mensagem"; tem "Copiar mensagem" para mandar no grupo, também depois de registrar e no detalhe). Tipo novo `reajuste`: cliente +
`dados.itens` [{frota, antes, novo}], `percentual`, `renovaAte`; segue a mesma aprovação (operações → financeiro).
Ao aplicar, muda o valor no cliente e na ficha (`contratoValor`, `contratoVencimento`; limpa `contratoReajuste` se
era o mesmo valor). Devolução e troca guardam `dados.valorAnterior`. Painel do dia tem o cartão "Máquinas: últimos 7 dias"
para quem aprova ou vê valores. Atenção: conferir o tipo com `npx tsc -p tsconfig.app.json` (o `-p .` não confere nada).

## Central do financeiro (nov/2026)
Perfil financeiro (Angelise): tudo em nível 2, menos `usuarios` (0) e `registro` (1); migração 19 atualiza o perfil
já existente. Quem é do perfil financeiro abre em `/financeiro` (pages/CentralFinanceiro.tsx): indicadores (receita
mensal de locação, variação no mês, faturas enviadas, contratos para reajustar), "O que está esperando você"
(aprovações e reajustes pendentes, faturas de hoje, e-mails devolvidos/falhos, solicitações e mensagens, contratos
vencendo, serviços externos a cobrar/orçar, conferência a partir do dia 20), máquinas dos últimos 7 dias, acesso rápido.
Menu do financeiro: grupos Financeiro e Clientes primeiro; Aprovações, Calendário, Movimentações, Conferência e
Externos ficam no grupo Financeiro; Operação e Frota começam fechados. `/movimentacoes?nova=reajuste` abre o reajuste.

## Movimentações atualizam a ficha; venda e compra (nov/2026)
Onde a máquina está vem do cadastro dos clientes (frotas de cada cliente) — calendário, envio, conferência, painéis e
equipamentos leem dali. Além disso, a ficha da máquina (`fichas` em operacoes.ts) é mantida pelas movimentações:
locação grava o contrato novo (valor e vencimento; limpa o contrato anterior), troca passa o contrato da frota que sai
para a que entra, devolução limpa o contrato, reajuste muda valor/vencimento. Tipos novos: `venda` (sai do cliente e
da oficina, ficha `situacao: baixada` + vendaData/vendaValor/vendaComprador/vendaNf; máquina baixada não pode ser
locada nem vendida de novo) e `compra` (cria a ficha com descrição, marca, modelo, série, ano, capacidade, combustível
e compraData/compraValor/compraNf/fornecedor; recusa número de frota que já existe). Venda de máquina locada conta
como −valor da locação na receita mensal; o valor da venda e o da compra aparecem à parte no resumo do mês.
NF-e da compra/venda: PDF (DANFE) ou XML, até 6 MB, em `<pastaDados>/nfe/<id da movimentação>.<pdf|xml>`
(`/opt/faturas-dados/nfe`); a referência fica em `dados.nfArquivo`. Rotas `POST/GET/DELETE /api/movimentacoes/:id/nfe`.
Anexa no formulário (o XML preenche nº e valor da nota) ou depois, no cartão da movimentação; a ficha mostra o link.

## Contrato/esporádico, janela da conferência, Relação das locações (nov/2026)
Frota no cliente tem `modalidade` ('contrato' | 'esporadico'): escolhida na locação (obrigatória) ou no cadastro do
cliente; etiqueta na Relação das locações (`/frotas`, antes "Relação de frotas"). Conferência só abre do dia
`conferencia.abreDia` (25) até o dia `conferencia.fechaDia` (5) do mês seguinte, conferindo o mês da janela
(`janelaConferencia` em app.ts e lib/calendario.ts); fora disso a aba fica desativada no menu e o servidor recusa
marcar (409). O administrador entra sempre. Dias editáveis em Configurações.

## Novas movimentações, "ok" nas pendências, valor do frete (nov/2026)
`movimentacoes_vistas` (migração 20): cada usuário tem as movimentações que já viu; quem registra ou decide já viu.
GET /api/movimentacoes devolve `vista`; POST /api/movimentacoes/vistas {ids?} = "ciente". Quem aprova ou vê valores
vê "Novas movimentações" na Central do financeiro, selo NOVA e aviso na tela de Movimentações, número no menu; abrir
o detalhe marca como vista. `avisos_ok` (migração 21): "ok" numa pendência (chave `envio:<id>` para e-mail
devolvido/falhou, `contrato:<frota>:<vencimento>` para contrato vencendo) tira das notificações e do contador, mas o
registro continua (Histórico mostra "✓ ok por X em dd/mm · obs"; dá para desfazer). Componente `BotaoOk`.
Frete por conta do cliente tem valor (`freteValor`, centavos) na locação e na frota do cliente.

## Relação das locações reorganizada (nov/2026)
`/frotas`: resumo numa linha, filtros (contrato, esporádico, terminando em 30 dias, na oficina, sem etiqueta), tabela
com período (início → término), frete (com valor) e valor; clicar na linha abre o detalhe (`DetalheLocacao`) com todos
os dados da locação e as ações (troca, devolução, reajuste, venda, nova locação, ficha, editar cliente, colocar/tirar
da oficina). Tirar da oficina abre `DepoisDaOficina` ("volta para o cliente", troca, devolução, nova locação, venda),
que leva para `/movimentacoes?nova=<tipo>&frota=<n>&cliente=<id>` com a frota preenchida. Exportar PDF/Excel num menu.

## Observação urgente e cartões de frota no cadastro (nov/2026)
Movimentação tem `dados.obsUrgente` (só vale com observação): balãozinho vermelho (`components/Balao.tsx`) na lista de
movimentações, na Relação das locações (por frota) e pendência "Urgente" na Central do financeiro até alguém dar ok
(chave `obs:<id>` em `avisos_ok`); mensagem do grupo sai com "⚠️ URGENTE". No cadastro do cliente, cada frota é um cartão de leitura (`FrotaCartao`) com "Realizar movimentação" e "Editar dados"; editando, um
cartão com os mesmos campos da locação: máquina, valor, gás, contrato/esporádica, início, término, tempo de contrato,
frete (e valor do frete).

## Ficha rolando no celular, frota 0 apagada, etiqueta Helbert (nov/2026)
Gaveta e Modal usam altura `100dvh`, filhos `shrink-0` e folga da área segura: no celular rolam até o fim. Histórico
de peças na ficha mostra 100 e tem "Mostrar mais". Migração 22 apaga a frota 0 (teste) de equipamentos, histórico,
pendências, oficina, conferências, movimentações e das frotas dos clientes. Ficha tem `helbert` ('sim'): etiqueta
"Helbert" (dono divide a máquina com o irmão), só registro; aparece em Equipamentos e na Relação das locações.

## Detalhe da máquina na Relação das locações: dados da locação (nov/2026)
`DadosLocacao` (pages/Frotas.tsx): os mesmos campos da movimentação de locação (contrato/esporádica, valor, gás,
início, vence, tempo de contrato, frete + valor, equipamento, prazo de pagamento, contato, telefone). Preenchido aparece
como texto; em branco vira campo para preencher; "Corrigir dados preenchidos" abre todos. Salva no cadastro do cliente
(financeiro direto; os outros vão para aprovação).

## Navegação
Menu lateral com 6 grupos (Início, Operação, Frota, Financeiro, Clientes, Administração), Painel do dia em
`/inicio` (cartões conforme o perfil) e busca no topo (`components/BuscaGeral.tsx`; as telas leem `?busca=`).

## Próximo passo (nov/2026)
Fases 1 (navegação e permissões), 2 (equipamentos + importação) e 3 (painel de manutenção) feitas. Fases 4 (app do dono) e 5 (ordens de serviço, com modelos de OS) feitas. Fase 6 (serviços externos) feita. Todas as fases do documento de requisitos estão entregues; próximos ajustes vêm do uso.
Sem integração com o Auvo. A planilha real do Júnior NÃO vai para o repositório. Requisitos levantados com base em Auvo,
Produttivo, Field Control e softwares de locação — ver documento de requisitos.

## App do dono (nov/2026)
Abas Hoje, Receita, Frota, Operação, Buscar (`web/src/pages/AppDono.tsx`; contas em `web/src/lib/dono.ts`, com testes).
Hoje: receita mensal e variação, frota, "Pede sua atenção" (alertas ordenados por gravidade e R$), o que mudou em 7 dias.
Receita: gráfico 12 meses, ponte do mês, concentração de clientes (alerta > 20%), contratos vencendo 30/60/90,
sem reajuste há > 12 meses, contrato × esporádico, compras/vendas do ano. Frota: paradas (desde a última devolução),
oficina, candidatas a vender (gasto 12m > 30% da locação anual), retorno por máquina. Operação: preventivas, OS por técnico,
solicitações, serviços externos, faturas do mês.
Foto mensal: tabela `fotos_mensais` (migração 23), regravada a cada 3 h e ao abrir o app; mês que passou fica congelado.
Meses sem foto são estimados pelas movimentações (até um mês antes da primeira). Rota `GET /api/fotos-mensais` (aba appDono).

## Oficina tira a máquina do cliente (nov/2026)
Colocar na oficina uma frota que está num cliente registra na hora uma devolução aprovada ("Foi para a oficina: …"):
a frota sai do cliente, o contrato da ficha é limpo e aparece nas novas movimentações. A tabela `oficina` guarda
`cliente_id`/`cliente_nome` (migração 24) e, ao tirar da oficina, o sistema oferece "Volta para <cliente>", que abre
uma nova locação já com o cliente e o valor de antes. Máquinas que já estavam na oficina antes disso não foram mexidas.

## Observações depois de lançada (nov/2026)
`dados.notas` na movimentação: `{id, texto, urgente, em, porNome}`; `POST /api/movimentacoes/:id/notas` (movimentações
ou aprovações nível 2). Nota urgente tem o próprio ok: chave `obs:<movId>:<notaId>`. `urgenciasDe`/`urgenciasEmAberto`
(web/src/lib/avisos.ts) juntam a observação do lançamento e as notas; usadas na linha do tempo, na Relação das
locações e na Central do financeiro. A mensagem para o grupo inclui as notas.

## Faturado no mês (nov/2026)
`web/src/lib/faturado.ts`: por cliente e mês — faturado (envio com aquela referência que não falhou, ou marcado no
calendário), "e-mail voltou" (todos os envios do mês devolvidos) ou a faturar. A fatura é por cliente, então todas as
frotas do cliente herdam a situação. Relação das locações: painel do mês (com ‹ ›), coluna "Faturado em <mês>" com
bolinha (verde/laranja/vazia) e filtros; `/frotas?fat=pendente|faturado|devolvido` abre já filtrado. Central do
financeiro: cartão "Faturamento de <mês>" com valores e quem falta faturar. Só para quem vê envio ou histórico.

## Ajustes de 12/nov (tarde)
- Migração 25: perfil financeiro com todas as abas em 2 (menos usuarios); operações ganhou `aprovacoes: 2`, então o que
  o Júnior registra (movimentações e cadastro) entra direto. Os testes de fluxo de aprovação tiram essa permissão no setup.
- Fatura lançada à mão: `POST /api/envios/manual` grava um envio `messageId: manual:<uuid>` (status enviado, sem
  destinatários) e marca faturado no calendário; número repetido no mesmo mês é recusado. Botões "Lançar" na Central,
  na Relação das locações e no Histórico (`components/LancarFatura.tsx`).
- Faturado no mês (Relação e Central) só para os perfis admin e financeiro (`cuidaDoFaturamento`).
- Central do financeiro: Acesso rápido no topo.

## Contratos (nov/2026)
Aba `contratos` (grupo Frota, rota /contratos): admin e financeiro 2, operações 2 (o Júnior renova), diretoria 1.
Contrato = máquinas do mesmo cliente com o mesmo `contratoNumero` (sem número: mesmo `contratoVencimento`), montado em
`web/src/lib/contratos.ts` a partir das fichas; campo novo `contratoInicio` (base do reajuste anual, junto com o último
reajuste aprovado). `POST /api/contratos` grava número/início/vencimento/obs nas fichas marcadas e limpa as de `tirar`.
Situação: vencido, vence em até 60 dias, vigente; reajuste atrasado = mais de 12 meses desde a base. Valores = valor da
locação de cada frota no cliente (Júnior vê porque confere frotas).
Assinatura (13/nov): ficha ganhou `contratoAssinado` ('sim'), `contratoAssinadoEm` e `contratoArquivo` (limpos junto
com o resto do contrato na locação/devolução). `POST /api/contratos` aceita `assinado`/`assinadoEm`; renovação volta
para "falta assinar" e solta o arquivo. Arquivos em `<pastaDados>/contratos/<id>.<pdf|jpg|png>` + tabela
`contratos_arquivos` (migração 26), que guarda também os de períodos anteriores. Rotas GET/POST `/api/contratos/arquivos`
e GET `/api/contratos/arquivos/:id`. Anexar já marca como assinado. Filtro/cartão "Falta assinatura" na aba.

## Autentique (assinatura eletrônica dos contratos, 13/nov)
`api/src/autentique.ts`: cliente GraphQL (`https://api.autentique.com.br/v2/graphql`, Bearer token): `me`,
`createDocument` em multipart (sandbox quando "modo de teste"), `document(id){files{signed} signatures{…}}`,
`createLinkToSignature`, `resendSignatures`. `AUTENTIQUE_URL` só para testar contra servidor falso.
Token na tabela `integracoes` (migração 27), nunca volta para a tela nem para /api/config; só a administradora
(usuarios 2) muda em Configurações → Integrações. Assinantes: cliente (SIGN), Lucminas/Arnaldo (SIGN), testemunha do
cliente e da Lucminas (SIGN_AS_A_WITNESS), todos por e-mail. Envios em `contratos_envios`; o servidor consulta os em
aberto a cada 10 min (e no "Atualizar agora"); quando todos assinaram, baixa `files.signed` e guarda como contrato
assinado (em nome de quem mandou). "Copiar mensagem para WhatsApp" gera os links do lado do cliente.
Não testado contra a Autentique de verdade (sem token aqui): o primeiro uso deve ser no modo de teste.

## Fotos da empilhadeira (13/nov)
Tabela `equipamento_fotos` (migração 28); arquivos em `<pastaDados>/equipamentos/<id>.jpg` (o navegador reduz para
JPEG de 1600 px com `reduzirFoto`). Rotas GET/POST `/api/equipamentos/:frota/fotos`, GET/DELETE
`/api/equipamentos/fotos/:id` (ver: frotas 1; pôr/apagar: frotas 2). Componente `FotosEquipamento` na ficha.
Testemunha da Lucminas na assinatura: fixa pelo que está em Integrações (dá para trocar só num contrato).

## Entrega da máquina (13/nov)
Locação e troca (frota nova) têm uma "Entrega": checklist feito pelo Júnior na saída (itens de `entrega.checklist`
em Configurações, um por linha; OK/Problema/Não tem, problema exige descrição; horímetro da saída atualiza a ficha) e
o vídeo do transportador (vem pelo WhatsApp, o Júnior anexa). Tabela `entregas` (migração 29). Vídeo sobe cru
(`POST /api/entregas/:movId/video`, Content-Type video/*, até 300 MB) para `<pastaDados>/entregas/<movId>.<ext>` e é
servido com Range (iPhone exige). Mostrado no cartão da movimentação e na ficha (bloco Entregas). Só na entrega.

## Contratos como arquivo + pasta do cliente (13/nov)
- `contratos_arquivos` ganhou `tipo` (contrato, assinado, aditivo, renovacao, outro), `descricao` e `mov_id` (migração 30).
  Só o tipo "assinado" vira o contrato atual da máquina; os outros entram no histórico do contrato.
- Reajuste em Movimentações aceita o aditivo/novo contrato: depois de registrar, sobe como `aditivo` com o id da
  movimentação. Na aba Contratos: "+ Outro documento" e "histórico de documentos".
- Histórico de preços (`web/src/lib/precos.ts`): montado das movimentações aprovadas (locação, reajuste com %, troca,
  devolução); na ficha (quem vê valores ou confere frotas) e dentro do contrato.
- Pasta do cliente (botão "📁 Pasta" no Cadastro de clientes): `GET /api/clientes/:id/pasta` junta contratos, NF-e,
  entregas, documentos avulsos (`cliente_documentos`, PDF/JPG/PNG/Word/Excel até 15 MB, em `<pastaDados>/clientes/`)
  e faturas/boletos (PDFs guardados em `<pastaDados>/envios/<id>/`, servidos por `/api/envios/:id/arquivos/:nome`)
  — faturas só para os perfis admin e financeiro.

## Contratos: Renovações, Reajustes e Pendências (13/nov)
A aba Contratos tem 4 áreas (`?aba=renovacoes|reajustes|pendencias`). Acompanhamento em `contrato_registros`
(contato com canal/com quem/retorno, pendência com resolver/reabrir, e cada mudança de etapa) e `contrato_status`
(etapa da renovação e do reajuste, % proposto) — migração 31. O contrato é identificado pela chave da tela
(`clienteId|n:NÚMERO` ou `clienteId|v:vencimento`): se o número mudar, o histórico fica no número antigo.
Renovações: vencendo em 120 dias ou em andamento. Reajustes: próximos 60 dias, atrasados ou em negociação, com %
proposto e valor novo; "Aplicar" leva ao reajuste em Movimentações quando a etapa é "aceito". Pendências abertas ficam
em vermelho na lista, no contrato e na gaveta; o menu "Contratos" conta pendências + retornos vencidos
(`GET /api/contratos/alertas`).
O aviso "📎 arquivo não anexado" (e o cartão "Assinado sem arquivo") só vale para contrato marcado como assinado:
quem ainda falta assinar já aparece como "Falta assinar".

## Solicitações: concluir de qualquer lugar (13/nov)
`ConcluirSolicitacao` (lista, Central do financeiro, Painel do dia e conversa) conclui com uma observação opcional,
que o `PATCH /api/solicitacoes/:id` grava como mensagem (`nota`). O estado troca a solicitação na hora
(`alterarSolicitacao` em state.tsx) e as solicitações são conferidas a cada 15 s com a janela aberta (antes, 60 s —
quem pediu demorava a ver como concluída). Busca por assunto/cliente/pessoa e "concluída por X em …" na lista.

## Nova máquina sem compra (13/nov)
Em Equipamentos, "+ Nova máquina" cria só a ficha (PUT /api/equipamentos/:frota) com identificação e adicionais, sem
movimentação. Serve também para completar quem está "sem ficha": manda só os campos preenchidos, então não apaga
horímetro/contrato que já estavam lá. Bloqueia se a frota já tem marca, modelo, série ou descrição na ficha.

## Adicionais da locação (13/nov)
`dados.adicionais` na locação, troca e devolução (prolongador de garfo, bateria, carregador…; sugestões em botões) e
campo `adicionais` na ficha. A locação grava na ficha; a troca passa para a frota nova; a devolução tira da ficha
(`adicionais` faz parte de CONTRATO_VAZIO). Aparece na mensagem do grupo e no detalhe da movimentação.

## Devolução avisada e etiquetas (13/nov)
Campos na ficha: `devolucaoAvisada` ('sim'), `devolucaoAvisadaEm`, `devolucaoPrevista`, `devolucaoObs` (fazem parte de
CONTRATO_VAZIO: saem na devolução/locação/venda e não passam na troca) e `etiquetas` (texto, vírgulas; ficam com a
máquina). `components/AvisoDevolucao.tsx`: SeloDevolucao, ChipsEtiquetas e AvisoEEtiquetas (na gaveta da Relação das
locações e na ficha). Filtros "↩ Devolução avisada" na Relação e em Equipamentos (+ um por etiqueta), aviso no
formulário de devolução e cartão "Devoluções avisadas" (receita que sai) no app do dono, aba Receita.

## Caixa de entrada das faturas (13/nov)
O monitor IMAP (a cada 5 min) agora também guarda o cabeçalho de e-mails de gente (não automáticos e não enviados por
nós) em `caixa_entrada` (migração 32): remetente, assunto, data, nº de anexos e o cliente (e-mail cadastrado ou mesmo
domínio, se só um cliente usa). `GET /api/caixa-entrada`, `POST /api/caixa-entrada/ok` ({ids, desfazer}). Na Central
do financeiro: cartão "E-mails na caixa das faturas" com "Ok, vi"; os novos somam no número do menu. Não guarda o corpo.

## Correção: "mensagem nova" fantasma nas solicitações (13/nov)
`listarSolicitacoes` devolve todas (o admin vê em "Todas"), mas `nao_lidas` agora só conta se o usuário é quem pediu ou
o destinatário. O número do menu, o aviso do topo e a Central contam só não lidas de solicitação **aberta**; os links
abrem direto a conversa (ou `/solicitacoes?caixa=todas`).

## Solicitações viraram "Avisos" (13/nov)
A pedido da Júlia, ficou simples: `components/AvisosWidget.tsx` (botão 🔔 Avisos no canto inferior direito, em todas as
telas menos o app do dono). Novo aviso = para quem + texto (o título é o começo do texto; data = hoje, sem cliente). Quem
recebe vê um cartão no canto; abre como chat; "✓ Concluir" tira do canto. A página /solicitacoes virou só "Histórico de
avisos" (logo depois do Histórico de envios no menu), com busca e "Reabrir". Saíram: faixa amarela do topo, itens na
Central e no Painel do dia, contadores no menu, caixas/filtros/datas/cliente. A API e as tabelas continuam as mesmas.

## Foco pulando nos diálogos (13/nov)
`useDialogo` (components/ui.tsx) tinha `fechar` nas dependências do efeito que põe o foco no 1º campo. Como a tela de trás
se atualiza sozinha (avisos a cada 15 s) e passa um `fechar` novo, o foco pulava para o 1º campo no meio da digitação
(ex.: cadastrar/renovar contrato). Agora `fechar` fica num ref e o efeito só roda ao abrir.

## Configurações separadas (13/nov)
Aba nova `configOperacao` ("Configurações da operação", /config-operacao: manutenção, conferência, checklist de entrega,
relatório da OS). "Configurações" virou "Configurações do e-mail" (modelo do e-mail + Autentique). `PUT /api/config` aceita
quem tem uma das duas e descarta as chaves que a pessoa não pode mudar (`email.*` = configuracoes; resto = configOperacao).
Migração 33: configOperacao = nível que cada perfil tinha em configuracoes; Operações (Júnior) ganha clientes 2 e
configOperacao 2.

## Faturado no mês por máquina (17/nov)
A fatura é por cliente, mas a máquina que começou no cliente (`frota.inicio`) DEPOIS da fatura mais recente do mês
(envio ou lançada à mão — `SituacaoFatura.ultima`) fica "A faturar" com o aviso "chegou depois da fatura do cliente"
(`situacaoDaLocacao` em lib/faturado.ts). Ex.: FT50 foi para a Esquipa dia 17 e a fatura da Esquipa saiu dia 5.
"Lançar" a fatura dela (com data de hoje) resolve.

## Dados cadastrais e "Completar cadastro (sistema de locação)" (18/nov)
- Migração 34: `clientes.cadastro` (JSON) com razão social, fantasia, IE, endereço, cobrança, celular, função, atividade, cond. pagamento, código no sistema de locação e `conferir`.
- Cadastro de clientes → botão "Completar cadastro (sistema de locação)": lê a planilha conferida (.xlsx, coluna "Nome no sistema"), casa por nome/apelido, mostra prévia e chama `POST /api/clientes/completar-cadastro`.
- O servidor só preenche o que está vazio (CNPJ, contato e telefone inclusive); CNPJ diferente volta em `cnpjDiferente` e não é trocado. Para/Cc nunca são lidos nem alterados.
- Etiqueta "Conferir cadastro" enquanto `cadastro.conferir` tiver texto (apagar no formulário depois de conferir). Pasta do cliente mostra os dados no topo; edição em "Dados cadastrais" no formulário.
- Os dados dos clientes NÃO ficam no repositório: a planilha é enviada pela tela.

## "Pode faturar" (18/nov)
- Ficha da máquina: `podeFaturar` ('sim'), `podeFaturarEm`, `podeFaturarPor` (o servidor grava o nome de quem está logado), `podeFaturarObs`.
- Marca em Relação das locações (gaveta da máquina): Júnior, Júlia ou Angelise (quem edita frotas). Selo verde na lista + filtro "✓ Pode faturar" (`/frotas?f=podeFaturar`).
- Central do financeiro: quadro "Liberadas para faturar".
- Sai sozinho: `baixarLiberacoesFaturar` roda em `marcarFaturado` (calendário, fatura lançada à mão, envio com data) e em todo envio que saiu (data de hoje); só baixa liberações com data até a da fatura. Devolução, venda e troca também limpam.

## Faturamento do mês (18/nov) — etapa 1
- Nova tela `/faturamento` (grupo Financeiro, só admin e financeiro com envio 2): uma linha por locação que existiu no mês, agrupada por cliente, inclusive devolvidas/vendidas no mês. A Relação das locações continua mostrando onde cada máquina está agora.
- Cálculo em `web/src/lib/relacaoFaturamento.ts` (testado): mês comercial de 30 dias (último dia = 30; mês inteiro = cheio); devolução cobra até o dia informado; troca com valor novo e reajuste no meio do mês viram trechos; início vem das movimentações (atravessa trocas); sem movimentação = desde o dia 1.
- Situação: locação no cliente = situacaoDaLocacao do mês; devolvida/vendida = "A faturar" até sair fatura do cliente com data ≥ devolução (envio ou lançada; busca até 2 meses depois).
- Correção do valor pela Angelise: tabela `faturamento_ajustes` (migração 35), `GET/PUT /api/faturamento-ajustes` (envio 1/2); valor null e sem obs = volta à sugestão. Chave da linha: `cliente|primeira frota|início no mês|tipo`.
- Etapa 2 (combinar com a Angelise): tirar as colunas de faturamento da Relação das locações.

## Conferência de frotas pela lista do mês + frete (01/dez)
- Conferência de frotas agora usa `montarFaturamento` (mesma lista do Faturamento do mês): uma linha por locação do mês, então a máquina que passou por mais de um cliente aparece em cada um, com período, "proporcional" (valor sugerido + mensal) e frete.
- `LinhaFaturamento` ganhou `proporcional` e `fretes` (entrega = locação no mês, retirada = devolução/venda no mês, troca no mês; frete de cliente com valor). Componente `FretesDoMes`; Faturamento do mês mostra "+ frete" na linha e no total do cliente.
- Servidor: `marcarConferencia` aceita máquina que já saiu do cliente se houve devolução/venda aprovada no mês (usa o valor que ela tinha). Na correção de máquina que já saiu, só anota (não há cadastro para mudar).
- Troca de cliente no mesmo dia: hoje os dois cobram aquele dia (A até o dia da devolução, B desde o dia da locação).
- Mês que já passou fica estável: devolução/venda/troca/reajuste registrados DEPOIS do mês não tiram a máquina nem mudam o valor daquele mês (`noFimDoMes` e o passo 1b em relacaoFaturamento.ts). `marcarConferencia` aceita máquina que saiu no mês ou depois dele. As marcas da conferência (tabela `conferencias`) não foram alteradas.

## Excel do faturamento (01/dez)
- `web/src/lib/exportarFaturamento.ts` (testado): uma aba só, "Faturamento", uma linha por máquina/locação do mês: Cliente, Máquina, Situação no mês, De, Até, Dias (de 30), Valor mensal, Sugestão, A cobrar, Proporcional?, Frete do mês, Frete a cobrar, Conferência de frotas, Fatura, Avisos (🔴 resolver antes / 🟡 conferir / 🔵 para saber, com "→ o que fazer"); total a faturar no fim.
- "A cobrar" em amarelo quando corrigido (pelo financeiro ou correção apontada na conferência).
- Botão "⬇ Exportar Excel" no Faturamento do mês e na Conferência de frotas. (A versão com abas Resumo/Avisos/Por cliente foi descartada a pedido da Júlia.)

## Editar e excluir movimentação (01/dez)
- `PUT /api/movimentacoes/:id` e `DELETE /api/movimentacoes/:id` (quem tem movimentacoes 2). Botões "✎ Editar" e "Excluir" na gaveta da movimentação, com aviso do que muda junto.
- Pendente: só troca os dados / some. Aprovada, mesmo cliente e máquina: `sincronizar` atualiza o que ela gravou no cliente (linha da frota) e na ficha, campo a campo, SÓ se o campo ainda estiver com o valor antigo (senão volta em `avisos`). Mudou cliente/máquina: `desfazer` + `aplicar` de novo.
- Desfazer (editar com outro cliente/máquina ou excluir aprovada) só se for a última movimentação aprovada das máquinas envolvidas (`conferirUltima`). Usa a fotografia `movimentacoes_antes` (migração 36, gravada ao aplicar desde agora: dono, linha no cliente, campos da ficha, oficina) ou, nas antigas, reconstrói pelos dados (locação/devolução/troca/reajuste; venda/compra antigas não desfazem).
- Editada: `dados.editada {em, porNome, acao}` e volta a aparecer como "nova" para os outros (apaga movimentacoes_vistas dos outros). Exclusão e edição vão para o Registro de alterações com antes/depois.
- Gaveta ganhou mais espaço no fim (pb 5.5rem) para o botão de salvar não ficar embaixo do botão flutuante de Avisos.

## Modo faturamento na Conferência de frotas (01/dez)
- Conferência de frotas: abas "Conferência por frota" | "🧾 Modo faturamento (por empresa)" (envio ≥1 ou admin; escolha lembrada no navegador). `web/src/components/ModoFaturamento.tsx`.
- É um roteiro (não imita a fatura): empresas em ordem alfabética, uma aberta por vez (CNPJ, prazo, e-mails, período de cobrança, avisos, tabela máquina/período/valor/situação, frete, total) e "✓ Ok, próxima" abre a seguinte. Ok por empresa e mês em `faturamento_ok` (migração 38), `GET/PUT /api/faturamento-ok` (envio 1/2). Progresso "X de Y empresas com ok", filtro "só as que faltam", busca.
- Período/valor por linha: `faturamento_ajustes.de/ate` (migração 37); `cobrancaDaLinha` recalcula sobre 30 dias; corrigido fica amarelo (vale no Faturamento do mês e no Excel).
- Ciclo de cobrança da empresa salvo no cadastro (`cadastro.cicloDia`, 2 a 28; vazio = mês fechado), editável no modo faturamento e no formulário do cliente. `montarFaturamento` monta cada cliente na sua janela (`janelaDoMes`): mês de referência = o ciclo que TERMINA nele (dia 17 em nov = 17/10 a 16/11). `dias30` agora funciona atravessando meses (calendário comercial 30/360). Cada linha tem `janela {de, ate, ciclo}`.

- (01/dez) "Faturado" nas linhas do mês (Faturamento do mês, Conferência, modo faturamento, Excel): a fatura cobra o período que passou, então a linha está faturada quando sai fatura do cliente com data ≥ fim da linha e ≤ fim do período + 25 dias (`estadoDoPeriodo` em relacaoFaturamento.ts). Antes usava a fatura com referência no próprio mês (a de 03/11, que cobra outubro, aparecia como fatura de novembro). A Relação das locações continua no critério antigo (mês da emissão).

## Faturamento na Relação das locações "Por cliente" (01/dez) — por mês de EMISSÃO
- O modo faturamento saiu da Conferência (que voltou a ser só do Júnior) e foi para a Relação das locações, visão "Por cliente", para quem cuida do faturamento. `web/src/components/FaturamentoEmissao.tsx` (`useFaturamentoEmissao`, `FaturaDoCliente`, `BalaoJunior`).
- Mês da Relação = mês da EMISSÃO: `montarFaturamentoEmissao(M)` = mês fechado → linhas do mês M-1; ciclo "dia D" → ciclo que fecha em M. Cada linha tem `referencia` (mês de uso), que é a chave das correções (`faturamento_ajustes`) e da conferência do Júnior (busca M-1 e M). O ok por empresa (`faturamento_ok`) é gravado no mês de emissão M.
- Cada cartão de cliente ganha a faixa "Fatura" (período, 💬 observações do Júnior, avisos, total, ok); aberta: CNPJ, prazo, ciclo de cobrança, tabela máquina/período/valor/situação, ✎ alterar, frete, total e "✓ Ok, próxima" (abre e rola até a próxima sem ok). Empresas que só têm fatura (devolveram tudo) também aparecem.
- Filtros: Todas, Falta ok, Com ok, Corrigidas (período/valor corrigido ou correção do Júnior), 💬 Observação do Júnior. Balãozinho 💬 no nome da empresa e na máquina quando a conferência do Júnior tem correção/observação.
- `ModoFaturamento.tsx` ficou só com `EditarPeriodo` e `CicloCobranca` em uso (o componente principal não está montado).
