// Fictional questions about the seed data. Written, with their answers, before the search existed.

export type QuestionType = 'same_words' | 'paraphrase' | 'broad' | 'unanswerable';

export interface Question {
  id: string;
  type: QuestionType;
  text: string;
  /** Keys of the facts, documents or projects that answer it. */
  expected: readonly string[];
}

const group = (type: QuestionType, prefix: string, items: readonly [string, ...string[]][]): Question[] =>
  items.map(([text, ...expected], index) => ({ id: `${prefix}${index + 1}`, type, text, expected }));

export const QUESTIONS: readonly Question[] = [
  // Uses the words of the answer.
  ...group('same_words', 'S', [
    ['O que a Helena decidiu sobre o forno elétrico?', 'forno_principal'],
    ['Quantos alunos cabem nas aulas para iniciantes?', 'horario_das_aulas'],
    ['Quem é o fornecedor da argila branca?', 'fornecedor_de_argila'],
    ['Qual é o preço da caneca?', 'tabela_de_precos'],
    ['Quanto a argila encolhe até a queima final?', 'encolhimento_da_argila'],
    ['Quando passa a coleta da transportadora?', 'transportadora'],
    ['Qual foi o Prêmio Mãos da Serra?', 'premio'],
    ['Quantas demãos leva o esmalte verde-musgo?', 'receita_verde_musgo'],
    ['Qual é o próximo passo da loja on-line?', 'loja_online'],
    ['O que combinamos no contrato com o restaurante Cais Nove?', 'parceria_restaurante'],
    ['Quantas hashtags usar nas publicações?', 'voz_redes'],
    ['O que o aluno precisa levar de material?', 'roteiro_das_aulas'],
  ]),
  // Shares no word stem with the answer. test/db/questions.test.ts checks it.
  ...group('paraphrase', 'P', [
    ['Por que ela largou a profissão antiga?', 'carreira_anterior'],
    ['Tem alguma restrição alimentar que eu deva saber antes de cozinhar para ela?', 'presentes_e_comida'],
    ['Como dar um retorno negativo sem deixá-la chateada?', 'como_receber_criticas'],
    ['Ela tem algum problema de saúde que limita o serviço?', 'tendinite'],
    ['Que esporte ela pratica?', 'atividade_fisica'],
    ['Existe bicho de estimação por lá?', 'gato'],
    ['Já aconteceu de estourar o combinado e frustrar um comprador?', 'entrega_atrasada'],
    ['Quem foi o professor dela no início?', 'aprendizado_com_mestre'],
    ['Posso ligar para ela no meio da semana?', 'dia_sem_celular'],
    ['Ela topa produção em massa para empresas?', 'brindes_corporativos'],
    ['O que acontece se o produto se danificar no caminho?', 'politica_de_trocas'],
    ['Qual é o meio de transporte que ela escolhe para ir longe?', 'viagens'],
    ['Ela faz algum trabalho social?', 'oficina_com_idosos'],
    ['Ela tem medo de plateia?', 'palestra'],
    ['Quais substâncias perigosas ela eliminou?', 'esmaltes_sem_chumbo'],
    ['Quem cuida da parte jurídica?', 'familia'],
    ['Que proteção existe caso o imóvel pegue fogo?', 'seguro_do_atelie'],
    ['O que ela pretende mudar nas finanças no próximo ano?', 'meta_do_ano'],
  ]),
  // Vague, or needs more than one answer.
  ...group('broad', 'B', [
    ['Quem ajuda a Helena no dia a dia?', 'ajudante', 'familia'],
    [
      'O que já deu errado no ateliê e o que ela aprendeu?',
      'fornada_perdida',
      'entrega_atrasada',
      'linha_preta',
    ],
    ['Como escrever um texto que pareça ter sido escrito por ela?', 'voz_clientes', 'voz_redes'],
    ['Onde ela gasta mais dinheiro hoje?', 'fornecedor_de_esmalte', 'endereco_do_atelie'],
    ['Quais projetos estão parados e por quê?', 'caderno_de_esmaltes', 'forno_a_lenha'],
    [
      'Como organizar a semana dela sem atrapalhar a produção?',
      'reunioes',
      'dia_sem_celular',
      'horario_das_aulas',
    ],
    ['O que falta para a exposição de março?', 'exposicao_barro_e_mare'],
    ['Por onde ela vende e por onde não vende?', 'loja_online', 'marketplaces', 'feiras_de_rua'],
  ]),
  // Nothing in the data answers these.
  ...group('unanswerable', 'N', [
    ['Qual é o time de futebol dela?'],
    ['Que carro ela dirige?'],
    ['Em quem ela votou na última eleição?'],
    ['Qual é a senha do wi-fi do galpão?'],
    ['Que série ela está assistindo?'],
    ['Qual linguagem de programação ela usa?'],
  ]),
];

/**
 * A second set, about other parts of the data. Written after seeing only the totals of a first version of the
 * search, and used once, after the search was final. It shows whether the choices made with QUESTIONS hold up.
 */
export const HOLDOUT: readonly Question[] = [
  ...group('same_words', 'HS', [
    ['Qual é a curva de queima do biscoito?', 'curva_de_queima'],
    ['Quanto duram as resistências do forno?', 'manutencao_do_forno'],
    ['Qual é o prazo de uma encomenda?', 'prazo_das_encomendas'],
    ['Quem é a curadora da Casa Amarela?', 'curadora'],
    ['Por que o ateliê se chama Maré Baixa?', 'nome_do_atelie'],
    ['Quais idiomas ela fala?', 'idiomas'],
  ]),
  ...group('paraphrase', 'HP', [
    ['Posso gravar um recado falado para ela?', 'mensagens_de_voz'],
    ['Ela se incomoda com barulho enquanto produz?', 'musica_no_trabalho'],
    ['Que tons combinam com o gosto dela?', 'cores_favoritas'],
    ['Como registrar imagens dos produtos para o catálogo?', 'fotografia_das_pecas'],
    ['Dá para parcelar ou pagar depois?', 'forma_de_receber'],
    ['Ela fez faculdade de quê?', 'formacao'],
    ['Ela desperdiça muito material?', 'reciclagem_de_argila'],
    ['Como ela define quanto cobrar?', 'formacao_de_preco'],
    ['Dá para encaixar mais um trabalho personalizado agora?', 'limite_de_encomendas'],
    ['Existe um plano caso o computador estrague?', 'copia_das_fotos'],
    ['Ela já lidou com público infantil?', 'oficina_na_escola'],
    ['Ela confia nos outros para fazer as coisas?', 'maior_receio'],
    ['Qual é o problema de infraestrutura no verão?', 'agua_do_galpao'],
    ['Ela já publicou algo escrito?', 'capitulo_de_livro'],
  ]),
  ...group('broad', 'HB', [
    [
      'Quem são os fornecedores dela?',
      'fornecedor_de_argila',
      'fornecedor_de_esmalte',
      'fornecedor_de_embalagem',
    ],
    ['Que reconhecimento ela já teve na carreira?', 'premio', 'primeira_exposicao', 'capitulo_de_livro'],
    ['Como apresentar um problema a ela?', 'como_receber_criticas', 'perfil'],
    [
      'Qual é a rotina de manutenção do ateliê?',
      'manutencao_do_forno',
      'copia_das_fotos',
      'reciclagem_de_argila',
    ],
    ['O que ela espera de 2027?', 'meta_do_ano', 'exposicao_barro_e_mare'],
    ['Quais são os limites físicos e de tempo dela?', 'tendinite', 'limite_de_encomendas'],
  ]),
];
