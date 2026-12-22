export interface Memory {
  id: string;
  title: string;
  text: string;
  /** ISO date the memory refers to. */
  date: string;
  source: string;
}

/** Fictional notes about an invented person, Helena Prado, who runs a pottery studio. */
export const MEMORIES: readonly Memory[] = [
  {
    id: 'mem-001',
    title: 'Projeto: exposição Barro e Maré',
    text: 'Helena prepara a exposição "Barro e Maré" com doze peças inspiradas no litoral de Vale Sereno. A abertura está marcada para março, na Casa Amarela. Faltam esmaltar quatro vasos e escrever as legendas. A curadora pediu fotos das peças prontas até o fim de janeiro.',
    date: '2026-11-18',
    source: 'reunião com a curadoria',
  },
  {
    id: 'mem-002',
    title: 'Decisão: trocar o forno a gás por um elétrico',
    text: 'Depois de comparar os dois orçamentos, Helena decidiu comprar um forno elétrico de 80 litros. O motivo principal foi o controle de temperatura nas queimas de esmalte. O forno a gás continua no ateliê até junho, só para as peças grandes.',
    date: '2026-09-03',
    source: 'caderno do ateliê',
  },
  {
    id: 'mem-003',
    title: 'Decisão: aulas só aos sábados',
    text: 'As aulas para iniciantes passam a acontecer apenas aos sábados de manhã, com no máximo seis alunos. As turmas de quarta à noite foram encerradas porque sobrava pouco tempo para a produção.',
    date: '2026-07-22',
    source: 'planejamento do semestre',
  },
  {
    id: 'mem-004',
    title: 'Preferência: reuniões',
    text: 'Helena prefere reuniões curtas, de até 30 minutos, sempre depois das 14h. As manhãs são reservadas para o torno. Se o assunto couber em uma mensagem, ela prefere a mensagem.',
    date: '2026-05-10',
    source: 'conversa',
  },
  {
    id: 'mem-005',
    title: 'Estilo de escrita: mensagens para clientes',
    text: 'Frases curtas e tom caloroso, sem ponto de exclamação e sem diminutivos. Começa pelo que o cliente precisa saber, depois explica o prazo. Assina só "Helena". Evita as palavras "exclusivo" e "imperdível".',
    date: '2026-08-14',
    source: 'revisão de mensagens antigas',
  },
  {
    id: 'mem-006',
    title: 'Projeto: loja on-line do ateliê',
    text: 'A loja on-line vai começar com três coleções: canecas, pratos e vasos pequenos. O frete é o maior problema: duas canecas quebraram no teste de envio. O próximo passo é testar a embalagem com papel colmeia.',
    date: '2026-10-27',
    source: 'caderno do ateliê',
  },
  {
    id: 'mem-007',
    title: 'Preferência: presentes e comida',
    text: 'Gosta de chá de hortelã e não toma café. É alérgica a amendoim. De presente, prefere livros de botânica ou sementes para a horta.',
    date: '2026-04-02',
    source: 'conversa',
  },
  {
    id: 'mem-008',
    title: 'Fornecedor de argila',
    text: 'A argila branca vem da Olaria Três Pontes, em sacos de 20 quilos. O pedido mínimo é de dez sacos e a entrega leva cerca de duas semanas. Pedir sempre antes do dia 10 para receber no mesmo mês.',
    date: '2026-06-19',
    source: 'e-mail do fornecedor',
  },
];
