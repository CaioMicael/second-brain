# Backup

Todo dia, de madrugada, um robô no GitHub copia o banco, **restaura a cópia para provar que ela presta**, cifra e guarda
no Backblaze B2. Se a cópia do dia não chegar, o Healthchecks.io manda um e-mail. Tudo cabe nos planos gratuitos, sem
cartão.

| Quem | O que vê |
|---|---|
| GitHub | O texto aberto, só na memória da máquina e enquanto o robô roda |
| Backblaze B2 | Um arquivo cifrado, a data e o tamanho |
| Healthchecks.io | Só que o robô terminou ou falhou |
| Você | Tudo: só as suas duas chaves privadas abrem as cópias |

Cada cópia dura 90 dias. Itens com ⚠️ não puderam ser confirmados na documentação oficial ou não foram testados
(consulta em 24/12/2026).

**No PowerShell**, escreva `npm.cmd` e `neon.cmd` no lugar de `npm` e `neon`. Os comandos deste guia rodam na pasta
`second-brain`, menos quando ele diz outra.

- **Primeira vez?** Siga de [Preparar](#preparar) até [Testar no seu PC](#testar-no-seu-pc).
- **Chegou um e-mail?** Vá para [Quando o aviso chegar](#quando-o-aviso-chegar).
- **O banco sumiu?** Vá para [Restaurar de verdade](#restaurar-de-verdade).

## Preparar

Antes: o banco de produção já tem de existir ([guia de publicação](deploy.pt-BR.md)), o código do `second-brain` já tem
de estar no GitHub, e o seu GitHub precisa da verificação em duas etapas. A senha do robô lê a memória inteira e vai
ficar guardada lá.

### 1. Criar as suas duas chaves

```sh
npm run backup:keys -- ../second-brain-backup/recipients.txt
```

Rode você mesmo, numa janela de terminal. O comando mostra uma chave privada por vez, limpa a tela e pede a chave de
volta, para provar que você guardou:

1. **MAIN**, a principal: salve no gerenciador de senhas.
2. **SPARE**, a reserva: copie à mão num papel, em grupos de seis, e guarde fora de casa. São 77 letras e números.
   Maiúsculas e espaços não importam na hora de digitar.

As privadas não são gravadas em arquivo nenhum. As públicas vão para o `recipients.txt`, que não é segredo.

- **Não tire foto nem print.** Eles costumam ir para a nuvem.
- **Não passe pelo Bloco de Notas.** O do Windows 11 guarda o texto mesmo sem salvar.
- Se o histórico da área de transferência estiver ligado (tecla Windows + V), apague a chave de lá.

**Perder as duas chaves inutiliza todas as cópias.** Ninguém consegue recuperá-las.

### 2. Preparar o Backblaze B2

1. Entre em <https://secure.backblaze.com>. No menu, em **B2 Cloud Storage**, abra **Application Keys**.
2. Em **Master Application Key**, clique em **Generate New Master Application Key** e confirme. Deixe a página aberta: a
   chave só aparece uma vez.
3. Invente um nome para o depósito, com letras, números e hifens. Ele é único no mundo todo, então evite dados pessoais.
4. Rode, com esse nome, e cole os dois valores quando o comando pedir:

   ```sh
   npm run backup:bucket -- NOME-DO-DEPOSITO
   ```

O comando cria um depósito privado, com a regra de 90 dias, e uma chave que **só envia para ele**. Essa chave vai para o
arquivo `.env.b2`, que o git ignora. A chave mestra não é gravada: feche a página sem guardá-la. Quando precisar de
outra, gere de novo.

**Por que não criar a chave no painel?** A documentação não diz se a opção **Write Only** também permite apagar. O robô
confere e recusa uma chave que leia ou apague.

**A regra de 90 dias:** depois de 60 dias a cópia é escondida, e 30 dias depois é apagada. A chave do robô também
consegue esconder arquivos. Se ela vazar, você ainda tem 30 dias para perceber.

### 3. Criar os dois avisos

No <https://healthchecks.io>, crie dois *checks*. Em cada um, dê o nome e ajuste o prazo em **Change Schedule**:

| Nome | Period | Grace Time |
|---|---|---|
| `Backup diario` | 1 day | 12 hours |
| `Teste do backup no PC` | 90 days | 7 days |

Em **Integrations**, confira se o seu e-mail aparece. Um *check* novo só começa a contar depois do primeiro sinal, então
nada chega por enquanto.

### 4. Criar a senha do robô no banco

```sh
neon checkout production
npm run db:migrate -- --production
npm run db:password -- brain_backup --production
neon checkout dev
```

O segundo comando cria o papel `brain_backup`, que lê tudo e não altera nada. O terceiro grava a senha em
`.env.brain_backup.production`, sem mostrar.

### 5. Criar o repositório privado

O robô mora em outro repositório, **privado**, que tem só a rotina e as chaves públicas. O código que ele roda é o do
`second-brain`, num commit fixo.

Abra `../second-brain-backup/.github/workflows/backup.yml` e confira a linha `ref:`. Ela tem de ser o commit do
`second-brain` que está no GitHub e cujas migrações você acabou de usar. Para descobrir, rode `git rev-parse HEAD`.

Na pasta `second-brain-backup`:

```sh
git add recipients.txt .github
git commit -m "Add the public keys"
gh repo create second-brain-backup --private --source . --push
```

De volta à pasta `second-brain`, grave os segredos. Troque `SEU-LOGIN`:

```sh
gh secret set -f .env.brain_backup.production -R SEU-LOGIN/second-brain-backup
gh secret set -f .env.b2 -R SEU-LOGIN/second-brain-backup
gh secret set SIGNAL_URL -R SEU-LOGIN/second-brain-backup
```

O último pede um valor. Cole o endereço do aviso `Backup diario`, no formato `https://hc-ping.com/...`. Depois confira se
aparecem quatro nomes (`B2_KEY`, `B2_KEY_ID`, `BACKUP_DATABASE_URL`, `SIGNAL_URL`) e apague os arquivos:

```sh
gh secret list -R SEU-LOGIN/second-brain-backup
rm .env.brain_backup.production
rm .env.b2
```

O GitHub não mostra um segredo depois de gravado. Se perder algum, crie outro.

### 6. Rodar pela primeira vez

1. No GitHub, abra `second-brain-backup`, vá em **Actions > Backup** e clique em **Run workflow**.
2. Espere uns 3 minutos e abra a execução. O passo **Back up** tem de terminar assim:

   ```
   Copied
   Restored in memory, and every table came back equal
   Stored 2026-12-24T07-17-02Z.age, SHA-256 ...
   Signal sent
   ```

3. No B2, em **Browse Files**, o arquivo tem de estar lá.
4. No Healthchecks.io, o `Backup diario` tem de estar verde.
5. **Teste o alarme.** No navegador, abra o endereço do aviso com `/fail` no fim. O e-mail tem de chegar em minutos.
   Depois clique em **Ping Now!** para voltar ao verde.

Daí em diante ele roda sozinho às 4h17. O GitHub pode atrasar ou pular um dia; é para isso que o aviso existe.

## Testar no seu PC

Faça agora e **a cada 3 meses**, quando o segundo aviso cobrar. É a única prova de que as suas chaves funcionam.

1. No B2, em **Browse Files**, marque a cópia mais nova e clique em **Download**.
2. Rode, com o caminho do arquivo, e cole a chave privada (ela não aparece):

   ```sh
   npm run backup:restore -- CAMINHO/2026-12-24T07-17-02Z.age
   ```

3. O comando restaura tudo na memória, compara com o que foi copiado e mostra um resumo. **Confira se a data e os números
   fazem sentido.** Nada é gravado, e o banco de verdade não é tocado.
4. Deu certo? No Healthchecks.io, abra `Teste do backup no PC` e clique em **Ping Now!**.
5. Apague o arquivo baixado.

Alterne: num trimestre use a chave principal, no outro digite a reserva, do papel.

O download é manual de propósito. Assim não há no seu PC uma chave que leia as cópias, e você descobre cedo se perdeu o
acesso ao B2.

## Quando o aviso chegar

Abra `second-brain-backup` no GitHub, em **Actions**. **As cópias anteriores continuam guardadas**, então há tempo para
resolver com calma. Depois de corrigir, clique em **Run workflow**.

**Não há execução hoje:** o GitHub pulou ou desligou a rotina. Se aparecer **Enable workflow**, clique. Depois,
**Run workflow**.

**Há uma execução em vermelho.** Se parou antes do passo **Back up**, costuma ser um site fora do ar: rode de novo. Se foi
no **Back up**, a linha `FAILED` diz o motivo:

| Mensagem | O que fazer |
|---|---|
| `The migrations of the database are not the ones of this commit` | O banco mudou e o robô não. Veja [Atualizar o robô](#atualizar-o-robô) |
| `brain_backup cannot read ...` | Uma tabela nova não foi liberada para o robô. Falta um `GRANT` numa migração |
| `Tables outside the schema "brain"` | Alguém criou uma tabela fora do lugar, e ela ficaria sem cópia. Mova ou apague |
| `The database has no facts` | **Pare e olhe o banco.** Se os fatos sumiram, [restaure](#restaurar-de-verdade). O histórico do Neon volta só 6 horas |
| `Restored, but not equal to the original` | A cópia saiu diferente e não foi guardada. Rode de novo. Se repetir, é defeito no código |
| `error 28P01` | A senha do robô mudou. Veja [Trocar uma chave ou senha](#trocar-uma-chave-ou-senha) |
| `pg_dump could not connect` ou outro `error` | O Neon pode estar fora do ar ou sem cota no mês. Confira no painel dele |
| `B2 refused (sign-in): 401` | A chave do B2 foi apagada ou está errada. Troque |
| `B2 refused (...): 403` | O espaço ou a cota grátis acabou. Confira em **Caps & Alerts** |
| `The B2 key can do more than upload` | A chave não é a do `backup:bucket`. Troque |
| `Healthchecks.io did not confirm the signal` | A cópia **foi** guardada. Confira o segredo `SIGNAL_URL` |
| `... is missing` | Falta esse segredo no repositório |

## Restaurar de verdade

Sempre num projeto **novo** do Neon. O antigo fica como está, para o caso de ainda ter algo aproveitável.

**Faça isto uma vez antes de colocar dado real**, para testar, e apague o projeto no fim. ⚠️ A restauração foi testada num
branch esvaziado do Neon, mas os comandos que criam e ligam um projeto novo não foram.

1. **Baixe a cópia** no B2. Na execução daquele dia, no GitHub, a linha `Stored` mostra um SHA-256. Ele tem de ser igual ao
   que o comando do passo 3 mostra. Isso prova que foi o robô que fez o arquivo: qualquer pessoa com as suas chaves
   públicas consegue criar um que abre.
2. **Crie o projeto** e ligue a pasta a ele. Antes, anote o projeto e a organização atuais, que o `neon status` mostra:

   ```sh
   neon status
   neon projects create --name second-brain-novo --pg-version 18 --region-id aws-us-east-2 --org-id SUA-ORGANIZACAO --no-secrets
   neon link --project-id ID-DO-PROJETO-NOVO -y
   ```

3. **Restaure.** O comando testa na memória primeiro e só aceita um banco vazio:

   ```sh
   npm run backup:restore -- CAMINHO/ARQUIVO.age --into-neon --production
   ```

   Se ele reclamar que o branch não se chama `production`, tire o `--production`, aqui e nos próximos comandos.
4. **Atualize e refaça os vetores**, que não vão na cópia. Sem eles, a busca funciona só por palavras:

   ```sh
   npm run db:migrate -- --production
   npm run db:embed -- --production
   ```

5. **Apague de novo o que você já tinha apagado.** Uma cópia antiga traz de volta fatos que você mandou sumir. Use a sua
   lista de IDs (veja [Apagar um fato já](#apagar-um-fato-já)).
6. **Crie senhas novas.** Os papéis voltam sem senha:

   ```sh
   npm run db:password -- brain_mcp --production
   npm run db:password -- brain_review --production
   npm run db:password -- brain_backup --production
   ```

**Se era só o teste:** rode `npm run eval`, que faz perguntas sobre os dados fictícios. Os números devem ficar perto dos de
[phase-1.md](phase-1.md#search-quality). Depois volte ao projeto de antes e apague o novo:

```sh
neon link --project-id ID-DO-PROJETO-ANTIGO -y
neon checkout dev
neon projects delete ID-DO-PROJETO-NOVO
rm .env.brain_mcp.production
rm .env.brain_review.production
rm .env.brain_backup.production
```

**Se era para valer:** grave as três senhas nos lugares delas: `brain_mcp` no servidor, `brain_review` na página
([guia de publicação](deploy.pt-BR.md)) e `brain_backup` no GitHub, como no [passo 5](#5-criar-o-repositório-privado).
Depois rode o robô e crie outro `dev`.

**Sem este programa**, o [age](https://age-encryption.org) oficial, versão 1.3 ou mais nova, também abre a cópia:
`age --decrypt -i chave.txt ARQUIVO.age | gunzip`. Sai um JSON com as migrações e os comandos SQL. Ele fica aberto no
disco, então apague depois.

## Apagar um fato já

Tirar de uso na página não apaga. E, quando você corta algo de uma proposta antes de aprovar, o texto original ainda fica
no banco por um ou dois dias, para dar para desfazer. A frase citada fica sempre, e não muda quando você edita. Para apagar
mesmo:

1. No painel do Neon, no branch `production`, abra o **SQL Editor** e ache o ID. Este comando procura no texto de hoje, no
   que tinha sido proposto e nas frases citadas:

   ```sql
   SELECT fact.id, fact.status, fact.title
   FROM brain.fact JOIN brain.source ON source.id = source_id LEFT JOIN brain.decision ON decision.fact_id = fact.id
   WHERE concat_ws(' ', fact.key, fact.title, fact.body, source.title, source.excerpt,
                   decision.key, decision.title, decision.body) ILIKE '%palavra%';
   ```

   A palavra pode aparecer só no que foi cortado. Por isso o título que vem na resposta pode não ter nada a ver com ela.
2. Apague o fato, as buscas que o encontraram e as fontes que ficaram sem uso. O texto que tinha sido proposto e a frase
   citada vão junto. Troque `ID` nos dois lugares e repita para cada ID da lista:

   ```sql
   BEGIN;
   DELETE FROM brain.usage WHERE 'ID' = ANY (returned);
   DELETE FROM brain.fact WHERE id = 'ID';
   DELETE FROM brain.source WHERE NOT EXISTS (SELECT FROM brain.fact WHERE source_id = source.id)
     AND NOT EXISTS (SELECT FROM brain.evidence WHERE source_id = source.id);
   COMMIT;
   ```

   Rode de novo o comando do passo 1. Agora ele não pode achar nada.
3. Anote o ID, **sem o texto**, na sua lista de apagados. Se um dia restaurar uma cópia antiga, repita o passo 2.
4. **As cópias ainda têm o fato por até 90 dias**, cifrado. Se não quiser esperar:
   1. No GitHub, clique em **Run workflow** e espere ficar verde.
   2. No B2, em **Browse Files**, abra o depósito, marque todos os arquivos **menos o que acabou de chegar**, clique em
      **Delete** e confirme.
   3. ⚠️ A documentação não diz se isso inclui arquivos já escondidos, com mais de 60 dias. Confira se o depósito ficou
      com um arquivo só.

O próprio Neon guarda o histórico por 6 horas e cópias internas por até 30 dias. Isso não dá para adiantar.

## Trocar uma chave ou senha

| O que vazou | O que quem pegou consegue | O que fazer |
|---|---|---|
| Senha do `brain_backup` | **Ler a memória inteira** | Refaça o [passo 4](#4-criar-a-senha-do-robô-no-banco), sem o `db:migrate`, e grave o segredo de novo. A senha antiga para de valer na hora |
| Chave do B2 | Enviar arquivos e esconder cópias. Não lê nem apaga | No B2, em **Application Keys**, clique em **Delete Key**. Refaça o passo 4 do [B2](#2-preparar-o-backblaze-b2), com o mesmo nome de depósito, e grave o segredo |
| Uma chave privada sua | Abrir as cópias, se também conseguir os arquivos | Apague o `recipients.txt`, refaça o [passo 1](#1-criar-as-suas-duas-chaves), envie com `git push`, rode o robô e apague as cópias antigas no B2 |
| Endereço do aviso | Mandar um sinal falso e esconder uma falha | Crie outro *check*, grave o `SIGNAL_URL` e apague o antigo |
| Sua conta do GitHub | Tudo o que o robô consegue | Recupere a conta e troque os quatro segredos |

**Perdeu só uma das chaves privadas?** A outra ainda abre tudo. Crie duas novas do mesmo jeito e guarde a que restou por
90 dias, até a última cópia antiga vencer.

## Atualizar o robô

Toda vez que uma migração nova for para o `production`, o robô para de propósito até você apontá-lo para o código novo. Em
`second-brain-backup/.github/workflows/backup.yml`, troque o `ref:` pelo commit que você usou no banco (na pasta
`second-brain`, `git rev-parse HEAD`), envie com `git push` e clique em **Run workflow**.

Só troque por um commit seu e que já passou nos testes: esse código roda com a senha que lê tudo.
