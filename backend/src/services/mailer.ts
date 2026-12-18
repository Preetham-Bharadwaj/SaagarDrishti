import nodemailer, { type Transporter } from 'nodemailer';

import { env } from '../config/env';
import { logger } from '../utils/logger';

/**
 * Sends the account emails: confirm an address, reset a password, and the
 * notice that an address already has an account.
 *
 * Links carry their token after `#`, not in the query string. Browsers never
 * send the part after `#` to a server, so the token stays out of web server
 * and proxy logs; the page reads it and posts it to the API.
 *
 * The emails are in English for now. They are short and every link opens the
 * page in the person's own language, but the text itself is a known gap.
 */

export interface OutgoingMail {
  to: string;
  subject: string;
  text: string;
  html: string;
}

type Send = (mail: OutgoingMail) => Promise<void>;

let transporter: Transporter | null = null;

function smtpSend(mail: OutgoingMail): Promise<void> {
  if (!transporter) {
    transporter = nodemailer.createTransport({
      host: env.mail.host!,
      port: env.mail.port,
      // 465 is TLS from the first byte; 587 upgrades with STARTTLS, which is
      // then required rather than optional.
      secure: env.mail.port === 465,
      requireTLS: env.mail.port !== 465,
      auth: { user: env.mail.user!, pass: env.mail.pass! },
    });
  }
  return transporter.sendMail({ from: env.mail.from!, ...mail }).then(() => undefined);
}

let send: Send | null = null;

/** Tests replace the SMTP connection with an outbox they can read. */
export function setMailSenderForTests(sender: Send | null): void {
  send = sender;
}

export function mailEnabled(): boolean {
  return send !== null || env.mail.enabled;
}

/**
 * Sends without making the caller wait. The answer to "send me a link" must
 * look and take the same whether or not the address has an account, and an
 * SMTP round trip only happens when it does.
 */
function deliver(mail: OutgoingMail, kind: string): void {
  const sender = send ?? (env.mail.enabled ? smtpSend : null);
  if (!sender) {
    logger.warn({ kind }, 'Email not sent: no mail server is configured');
    return;
  }
  sender(mail).catch((error: unknown) => {
    // The address is personal data and the body holds a working link: log
    // neither.
    logger.error(
      { kind, err: error instanceof Error ? error.message : String(error) },
      'Email could not be sent',
    );
  });
}

function link(path: string, token: string, locale: string): string {
  return `${env.auth.appUrl}${path}?lang=${encodeURIComponent(locale)}#token=${token}`;
}

function escapeHtml(text: string): string {
  return text.replace(
    /[&<>"']/g,
    (character) =>
      ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' })[character]!,
  );
}

function compose(input: {
  to: string;
  subject: string;
  greeting: string;
  lines: string[];
  button?: { label: string; url: string };
  footer: string;
}): OutgoingMail {
  const text = [
    input.greeting,
    '',
    ...input.lines,
    ...(input.button ? ['', `${input.button.label}: ${input.button.url}`] : []),
    '',
    input.footer,
    '',
    '— SaagarDrishti',
  ].join('\n');

  const html = `<!doctype html><html><body style="font-family:Arial,sans-serif;color:#0b1f33;max-width:520px;margin:auto;padding:24px">
<p>${escapeHtml(input.greeting)}</p>
${input.lines.map((line) => `<p>${escapeHtml(line)}</p>`).join('\n')}
${
  input.button
    ? `<p style="margin:28px 0"><a href="${escapeHtml(input.button.url)}" style="background:#14b8a6;color:#04121f;padding:12px 20px;border-radius:10px;text-decoration:none;font-weight:bold">${escapeHtml(input.button.label)}</a></p>
<p style="font-size:12px;color:#55667a">If the button does not work, copy this link into your browser:<br>${escapeHtml(input.button.url)}</p>`
    : ''
}
<p style="font-size:12px;color:#55667a">${escapeHtml(input.footer)}</p>
<p>— SaagarDrishti</p>
</body></html>`;

  return { to: input.to, subject: input.subject, text, html };
}

export function sendVerificationEmail(input: {
  to: string;
  displayName: string;
  token: string;
  locale: string;
}): void {
  deliver(
    compose({
      to: input.to,
      subject: 'Confirm your email for SaagarDrishti',
      greeting: `Hello ${input.displayName},`,
      lines: [
        'Someone, hopefully you, created a SaagarDrishti account with this email address.',
        'Open the link below to confirm it and sign in. The link works once and expires in 24 hours.',
      ],
      button: {
        label: 'Confirm my email',
        url: link('/verify-email', input.token, input.locale),
      },
      footer:
        'If this was not you, ignore this email. No account is created unless the link is opened.',
    }),
    'verify_email',
  );
}

export function sendPasswordResetEmail(input: {
  to: string;
  displayName: string;
  token: string;
  locale: string;
}): void {
  deliver(
    compose({
      to: input.to,
      subject: 'Reset your SaagarDrishti password',
      greeting: `Hello ${input.displayName},`,
      lines: [
        'Someone asked to reset the password for this SaagarDrishti account.',
        'Open the link below to choose a new password. It works once and expires in 1 hour. Setting a new password signs out every device.',
      ],
      button: {
        label: 'Choose a new password',
        url: link('/reset-password', input.token, input.locale),
      },
      footer: 'If this was not you, ignore this email. Your password has not changed.',
    }),
    'reset_password',
  );
}

/** Sent instead of a sign-up link when the address already has an account. */
export function sendAlreadyRegisteredEmail(input: {
  to: string;
  displayName: string;
  usesGoogle: boolean;
  locale: string;
}): void {
  deliver(
    compose({
      to: input.to,
      subject: 'You already have a SaagarDrishti account',
      greeting: `Hello ${input.displayName},`,
      lines: [
        'Someone tried to create a new SaagarDrishti account with this email address, but it already has one.',
        input.usesGoogle
          ? 'You signed up with Google: use "Continue with Google" to sign in. To use a password as well, choose "Forgot password" on the sign-in page.'
          : 'Sign in with your password. If you have forgotten it, choose "Forgot password" on the sign-in page.',
      ],
      button: {
        label: 'Go to sign in',
        url: `${env.auth.appUrl}/login?lang=${encodeURIComponent(input.locale)}`,
      },
      footer: 'If this was not you, you can ignore this email. Nothing has changed.',
    }),
    'already_registered',
  );
}
