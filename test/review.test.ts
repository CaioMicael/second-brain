import { afterEach, describe, expect, it, vi } from 'vitest';
import { tryEmbed } from '../src/ai';
import { openDatabase } from '../src/database';
import { EMBEDDING_MODEL } from '../src/embeddings';
import worker from '../src/review/index';
import { clean, hasHidden, reveal, toKey } from '../src/review/text';
import { searchMemory } from '../src/search';
import { DATABASE_HOST, databaseUrl } from './support/database-url';
import { asOwner, events, logs } from './support/harness';
import { type Owner, propose, removeProposals, reviewEnv, signedIn, stored } from './support/review';

const BROKEN_AI = { run: () => Promise.reject(new Error('3036: out of quota')) } as unknown as Ai;

afterEach(async () => {
  vi.useRealTimers();
  await removeProposals();
});

/** The titles that Claude's search returns, by meaning and by words, or by words alone. */
async function search(question: string, byWordsOnly = false): Promise<string[]> {
  const embeddings = byWordsOnly ? null : await tryEmbed(reviewEnv.AI, [question]);
  const results = await searchMemory(openDatabase(databaseUrl('brain_mcp')), {
    queries: [question],
    embeddings,
    embeddingModel: EMBEDDING_MODEL,
    limit: 5,
    client: null,
  });
  return results.map(({ title }) => title);
}

/** Proposes, opens the review and approves without a change. */
async function approved(owner: Owner, proposal: Parameters<typeof propose>[0]): Promise<string> {
  const id = await propose(proposal);
  const page = await owner.press(await owner.see(`/proposals/${id}`), 'Aprovar');
  expect(page.text).toContain('Aprovada.');
  return id;
}

/** Runs something while the database answers in another way. Null means the usual answer. */
async function withDatabase<T>(answer: () => Promise<Response> | null, work: () => Promise<T>): Promise<T> {
  const send = vi.mocked(fetch).getMockImplementation() as typeof fetch;
  vi.mocked(fetch).mockImplementation((input, init) => {
    const toDatabase = new URL(new Request(input, init).url).hostname === DATABASE_HOST;
    return (toDatabase && answer()) || send(input, init);
  });
  try {
    return await work();
  } finally {
    vi.mocked(fetch).mockImplementation(send);
  }
}

