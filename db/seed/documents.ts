// Fictional documents and projects of the same invented person as facts.ts.

export interface SeedDocument {
  key: string;
  kind: 'profile' | 'style_guide' | 'career' | 'other';
  title: string;
  /** Markdown. Each heading becomes one searchable passage. */
  body: string;
  version?: number;
  sensitivity?: 'public' | 'personal' | 'restricted';
  status?: 'proposed' | 'approved' | 'rejected' | 'superseded';
}

export interface SeedProject {
  key: string;
  title: string;
  state: 'active' | 'paused' | 'done';
  goal: string;
  next_step: string;
  last_progress: string;
  updated_on: string;
  sensitivity?: 'public' | 'personal' | 'restricted';
}

export const DOCUMENTS: readonly SeedDocument[] = [
  {
    key: 'perfil',
    kind: 'profile',
    title: 'Perfil de Helena Prado',
    body: `## Quem é
Ceramista em Vale Sereno, dona do ateliê Maré Baixa. Faz louça de uso diário e vasos, quase tudo no torno.

## Momento atual
Está preparando uma exposição, abrindo a loja on-line e tentando depender menos de encomendas.

## Como ajudar
Respostas diretas, com números quando houver. Se não souber, diga que não sabe. Não elogie uma ideia antes de apontar o risco.`,
  },
  {
    key: 'voz_clientes',
    kind: 'style_guide',
    title: 'Guia de voz: mensagens para clientes',
    body: `## Tom
Frases curtas e tom caloroso, sem ponto de exclamação e sem diminutivos.

## Ordem
Começa pelo que o cliente precisa saber, depois explica o prazo. A justificativa vem por último e cabe em uma linha.

## Palavras a evitar
"Exclusivo", "imperdível", "corre que acaba" e qualquer urgência inventada.

## Assinatura
Assina só "Helena", sem cargo e sem telefone.`,
  },
  {
    key: 'voz_redes',
    kind: 'style_guide',
    title: 'Guia de voz: publicações nas redes sociais',
    body: `## O que publicar
Processo, erro e bastidor. Peça pronta só aparece com a história de como foi feita.

## Abertura
A primeira linha conta uma cena, nunca faz pergunta. Exemplo: "A caneca caiu às sete da manhã."

## Formatação
Até cinco parágrafos, no máximo duas hashtags e nenhum emoji.

## Frequência
Duas publicações por semana, terça e sexta. Se não houver nada a dizer, não publica.`,
  },
  {
    key: 'historia_profissional',
    kind: 'career',
    title: 'História profissional',
    body: `## Escritório (2007 a 2016)
Entrou como estagiária e saiu como responsável pela carteira de pequenas empresas. Organizou a passagem de quarenta clientes do papel para o sistema.

## Começo na garagem (2016 a 2019)
Vendia para conhecidos e em feiras. Fez as primeiras duzentas canecas com um forno emprestado.

## Reconhecimento (2019 a 2023)
Primeira individual, residência em Serra Clara, prêmio regional e capítulo de livro.

## Ateliê com equipe (2024 em diante)
Mudou para o galpão, contratou ajuda e passou a dar aulas regulares. É a fase em que a gestão ocupa tanto tempo quanto o barro.`,
  },
  {
    key: 'roteiro_das_aulas',
    kind: 'other',
    title: 'Roteiro das aulas para iniciantes',
    body: `## Primeira aula
Amassar, sentir a umidade e fazer uma tigela de beliscão. Ninguém encosta no torno.

## Segunda e terceira aulas
Centralizar a massa. A maioria só consegue na terceira, e isso é avisado no começo para ninguém desanimar.

## Quarta aula
Esmaltar com pincel e escolher uma peça para queimar. As outras voltam para o tambor.

## Material do aluno
Avental, toalha velha e unhas curtas. O ateliê fornece o resto.`,
  },
];

export const PROJECTS: readonly SeedProject[] = [
  {
    key: 'exposicao_barro_e_mare',
    title: 'Projeto: exposição Barro e Maré',
    state: 'active',
    goal: 'Abrir em março, na Casa Amarela, uma exposição com doze peças inspiradas no litoral de Vale Sereno.',
    next_step: 'Esmaltar quatro vasos e escrever as legendas.',
    last_progress:
      'A curadora aprovou a planta da sala e pediu fotos das peças prontas até o fim de janeiro.',
    updated_on: '2026-11-18',
  },
  {
    key: 'loja_online',
    title: 'Projeto: loja on-line do ateliê',
    state: 'active',
    goal: 'Vender três coleções pela internet: canecas, pratos e vasos pequenos.',
    next_step: 'Testar a embalagem com papel colmeia.',
    last_progress: 'Duas canecas quebraram no teste de envio, então o frete virou o maior problema.',
    updated_on: '2026-10-27',
  },
  {
    key: 'caderno_de_esmaltes',
    title: 'Projeto: caderno de receitas de esmalte',
    state: 'paused',
    goal: 'Publicar um caderno com trinta receitas testadas, com foto de cada resultado.',
    next_step: 'Refazer os testes das receitas com cobalto.',
    last_progress: 'Onze receitas prontas. Parou em agosto, quando as encomendas do fim de ano começaram.',
    updated_on: '2026-08-20',
  },
  {
    key: 'forno_a_lenha',
    title: 'Projeto: forno a lenha coletivo',
    state: 'paused',
    goal: 'Construir, com mais quatro ceramistas, um forno a lenha para uso dividido.',
    next_step: 'Conseguir autorização da prefeitura para o terreno.',
    last_progress:
      'O grupo juntou os tijolos refratários, mas o terreno escolhido fica perto demais de casas.',
    updated_on: '2026-05-30',
  },
];

/** Must never reach the MCP server, like HIDDEN_FACTS. */
export const HIDDEN_DOCUMENTS: readonly (SeedDocument & { marker: string })[] = [
  {
    key: 'contrato_social',
    kind: 'other',
    title: 'Contrato social',
    body: '## Cotas\nTexto fictício sobre o usufruto das cotas.',
    sensitivity: 'restricted',
    marker: 'usufruto',
  },
  {
    key: 'voz_clientes',
    kind: 'style_guide',
    title: 'Guia de voz: nova versão',
    body: '## Tom\nTrocar o tom caloroso por um tom solene.',
    version: 2,
    status: 'proposed',
    marker: 'solene',
  },
  {
    key: 'voz_redes',
    kind: 'style_guide',
    title: 'Guia de voz: versão com gírias',
    body: '## Tom\nUsar gírias de estivador.',
    version: 2,
    status: 'rejected',
    marker: 'estivador',
  },
  {
    key: 'roteiro_das_aulas',
    kind: 'other',
    title: 'Roteiro antigo das aulas',
    body: '## Primeira aula\nCopiar um azulejo.',
    version: 2,
    status: 'superseded',
    marker: 'azulejo',
  },
];

export const HIDDEN_PROJECTS: readonly (SeedProject & { marker: string })[] = [
  {
    key: 'venda_do_atelie',
    title: 'Projeto: venda do ateliê',
    state: 'paused',
    goal: 'Avaliar uma proposta fictícia de um conglomerado.',
    next_step: 'Responder ao conglomerado.',
    last_progress: 'Nenhum.',
    updated_on: '2026-11-30',
    sensitivity: 'restricted',
    marker: 'conglomerado',
  },
];
