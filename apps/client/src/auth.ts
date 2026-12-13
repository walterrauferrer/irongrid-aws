import {
  AuthenticationDetails,
  CognitoUser,
  CognitoUserAttribute,
  CognitoUserPool,
  type CognitoUserSession,
} from 'amazon-cognito-identity-js';

export interface RuntimeConfig {
  cognitoRegion: string;
  userPoolId: string;
  userPoolClientId: string;
}

export interface AuthSession {
  email: string;
  callsign: string;
  idToken: string;
  mode: 'cognito' | 'dev' | 'guest';
}

export function createGuestSession(preferredCallsign?: string): AuthSession {
  const tag = Math.floor(100 + Math.random() * 899);
  const clean = (preferredCallsign || `Invitado-${tag}`).trim().slice(0, 20);
  return {
    email: 'guest@protoblitz.demo',
    callsign: clean || `Invitado-${tag}`,
    idToken: '',
    mode: 'guest',
  };
}

export interface SignInResult {
  session?: AuthSession;
  needsTotp?: boolean;
}

let cachedConfig: RuntimeConfig | null = null;
let pendingTotpUser: CognitoUser | null = null;
let pendingTotpEmail = '';
let pendingTotpCallsign = '';

const DEV_MFA_KEY = 'protoblitz_dev_mfa_enabled';
const REMEMBER_ME_KEY = 'protoblitz_remember_me';

export function getRememberMePreference(): boolean {
  try {
    const val = localStorage.getItem(REMEMBER_ME_KEY);
    return val === null ? true : val === '1';
  } catch {
    return true;
  }
}

export function setRememberMePreference(remember: boolean): void {
  try {
    localStorage.setItem(REMEMBER_ME_KEY, remember ? '1' : '0');
  } catch {
    // ignore storage errors
  }
}

function getActiveStorage(rememberOverride?: boolean): Storage {
  const remember = rememberOverride ?? getRememberMePreference();
  return remember ? window.localStorage : window.sessionStorage;
}

function clearCognitoStorage(storage: Storage): void {
  try {
    const toRemove: string[] = [];
    for (let i = 0; i < storage.length; i++) {
      const k = storage.key(i);
      if (k && k.startsWith('CognitoIdentityServiceProvider.')) {
        toRemove.push(k);
      }
    }
    for (const k of toRemove) storage.removeItem(k);
  } catch {
    // ignore
  }
}

export async function loadRuntimeConfig(): Promise<RuntimeConfig> {
  if (cachedConfig) return cachedConfig;
  try {
    const res = await fetch('/config.json', { cache: 'no-store' });
    if (res.ok) {
      const data = (await res.json()) as Partial<RuntimeConfig>;
      cachedConfig = {
        cognitoRegion: data.cognitoRegion || '',
        userPoolId: data.userPoolId || '',
        userPoolClientId: data.userPoolClientId || '',
      };
      return cachedConfig;
    }
  } catch {
    // Fallback to local dev mode
  }
  cachedConfig = { cognitoRegion: '', userPoolId: '', userPoolClientId: '' };
  return cachedConfig;
}

function getPool(cfg: RuntimeConfig, rememberOverride?: boolean): CognitoUserPool {
  return new CognitoUserPool({
    UserPoolId: cfg.userPoolId,
    ClientId: cfg.userPoolClientId,
    Storage: getActiveStorage(rememberOverride),
  });
}

function getAuthenticatedCognitoUser(cfg: RuntimeConfig): Promise<CognitoUser> {
  return new Promise((resolve, reject) => {
    const currentUser = getPool(cfg).getCurrentUser();
    if (!currentUser) {
      reject(new Error('No hay sesión activa de Amazon Cognito.'));
      return;
    }
    currentUser.getSession((err: Error | null, session: CognitoUserSession | null) => {
      if (err || !session || !session.isValid()) {
        reject(err || new Error('Sesión expirada. Volvé a iniciar sesión.'));
        return;
      }
      resolve(currentUser);
    });
  });
}

function sessionFromCognito(
  session: CognitoUserSession,
  fallbackEmail: string,
  fallbackCallsign?: string
): AuthSession {
  const idToken = session.getIdToken();
  const payload = idToken.decodePayload();
  const resolvedEmail = String(payload['email'] || fallbackEmail);
  const resolvedCallsign = String(
    payload['preferred_username'] || fallbackCallsign || resolvedEmail.split('@')[0]
  );
  return {
    email: resolvedEmail,
    callsign: resolvedCallsign,
    idToken: idToken.getJwtToken(),
    mode: 'cognito',
  };
}

