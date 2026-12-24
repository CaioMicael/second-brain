# Como publicar

São dois Workers, publicados separadamente:

| | Servidor MCP | Página de aprovação |
|---|---|---|
| Para quem | O Claude | Você, no navegador |
| Endereço | `https://second-brain.SEU-SUBDOMINIO.workers.dev` | `https://second-brain-review.SEU-SUBDOMINIO.workers.dev` |
| Configuração | `wrangler.jsonc` | `wrangler.review.jsonc` |
| Papel no banco | `brain_mcp`: lê o que foi aprovado e propõe | `brain_review`: decide |

**Nunca troque os segredos entre os dois.** O servidor MCP não pode ter a senha do `brain_review`.

- **Já tem a fase 0 no ar?** Siga só [Atualizar da fase 0 para a fase 1](#atualizar-da-fase-0-para-a-fase-1).
- **É a primeira vez?** Siga do passo 1 ao 7 de [Primeira publicação do servidor](#primeira-publicação-do-servidor) e
  depois [Publicar a página de aprovação](#publicar-a-página-de-aprovação) até o último passo, que tira a pasta da
  produção.

Tudo cabe nos planos gratuitos da Cloudflare, do GitHub e do Neon, sem cadastrar cartão.
Itens com ⚠️ não puderam ser confirmados na documentação oficial ou não foram testados (consulta em 24/12/2026).

## Atualizar da fase 0 para a fase 1

A ordem importa: primeiro o banco, depois o segredo, depois o servidor, por último a página de aprovação. Assim o
conector não fica fora do ar.

No PowerShell, escreva `npm.cmd`, `npx.cmd` e `neon.cmd` no lugar de `npm`, `npx` e `neon`.

### 1. Pegar o código

```sh
git switch phase-1
npm ci
```

### 2. Preparar o banco de produção

O CLI do Neon precisa estar instalado e a pasta, ligada ao seu projeto. Se for a primeira vez nesta máquina:

```sh
npm install -g neon
neon login
neon link
```

O `neon link` pergunta a organização e o projeto. Depois, veja se já existe um branch `dev`:

```sh
neon branches list
```

Se não existir, crie agora, **antes** de mexer na produção. É o banco de desenvolvimento, para onde você volta no passo 6:

```sh
neon branches create --name dev --schema-only --no-secrets
neon roles reset-password neondb_owner --branch dev
```

O segundo comando mostra a senha nova. Não precisa anotar; limpe a tela. Agora, a produção:

```sh
neon checkout production
neon status
```

**Confira se aparece `Branch  production`.** Os próximos comandos agem no branch que estiver selecionado e só aceitam a
produção com `--production` no fim.

```sh
npm run db:migrate -- --production
npm run db:password -- brain_mcp --production
npm run db:password -- brain_review --production
npm run db:seed -- --production
npm run db:embed -- --production
```

Cada um começa mostrando `Neon branch: production`.

O que cada um faz:

1. `db:migrate` cria as tabelas, as regras e os papéis. Rodar de novo não estraga nada.
2. `db:password` cria a senha de um papel: um para o servidor, outro para a página de aprovação. Elas não aparecem na
   tela: ficam nos arquivos `.env.brain_mcp.production` e `.env.brain_review.production`, que o git ignora.
3. `db:seed` carrega os dados fictícios da Helena, para você testar. Ele se recusa a rodar se o banco já tiver outros
   dados.
4. `db:embed` transforma os textos em vetores na Workers AI. Deve terminar com `86 passages embedded`.

### 3. Gravar o segredo do servidor

```sh
npm run secret:server:database
```

O servidor antigo ignora esse segredo, então nada muda ainda. Depois apague o arquivo:

```sh
rm .env.brain_mcp.production
```

O segredo tem de ser o do papel `brain_mcp`. Se você colar o endereço do dono do banco (`neondb_owner`), o servidor
recusa e responde que o banco não está configurado.

### 4. Publicar o servidor

```sh
npm run deploy
git checkout wrangler.jsonc
```

O segundo comando descarta o ID do KV que o Wrangler possa ter escrito no arquivo.

### 5. Publicar a página de aprovação

Siga [Publicar a página de aprovação](#publicar-a-página-de-aprovação) e volte aqui.

### 6. Voltar para o desenvolvimento

```sh
neon checkout dev
```

Faça isso logo, e confira com `neon status` se aparece `Branch  dev`. O `dev` é um banco separado, só com dados fictícios
e com senhas próprias. Se você acabou de criá-lo, ele está vazio: os comandos que o preparam estão no
[README](../README.md#run-and-test). **Nunca crie um branch a partir
do `production`:** ele nasceria com as suas memórias e com as mesmas senhas. Para uma experiência descartável, use
`neon checkout NOME --create`, que copia o `dev` e se apaga sozinho depois de 7 dias.

### 7. Conferir

1. No Claude, abra o conector. Em **Tool permissions** devem aparecer três tools: `Search memory`, `Read a memory` e
   `Propose a memory`. ⚠️ Se só houver duas, desconecte e conecte de novo.
2. No celular, em uma conversa nova, peça: "Procure na minha memória por que a Helena mudou de profissão." A resposta
   deve falar dos nove anos como contadora. Essa pergunta só funciona com a busca por sentido.
3. Peça: "Proponha uma memória: a Helena quer testar esmalte azul em abril." Depois peça: "Procure esmalte azul em
   abril." A proposta **não** pode aparecer.
4. Abra a página de aprovação no celular e entre com o GitHub. Ache a proposta, que pode não ser a primeira: use
   **Ver todas**. Toque em **Aprovar**.
5. Peça de novo ao Claude: "Procure esmalte azul em abril." Agora o fato **deve** aparecer.
6. Na página, toque em **Desfazer**, na faixa do topo. A proposta volta para a fila, e a busca deixa de achar o fato.
7. Peça: "Proponha uma memória com a chave forno_principal: o forno agora é de 120 litros." Na página, ela deve aparecer
   com o título **Isto mudou?**, ao lado do que está guardado. Toque em **Manter o atual**.
8. Rode `npx wrangler tail` e faça mais uma busca. Não pode aparecer `database_error` nem `embedding_failed`.

Depois de alguns minutos parado, a primeira busca e a primeira página demoram cerca de um segundo a mais, porque o Neon
grátis desliga o banco quando ele não é usado.

### 8. Limpar o que sobrou da fase 0

As propostas antigas ficaram no KV e somem sozinhas em 30 dias. Quando tiver certeza de que não vai voltar para a versão
anterior, apague o armazenamento que tem `PROPOSALS` no nome:

```sh
npx wrangler kv namespace list
npx wrangler kv namespace delete --namespace-id ID
```

### Se der errado

`npx wrangler rollback` volta para a versão anterior, desde que o KV das propostas ainda exista. O banco pode ficar como
está, porque a versão antiga não o usa. ⚠️ Não testado neste projeto.

A página de aprovação é independente: um problema nela não derruba o conector.

### Antes de colocar dado real

Primeiro ponha o backup para funcionar e restaure uma cópia, com o [guia de backup](backup.pt-BR.md). Depois tire os dados
fictícios:

```sh
neon checkout production
npm run db:seed -- --remove --production
neon checkout dev
```

Ele apaga só o que o `db:seed` criou e mostra quantas linhas de outra origem ficaram. O que você propôs durante o teste
fica: na página de aprovação, rejeite o que está pendente e, em **Memória**, tire de uso o que aprovou.

## Publicar a página de aprovação

Antes disso, o banco e o servidor precisam estar prontos, e o arquivo `.env.brain_review.production` precisa existir.

### 1. Publicar sem os segredos

```sh
npm run deploy:review
```

Anote o endereço que aparece no fim, `https://second-brain-review.SEU-SUBDOMINIO.workers.dev`. Abra no navegador: deve
aparecer **Falta configurar**. É seguro, porque sem os segredos ninguém entra.

### 2. Criar outro OAuth App no GitHub

Em **Settings > Developer settings > OAuth apps > New OAuth App**, preencha:

| Campo | Valor |
|---|---|
| Application name | `second-brain-review` (esse nome é público) |
| Homepage URL | `https://second-brain-review.SEU-SUBDOMINIO.workers.dev` |
| Authorization callback URL | `https://second-brain-review.SEU-SUBDOMINIO.workers.dev/callback` |

Deixe desligados a correspondência com curinga (*wildcard*) e o **Device Flow**. Clique em **Register application**,
copie o **Client ID**, clique em **Generate a new client secret** e copie o segredo.

Um App aceita até dez callbacks, então daria para usar o do servidor. Crie outro mesmo assim: o segredo do App também
assina a sessão da página, e o servidor MCP não pode conhecê-lo.

### 3. Gravar os segredos

Um por vez. Cole o valor quando o comando pedir:

```sh
npm run secret:review -- GITHUB_CLIENT_ID
npm run secret:review -- GITHUB_CLIENT_SECRET
npm run secret:review -- ALLOWED_GITHUB_USER_ID
npm run secret:review:database
```

- O último grava a senha do banco. **Use o comando pronto**, e não o `wrangler secret bulk` direto: sem a opção
  `-c wrangler.review.jsonc`, a senha iria para o servidor MCP.
- O `ALLOWED_GITHUB_USER_ID` é o mesmo número do servidor (veja o
  [passo 4](#4-descobrir-o-seu-id-numérico-do-github)).

Confira se os quatro nomes aparecem aqui, e depois apague o arquivo:

```sh
npx wrangler secret list -c wrangler.review.jsonc
rm .env.brain_review.production
```

Confira também se o servidor **não** tem `REVIEW_DATABASE_URL`:

```sh
npx wrangler secret list
```

Se tiver, apague com `npx wrangler secret delete REVIEW_DATABASE_URL`, crie outra senha para o `brain_review` e grave
no lugar certo.

### 4. Entrar

1. Abra o endereço da página no celular e toque em **Entrar com o GitHub**.
2. Na primeira vez, o GitHub pede para você autorizar o App. Ele só vê o seu perfil público.
3. Deve aparecer uma proposta. Com os dados fictícios, já há uma, sobre aulas às sextas, com o título **Isto mudou?**,
   porque existe outro fato sobre o mesmo assunto. Salve o endereço nos favoritos ou na tela inicial.

A sessão dura uma hora. Depois disso, um toque em **Entrar com o GitHub** costuma bastar.

### 5. Conhecer a página

- **Uma proposta por vez.** Aprovar ou rejeitar leva à próxima. **Decidir depois** só pula, sem gravar nada.
- **O assunto** aparece em cada proposta, porque o Claude também o recebe. Ele só dá nome ao que o fato trata, em até 5
  palavras e 40 letras. Se parecer uma ordem, rejeite.
- **Desfazer** fica na faixa do topo e, para as outras decisões, em **⋯ > Decididas há pouco**. Vale por 24 horas e enquanto
  a proposta não vence. Corrigir o fato encerra esse prazo. Depois, um fato aprovado só pode ser tirado de uso.
- **Não existe aprovar várias.** Rejeitar várias, sim: em **Ver todas > Selecionar** ou em **⋯ > Rejeitar todas**.
- **Faixa vermelha:** o texto tem partes escondidas, letras de outro alfabeto ou um endereço com letras e sinais que imitam os
  comuns. Um endereço com acento também recebe o aviso. Na dúvida, rejeite.
- **Fora de uso:** onde ficam os fatos trocados e os que você tirou. O Claude não vê, e dá para voltar a usar.

### 6. Voltar para o desenvolvimento

Se a pasta ainda estiver na produção, volte agora:

```sh
neon checkout dev
neon status
```

Tem de aparecer `Branch  dev`. Se ele acabou de ser criado, está vazio: os comandos que o preparam estão no
[README](../README.md#run-and-test).

## Primeira publicação do servidor

O servidor é publicado **antes** de ter os segredos. Isso é seguro: sem eles, ninguém consegue entrar.

### 1. Preparar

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

### 2. Publicar pela primeira vez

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

### 3. Criar o OAuth App no GitHub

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

### 4. Descobrir o seu ID numérico do GitHub

Abra `https://api.github.com/users/SEU-LOGIN` e copie o número do campo `id`. Com o GitHub CLI:

```sh
gh api user --jq .id
```

O servidor usa o número, e não o login, porque um login pode ser trocado e registrado por outra pessoa.

### 5. Preparar o banco e gravar os segredos

Crie a conta em <https://neon.com> e um projeto com Postgres 18. Instale o CLI com `npm install -g neon` e ligue a pasta
ao projeto com `neon link`. Depois faça os passos 2 e 3 de
[Atualizar da fase 0 para a fase 1](#atualizar-da-fase-0-para-a-fase-1). O passo 2 cria também o banco de desenvolvimento.
A pasta fica apontada para a **produção** até o último passo da página de aprovação, que volta para o `dev`.

Rode um por vez e cole o valor quando o comando pedir:

```sh
npx wrangler secret put GITHUB_CLIENT_ID
npx wrangler secret put GITHUB_CLIENT_SECRET
npx wrangler secret put ALLOWED_GITHUB_USER_ID
```

Cada comando já publica a mudança. Não é preciso rodar o deploy de novo.

Para conferir, abra `https://second-brain.SEU-SUBDOMINIO.workers.dev/authorize`. O certo é aparecer
"client_id is required". Se aparecer "This server is not configured yet", falta um segredo ou o ID não é um número.

### 6. Cadastrar no Claude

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

### 7. Testar no celular

1. Abra o app do Claude com a mesma conta. Se o conector não aparecer, saia e entre de novo.
2. Em uma conversa nova, toque em **+**, abra **Connectors** e ligue o conector.
3. Peça: "Procure na minha memória o que a Helena decidiu sobre o forno." A resposta deve citar um forno elétrico de
   80 litros.
4. Peça: "Proponha uma memória: a Helena quer testar esmalte azul em abril." A resposta deve dizer que ficou
   pendente.
5. Peça: "Procure esmalte azul." A proposta **não** pode aparecer.

Anote os resultados por alguns dias em [phase-0.md](phase-0.md).

## Ver os logs

Para a página de aprovação, acrescente `-c wrangler.review.jsonc` aos comandos e escolha **second-brain-review** no
painel.

- **Ao vivo:** `npx wrangler tail`. No terminal, ele mostra também a URL das requisições, que no login contém códigos
  temporários. Não cole essa saída em lugar público.
- **Guardados por 7 dias:** no painel, **Workers & Pages > second-brain > Observability**. Só aparecem os eventos do
  próprio servidor, sem consultas nem textos.
- **CPU:** **Workers & Pages > second-brain > Metrics**, no gráfico de **CPU time**. Estouro do limite aparece como
  `Exceeded CPU limit` em **Errors by outcome**.
- **Limpeza diária:** às 6h, a página apaga as propostas que venceram, inclusive as rejeitadas, e o texto original das
  que foram decididas há mais de um dia. Também refaz a busca por sentido que tiver faltado. O evento é
  `review_cleared`.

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

## Se a página de aprovação não abrir

1. **"Falta configurar":** falta um segredo, o ID não é um número ou o endereço do banco não é do papel `brain_review`.
2. **O GitHub reclama do `redirect_uri`:** a callback do OAuth App não é exatamente o endereço da página com
   `/callback` no fim.
3. **"Não foi possível entrar":** rode `npx wrangler tail -c wrangler.review.jsonc` e tente de novo. O campo `reason`
   diz o motivo:
   - `no_login`: passaram mais de dez minutos ou o login começou em outro navegador. Tente de novo.
   - `github_error`: o Client ID ou o segredo está errado, ou o GitHub não respondeu.
   - `account_not_allowed`: é outra conta do GitHub, ou o ID está errado.
4. **"Pedido recusado":** a página foi aberta antes de um novo login. Volte ao início e repita.
5. **"O banco não respondeu":** o `database_error` do log diz o motivo, como na lista acima.
6. **"Só é achado pelas mesmas palavras"**, em **Memória**: a Workers AI falhou na hora de aprovar. O fato vale. Toque em
   **Preparar agora** ou espere: a limpeza das 6h tenta de novo, 20 fatos por dia. Se for sempre o mesmo, o modelo recusa
   aquele texto: escreva de outro jeito, em **Corrigir**.
7. **"Este assunto já é de um fato reservado":** a página não pode mostrar esse fato, mas dois fatos não podem ter o mesmo
   assunto. Aprove com o nome sugerido ou escolha outro.
8. **"Não deu para desfazer":** o fato foi corrigido ou saiu de uso, já se passaram 24 horas ou outro fato ocupou o assunto.
   Nada mudou. Em **Memória**, tire de uso ou corrija.
9. **"Esta proposta não espera mais a sua decisão":** ela foi decidida em outra aba ou venceu. Se você tinha editado, a edição
   não foi gravada. Veja em **⋯ > Decididas há pouco** e, se for o caso, corrija o fato em **Memória**.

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
- **Cortar o acesso à página de aprovação:** `npx wrangler secret delete ALLOWED_GITHUB_USER_ID -c wrangler.review.jsonc`.
  Vale na hora, também para quem já entrou. Para encerrar só as sessões abertas, gere outro segredo no OAuth App da
  página e grave com `npm run secret:review -- GITHUB_CLIENT_SECRET`.
- **Cortar só o acesso ao banco:** crie uma senha nova e não a grave no Worker. A antiga para de valer na hora. Depois
  apague o arquivo com a senha e volte para o desenvolvimento:

  ```sh
  neon checkout production
  npm run db:password -- brain_mcp --production
  rm .env.brain_mcp.production
  neon checkout dev
  ```

  Para a página de aprovação, use `brain_review` nos dois lugares.
- **Apagar tudo:**
  1. No Claude, abra o conector e escolha **Remove** no menu de três pontos.
  2. Para as cópias, apague os arquivos e a chave no Backblaze B2 e o repositório `second-brain-backup`.
  3. Rode `npx wrangler delete` e `npx wrangler delete -c wrangler.review.jsonc`.
  4. Rode `npx wrangler kv namespace list` e apague o armazenamento do projeto (e o antigo `PROPOSALS`, se existir):
     `npx wrangler kv namespace delete --namespace-id ID`.
  5. No GitHub, abra cada um dos dois OAuth Apps e vá em **Advanced > Delete application**.
  6. No painel do Neon, abra o projeto e vá em **Settings > Delete**. Isso apaga as memórias de vez.
