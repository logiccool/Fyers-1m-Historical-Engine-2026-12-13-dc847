import crypto from 'node:crypto';

const STATE_TTL_MS = 10 * 60 * 1000;
const MAX_PENDING_STATES = 1000;

interface PendingStateEntry {
  nonceHash: string;
  expiresAt: number;
}

const globalStore = globalThis as typeof globalThis & {
  __fyersPendingStates?: Map<string, PendingStateEntry>;
};

const pendingStates = (globalStore.__fyersPendingStates ??= new Map<string, PendingStateEntry>());

export const STATE_COOKIE_NAME = 'fyers_oauth_state_nonce';

export function getAppUrl(): string {
  const explicitRedirect = (process.env['FYERS_REDIRECT_URI'] || '').trim();
  if (explicitRedirect && !explicitRedirect.includes('MY_APP_URL')) {
    return explicitRedirect.replace(/\/auth\/callback\/?$/, '').replace(/\/+$/, '');
  }
  const raw = process.env['APP_URL'] || 'http://localhost:3000';
  return raw.replace(/\/+$/, '');
}

export function getRedirectUri(callbackPath = '/auth/callback'): string {
  const explicitRedirect = (process.env['FYERS_REDIRECT_URI'] || '').trim();
  if (explicitRedirect && !explicitRedirect.includes('MY_APP_URL')) {
    return explicitRedirect;
  }
  return `${getAppUrl()}${callbackPath}`;
}

export function getExpectedOrigin(): string {
  return new URL(getAppUrl()).origin;
}

export function isAllowedRequestOrigin(originHeader: string | undefined): boolean {
  if (!originHeader) return false;
  try {
    return originHeader === getExpectedOrigin();
  } catch {
    return false;
  }
}

function sha256Hex(value: string): string {
  return crypto.createHash('sha256').update(value, 'utf8').digest('hex');
}

export function createOAuthState(): { state: string; nonce: string } {
  const now = Date.now();
  for (const [key, entry] of pendingStates.entries()) {
    if (entry.expiresAt <= now) pendingStates.delete(key);
  }
  while (pendingStates.size >= MAX_PENDING_STATES) {
    const oldestKey = pendingStates.keys().next().value;
    if (!oldestKey) break;
    pendingStates.delete(oldestKey);
  }
  const state = crypto.randomBytes(24).toString('hex');
  const nonce = crypto.randomBytes(24).toString('hex');
  pendingStates.set(state, {
    nonceHash: sha256Hex(nonce),
    expiresAt: now + STATE_TTL_MS,
  });
  return { state, nonce };
}

export function consumeOAuthState(
  incomingState: string | undefined,
  cookieNonce: string | undefined,
): boolean {
  if (!incomingState || !cookieNonce) return false;
  const entry = pendingStates.get(incomingState);
  if (!entry) return false;
  pendingStates.delete(incomingState);
  if (entry.expiresAt <= Date.now()) return false;

  const expectedBuf = Buffer.from(entry.nonceHash, 'utf8');
  const actualBuf = Buffer.from(sha256Hex(cookieNonce), 'utf8');
  return (
    expectedBuf.length === actualBuf.length &&
    crypto.timingSafeEqual(expectedBuf, actualBuf)
  );
}

export function renderOAuthCallbackHtml(success: boolean, errorMessage?: string): string {
  const payload = success
    ? { type: 'OAUTH_AUTH_SUCCESS' }
    : { type: 'OAUTH_AUTH_ERROR', error: errorMessage || 'Fyers authentication failed' };
  const safeJson = JSON.stringify(payload).replace(/</g, '\\u003c');
  const statusText = success
    ? 'Fyers connected successfully. This window will close automatically.'
    : `Fyers authentication failed: ${String(errorMessage || 'Unknown error').replace(/[<>&"]/g, '')}`;

  return `<!doctype html>
<html>
  <head>
    <meta charset="utf-8" />
    <title>Fyers OAuth Callback</title>
    <style>
      body { font-family: system-ui, -apple-system, sans-serif; padding: 32px; background: #0B0F19; color: #F8FAFC; }
      p { font-size: 15px; line-height: 1.5; }
    </style>
  </head>
  <body>
    <script>
      (function () {
        var msg = ${safeJson};
        if (window.opener) {
          window.opener.postMessage(msg, window.location.origin);
          window.close();
        } else {
          window.location.href = '/';
        }
      })();
    </script>
    <p>${statusText}</p>
  </body>
</html>`;
}
