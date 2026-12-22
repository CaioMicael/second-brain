# Como publicar

Leva uns 20 minutos. Tudo cabe nos planos gratuitos da Cloudflare e do GitHub, sem cadastrar cartão.
Itens com ⚠️ não puderam ser confirmados na documentação oficial (consulta em 22/12/2026).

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
- O Wrangler cria sozinho os dois armazenamentos KV e escreve os IDs deles em `wrangler.jsonc`. **Descarte essa
  mudança**, porque as próximas publicações funcionam sem os IDs:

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

## 5. Gravar os segredos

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
5. Abra a página do conector. Em **Tool permissions** devem aparecer `Search memory` e `Propose a memory`.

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
- **Propostas pendentes:** troque `ID` pelo código que a tool devolveu.

  ```sh
  npx wrangler kv key list --binding PROPOSALS --remote
  npx wrangler kv key get "proposal:ID" --binding PROPOSALS --remote
  ```

  ⚠️ Não testado sem os IDs em `wrangler.jsonc`. Se o Wrangler reclamar, use `--namespace-id` com o ID mostrado em
  `npx wrangler kv namespace list`.

## Se o Claude não conectar

1. Rode `npx wrangler tail` e tente de novo.
2. **Nada aparece no log:** a requisição não chegou ao servidor. Confira a URL e o `/mcp` no fim. O `workers.dev` tem
   uma proteção contra robôs que não dá para desligar e que bloqueia antes do log.
3. **Aparece `authorize_failed`:** o campo `reason` diz o motivo. `account_not_allowed` significa outra conta do
   GitHub ou ID errado.
4. **Aparece `storage_error`:** a cota diária do KV deve ter acabado. Logins e renovações voltam às 21h de Brasília
   (00:00 UTC).
5. **Aparece `mcp_denied` com `reason: origin`:** o app usou um endereço de origem que o servidor não conhece. O valor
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
- **Apagar tudo:**
  1. No Claude, abra o conector e escolha **Remove** no menu de três pontos.
  2. Rode `npx wrangler delete`.
  3. Rode `npx wrangler kv namespace list` e apague os dois armazenamentos do projeto:
     `npx wrangler kv namespace delete --namespace-id ID`.
  4. No GitHub, abra o OAuth App e vá em **Advanced > Delete application**.