describe('the list', () => {
  it('shows what the owner needs to judge each proposal', async () => {
    const owner = await signedIn();
    await propose({ key: 'canoagem', quote: 'as aulas começam em maio' });
    await propose({
      title: 'Prefere remo curto',
      text: 'Usa um remo curto nas descidas.',
      kind: 'preference',
    });
    const { text } = await owner.see('/');
    const [pending] = await asOwner(
      `SELECT count(*)::int AS count FROM brain.fact WHERE status = 'proposed' AND expires_at > now()`,
    );
    expect(text).toContain(`${pending?.count} propostas esperam a sua decisão`);
    expect(text).toContain('A turma de canoagem começa em maio.');
    expect(text).toContain('Decisão');
    expect(text).toContain('Preferência');
    expect(text).toContain('Dito por você, segundo quem propôs');
    expect(text).toContain('Inferido por quem propôs');
    expect(text).toContain('as aulas começam em maio');
    expect(text).toMatch(/conversa \(review\.example\), \d\d\/\d\d\/\d{4}/);
    expect(text).toMatch(/Decidir até\d\d\/\d\d\/\d{4} \(30 dias\)/);
  });

  it('says so when there is nothing to decide', async () => {
    // The fictional data has one proposal.
    const pending =
      await asOwner(`UPDATE brain.fact SET expires_at = now() - interval '1 day' WHERE status = 'proposed'
                                   RETURNING id`);
    const { text, forms } = await (await signedIn()).see('/');
    await asOwner(`UPDATE brain.fact SET expires_at = now() + interval '30 days' WHERE id = ANY ($1)`, [
      pending.map(({ id }) => id),
    ]);
    expect(text).toContain('Nenhuma proposta para decidir');
    expect(forms.map(({ action }) => action)).toEqual(['/logout']);
  });

  it('rejects several at once, and only the marked ones', async () => {
    const owner = await signedIn();
    const [first, second, third] = [await propose(), await propose(), await propose()];
    const page = await owner.see('/');
    const form = page.forms.find(({ action }) => action === '/reject');
    const version = (id: string) => new RegExp(`${id}:\\d+`).exec(page.html)?.[0] ?? '';
    // Nothing is marked at first.
    expect(form?.fields.map(([name]) => name)).toEqual(['token']);
    const response = await owner.post('/reject', [
      ...(form?.fields ?? []),
      ['seen', version(first)],
      ['seen', version(third)],
    ]);
    expect(response.headers.get('location')).toBe('/?done=rejected');
    expect(await Promise.all([first, second, third].map(stored))).toMatchObject([
      { status: 'rejected' },
      { status: 'proposed' },
      { status: 'rejected' },
    ]);
  });

  it('marks all of them with a link, and says when one was decided elsewhere', async () => {
    const owner = await signedIn();
    const [first, second] = [await propose({ key: 'canoagem' }), await propose()];
    const page = await owner.see('/?select=all');
    const others = page.forms
      .find(({ action }) => action === '/reject')
      ?.fields.filter(
        ([name, value]) => name === 'token' || value.startsWith(first) || value.startsWith(second),
      );
    expect(others).toHaveLength(3);
    await owner.press(await owner.see(`/proposals/${first}`), 'Aprovar');
    const response = await owner.post('/reject', others ?? []);
    expect(response.headers.get('location')).toBe('/?done=rejected_some');
    expect(await stored(first)).toMatchObject({ status: 'approved' });
    expect(await stored(second)).toMatchObject({ status: 'rejected' });
  });
});

