import type { AuthConnectionStatus, AuthTokenRecord } from './types.ts';
import { getEnvConfig } from './config.ts';
import {
  computeFyersAppIdHash,
  computeNextFyersExpiryEpoch,
  generateTotp,
} from './pureLogic.ts';
import { getRedirectUri } from './oauthHelpers.ts';
import { clearAuthToken, readAuthToken, writeAuthToken } from './storage.ts';
import { telemetry } from './events.ts';

const FYERS_GENERATE_AUTHCODE_URL = 'https://api-t1.fyers.in/api/v3/generate-authcode';
const FYERS_VALIDATE_AUTHCODE_URL = 'https://api-t1.fyers.in/api/v3/validate-authcode';
const FYERS_SEND_OTP_URL = 'https://api-t2.fyers.in/vagator/v2/send_login_otp_v2';
const FYERS_VERIFY_OTP_URL = 'https://api-t2.fyers.in/vagator/v2/verify_otp';
const FYERS_VERIFY_PIN_URL = 'https://api-t2.fyers.in/vagator/v2/verify_pin_v2';
const FYERS_TOKEN_URL = 'https://api-t1.fyers.in/api/v3/token';

export function buildFyersLoginUrl(state: string): string {
  const { appId } = getEnvConfig();
  if (!appId) {
    throw new Error('FYERS_APP_ID is not configured in Settings > Secrets.');
  }
  const redirectUri = getRedirectUri('/auth/callback');
  const params = new URLSearchParams({
    client_id: appId,
    redirect_uri: redirectUri,
    response_type: 'code',
    state,
  });
  return `${FYERS_GENERATE_AUTHCODE_URL}?${params.toString()}`;
}

export async function exchangeAuthCodeForToken(
  authCode: string,
  method: 'oauth' | 'totp' = 'oauth',
): Promise<AuthTokenRecord> {
  const { appId, secretId, userId } = getEnvConfig();
  if (!appId || !secretId) {
    throw new Error('FYERS_APP_ID and FYERS_SECRET_ID must be configured in Settings > Secrets.');
  }

  const appIdHash = computeFyersAppIdHash(appId, secretId);
  const resp = await fetch(FYERS_VALIDATE_AUTHCODE_URL, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({
      grant_type: 'authorization_code',
      appIdHash,
      code: authCode,
    }),
  });

  const data = (await resp.json()) as {
    s?: string;
    code?: number;
    message?: string;
    access_token?: string;
  };

  if (!resp.ok || data.s !== 'ok' || !data.access_token) {
    throw new Error(data.message || `Fyers validate-authcode failed (HTTP ${resp.status})`);
  }

  const nowMs = Date.now();
  const record: AuthTokenRecord = {
    access_token: data.access_token,
    issued_at: new Date(nowMs).toISOString(),
    expires_at_epoch: computeNextFyersExpiryEpoch(nowMs),
    auth_method: method,
    fy_id: userId || undefined,
  };
  writeAuthToken(record);
  telemetry.log('SUCCESS', `Fyers access token stored via ${method.toUpperCase()} (valid until 06:00 AM IST).`);
  return record;
}

/**
 * Headless TOTP auto-login via Fyers Vagator v2 + API v3 token endpoints.
 */
