// Plays the owner in a browser that is on the review page.
import { createExecutionContext, waitOnExecutionContext } from 'cloudflare:test';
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

export async function callReview(url: string, init?: RequestInit, overrides: Partial<ReviewEnv> = {}) {
  const context = createExecutionContext();
  const request = new Request(url, init) as Parameters<typeof worker.fetch>[0];
  const response = await worker.fetch(request, { ...reviewEnv, ...overrides }, context);
  await waitOnExecutionContext(context);
  return response;
}

interface Form {
  method: string;
  action: string;
  fields: [name: string, value: string][];
  /** The ones that can be seen. */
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

/** The other tags separate words, as they do on the screen. */
const INLINE = ['mark', 'bdi', 'span', 'b', 'em'];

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
        if (!INLINE.includes(element.tagName)) page.text += ' ';
        for (const name of ['href', 'src'])
          if (element.hasAttribute(name)) page.links.push(attribute(element, name));
      },
    })
    .on('form', {
      element(element) {
        const method = attribute(element, 'method');
        page.forms.push({ method, action: attribute(element, 'action'), fields: [], buttons: [] });
      },
    })
    .on('form input', {
      element(element) {
        const isChoice = ['checkbox', 'radio'].includes(attribute(element, 'type'));
        if (isChoice && !element.hasAttribute('checked')) return;
        form().fields.push([attribute(element, 'name'), attribute(element, 'value')]);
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
        if (!element.hasAttribute('aria-hidden')) form().buttons.push(button);
      },
      text({ text }) {
        if (button) button.label += decode(text);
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
  for (const { buttons } of page.forms)
    for (const candidate of buttons) candidate.label = candidate.label.trim();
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

  /** Presses the button that begins like this, after filling in some fields. Does not follow the redirect. */
  click(page: Page, label: string, typed: Record<string, string> = {}): Promise<Response> {
    const starts = ({ label: own }: { label: string }) => own.startsWith(label);
    const form = page.forms.find(({ buttons }) => buttons.some(starts));
    const button = form?.buttons.find(starts);
    if (!form || !button) throw new Error(`There is no button "${label}" in: ${page.text}`);
    const fields = form.fields.filter(([name]) => !(name in typed));
    fields.push(...Object.entries(typed));
    if (button.name) fields.push([button.name, button.value]);
    if (form.method === 'get') return this.open(`${REVIEW}${form.action}?${new URLSearchParams(fields)}`);
    return this.post(form.action, fields);
  }

  /** The same, and goes where the answer says, like a browser. */
  async press(page: Page, label: string, typed: Record<string, string> = {}): Promise<Page> {
    const response = await this.click(page, label, typed);
    const location = response.headers.get('location');
    return location ? this.see(location) : read(response);
  }

  /** Follows the link that has this text. */
  follow(page: Page, text: string): Promise<Page> {
    const link = [...page.html.matchAll(/<a [^>]*href="([^"]*)"[^>]*>(.*?)<\/a>/gs)].find(([, , inside]) =>
      decode(inside?.replace(/<[^>]*>/g, '') ?? '')
        .trim()
        .startsWith(text),
    );
    if (!link) throw new Error(`There is no link "${text}" in: ${page.text}`);
    return this.see(decode(link[1] ?? ''));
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

/** The fictional data has a proposal of its own. Out of the way, or back where it was. */
export const hideOthers = (hidden: boolean) =>
  asOwner(
    `UPDATE brain.fact SET expires_at = now() + make_interval(days => $1)
     WHERE status = 'proposed' AND source_id IN (SELECT id FROM brain.source WHERE kind = 'note')`,
    [hidden ? -1 : 30],
  );

export const removeProposals = async () => {
  const mine = `(SELECT id FROM brain.source WHERE title = 'conversa (${CLIENT})')`;
  await asOwner(`DELETE FROM brain.fact WHERE source_id IN ${mine}`);
  await asOwner(`DELETE FROM brain.source WHERE id IN ${mine}`);
};

export const stored = async (id: string) => {
  const [row] = await asOwner('SELECT status, key, kind, title, body FROM brain.fact WHERE id = $1', [id]);
  return row;
};
