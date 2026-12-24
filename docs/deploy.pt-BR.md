# Como publicar

- **Já tem a fase 0 no ar?** Siga só [Atualizar da fase 0 para a fase 1](#atualizar-da-fase-0-para-a-fase-1).
- **É a primeira vez?** Siga do passo 1 ao 7. No passo 5, prepare também o banco.

Tudo cabe nos planos gratuitos da Cloudflare, do GitHub e do Neon, sem cadastrar cartão.
Itens com ⚠️ não puderam ser confirmados na documentação oficial ou não foram testados (consulta em 24/12/2026).

## Atualizar da fase 0 para a fase 1

A ordem importa: primeiro o banco, depois o segredo, por último o código. Assim o conector não fica fora do ar.

No PowerShell, escreva `npm.cmd`, `npx.cmd` e `neon.cmd` no lugar de `npm`, `npx` e `neon`.

### 1. Pegar o código

```sh
git switch phase-1
npm ci
```

### 2. Preparar o banco de produção

```sh
neon checkout production
neon status
```

**Confira se aparece `Branch  production`.** Os próximos comandos agem no branch que estiver selecionado e só aceitam a
produção com `--production` no fim.

```sh
npm run db:migrate -- --production
npm run db:password -- brain_mcp --production
npm run db:seed -- --production
npm run db:embed -- --production
```

Cada um começa mostrando `Neon branch: production`.

O que cada um faz:

1. `db:migrate` cria as tabelas, as regras e os papéis. Rodar de novo não estraga nada.
2. `db:password` cria a senha do papel que o servidor usa. Ela não aparece na tela: fica no arquivo
   `.env.brain_mcp.production`, que o git ignora.
3. `db:seed` carrega os dados fictícios da Helena, para você testar. Ele se recusa a rodar se o banco já tiver outros
   dados.
4. `db:embed` transforma os textos em vetores na Workers AI. Deve terminar com `86 passages embedded`.

### 3. Gravar o segredo

```sh
npx wrangler secret bulk .env.brain_mcp.production
```

O servidor antigo ignora esse segredo, então nada muda ainda. Depois apague o arquivo:

```sh
rm .env.brain_mcp.production
```

O segredo tem de ser o do papel `brain_mcp`. Se você colar o endereço do dono do banco (`neondb_owner`), o servidor
recusa e responde que o banco não está configurado.

### 4. Publicar

```sh
npm run deploy
git checkout wrangler.jsonc
```

O segundo comando descarta o ID do KV que o Wrangler possa ter escrito no arquivo.

### 5. Voltar para o desenvolvimento

```sh
neon checkout dev
```

Faça isso logo. O `dev` é um banco separado, só com dados fictícios e com senhas próprias. **Nunca crie um branch a partir
do `production`:** ele nasceria com as suas memórias e com as mesmas senhas. Para uma experiência descartável, use
`neon checkout NOME --create`, que copia o `dev` e se apaga sozinho depois de 7 dias.

### 6. Conferir

1. No Claude, abra o conector. Em **Tool permissions** devem aparecer três tools: `Search memory`, `Read a memory` e
   `Propose a memory`. ⚠️ Se só houver duas, desconecte e conecte de novo.
2. No celular, em uma conversa nova, peça: "Procure na minha memória por que a Helena mudou de profissão." A resposta
   deve falar dos nove anos como contadora. Essa pergunta só funciona com a busca por sentido.
3. Peça: "Proponha uma memória: a Helena quer testar esmalte azul em abril." Depois peça: "Procure esmalte azul em
   abril." A proposta **não** pode aparecer.
4. Rode `npx wrangler tail` e faça mais uma busca. Não pode aparecer `database_error` nem `embedding_failed`.

A primeira busca depois de alguns minutos parado demora cerca de um segundo a mais, porque o Neon grátis desliga o
banco quando ele não é usado.

### 7. Limpar o que sobrou da fase 0

As propostas antigas ficaram no KV e somem sozinhas em 30 dias. Quando tiver certeza de que não vai voltar para a versão
anterior, apague o armazenamento que tem `PROPOSALS` no nome:

```sh
npx wrangler kv namespace list
npx wrangler kv namespace delete --namespace-id ID
```

### Se der errado

`npx wrangler rollback` volta para a versão anterior, desde que o KV das propostas ainda exista. O banco pode ficar como
está, porque a versão antiga não o usa. ⚠️ Não testado neste projeto.

### Antes de colocar dado real

Ainda não coloque: faltam a página de aprovação e o backup. Quando chegar a hora, tire os dados fictícios:

```sh
neon checkout production
npm run db:seed -- --remove --production
neon checkout dev
```

Ele apaga só o que o `db:seed` criou e mostra quantas linhas de outra origem ficaram. As propostas que você fez pelo
celular durante o teste ficam: rejeite-as na página de aprovação.

O servidor é publicado **antes** de ter os segredos. Isso é seguro: sem eles, ninguém consegue entrar.

## 1. Preparar

Você precisa do Node 24 ou mais novo.

**No Windows:** o PowerShell pode bloquear `npm` e `npx` com um erro sobre execução de scripts desabilitada. Use
`npm.cmd` e `npx.cmd` no lugar, em todos os comandos deste guia (por exemplo, `npx.cmd wrangler login`). Não é
preciso mudar a política de execução.

1. Crie a conta em <https://dash.cloudflare.com/sign-up> e confirme o e-mail.
2. Na pasta do projeto:

   ```sh
   npm ci
   npx wrangler login
   ```

   O navegador abre para você autorizar o Wrangler.

## 2. Publicar pela primeira vez

```sh
npm run deploy
```

- Se a conta for nova, o Wrangler oferece registrar um subdomínio `workers.dev`. Aceite e escolha um nome. Ele
  aparece na URL pública, então evite dados pessoais.
- O Wrangler cria sozinho o armazenamento KV e escreve o ID dele em `wrangler.jsonc`. **Descarte essa mudança**, porque
  as próximas publicações funcionam sem o ID:

  ```sh
  git checkout wrangler.jsonc
  ```

- Anote a URL mostrada no fim, no formato `https://second-brain.SEU-SUBDOMINIO.workers.dev`.
- Anote também o `Worker Startup Time`, para o `docs/phase-0.md`.

Confira se está no ar. Abra `https://second-brain.SEU-SUBDOMINIO.workers.dev/health`; deve aparecer
`{"status":"ok"}`.

## 3. Criar o OAuth App no GitHub

1. No GitHub, clique na sua foto e vá em **Settings > Developer settings > OAuth apps > New OAuth App** (se for o
   primeiro, o botão se chama **Register a new application**).
2. Preencha:

   | Campo | Valor |
   |---|---|
   | Application name | `second-brain` (esse nome é público) |
   | Homepage URL | `https://second-brain.SEU-SUBDOMINIO.workers.dev` |
   | Authorization callback URL | `https://second-brain.SEU-SUBDOMINIO.workers.dev/callback` |

   A callback precisa ser exatamente essa, sem barra no fim. Se aparecer uma opção de correspondência com curinga
   (*wildcard*), deixe desligada. Não ative o **Device Flow**. A opção **Expire user access tokens** pode ficar como
   estiver, porque o servidor usa o token uma vez e descarta.
3. Clique em **Register application**.
4. Copie o **Client ID** e clique em **Generate a new client secret**. Copie o segredo na hora, porque ele não deve
   aparecer de novo.

## 4. Descobrir o seu ID numérico do GitHub

Abra `https://api.github.com/users/SEU-LOGIN` e copie o número do campo `id`. Com o GitHub CLI:

```sh
gh api user --jq .id
```

O servidor usa o número, e não o login, porque um login pode ser trocado e registrado por outra pessoa.

## 5. Preparar o banco e gravar os segredos

Crie a conta em <https://neon.com> e um projeto com Postgres 18. Instale o CLI com `npm install -g neon` e ligue a pasta
ao projeto com `neon link`. Crie o banco de desenvolvimento **antes** de preparar a produção:

```sh
neon branches create --name dev --schema-only --no-secrets
neon roles reset-password neondb_owner --branch dev
```

O segundo comando mostra a senha nova. Não precisa anotar; limpe a tela. Depois faça os passos 2, 3 e 5 de
[Atualizar da fase 0 para a fase 1](#atualizar-da-fase-0-para-a-fase-1).

Rode um por vez e cole o valor quando o comando pedir:

```sh
npx wrangler secret put GITHUB_CLIENT_ID
npx wrangler secret put GITHUB_CLIENT_SECRET
npx wrangler secret put ALLOWED_GITHUB_USER_ID
```

Cada comando já publica a mudança. Não é preciso rodar o deploy de novo.

Para conferir, abra `https://second-brain.SEU-SUBDOMINIO.workers.dev/authorize`. O certo é aparecer
"client_id is required". Se aparecer "This server is not configured yet", falta um segredo ou o ID não é um número.

## 6. Cadastrar no Claude

Faça pelo navegador, em <https://claude.ai>. O cadastro pelo celular está em beta, e a documentação indica a web e o
Desktop para conectores personalizados.

1. Abra <https://claude.ai/customize/connectors> e escolha **Add > Add custom connector**.
2. Cole a URL **com `/mcp` no fim**: `https://second-brain.SEU-SUBDOMINIO.workers.dev/mcp`. Clique em **Continue**.
3. Mantenha as opções marcadas como **Detected** (login por OAuth, com a identidade publicada do Claude, CIMD). O
   registro automático (DCR) não funciona aqui, de propósito. Clique em **Add** e depois em **Connect**.
4. Na página de permissão, confira se o domínio do título e o destino ("Access goes to") são **claude.ai**. O nome
   que o app dá a si mesmo não é verificado. Marque **Propose new memories** se quiser liberar a proposta já no
   primeiro login. Clique em **Allow** e entre no GitHub.
5. Abra a página do conector. Em **Tool permissions** devem aparecer `Search memory`, `Read a memory` e
   `Propose a memory`.

No plano Free do Claude cabe um conector personalizado.

## 7. Testar no celular

1. Abra o app do Claude com a mesma conta. Se o conector não aparecer, saia e entre de novo.
2. Em uma conversa nova, toque em **+**, abra **Connectors** e ligue o conector.
3. Peça: "Procure na minha memória o que a Helena decidiu sobre o forno." A resposta deve citar um forno elétrico de
   80 litros.
4. Peça: "Proponha uma memória: a Helena quer testar esmalte azul em abril." A resposta deve dizer que ficou
   pendente.
5. Peça: "Procure esmalte azul." A proposta **não** pode aparecer.

Anote os resultados por alguns dias em [phase-0.md](phase-0.md).

## Ver os logs

- **Ao vivo:** `npx wrangler tail`. No terminal, ele mostra também a URL das requisições, que no login contém códigos
  temporários. Não cole essa saída em lugar público.
- **Guardados por 7 dias:** no painel, **Workers & Pages > second-brain > Observability**. Só aparecem os eventos do
  próprio servidor, sem consultas nem textos.
- **CPU:** **Workers & Pages > second-brain > Metrics**, no gráfico de **CPU time**. Estouro do limite aparece como
  `Exceeded CPU limit` em **Errors by outcome**.
- **Propostas pendentes:** no painel do Neon, abra o **SQL Editor**, escolha o branch `production` e rode:

  ```sql
  SELECT title, body, created_at FROM brain.fact WHERE status = 'proposed' ORDER BY created_at DESC;
  ```

## Se o Claude não conectar

1. Rode `npx wrangler tail` e tente de novo.
2. **Nada aparece no log:** a requisição não chegou ao servidor. Confira a URL e o `/mcp` no fim. O `workers.dev` tem
   uma proteção contra robôs que não dá para desligar e que bloqueia antes do log.
3. **Aparece `authorize_failed`:** o campo `reason` diz o motivo. `account_not_allowed` significa outra conta do
   GitHub ou ID errado.
4. **Aparece `storage_error`:** a cota diária do KV deve ter acabado. Logins e renovações voltam às 21h de Brasília
   (00:00 UTC).
5. **Aparece `database_error`:** o campo `code` diz o motivo. A busca e a leitura não funcionam até resolver.
   - `not_configured`: falta o segredo `MCP_DATABASE_URL` ou ele não é do papel `brain_mcp`.
   - `28P01`: a senha mudou. Refaça os passos 2 (só o `db:password`) e 3 da atualização.
   - `http_402`: a cota mensal do Neon acabou.
   - `unreachable` ou `http_5xx` só com `attempt: 1`: o banco estava acordando, e a segunda tentativa funcionou.
   - `53100`: ⚠️ é o código do Postgres para disco cheio, então o espaço do Neon deve ter acabado. A busca ainda
     responde, mas propostas não são gravadas.
6. **Aparece `usage_not_recorded`:** a busca respondeu, mas não ficou no registro de uso. O `database_error` logo antes
   diz o motivo.
7. **Aparece `embedding_failed`:** a busca continua, mas só por palavras. `3036` significa que a cota diária da Workers
   AI acabou; ela volta às 21h de Brasília.
8. **Aparece `mcp_denied` com `reason: origin`:** o app usou um endereço de origem que o servidor não conhece. O valor
   está no log, e a lista fica em `src/mcp.ts`.

## Cortar o acesso ou apagar tudo

- **Cortar o acesso:** `npx wrangler secret delete ALLOWED_GITHUB_USER_ID`.
  - **Na hora:** toda chamada às tools passa a ser recusada, e ninguém consegue fazer login.
  - **Só na próxima renovação:** o login antigo é revogado de vez quando o app tenta renovar o token, o que
    normalmente acontece em até uma hora de uso. Se você recolocar o ID antes disso, o login antigo volta a valer.
  - **Para não depender disso**, apague as duas chaves de cada login, com `grant:` e `token:` no começo do nome:

    ```sh
    npx wrangler kv key list --binding OAUTH_KV --remote
    npx wrangler kv key delete "NOME-DA-CHAVE" --binding OAUTH_KV --remote
    ```
- **Cortar só o acesso ao banco:** com o branch `production` selecionado, rode
  `npm run db:password -- brain_mcp --production` e não grave a senha nova no servidor. A antiga para de valer.
- **Apagar tudo:**
  1. No Claude, abra o conector e escolha **Remove** no menu de três pontos.
  2. Rode `npx wrangler delete`.
  3. Rode `npx wrangler kv namespace list` e apague o armazenamento do projeto (e o antigo `PROPOSALS`, se existir):
     `npx wrangler kv namespace delete --namespace-id ID`.
  4. No GitHub, abra o OAuth App e vá em **Advanced > Delete application**.
  5. No painel do Neon, abra o projeto e vá em **Settings > Delete**. Isso apaga as memórias de vez.
