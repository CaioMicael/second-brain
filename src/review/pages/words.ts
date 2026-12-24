// Pages with a few words and no fact.
import { html } from '../markup';
import type { Session } from '../session';
import { frame, linkButton, state } from './frame';

const SIGN_IN = {
  new: ['Second Brain', 'Aqui você decide o que o Claude pode lembrar.'],
  left: ['Você saiu.', 'Para decidir de novo, entre com a sua conta.'],
  /** A form that came after the hour was over. */
  lost: ['A sua sessão terminou.', 'Nada foi gravado. Entre de novo.'],
} as const;

export function signInPage(reason: keyof typeof SIGN_IN): string {
  const [title, text] = SIGN_IN[reason];
  const buttons = [linkButton('strong big', '/login', 'Entrar com o GitHub')];
  return frame({ title: 'Entrar', layout: 'plain' }, state('leave', title, text, { buttons }));
}

/** The browser only sends the session cookie to a page opened from this site, so this step comes between. */
export const signedInPage = (): string =>
  frame(
    { title: 'Entrando' },
    html`<meta http-equiv="refresh" content="0; url=/"><main class="page">${linkButton('link', '/', 'Continuar')}</main>`,
  );

export const messagePage = (title: string, text: string, session?: Session): string =>
  frame(
    { title, layout: 'plain', ...(session && { session }) },
    state('danger', title, text, { buttons: [linkButton('strong big', '/', 'Voltar para o início')] }),
  );