describe('approving', () => {
  it('makes the fact available to Claude, by words and by meaning', async () => {
    const owner = await signedIn();
    const text = 'Helena faz natação às terças.';
    const id = await propose({ title: 'Natação', text, key: 'natacao_semanal', quote: 'nado às terças' });
    expect(await search('esporte na piscina')).not.toContain('Natação');
    const page = await owner.press(await owner.see(`/proposals/${id}`), 'Aprovar');
    expect(page.text).toContain('Aprovada.');
    expect(await stored(id)).toEqual({
      status: 'approved',
      key: 'natacao_semanal',
      kind: 'decision',
      title: 'Natação',
      body: text,
    });
    // No word in common, so this one needs the embedding.
    expect(await search('esporte na piscina')).toContain('Natação');
    expect(await search('esporte na piscina', true)).not.toContain('Natação');
    expect(await search('natação', true)).toContain('Natação');
  });

  it('stores what the owner typed instead of the proposal', async () => {
    const owner = await signedIn();
    const id = await propose({ key: 'canoagem' });
    const typed = {
      title: 'Canoagem em junho',
      body: 'A turma começa em junho.',
      kind: 'reference',
      key: 'Aula de Canôa',
    };
    const preview = await owner.press(await owner.see(`/proposals/${id}`), 'Conferir sem aprovar', typed);
    expect(preview.text).toContain('Proposta, com as suas mudanças Canoagem em junho');
    expect(await stored(id)).toMatchObject({ status: 'proposed', title: 'Aula de canoagem' });
    await owner.press(preview, 'Aprovar');
    expect(await stored(id)).toEqual({
      status: 'approved',
      title: 'Canoagem em junho',
      body: 'A turma começa em junho.',
      kind: 'reference',
      key: 'aula_de_canoa',
    });
  });

  it.each([
    ['a key', { key: '' }, 'Escreva uma chave'],
    ['a kind', { kind: 'other' }, 'Escolha o tipo'],
    ['a title', { title: ' \u200b ' }, 'Escreva um título'],
    ['a text', { body: '\u202e\n' }, 'Escreva um texto'],
    ['a text that fits', { body: 'x'.repeat(2001) }, 'Escreva um texto de até 2.000'],
    ['a title that fits', { title: 'x'.repeat(121) }, 'Escreva um título de até 120'],
  ])('needs %s', async (_, typed, message) => {
    const owner = await signedIn();
    const id = await propose({ key: 'canoagem' });
    const page = await owner.press(await owner.see(`/proposals/${id}`), 'Aprovar', typed);
    expect(page.status).toBe(409);
    expect(page.text).toContain(message);
    expect(await stored(id)).toMatchObject({ status: 'proposed' });
  });

  it('still counts when Workers AI is down, says what is missing and lets the owner finish it', async () => {
    const owner = await signedIn({ AI: BROKEN_AI });
    const id = await propose({
      title: 'Natação',
      text: 'Helena faz natação às terças.',
      key: 'natacao_semanal',
    });
    const list = await owner.press(await owner.see(`/proposals/${id}`), 'Aprovar');
    expect(list.status).toBe(200);
    expect(list.text).toContain('Aprovada.');
    expect(list.text).toContain('1 fato aprovado só é achado pelas mesmas palavras');
    expect(await search('natação', true)).toContain('Natação');
    expect(events('embedding_failed')).toMatchObject([{ code: '3036' }]);

    expect((await owner.press(list, 'Preparar agora')).text).toContain('ainda não funcionou');
    const fact = await owner.see(`/facts/${id}`);
    expect((await owner.press(fact, 'Preparar agora')).text).toContain('ainda não funcionou');

    owner.change({ AI: reviewEnv.AI });
    const done = await owner.press(await owner.see(`/facts/${id}`), 'Preparar agora');
    expect(done.text).toContain('Busca por sentido pronta.');
    expect(done.text).not.toContain('Preparar agora');
    expect(await search('esporte na piscina')).toContain('Natação');
    expect((await owner.see('/')).text).not.toContain('Preparar agora');
  });

  it('is not reported as a failure when the database stops answering right after it', async () => {
    const owner = await signedIn();
    const id = await propose({ key: 'canoagem' });
    const form = (await owner.see(`/proposals/${id}`)).forms.at(-1);
    let requests = 0;
    const response = await withDatabase(
      () => (++requests > 1 ? Promise.reject(new Error('lost')) : null),
      () => owner.post(`/proposals/${id}`, [...(form?.fields ?? []), ['action', 'approve']]),
    );
    expect(requests).toBeGreaterThan(1);
    expect(response.headers.get('location')).toBe('/?done=approved');
    expect(await stored(id)).toMatchObject({ status: 'approved' });
  });
});

