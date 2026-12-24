// Plays the owner in a browser that is on the review page.
import type { ReviewEnv } from '../../src/config';
import { openDatabase } from '../../src/database';
import { type Proposal, proposeMemory } from '../../src/memory';
import worker from '../../src/review/index';
import { databaseUrl } from './database-url';
import { fakeAi } from './fake-ai';
import { asOwner, Browser, github } from './harness';
import { OWNER_ID, REVIEW_SECRETS } from './secrets';

export const REVIEW = 'https://brain-review.example.com';
export const reviewEnv: ReviewEnv = { ...REVIEW_SECRETS, AI: fakeAi as unknown as Ai };

export const callReview = async (url: string, init?: RequestInit, overrides: Partial<ReviewEnv> = {}) =>
  worker.fetch(new Request(url, init) as Parameters<typeof worker.fetch>[0], { ...reviewEnv, ...overrides });

interface Form {
  action: string;
  fields: [name: string, value: string][];
  buttons: { label: string; name: string; value: string }[];
}

export interface Page {
  status: number;
  /** What the tags are, whatever the text says. */
  tags: string[];
  links: string[];
  forms: Form[];
  /** What the owner reads, without the tags. */
  text: string;
  html: string;
}

const decode = (value: string) =>
  value.replace(/&#(\d+);/g, (_, code: string) => String.fromCharCode(Number(code)));

/** Reads a page with a real HTML parser. */
export async function read(response: Response): Promise<Page> {
  const html = await response.text();
  const page: Page = { status: response.status, tags: [], links: [], forms: [], text: '', html };
  const form = () => page.forms.at(-1) as Form;
  const attribute = (element: Element, name: string) => decode(element.getAttribute(name) ?? '');
  let button: Form['buttons'][number] | undefined;
  await new HTMLRewriter()
    .on('*', {
      element(element) {
        page.tags.push(element.tagName);
        for (const name of ['href', 'src'])
          if (element.hasAttribute(name)) page.links.push(attribute(element, name));
      },
    })
    .on('form', {
      element(element) {
        page.forms.push({ action: attribute(element, 'action'), fields: [], buttons: [] });
      },
    })
    .on('form input', {
      element(element) {
        if (element.getAttribute('type') === 'checkbox' && !element.hasAttribute('checked')) return;
        form().fields.push([attribute(element, 'name'), attribute(element, 'value')]);
      },
    })
    .on('form select', {
      element(element) {
        form().fields.push([attribute(element, 'name'), '']);
      },
    })
    .on('form option[selected]', {
      element(element) {
        (form().fields.at(-1) as [string, string])[1] = attribute(element, 'value');
      },
    })
    .on('form textarea', {
      element(element) {
        form().fields.push([attribute(element, 'name'), '']);
      },
      text({ text }) {
        const field = form().fields.at(-1) as [string, string];
        field[1] += decode(text);
      },
    })
    .on('form button', {
      element(element) {
        button = { label: '', name: attribute(element, 'name'), value: attribute(element, 'value') };
        form().buttons.push(button);
      },
      text({ text }) {
        if (button) button.label += text;
      },
    })
    .onDocument({
      text({ text }) {
        page.text += decode(text);
      },
    })
    .transform(new Response(html))
    .text();
  page.text = page.text.replace(/\s+/g, ' ');
  return page;
}

export class Owner extends Browser {
  constructor(private readonly settings: Partial<ReviewEnv> = {}) {
    super({}, (url, init) => callReview(String(url), init, settings));
  }

  /** The same browser and cookies, after the owner of the server changed something. */
  change(settings: Partial<ReviewEnv>): void {
    Object.assign(this.settings, settings);
  }

  async signIn(githubId = OWNER_ID): Promise<Response> {
    const toGitHub = await this.open(`${REVIEW}/login`);
    return this.open(github.authorize(toGitHub.headers.get('location') ?? '', githubId));
  }

  async see(path: string): Promise<Page> {
    return read(await this.open(REVIEW + path));
  }

  post(path: string, fields: [string, string][], headers: Record<string, string> = { origin: REVIEW }) {
    return this.open(REVIEW + path, { method: 'POST', body: new URLSearchParams(fields), headers });
  }

  /** Presses a button of a page, after typing in some fields. Follows the redirect, like a browser. */
  async press(page: Page, label: string, typed: Record<string, string> = {}): Promise<Page> {
    const form = page.forms.find(({ buttons }) => buttons.some((button) => button.label === label));
    const button = form?.buttons.find((candidate) => candidate.label === label);
    if (!form || !button) throw new Error(`There is no button "${label}" in: ${page.text}`);
    const fields = form.fields.map(([name, value]): [string, string] => [name, typed[name] ?? value]);
    if (button.name) fields.push([button.name, button.value]);
    const response = await this.post(form.action, fields);
    const location = response.headers.get('location');
    return location ? this.see(location) : read(response);
  }
}

export async function signedIn(settings: Partial<ReviewEnv> = {}): Promise<Owner> {
  const owner = new Owner(settings);
  await owner.signIn();
  return owner;
}

const CLIENT = 'review.example';
const asMcp = openDatabase(databaseUrl('brain_mcp'));

/** What propose_memory does. Returns the ID. */
export async function propose(proposal: Partial<Proposal> = {}): Promise<string> {
  const { id } = await proposeMemory(
    asMcp,
    { title: 'Aula de canoagem', text: 'A turma de canoagem começa em maio.', kind: 'decision', ...proposal },
    CLIENT,
  );
  return id;
}

export const removeProposals = async () => {
  const mine = `(SELECT id FROM brain.source WHERE title = 'conversa (${CLIENT})')`;
  await asOwner(`DELETE FROM brain.fact WHERE source_id IN ${mine}`);
  await asOwner(`DELETE FROM brain.source WHERE id IN ${mine}`);
};

export const stored = async (id: string) => {
  const [row] = await asOwner('SELECT status, key, kind, title, body FROM brain.fact WHERE id = $1', [id]);
  return row;
};
