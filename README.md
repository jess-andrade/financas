# Finanças

Aplicação privada de gestão financeira empresarial. O frontend usa React, TypeScript, Vite, Tailwind CSS, Lucide, TanStack Query e Zod. As consultas e mutações usam Supabase Auth e Data API. A configuração da Vercel inclui a SPA e a função de convites.

## Uso diário

O espaço **Luiz & Giovanni** abre em **Mês atual** no fuso America/Bahia, com remunerações, deduções, contas, depósitos, demonstrativos e conferência. **Resumo anual** e **Histórico mensal** usam os valores históricos e operacionais da mesma competência. As contas históricas confirmadas aparecem como pagas na competência, sem baixa ou data diária inventada. A confirmação de novas contas e reservas exige os dados reais da operação. Cadastre a conta financeira e concilie o saldo inicial antes de registrar depósitos.

Em **Minhas finanças**, Luiz tem a grade privada **Horas trabalhadas**. A jornada inicial é 07:30–16:30, com 60 minutos de intervalo. O envio para a empresa é opcional e transmite apenas horas agregadas ou bruto. A importação separa 332 registros empresariais no workspace compartilhado e 25 registros do controle de abril no pessoal, incluindo as 20 jornadas originais. Os valores acumulados e os saldos históricos são apresentados separadamente.

As migrations desta evolução são `20261129023855_profile_persistence`, `20261129024254_accounting_routine`, `20261129024259_private_timesheets` e `20261129025218_restrict_shared_hours`. O script idempotente `scripts/seed-accounting-routine.sql` aplica a configuração específica ao espaço existente. As credenciais do Supabase Auth são independentes do perfil da aplicação.

- **Resumo** mostra saldos, compromissos e atalhos para cadastro.
- **Contabilidade mensal** está disponível no espaço compartilhado. Reúne o histórico da competência e os registros operacionais. As fontes originais são preservadas quando um valor de trabalho é editado.
- **Movimentações** reúne registros por data. Um título aparece no vencimento e seu pagamento ou recebimento aparece na data efetiva da baixa.
- **Planilhas** reúne tabelas integradas e planilhas personalizadas. As tabelas financeiras possuem busca, ordenação, paginação e edição de descrição de contas. As planilhas personalizadas têm edição por célula, colagem em lote e exportação CSV. Use **Detalhes** para editar outros campos, duplicar, baixar ou cancelar um título.
- **Calendário** abre os registros e atalhos do dia selecionado. O cadastro recebe a data do calendário.
- **Configurações** reúne cadastros, contas, recorrências, tipos de caixinha e tema.

O seletor no menu separa **Luiz & Giovanni**, que contém o histórico empresarial, de **Minhas finanças**, que é privado por usuário. O tema escuro é o padrão. As cores de destaque, preferências, foto e espaço selecionado são armazenados por conta. Convites geram um link válido por sete dias, aceito por uma conta Auth confirmada com o e-mail exato do destinatário. A criação dessa conta segue o fluxo administrativo do Supabase.

### Importação histórica verificada

Dos 14 CSVs, foram importados 11 arquivos únicos, com 357 registros e 83 linhas sinalizadas. A segunda execução confirmou 357 registros existentes e zero inserções. A leitura detalhada, com origem, linha e motivo, está em **Configurações → Importação** e em `node scripts/historical-import.mjs`. O resultado remoto pode ser verificado com `node scripts/mcp.mjs query scripts/verify-history.sql`.

- `02_2026.csv`, fevereiro, 25 registros e 2 sinalizados.
- `03_2026.csv`, março, 27 registros. A cópia `03_2026 (1).csv` foi ignorada.
- `04_2026.csv`, abril, 28 registros e 3 sinalizados.
- `5_2026.csv`, maio, 38 registros e 6 sinalizados.
- `6_2026.csv` a `10_2026.csv`, junho a outubro, 38 registros e 12 sinalizados por arquivo.
- `Geral.csv`, sem competência confirmada, 24 registros e 10 sinalizados. As duas cópias do Geral foram ignoradas.
- `Horas - Abril 2026 - Luiz.csv`, abril, 25 registros, incluindo 20 jornadas e 5 referências. A linha 01/03 ficou sem dia confirmado. A linha 20/04 mantém o dia da semana original sinalizado como divergente.

As duas migrations desta etapa foram registradas no Supabase como `20261129005153_workspaces_history` e `20261129005332_workspace_tools`. Elas reaproveitam `companies`, `members` e `work_entries`, e adicionam fontes, histórico, convites, preferências, planilhas, linhas, favoritas e lembretes. A única configuração fora de `financas` é o bucket privado dedicado de avatares e sua política limitada ao arquivo do próprio usuário.

Para registrar uma entrada ou saída liquidada, selecione uma conta financeira ativa. O título é salvo antes da baixa para permitir recuperar a operação caso a baixa falhe. O formulário permite repetir a baixa, e o título fica disponível nas tabelas.

## Desenvolvimento

1. Execute `npm ci`.
2. Preencha `VITE_SUPABASE_URL` e `VITE_SUPABASE_PUBLISHABLE_KEY` em `.env.local` conforme `.env.example`.
3. Execute `npm run dev` e abra a URL indicada pelo Vite.
4. Execute `npm run lint`, `npm run typecheck`, `npm test` e `npm run build` para verificar o projeto.

## Finance AI

O **Finance AI** fica no espaço pessoal. A Edge Function `financial-assistant` usa `FINANCE_AI_PROVIDER` para selecionar `groq`, `gemini`, `openai` ou `native`. Configure nos Secrets a chave e o modelo correspondentes (`GROQ_API_KEY` e `GROQ_MODEL`, `GEMINI_API_KEY` e `GEMINI_MODEL` ou `OPENAI_API_KEY` e `OPENAI_MODEL`). O teste nas preferências da IA informa qual modelo respondeu.