describe('a key that already has a fact', () => {
  const OLD = { title: 'Canoagem em maio', text: 'A turma começa em maio.', key: 'canoagem' };
  const NEW = { title: 'Canoagem em junho', text: 'A turma começa em junho.', key: 'canoagem' };

  it('shows both and replaces the old one, which stays in the history', async () => {
    const owner = await signedIn();
    const oldId = await approved(owner, OLD);
    const newId = await propose(NEW);
    expect((await owner.see('/')).text).toContain('Já existe um fato com esta chave');
    const page = await owner.see(`/proposals/${newId}`);
    expect(page.text).toMatch(/O que vale hoje Canoagem em maio.*Proposta Canoagem em junho/);
    expect(page.forms.at(-1)?.buttons.map(({ label }) => label)).toEqual([
      'Conferir sem aprovar',
      'Substituir',
      'Aprovar com outra chave',
      'Rejeitar',
    ]);
    expect((await owner.press(page, 'Substituir')).text).toContain('Substituído.');
    expect(await stored(oldId)).toMatchObject({ status: 'superseded', body: OLD.text });
    expect(await stored(newId)).toMatchObject({ status: 'approved', body: NEW.text });
    expect((await owner.see('/facts?old=1')).text).toContain('Canoagem em maio');
    expect(await search('canoagem')).toContain('Canoagem em junho');
    expect(await search('canoagem')).not.toContain('Canoagem em maio');
  });

  it('is not replaced by an approval that did not show it', async () => {
    const owner = await signedIn();
    const newId = await propose(NEW);
    const before = await owner.see(`/proposals/${newId}`);
    expect(before.text).not.toContain('O que vale hoje');
    const oldId = await approved(owner, OLD);
    const page = await owner.press(before, 'Aprovar');
    expect(page.status).toBe(409);
    expect(page.text).toContain('Já existe um fato aprovado com esta chave');
    expect(page.text).toContain('O que vale hoje Canoagem em maio');
    expect(await stored(oldId)).toMatchObject({ status: 'approved' });
    expect(await stored(newId)).toMatchObject({ status: 'proposed' });
  });

  it('can stay, when they are different facts and the proposal gets another key', async () => {
    const owner = await signedIn();
    const oldId = await approved(owner, OLD);
    const newId = await propose(NEW);
    const page = await owner.see(`/proposals/${newId}`);
    // The same key again is not another key.
    expect((await owner.press(page, 'Aprovar com outra chave')).status).toBe(409);
    await owner.press(page, 'Aprovar com outra chave', { key: 'canoagem_avancada' });
    expect(await stored(oldId)).toMatchObject({ status: 'approved', key: 'canoagem' });
    expect(await stored(newId)).toMatchObject({ status: 'approved', key: 'canoagem_avancada' });
  });

  it('can stay, when the proposal is rejected', async () => {
    const owner = await signedIn();
    const oldId = await approved(owner, OLD);
    const newId = await propose(NEW);
    await owner.press(await owner.see(`/proposals/${newId}`), 'Rejeitar');
    expect(await stored(oldId)).toMatchObject({ status: 'approved' });
    expect(await stored(newId)).toMatchObject({ status: 'rejected' });
  });

  it('changes nothing when the old fact is not the one on the screen anymore', async () => {
    const owner = await signedIn();
    const oldId = await approved(owner, OLD);
    const newId = await propose(NEW);
    const before = await owner.see(`/proposals/${newId}`);
    await owner.press(await owner.see(`/facts/${oldId}`), 'Gravar correção', { body: 'Começa em abril.' });
    const page = await owner.press(before, 'Substituir', { title: 'Canoagem' });
    expect(page.status).toBe(409);
    expect(page.text).toContain('Algo não está mais como você viu');
    expect(page.text).toContain('Começa em abril.');
    // What the owner typed is still there, because the proposal is the same.
    expect(page.text).toContain('Proposta, com as suas mudanças Canoagem');
    expect(await stored(oldId)).toMatchObject({ status: 'approved' });
    expect(await stored(newId)).toMatchObject({ status: 'proposed' });
  });

  it('changes nothing when the owner typed another key and pressed replace', async () => {
    const owner = await signedIn();
    const oldId = await approved(owner, OLD);
    const newId = await propose(NEW);
    const page = await owner.press(await owner.see(`/proposals/${newId}`), 'Substituir', { key: 'outra' });
    expect(page.status).toBe(409);
    expect(await stored(oldId)).toMatchObject({ status: 'approved' });
    expect(await stored(newId)).toMatchObject({ status: 'proposed' });
  });
});

