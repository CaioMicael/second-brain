/**
 * Stands in for GitHub's three endpoints and enforces PKCE like the real one.
 * `authorize` plays the user pressing "Authorize" and returns the URL GitHub would redirect to.
 */
export class FakeGitHub {
  readonly #codes = new Map<string, { challenge: string; userId: number }>();

  static handles(url: URL): boolean {
    return url.hostname === 'github.com' || url.hostname === 'api.github.com';
  }

  authorize(location: string, userId: number): string {
    const params = new URL(location).searchParams;
    if (params.get('code_challenge_method') !== 'S256') throw new Error('PKCE is required');
    const code = crypto.randomUUID();
    this.#codes.set(code, { challenge: params.get('code_challenge') ?? '', userId });
    const callback = new URL(params.get('redirect_uri') ?? '');
    callback.search = new URLSearchParams({ code, state: params.get('state') ?? '' }).toString();
    return callback.toString();
  }

  async fetch(request: Request): Promise<Response> {
    if (request.url === 'https://github.com/login/oauth/access_token') {
      const form = await request.formData();
      const code = String(form.get('code'));
      const issued = this.#codes.get(code);
      this.#codes.delete(code);
      const verifier = new TextEncoder().encode(String(form.get('code_verifier')));
      const digest = new Uint8Array(await crypto.subtle.digest('SHA-256', verifier));
      const challenge = btoa(String.fromCharCode(...digest))
        .replaceAll('+', '-')
        .replaceAll('/', '_')
        .replaceAll('=', '');
      // Real GitHub also answers 200 for a bad code.
      if (issued?.challenge !== challenge) return Response.json({ error: 'bad_verification_code' });
      return Response.json({ access_token: `gho_fake_${issued.userId}`, token_type: 'bearer', scope: '' });
    }
    if (request.url === 'https://api.github.com/user') {
      const id = Number(request.headers.get('authorization')?.replace('Bearer gho_fake_', ''));
      return Response.json({ id, login: 'someone', email: 'private@example.com' });
    }
    return new Response('Not found', { status: 404 });
  }
}