export async function performHeadlessTotpLogin(): Promise<AuthTokenRecord> {
  const { appId, appIdRaw, secretId, userId, totpKey, pin } = getEnvConfig();
  if (!appId || !secretId || !userId || !totpKey || !pin) {
    throw new Error(
      'Headless TOTP auto-refresh requires FYERS_APP_ID, FYERS_SECRET_ID, FYERS_USER_ID, FYERS_TOTP_KEY, and FYERS_PIN in Settings > Secrets.',
    );
  }

  telemetry.log('INFO', `Starting headless TOTP auto-login for client ${userId}...`);

  // Step 1: Send login OTP request
  const step1Resp = await fetch(FYERS_SEND_OTP_URL, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({
      fy_id: Buffer.from(userId, 'utf8').toString('base64'),
      app_id: '2',
    }),
  });
  const step1 = (await step1Resp.json()) as {
    request_key?: string;
    message?: string;
    code?: number;
  };
  if (!step1Resp.ok || !step1.request_key) {
    throw new Error(`Fyers step 1 (send_login_otp_v2) failed: ${step1.message || step1Resp.status}`);
  }

  // Step 2: Verify TOTP
  const otp = generateTotp(totpKey);
  const step2Resp = await fetch(FYERS_VERIFY_OTP_URL, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({
      request_key: step1.request_key,
      otp,
    }),
  });
  const step2 = (await step2Resp.json()) as {
    request_key?: string;
    message?: string;
  };
  if (!step2Resp.ok || !step2.request_key) {
    throw new Error(`Fyers step 2 (verify_otp) failed: ${step2.message || step2Resp.status}`);
  }

  // Step 3: Verify 4-digit PIN (Base64 encoded)
  const step3Resp = await fetch(FYERS_VERIFY_PIN_URL, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({
      request_key: step2.request_key,
      identity_type: 'pin',
      identifier: Buffer.from(pin, 'utf8').toString('base64'),
    }),
  });
  const step3 = (await step3Resp.json()) as {
    data?: { access_token?: string };
    message?: string;
  };
  const vagatorToken = step3.data?.access_token;
  if (!step3Resp.ok || !vagatorToken) {
    throw new Error(`Fyers step 3 (verify_pin_v2) failed: ${step3.message || step3Resp.status}`);
  }

  // Step 4: Request auth_code via /api/v3/token
  const redirectUri = getRedirectUri('/auth/callback');
  const step4Resp = await fetch(FYERS_TOKEN_URL, {
    method: 'POST',
    headers: {
      'Content-Type': 'application/json',
      Authorization: `Bearer ${vagatorToken}`,
    },
    body: JSON.stringify({
      fyers_id: userId,
      app_id: appIdRaw,
      redirect_uri: redirectUri,
      appType: '100',
      code_challenge: '',
      state: 'totp_auto',
      scope: '',
      nonce: '',
      response_type: 'code',
      create_cookie: true,
    }),
  });
  const step4 = (await step4Resp.json()) as {
    auth_code?: string;
    Url?: string;
    message?: string;
  };

  let authCode = step4.auth_code;
  if (!authCode && step4.Url) {
    try {
      const parsed = new URL(step4.Url);
      authCode = parsed.searchParams.get('auth_code') || parsed.searchParams.get('code') || undefined;
    } catch {
      // Ignore invalid URL
    }
  }
  if (!authCode) {
    throw new Error(`Fyers step 4 (token) did not return auth_code: ${step4.message || step4Resp.status}`);
  }

  // Step 5: Exchange auth_code for final access_token
  return exchangeAuthCodeForToken(authCode, 'totp');
}

export function getAuthState(): {
  status: AuthConnectionStatus;
  expiresAtIso: string | null;
  authMethod: 'oauth' | 'totp' | null;
  token: string | null;
} {
  const record = readAuthToken();
  if (!record || !record.access_token) {
    return {
      status: 'DISCONNECTED',
      expiresAtIso: null,
      authMethod: null,
      token: null,
    };
  }

  const nowSec = Math.floor(Date.now() / 1000);
  if (nowSec >= record.expires_at_epoch) {
    return {
      status: 'EXPIRED',
      expiresAtIso: new Date(record.expires_at_epoch * 1000).toISOString(),
      authMethod: record.auth_method,
      token: null,
    };
  }

  const remainingSec = record.expires_at_epoch - nowSec;
  const status: AuthConnectionStatus = remainingSec <= 3600 ? 'EXPIRING_SOON' : 'CONNECTED';
  return {
    status,
    expiresAtIso: new Date(record.expires_at_epoch * 1000).toISOString(),
    authMethod: record.auth_method,
    token: record.access_token,
  };
}

export async function ensureValidToken(): Promise<string> {
  const state = getAuthState();
  if (state.token) {
    return state.token;
  }

  const { userId, totpKey, pin, appId, secretId } = getEnvConfig();
  if (appId && secretId && userId && totpKey && pin) {
    const refreshed = await performHeadlessTotpLogin();
    return refreshed.access_token;
  }

  throw new Error('Fyers access token is missing or expired. Connect Fyers Account first.');
}

export function invalidateToken(): void {
  clearAuthToken();
}