export async function restoreSession(cfg: RuntimeConfig): Promise<AuthSession | null> {
  if (!cfg.userPoolId || !cfg.userPoolClientId) {
    const saved =
      localStorage.getItem('irongrid_dev_session') ||
      sessionStorage.getItem('irongrid_dev_session');
    return saved ? (JSON.parse(saved) as AuthSession) : null;
  }

  // Try preferred storage first, then fallback to the other storage
  const tryRestore = (remember: boolean): Promise<AuthSession | null> => {
    const pool = getPool(cfg, remember);
    const currentUser = pool.getCurrentUser();
    if (!currentUser) return Promise.resolve(null);
    return new Promise((resolve) => {
      currentUser.getSession((err: Error | null, session: CognitoUserSession | null) => {
        if (err || !session || !session.isValid()) {
          resolve(null);
          return;
        }
        resolve(sessionFromCognito(session, currentUser.getUsername()));
      });
    });
  };

  const pref = getRememberMePreference();
  const primary = await tryRestore(pref);
  if (primary) return primary;
  return tryRestore(!pref);
}

export async function signUpEmail(
  cfg: RuntimeConfig,
  email: string,
  password: string,
  callsign: string
): Promise<{ needsConfirmation: boolean; session?: AuthSession }> {
  const cleanEmail = email.trim().toLowerCase();
  const cleanCallsign = (callsign || cleanEmail.split('@')[0]).trim().slice(0, 20);

  if (!cfg.userPoolId || !cfg.userPoolClientId) {
    const session: AuthSession = {
      email: cleanEmail,
      callsign: cleanCallsign,
      idToken: '',
      mode: 'dev',
    };
    sessionStorage.setItem('irongrid_dev_session', JSON.stringify(session));
    return { needsConfirmation: false, session };
  }

  const pool = getPool(cfg);
  const attrs = [
    new CognitoUserAttribute({ Name: 'email', Value: cleanEmail }),
    new CognitoUserAttribute({ Name: 'preferred_username', Value: cleanCallsign }),
  ];

  await new Promise<void>((resolve, reject) => {
    pool.signUp(cleanEmail, password, attrs, [], (err) => {
      if (err) reject(err);
      else resolve();
    });
  });

  return { needsConfirmation: true };
}

export async function confirmSignUpCode(
  cfg: RuntimeConfig,
  email: string,
  code: string
): Promise<void> {
  const pool = getPool(cfg);
  const user = new CognitoUser({ Username: email.trim().toLowerCase(), Pool: pool });
  await new Promise<void>((resolve, reject) => {
    user.confirmRegistration(code.trim(), true, (err) => {
      if (err) reject(err);
      else resolve();
    });
  });
}

export async function signInEmail(
  cfg: RuntimeConfig,
  email: string,
  password: string,
  callsign?: string,
  rememberMe = true
): Promise<SignInResult> {
  const cleanEmail = email.trim().toLowerCase();
  setRememberMePreference(rememberMe);

  if (!cfg.userPoolId || !cfg.userPoolClientId) {
    const session: AuthSession = {
      email: cleanEmail,
      callsign: (callsign || cleanEmail.split('@')[0]).trim().slice(0, 20),
      idToken: '',
      mode: 'dev',
    };
    localStorage.removeItem('irongrid_dev_session');
    sessionStorage.removeItem('irongrid_dev_session');
    getActiveStorage(rememberMe).setItem('irongrid_dev_session', JSON.stringify(session));
    return { session };
  }

  // Clear opposite storage so session persistence strictly obeys "Mantener abierta la sesión"
  clearCognitoStorage(rememberMe ? window.sessionStorage : window.localStorage);

  const pool = getPool(cfg, rememberMe);
  const user = new CognitoUser({ Username: cleanEmail, Pool: pool });
  const authDetails = new AuthenticationDetails({ Username: cleanEmail, Password: password });

  return new Promise((resolve, reject) => {
    user.authenticateUser(authDetails, {
      onSuccess: (session) => {
        pendingTotpUser = null;
        resolve({ session: sessionFromCognito(session, cleanEmail, callsign) });
      },
      totpRequired: () => {
        pendingTotpUser = user;
        pendingTotpEmail = cleanEmail;
        pendingTotpCallsign = callsign || '';
        resolve({ needsTotp: true });
      },
      onFailure: (err) => reject(err),
    });
  });
}