describe('a decision about something that is not on the screen anymore', () => {
  it('is not taken when the text changed', async () => {
    const owner = await signedIn();
    const id = await propose({ key: 'canoagem' });
    const before = await owner.see(`/proposals/${id}`);
    await asOwner(`UPDATE brain.fact SET body = 'Outro texto, que o dono não viu.' WHERE id = $1`, [id]);
    for (const button of ['Aprovar', 'Rejeitar']) {
      const page = await owner.press(before, button, { title: 'Digitado antes' });
      expect(page.status).toBe(409);
      expect(page.text).toContain('Algo não está mais como você viu');
      // Shows the current text, and not what was typed about the other one.
      expect(page.text).toContain('Outro texto, que o dono não viu.');
      expect(page.html).not.toContain('Digitado antes');
      expect(await stored(id)).toMatchObject({ status: 'proposed' });
    }
  });

  it('is not taken twice', async () => {
    const owner = await signedIn();
    const id = await propose({ key: 'canoagem' });
    const before = await owner.see(`/proposals/${id}`);
    await owner.press(before, 'Rejeitar');
    const page = await owner.press(before, 'Aprovar');
    expect(page.status).toBe(409);
    expect(page.text).toContain('não está mais pendente');
    expect(await stored(id)).toMatchObject({ status: 'rejected' });
    expect((await owner.see(`/proposals/${id}`)).status).toBe(404);
    expect((await owner.see(`/facts/${id}`)).status).toBe(404);
  });

  it('is not taken after the proposal expired, and it leaves the list', async () => {
    const owner = await signedIn();
    const id = await propose({ key: 'canoagem' });
    const before = await owner.see(`/proposals/${id}`);
    await asOwner('UPDATE brain.fact SET expires_at = now() WHERE id = $1', [id]);
    // The change above gave the row another version. Even with the right one, the database says no.
    const [row] = await asOwner('SELECT xmin::text AS version FROM brain.fact WHERE id = $1', [id]);
    for (const form of before.forms) {
      for (const field of form.fields) if (field[0] === 'seen') field[1] = `${id}:${row?.version}`;
    }
    const page = await owner.press(before, 'Aprovar');
    expect(page.status).toBe(409);
    expect(page.text).toContain('não está mais pendente');
    expect(await stored(id)).toMatchObject({ status: 'proposed' });
    expect((await owner.see('/')).html).not.toContain(id);
    expect((await owner.see(`/proposals/${id}`)).status).toBe(404);
  });

  it.each(['', 'x', `${'0'.repeat(8)}:1`, "' OR true --:1"])('needs a version: "%s"', async (seen) => {
    const owner = await signedIn();
    const id = await propose({ key: 'canoagem' });
    const fields = (await owner.see(`/proposals/${id}`)).forms
      .at(-1)
      ?.fields.filter(([name]) => name !== 'seen');
    const response = await owner.post(`/proposals/${id}`, [
      ...(fields ?? []),
      ['seen', seen],
      ['action', 'approve'],
    ]);
    expect(response.status).toBe(404);
    expect(await stored(id)).toMatchObject({ status: 'proposed' });
  });

  it('cannot be sent to another proposal', async () => {
    const owner = await signedIn();
    const [shown, other] = [await propose({ key: 'canoagem' }), await propose({ key: 'remo' })];
    const fields = (await owner.see(`/proposals/${shown}`)).forms.at(-1)?.fields ?? [];
    expect((await owner.post(`/proposals/${other}`, [...fields, ['action', 'approve']])).status).toBe(404);
    expect(await Promise.all([shown, other].map(stored))).toMatchObject([
      { status: 'proposed' },
      { status: 'proposed' },
    ]);
  });
});