No primeiro envio, o titular pode escolher o provedor externo ou o modo local. A escolha é salva por usuário, espaço e provedor. O titular pode alterá-la nas preferências do chat. O modelo recebe a conversa e os resultados das ferramentas que consultar. As ferramentas realizam cálculos e consultas de leitura no espaço pessoal. Conversas e preferências ficam protegidas por RLS.

Configure `FINANCE_APP_ORIGINS` com as origens exatas separadas por vírgula; o desenvolvimento já aceita `http://localhost:5173` e `http://127.0.0.1:5173`. Os limites padrão são 60 solicitações por hora e 500 por dia, ajustáveis por `FINANCE_AI_HOURLY_LIMIT` e `FINANCE_AI_DAILY_LIMIT`. A ação autenticada `test` usa apenas uma frase sintética e permite validar credencial, cota, modelo e latência sem transmitir dados financeiros.

## Contas fixas, extratos e Open Finance

Em **Minhas finanças**, a tela financeira separa visão geral, movimentações, contas fixas e contas conectadas. Contas fixas geram ocorrências mensais de forma idempotente; vencimentos nos dias 29, 30 ou 31 são ajustados para o último dia existente do mês. A importação manual aceita CSV, OFX e XLSX, mostra o mapeamento e a prévia antes de gravar, calcula um identificador determinístico e ignora duplicatas já importadas.

A estrutura de Open Finance usa `bank_connections`, `bank_accounts` e `bank_transactions`, com RLS por titular e credenciais referenciadas no Vault. A Edge Function `banking-sync` lê o item individual do Meu Pluggy, pagina contas e transações e preserva classificações manuais em sincronizações posteriores. Ela não cria conexões: o `item_id`, `client_id` e `client_secret` precisam ser obtidos e cadastrados manualmente por usuário, conforme as regras da modalidade pessoal do Pluggy. Transações importadas permanecem separadas dos totais contábeis até classificação e conciliação, evitando dupla contagem.

Os testes executam as migrations em um PostgreSQL isolado via PGlite. Incluem valores de aceite, isolamento por empresa, desbloqueio após troca de senha, baixas parciais, idempotência, estorno, transferência e fechamento.

## Supabase

As migrations em `supabase/migrations` registram as estruturas de negócio no schema `financas`. Os nomes locais seguem as versões aplicadas pelo MCP no projeto `lewnbkdrbwndvwuoejyz`. A configuração de exposição aplicada nesse projeto está em `supabase/remote`. O histórico remoto também contém migrations de outros sistemas do projeto compartilhado. Para ambientes novos, exponha `financas` nas configurações da Data API e mantenha os schemas de outras aplicações.

As tabelas usam RLS por empresa. O papel anônimo não tem acesso ao schema. A aplicação possui login privado, com acesso aos dados restrito a membros ativos. O cadastro no Supabase Auth é um ajuste compartilhado do projeto. A interface Finanças não oferece inscrição pública.

Para criar o primeiro administrador no projeto correto, abra **Authentication → Users → Add user → Create new user**. Informe `luiz.sntn@outlook.com` e a senha temporária diretamente no painel e marque **Auto Confirm User**. Caso a política do projeto rejeite a senha inicial, escolha uma senha temporária mais forte. Depois da criação, use `node scripts/mcp.mjs query scripts/link-admin.sql` para vincular a conta como administradora e associá-la ao profissional Luiz. O acesso a dados financeiros é liberado somente após a troca da senha inicial.

Como alternativa administrativa, `node scripts/provision-admin.mjs` usa o Supabase Auth Admin com `SUPABASE_URL`, `SUPABASE_SERVICE_ROLE_KEY` e `FINANCAS_INITIAL_PASSWORD` temporárias no ambiente do processo. Insira os segredos por um prompt seguro ou gerenciador de segredos. O script valida o projeto e informa se a senha precisa atender a uma política mais forte.

Para disponibilizar convites na interface, configure `SUPABASE_SERVICE_ROLE_KEY` e `APP_ORIGIN` exclusivamente no ambiente do servidor, além do SMTP e da URL autorizada em Supabase Auth. A função valida a sessão e o perfil de administrador da empresa antes de enviar um convite. Em **Authentication → URL Configuration → Redirect URLs**, autorize a URL completa de retorno para o endereço em que o app for aberto, como `http://localhost:5173/?auth=reset` no desenvolvimento. Se o app for aberto por `127.0.0.1`, use essa origem na URL autorizada. A resposta de sucesso do pedido de recuperação não confirma entrega de e-mail.

## Modelagem financeira

- Títulos registram competência, vencimento e valor previsto. Cada baixa real gera uma entrada no livro-caixa, com estorno auditável e controle de concorrência.
- Saldos de contas e caixinhas são derivados de lançamentos. Transferências usam uma única operação atômica. Depósitos em caixinhas apenas alocam caixa existente.
- Lançamentos de horas usam a tabela de vigências. Views em Postgres calculam o bruto, impostos, abatimentos e líquido. Valores financeiros usam tipos `numeric`; os impostos são provisões gerenciais.
- Fechamentos mantêm um demonstrativo com corte mensal e bloqueiam alterações retroativas. A reabertura é restrita ao administrador e exige justificativa.
- A carga inicial usa exclusivamente os parâmetros descritos no briefing. Os compromissos anuais ficam sem primeiro vencimento para revisão, incluindo a referência anual da contabilidade. O saldo histórico de impostos precisa de saldo inicial real e de uma movimentação de reserva datada e justificada.