export async function startForgotPassword(cfg: RuntimeConfig, email: string): Promise<void> {
  const cleanEmail = email.trim().toLowerCase();
  if (!cleanEmail.includes('@')) {
    throw new Error('Ingresá tu correo electrónico registrado.');
  }
  // Enforce server-side max 1 recovery per day per email (protects daily Cognito quota!)
  try {
    const guardRes = await fetch('/api/recovery-guard', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ email: cleanEmail }),
    });
    if (guardRes.status === 429) {
      const data = (await guardRes.json().catch(() => ({}))) as { message?: string };
      throw new Error(
        data.message || 'Límite diario alcanzado: solo se permite 1 recuperación por día.'
      );
    }
  } catch (err) {
    if (err instanceof Error && /Límite diario|recuperación/i.test(err.message)) {
      throw err;
    }
    // Local dev without API Lambda: fallback to client localStorage 24h guard
    const lsKey = `protoblitz_rec_${cleanEmail}`;
    const lastTs = Number(localStorage.getItem(lsKey) || '0');
    if (lastTs > 0 && Date.now() - lastTs < 86_400_000) {
      throw new Error('Límite diario alcanzado: solo se permite 1 recuperación de contraseña por día.');
    }
    localStorage.setItem(lsKey, String(Date.now()));
  }

  if (!cfg.userPoolId || !cfg.userPoolClientId) {
    return; // Dev mode preview
  }
  const pool = getPool(cfg);
  const user = new CognitoUser({ Username: cleanEmail, Pool: pool });
  await new Promise<void>((resolve, reject) => {
    user.forgotPassword({
      onSuccess: () => resolve(),
      inputVerificationCode: () => resolve(),
      onFailure: (err) => reject(err),
    });
  });
}

export async function confirmForgotPassword(
  cfg: RuntimeConfig,
  email: string,
  code: string,
  newPassword: string
): Promise<void> {
  const cleanEmail = email.trim().toLowerCase();
  if (!code.trim()) {
    throw new Error('Ingresá el código de 6 dígitos enviado a tu correo.');
  }
  if (newPassword.length < 8) {
    throw new Error('La nueva contraseña debe tener al menos 8 caracteres.');
  }
  if (!cfg.userPoolId || !cfg.userPoolClientId) {
    return; // Dev mode preview
  }
  const pool = getPool(cfg);
  const user = new CognitoUser({ Username: cleanEmail, Pool: pool });
  await new Promise<void>((resolve, reject) => {
    user.confirmPassword(code.trim(), newPassword, {
      onSuccess: () => resolve(),
      onFailure: (err) => reject(err),
    });
  });
}

export async function completeTotpSignIn(code: string): Promise<AuthSession> {
  if (!pendingTotpUser) {
    throw new Error('No hay desafío 2FA pendiente. Iniciá sesión nuevamente.');
  }
  const user = pendingTotpUser;
  return new Promise((resolve, reject) => {
    user.sendMFACode(
      code.trim(),
      {
        onSuccess: (session) => {
          pendingTotpUser = null;
          resolve(sessionFromCognito(session, pendingTotpEmail, pendingTotpCallsign));
        },
        onFailure: (err) => reject(err),
      },
      'SOFTWARE_TOKEN_MFA'
    );
  });
}

/**
 * Re-verifies the user's current password (and TOTP 2FA code if MFA is enabled)
 * before allowing sensitive profile mutations (name, email, password, 2FA toggle).
 */