describe('approved facts', () => {
  it('can be found, corrected, taken out of use and brought back', async () => {
    const owner = await signedIn();
    const id = await approved(owner, { key: 'canoagem', title: 'Canoagem', text: 'Começa em maio.' });
    expect((await owner.see('/facts?words=CANOAGÉM')).links).toContain(`/facts/${id}`);
    expect((await owner.see('/facts?words=100%25')).links).not.toContain(`/facts/${id}`);

    const page = await owner.press(await owner.see(`/facts/${id}`), 'Gravar correção', {
      title: 'Natação',
      body: 'Natação às quintas.',
    });
    expect(page.text).toContain('Correção gravada.');
    // The embedding is of the new text.
    expect(await search('esporte na piscina')).toContain('Natação');

    const old = await owner.press(await owner.see(`/facts/${id}`), 'Tirar de uso');
    expect(old.text).toContain('Fato fora de uso');
    expect(old.text).toMatch(/Fora de uso desde\d\d/);
    expect(await search('esporte na piscina')).not.toContain('Natação');
    expect((await owner.see('/facts')).links).not.toContain(`/facts/${id}`);
    expect((await owner.see('/facts?old=1')).links).toContain(`/facts/${id}`);

    const back = await owner.press(old, 'Voltar a usar');
    expect(back.text).toContain('O fato voltou a valer.');
    expect(await search('esporte na piscina')).toContain('Natação');
  });

  it('do not change when they are not as the owner saw them, or when the key is taken', async () => {
    const owner = await signedIn();
    const id = await approved(owner, { key: 'canoagem', text: 'Começa em maio.' });
    const before = await owner.see(`/facts/${id}`);
    await owner.press(before, 'Gravar correção', { body: 'Começa em junho.' });
    for (const button of ['Gravar correção', 'Tirar de uso']) {
      const page = await owner.press(before, button, { body: 'Começa em julho.' });
      expect(page.status).toBe(409);
      expect(await stored(id)).toMatchObject({ status: 'approved', body: 'Começa em junho.' });
    }

    const other = await approved(owner, { key: 'remo', title: 'Remo', text: 'O remo é curto.' });
    const page = await owner.press(await owner.see(`/facts/${other}`), 'Gravar correção', {
      key: 'canoagem',
    });
    expect(page.status).toBe(409);
    expect(page.text).toContain('Já existe um fato aprovado com esta chave');
    expect(await stored(other)).toMatchObject({ key: 'remo' });
  });

  it('cannot come back while another one has the key', async () => {
    const owner = await signedIn();
    const oldId = await approved(owner, { key: 'canoagem' });
    const newId = await propose({ key: 'canoagem', title: 'Outra' });
    await owner.press(await owner.see(`/proposals/${newId}`), 'Substituir');
    const page = await owner.press(await owner.see(`/facts/${oldId}`), 'Voltar a usar');
    expect(page.status).toBe(409);
    expect(await stored(oldId)).toMatchObject({ status: 'superseded' });
    // After the new one is out of use, it can: this undoes a replacement made by mistake.
    await owner.press(await owner.see(`/facts/${newId}`), 'Tirar de uso');
    await owner.press(await owner.see(`/facts/${oldId}`), 'Voltar a usar');
    expect(await stored(oldId)).toMatchObject({ status: 'approved' });
  });

  it('do not include the restricted ones', async () => {
    const owner = await signedIn();
    const [restricted] = await asOwner(`SELECT id FROM brain.fact WHERE sensitivity = 'restricted'`);
    expect((await owner.see('/facts?words=faturamento')).html).not.toContain('livro-caixa');
    expect((await owner.see(`/facts/${restricted?.id}`)).status).toBe(404);
  });
});

