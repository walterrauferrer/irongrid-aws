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
  mode: 'cognito' | 'dev';
}

let cachedConfig: RuntimeConfig | null = null;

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

function getPool(cfg: RuntimeConfig): CognitoUserPool {
  return new CognitoUserPool({
    UserPoolId: cfg.userPoolId,
    ClientId: cfg.userPoolClientId,
  });
}

export async function restoreSession(cfg: RuntimeConfig): Promise<AuthSession | null> {
  if (!cfg.userPoolId || !cfg.userPoolClientId) {
    const saved = sessionStorage.getItem('irongrid_dev_session');
    return saved ? (JSON.parse(saved) as AuthSession) : null;
  }

  const pool = getPool(cfg);
  const currentUser = pool.getCurrentUser();
  if (!currentUser) return null;

  return new Promise((resolve) => {
    currentUser.getSession((err: Error | null, session: CognitoUserSession | null) => {
      if (err || !session || !session.isValid()) {
        resolve(null);
        return;
      }
      const idToken = session.getIdToken();
      const payload = idToken.decodePayload();
      const email = String(payload['email'] || currentUser.getUsername());
      const callsign = String(payload['preferred_username'] || email.split('@')[0]);
      resolve({ email, callsign, idToken: idToken.getJwtToken(), mode: 'cognito' });
    });
  });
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
  callsign?: string
): Promise<AuthSession> {
  const cleanEmail = email.trim().toLowerCase();

  if (!cfg.userPoolId || !cfg.userPoolClientId) {
    const session: AuthSession = {
      email: cleanEmail,
      callsign: (callsign || cleanEmail.split('@')[0]).trim().slice(0, 20),
      idToken: '',
      mode: 'dev',
    };
    sessionStorage.setItem('irongrid_dev_session', JSON.stringify(session));
    return session;
  }

  const pool = getPool(cfg);
  const user = new CognitoUser({ Username: cleanEmail, Pool: pool });
  const authDetails = new AuthenticationDetails({ Username: cleanEmail, Password: password });

  return new Promise((resolve, reject) => {
    user.authenticateUser(authDetails, {
      onSuccess: (session) => {
        const idToken = session.getIdToken();
        const payload = idToken.decodePayload();
        const resolvedEmail = String(payload['email'] || cleanEmail);
        const resolvedCallsign = String(
          payload['preferred_username'] || callsign || resolvedEmail.split('@')[0]
        );
        resolve({
          email: resolvedEmail,
          callsign: resolvedCallsign,
          idToken: idToken.getJwtToken(),
          mode: 'cognito',
        });
      },
      onFailure: (err) => reject(err),
    });
  });
}

export function signOut(cfg: RuntimeConfig): void {
  sessionStorage.removeItem('irongrid_dev_session');
  if (cfg.userPoolId && cfg.userPoolClientId) {
    const current = getPool(cfg).getCurrentUser();
    current?.signOut();
  }
}