export async function verifySensitiveAction(
  cfg: RuntimeConfig,
  session: AuthSession,
  currentPassword: string,
  mfaEnabled: boolean,
  totpCode?: string
): Promise<void> {
  if (!currentPassword || currentPassword.length < 4) {
    throw new Error('Ingresá tu contraseña actual para confirmar este cambio.');
  }
  if (mfaEnabled) {
    const cleanCode = (totpCode || '').trim();
    if (!/^\d{6}$/.test(cleanCode)) {
      throw new Error('Tenés 2FA activo: ingresá el código de 6 dígitos de tu app Authenticator.');
    }
  }
  if (!cfg.userPoolId || !cfg.userPoolClientId || session.mode === 'dev') {
    return;
  }

  const pool = getPool(cfg);
  const user = new CognitoUser({ Username: session.email.trim().toLowerCase(), Pool: pool });
  const authDetails = new AuthenticationDetails({
    Username: session.email.trim().toLowerCase(),
    Password: currentPassword,
  });

  await new Promise<void>((resolve, reject) => {
    user.authenticateUser(authDetails, {
      onSuccess: () => resolve(),
      totpRequired: () => {
        const cleanCode = (totpCode || '').trim();
        if (!/^\d{6}$/.test(cleanCode)) {
          reject(new Error('Ingresá tu código 2FA de 6 dígitos para confirmar esta acción.'));
          return;
        }
        user.sendMFACode(
          cleanCode,
          {
            onSuccess: () => resolve(),
            onFailure: (err) => reject(err),
          },
          'SOFTWARE_TOKEN_MFA'
        );
      },
      onFailure: (err) => reject(err),
    });
  });
}

export async function updateCallsignAttribute(
  cfg: RuntimeConfig,
  currentSession: AuthSession,
  newCallsign: string,
  currentPassword: string,
  mfaEnabled: boolean,
  totpCode?: string
): Promise<AuthSession> {
  const clean = newCallsign.trim().slice(0, 20);
  if (clean.length < 2) {
    throw new Error('El nombre de comandante debe tener al menos 2 caracteres.');
  }
  await verifySensitiveAction(cfg, currentSession, currentPassword, mfaEnabled, totpCode);

  if (!cfg.userPoolId || !cfg.userPoolClientId || currentSession.mode === 'dev') {
    const updated: AuthSession = { ...currentSession, callsign: clean };
    sessionStorage.setItem('irongrid_dev_session', JSON.stringify(updated));
    return updated;
  }

  const user = await getAuthenticatedCognitoUser(cfg);
  await new Promise<void>((resolve, reject) => {
    user.updateAttributes(
      [new CognitoUserAttribute({ Name: 'preferred_username', Value: clean })],
      (err) => {
        if (err) reject(err);
        else resolve();
      }
    );
  });
  return { ...currentSession, callsign: clean };
}

export async function changeUserPassword(
  cfg: RuntimeConfig,
  currentSession: AuthSession,
  oldPassword: string,
  newPassword: string,
  mfaEnabled: boolean,
  totpCode?: string
): Promise<void> {
  if (newPassword.length < 8) {
    throw new Error('La nueva contraseña debe tener al menos 8 caracteres.');
  }
  await verifySensitiveAction(cfg, currentSession, oldPassword, mfaEnabled, totpCode);

  if (!cfg.userPoolId || !cfg.userPoolClientId || currentSession.mode === 'dev') {
    return;
  }
  const user = await getAuthenticatedCognitoUser(cfg);
  await new Promise<void>((resolve, reject) => {
    user.changePassword(oldPassword, newPassword, (err) => {
      if (err) reject(err);
      else resolve();
    });
  });
}

export async function requestEmailUpdate(
  cfg: RuntimeConfig,
  currentSession: AuthSession,
  newEmail: string,
  currentPassword: string,
  mfaEnabled: boolean,
  totpCode?: string
): Promise<{ needsCode: boolean; updatedSession?: AuthSession }> {
  const clean = newEmail.trim().toLowerCase();
  if (!clean.includes('@') || clean.length < 5) {
    throw new Error('Ingresá un correo electrónico válido.');
  }
  await verifySensitiveAction(cfg, currentSession, currentPassword, mfaEnabled, totpCode);

  if (!cfg.userPoolId || !cfg.userPoolClientId || currentSession.mode === 'dev') {
    const updated: AuthSession = { ...currentSession, email: clean };
    sessionStorage.setItem('irongrid_dev_session', JSON.stringify(updated));
    return { needsCode: false, updatedSession: updated };
  }
  const user = await getAuthenticatedCognitoUser(cfg);
  await new Promise<void>((resolve, reject) => {
    user.updateAttributes([new CognitoUserAttribute({ Name: 'email', Value: clean })], (err) => {
      if (err) reject(err);
      else resolve();
    });
  });
  return { needsCode: true };
}

