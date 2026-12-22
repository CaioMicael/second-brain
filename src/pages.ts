import type { ConsentDescription } from '@cloudflare/workers-oauth-provider';
import { SCOPES } from './config';

/** Everything a client sends (name, domain, redirect host) goes through here before reaching HTML. */
const escapeHtml = (value: string) => value.replace(/[&<>"']/g, (char) => `&#${char.charCodeAt(0)};`);

const MAX_NAME_LENGTH = 60;

/**
 * The app chooses its own name, so it could imitate this page's text or hide part of itself. Drops
 * control, invisible and text-direction characters, collapses spaces and cuts long names.
 */
function displayName(name: string): string {
  const visible = name
    .replace(/\s/g, ' ')
    .replace(/[\p{C}\p{Default_Ignorable_Code_Point}\u2800]/gu, '')
    .replace(/ +/g, ' ')
    .trim();
  const characters = [...visible];
  if (characters.length <= MAX_NAME_LENGTH) return visible;
  return `${characters.slice(0, MAX_NAME_LENGTH).join('')}…`;
}

// No scripts, images or remote styles. `form-action` is left out on purpose: browsers apply it to
// the redirect that follows the form post, which goes to GitHub and then to the MCP client.
export const PAGE_CSP =
  "default-src 'none'; style-src 'unsafe-inline'; base-uri 'none'; frame-ancestors 'none'";

function page(title: string, body: string): string {
  return `<!doctype html>
<html lang="en">
<meta charset="utf-8">
<meta name="viewport" content="width=device-width, initial-scale=1">
<title>${title}</title>
<style>
  :root { color-scheme: light dark; }
  body { font: 1rem/1.5 system-ui, sans-serif; max-width: 30rem; margin: 2rem auto; padding: 0 1rem; }
  h1 { font-size: 1.35rem; }
  strong { overflow-wrap: anywhere; }
  label { display: block; margin: .75rem 0; }
  .warning { border-left: 4px solid #d97706; padding-left: .75rem; }
  button { font: inherit; padding: .6rem 1.25rem; margin-right: .5rem; }
</style>
${body}
</html>`;
}

/** Adapted from the consent page example in cloudflare/workers-oauth-provider (MIT, see LICENSE). */
export function consentPage(details: ConsentDescription, handle: string): string {
  // The domain is verified: the app's metadata was fetched from it. The name is only a claim.
  const domain = escapeHtml(details.clientDomain ?? 'an unverified source');
  const name = escapeHtml(displayName(details.clientName));
  const claim = name ? `It calls itself “${name}”, which is not verified.` : 'It did not give a name.';
  const loopbackWarning = details.redirectIsLoopback
    ? `<p class="warning">This sends access to an app running on your own computer.</p>`
    : '';
  const proposeChecked = details.scope.includes(SCOPES.propose) ? ' checked' : '';

  return page(
    'Allow access?',
    `<h1>Allow an app from <strong>${domain}</strong> to use this second brain?</h1>
<p>Access goes to <strong>${escapeHtml(details.redirectHost)}</strong>.</p>
<p>${claim}</p>
<p class="warning">Continue only if you started this connection yourself, just now.</p>
${loopbackWarning}
<form method="post" action="/authorize">
  <input type="hidden" name="handle" value="${escapeHtml(handle)}">
  <label><input type="checkbox" checked disabled> Search memories (always included)</label>
  <label><input type="checkbox" name="propose" value="yes"${proposeChecked}> Propose new memories.
    They stay pending until you review them.</label>
  <p>Access ends after 30 days without use. Next, you will sign in with GitHub.</p>
  <button name="decision" value="approve">Allow</button>
  <button name="decision" value="deny">Deny</button>
</form>`,
  );
}

export function errorPage(message: string): string {
  return page(
    'Sign-in stopped',
    `<h1>Sign-in stopped</h1><p>${escapeHtml(message)}</p><p>Go back to your app and connect again.</p>`,
  );
}