describe('text from outside', () => {
  const ATTACK = `<script>alert(1)</script><img src=x onerror=alert(1)>"><a href="https://evil.example">Aprovar</a>
</textarea></form><form action="https://evil.example"><button>Aprovar</button> &lt;b&gt; javascript:alert(1)`;

  it('never becomes markup, a link or a form', async () => {
    const owner = await signedIn();
    const attack = { title: ATTACK.slice(0, 120), text: ATTACK, quote: ATTACK };
    const id = await propose({ ...attack, key: 'canoagem' });
    await asOwner(
      'UPDATE brain.source SET title = $2 WHERE id = (SELECT source_id FROM brain.fact WHERE id = $1)',
      [id, ATTACK.slice(0, 200)],
    );
    const pages = [await owner.see('/'), await owner.see(`/proposals/${id}`)];
    pages.push(
      await owner.press(pages[1] as (typeof pages)[0], 'Conferir sem aprovar', { body: `${ATTACK} de novo` }),
    );
    await owner.press(pages[1] as (typeof pages)[0], 'Aprovar');
    pages.push(await owner.see('/facts'), await owner.see(`/facts/${id}`));
    pages.push(await owner.see(`/facts?words=${encodeURIComponent(ATTACK.slice(0, 90))}`));
    for (const { status, tags, links, forms, text } of pages) {
      expect(status).toBe(200);
      expect(text).toContain('alert(1)');
      for (const tag of ['script', 'img', 'iframe', 'object', 'base', 'svg']) expect(tags).not.toContain(tag);
      for (const link of [...links, ...forms.map(({ action }) => action)]) expect(link).toMatch(/^\/(?!\/)/);
    }
    // And it is stored as it was, because all of it was on the screen.
    expect(await stored(id)).toMatchObject({ status: 'approved', body: ATTACK });
    await asOwner(`UPDATE brain.source SET title = 'conversa (review.example)' WHERE title = $1`, [
      ATTACK.slice(0, 200),
    ]);
  });

  it.each([
    ['a text direction override', 'Pagar \u202e001 siaer\u202c', 'U+202E'],
    ['text made of tag characters', 'Fato\u{e0041}\u{e0042}\u{e0043}', 'U+E0041 e mais 2'],
    ['a zero width space', 'sem\u200bpre', 'U+200B'],
    ['a variation selector', 'a\u{e0100}', 'U+E0100'],
    ['a blank letter', 'a\u3164', 'U+3164'],
    ['a blank braille pattern', 'a\u2800', 'U+2800'],
    ['a soft hyphen', 'nun\u00adca', 'U+00AD'],
    ['a private use character', 'a\ue000', 'U+E000'],
    ['a control character', 'a\u0008', 'U+0008'],
  ])('shows %s, and does not store it', async (_, hidden, code) => {
    const owner = await signedIn();
    const text = `Um texto comum. ${hidden} Fim.`;
    const id = await propose({ key: 'canoagem', text, title: `Título ${hidden}` });
    expect((await owner.see('/')).text).toContain('Tem caracteres ocultos');
    const page = await owner.see(`/proposals/${id}`);
    expect(page.text).toContain('caracteres que não aparecem na tela');
    expect(page.text.split(`[oculto: ${code}]`)).toHaveLength(3);
    await owner.press(page, 'Aprovar');
    const saved = await stored(id);
    expect(saved?.status).toBe('approved');
    expect(`${saved?.title}${saved?.body}`).not.toMatch(/[\p{C}\p{Default_Ignorable_Code_Point}\u2800]/u);
  });

  it('cannot be approved when something is hidden in the quote, which Claude would get too', async () => {
    const owner = await signedIn();
    const id = await propose({ key: 'canoagem', quote: 'em maio\u{e0041}\u{e0042}' });
    const page = await owner.see(`/proposals/${id}`);
    expect(page.text).toContain('em maio[oculto: U+E0041 e mais 1]');
    expect(page.forms.at(-1)?.buttons.map(({ label }) => label)).toEqual(['Rejeitar']);
    await owner.press(page, 'Rejeitar');
    expect(await stored(id)).toMatchObject({ status: 'rejected' });
  });

  it('may have emoji, but not what else their invisible parts can carry', () => {
    for (const emoji of ['❤️', '👩‍🎨', '👩🏽‍🎨', '🏳️‍🌈']) expect(clean(`a ${emoji} b`)).toBe(`a ${emoji} b`);
    expect(clean('a\ufe0f\u200d❤️\ufe0f\ufe00 b❤\u200dc')).toBe('a❤️ b❤c');
  });

  it('cannot push the rest out of sight with blank lines and spaces', () => {
    const text = `Começo.${'\n \t'.repeat(500)}\r\n\u2028\u00a0Fim.${' '.repeat(300)}!`;
    expect(clean(text)).toBe('Começo.\n\nFim. !');
    expect(reveal(text).markup).toBe('Começo.\n\nFim. !');
    expect(hasHidden(text)).toBe(false);
    expect(hasHidden(`Começo.${'\n\u200b'.repeat(500)}Fim.`)).toBe(true);
    expect(clean(`Começo.${'\n\u200b'.repeat(500)}Fim.`)).toBe('Começo.\n\nFim.');
  });

  it('appears in full where the decision is made, and cut in the list', async () => {
    const owner = await signedIn();
    const text = `${'palavra '.repeat(245)}no fim, o perigo.`;
    const id = await propose({ key: 'canoagem', text });
    expect((await owner.see('/')).text).not.toContain('no fim, o perigo.');
    const page = await owner.see(`/proposals/${id}`);
    expect(page.text.indexOf('no fim, o perigo.')).toBeLessThan(page.text.indexOf('Rejeitar'));
    expect(page.text).toContain('no fim, o perigo.');
  });

  it('turns into a key only with letters and numbers', () => {
    expect(toKey('  Forno Principal! ')).toBe('forno_principal');
    expect(toKey('Decisão: ação & reação')).toBe('decisao_acao_reacao');
    expect(toKey('"><script>')).toBe('script');
    expect(toKey(`${'a'.repeat(79)} b`)).toBe('a'.repeat(79));
    expect(toKey('!?')).toBe('');
  });
});