export async function verifyEmailUpdateCode(
  cfg: RuntimeConfig,
  currentSession: AuthSession,
  newEmail: string,
  code: string
): Promise<AuthSession> {
  const user = await getAuthenticatedCognitoUser(cfg);
  await new Promise<void>((resolve, reject) => {
    user.verifyAttribute('email', code.trim(), {
      onSuccess: () => resolve(),
      onFailure: (err) => reject(err),
    });
  });
  return { ...currentSession, email: newEmail.trim().toLowerCase() };
}

export async function getTotpMfaStatus(cfg: RuntimeConfig): Promise<boolean> {
  if (!cfg.userPoolId || !cfg.userPoolClientId) {
    return localStorage.getItem(DEV_MFA_KEY) === '1';
  }
  try {
    const user = await getAuthenticatedCognitoUser(cfg);
    return await new Promise<boolean>((resolve) => {
      user.getUserData((err, data) => {
        if (err || !data) {
          resolve(false);
          return;
        }
        const enabled =
          data.PreferredMfaSetting === 'SOFTWARE_TOKEN_MFA' ||
          (Array.isArray(data.UserMFASettingList) &&
            data.UserMFASettingList.includes('SOFTWARE_TOKEN_MFA'));
        resolve(enabled);
      });
    });
  } catch {
    return false;
  }
}

export async function beginTotpMfaSetup(
  cfg: RuntimeConfig,
  email: string
): Promise<{ secretCode: string; otpAuthUri: string }> {
  const buildUri = (secret: string): string =>
    `otpauth://totp/ProtoBlitz:${encodeURIComponent(email)}?secret=${encodeURIComponent(secret)}&issuer=ProtoBlitz`;

  if (!cfg.userPoolId || !cfg.userPoolClientId) {
    const demoSecret = 'PROTOBLITZDEV2FASECRETKEY2026';
    return { secretCode: demoSecret, otpAuthUri: buildUri(demoSecret) };
  }

  const user = await getAuthenticatedCognitoUser(cfg);
  const secretCode = await new Promise<string>((resolve, reject) => {
    user.associateSoftwareToken({
      associateSecretCode: (secret) => resolve(secret),
      onFailure: (err) => reject(err),
    });
  });
  return { secretCode, otpAuthUri: buildUri(secretCode) };
}

export async function confirmTotpMfaSetup(cfg: RuntimeConfig, code: string): Promise<void> {
  const cleanCode = code.trim();
  if (!/^\d{6}$/.test(cleanCode)) {
    throw new Error('Ingresá el código de 6 dígitos generado por tu app Authenticator.');
  }
  if (!cfg.userPoolId || !cfg.userPoolClientId) {
    localStorage.setItem(DEV_MFA_KEY, '1');
    return;
  }

  const user = await getAuthenticatedCognitoUser(cfg);
  await new Promise<void>((resolve, reject) => {
    user.verifySoftwareToken(cleanCode, 'ProtoBlitz', {
      onSuccess: () => resolve(),
      onFailure: (err) => reject(err),
    });
  });
  await new Promise<void>((resolve, reject) => {
    user.setUserMfaPreference(null, { PreferredMfa: true, Enabled: true }, (err) => {
      if (err) reject(err);
      else resolve();
    });
  });
}

export async function disableTotpMfa(
  cfg: RuntimeConfig,
  session: AuthSession,
  currentPassword: string,
  totpCode: string
): Promise<void> {
  await verifySensitiveAction(cfg, session, currentPassword, true, totpCode);
  if (!cfg.userPoolId || !cfg.userPoolClientId || session.mode === 'dev') {
    localStorage.removeItem(DEV_MFA_KEY);
    return;
  }
  const user = await getAuthenticatedCognitoUser(cfg);
  await new Promise<void>((resolve, reject) => {
    user.setUserMfaPreference(null, { PreferredMfa: false, Enabled: false }, (err) => {
      if (err) reject(err);
      else resolve();
    });
  });
}

export function signOut(cfg: RuntimeConfig): void {
  pendingTotpUser = null;
  localStorage.removeItem('irongrid_dev_session');
  sessionStorage.removeItem('irongrid_dev_session');
  if (cfg.userPoolId && cfg.userPoolClientId) {
    getPool(cfg, true).getCurrentUser()?.signOut();
    getPool(cfg, false).getCurrentUser()?.signOut();
    clearCognitoStorage(window.localStorage);
    clearCognitoStorage(window.sessionStorage);
  }
}