describe('when the database fails', () => {
  it('does not promise that nothing was stored when it cannot know', async () => {
    const owner = await signedIn();
    const page = await withDatabase(
      () => Promise.reject(new Error('lost')),
      () => owner.see('/'),
    );
    expect(page.status).toBe(503);
    expect(page.text).toContain('confira na lista antes de repetir');
  });

  it('shows and logs no stored text from the error', async () => {
    const owner = await signedIn();
    const error = { message: 'value "zimbório" is wrong', detail: 'zimbório', code: '22000' };
    const page = await withDatabase(
      async () => Response.json(error, { status: 400 }),
      () => owner.see('/facts'),
    );
    expect(page.status).toBe(503);
    expect(page.text).toContain('Nada foi gravado.');
    expect(page.html + logs.join()).not.toContain('zimbório');
    expect(events('database_error')).toMatchObject([{ code: '22000' }]);
  });
});

it('logs decisions without their content', async () => {
  const owner = await signedIn();
  await approved(owner, {
    title: 'Sigilo',
    text: 'O segredo é abacaxi.',
    key: 'fruta_secreta',
    quote: 'abacaxi',
  });
  await owner.see('/facts?words=abacaxi');
  expect(events('review_action')).toEqual([{ event: 'review_action', action: 'approve', result: 'done' }]);
  expect(logs.join()).not.toMatch(/abacaxi|sigilo|fruta_secreta/i);
});

it('clears what expired every day, and nothing else', async () => {
  const owner = await signedIn();
  const ids = {
    pending: await propose(),
    kept: await approved(owner, { key: 'canoagem' }),
    expired: await propose(),
    rejected: await propose(),
    recentlyRejected: await propose(),
  };
  await asOwner(`UPDATE brain.fact SET status = 'rejected' WHERE id = ANY ($1)`, [
    [ids.rejected, ids.recentlyRejected],
  ]);
  await asOwner('UPDATE brain.fact SET expires_at = now() WHERE id = ANY ($1)', [
    [ids.kept, ids.expired, ids.rejected],
  ]);
  const count = () =>
    asOwner(
      `SELECT (SELECT count(*)::int FROM brain.source) AS sources, (SELECT count(*)::int FROM brain.fact) AS facts`,
    );
  const [before] = await count();
  await worker.scheduled({} as ScheduledController, reviewEnv);
  const [after] = await count();
  expect(after).toEqual({ sources: Number(before?.sources) - 2, facts: Number(before?.facts) - 2 });
  expect(await Promise.all(Object.values(ids).map(async (id) => (await stored(id))?.status))).toEqual([
    'proposed',
    'approved',
    undefined,
    undefined,
    'rejected',
  ]);
  expect(events('review_cleared')).toEqual([{ event: 'review_cleared', facts: 2, sources: 2 }]);
});
