import React, { useEffect, useState } from 'react';
import type { LeaderboardRow } from '@irongrid/shared';
import {
  beginTotpMfaSetup,
  changeUserPassword,
  confirmTotpMfaSetup,
  disableTotpMfa,
  getTotpMfaStatus,
  requestEmailUpdate,
  updateCallsignAttribute,
  verifyEmailUpdateCode,
  verifySensitiveAction,
  type AuthSession,
  type RuntimeConfig,
} from './auth';
import {
  RETICLE_THEMES,
  TANK_CAMOS,
  type PlayerPreferences,
  type ReticleThemeId,
  type TankCamoId,
} from './playerPrefs';
import { IconSettings, IconShield, IconTank, IconTrophy } from './TacticalIcons';

type SecurityDialog = null | 'name' | 'email' | 'password' | 'mfa_enable' | 'mfa_disable';

interface ProfilePanelProps {
  config: RuntimeConfig;
  session: AuthSession;
  isAdmin: boolean;
  stats: LeaderboardRow | null;
  prefs: PlayerPreferences;
  onSessionUpdate: (next: AuthSession) => void;
  onPrefsChange: (next: PlayerPreferences) => void;
}

export function ProfilePanel({
  config,
  session,
  isAdmin,
  stats,
  prefs,
  onSessionUpdate,
  onPrefsChange,
}: ProfilePanelProps): React.ReactElement {
  const [subTab, setSubTab] = useState<'stats' | 'security' | 'custom'>('stats');
  const [activeDialog, setActiveDialog] = useState<SecurityDialog>(null);
  const [notice, setNotice] = useState('');
  const [dialogError, setDialogError] = useState('');
  const [busy, setBusy] = useState(false);

  // Dialog form fields (reset cleanly every time a dialog opens)
  const [newCallsign, setNewCallsign] = useState(session.callsign);
  const [newEmail, setNewEmail] = useState(session.email);
  const [newPassword, setNewPassword] = useState('');
  const [currentPassword, setCurrentPassword] = useState('');
  const [totpCode, setTotpCode] = useState('');
  const [emailVerifyCode, setEmailVerifyCode] = useState('');
  const [awaitingEmailCode, setAwaitingEmailCode] = useState(false);

  // 2FA TOTP status & setup
  const [mfaEnabled, setMfaEnabled] = useState(false);
  const [totpSecret, setTotpSecret] = useState('');
  const [totpUri, setTotpUri] = useState('');

  useEffect(() => {
    void getTotpMfaStatus(config).then(setMfaEnabled);
  }, [config]);

  useEffect(() => {
    if (!isAdmin && subTab === 'custom') {
      setSubTab('stats');
    }
  }, [isAdmin, subTab]);

  const openDialog = (dialog: SecurityDialog): void => {
    setDialogError('');
    setNotice('');
    setCurrentPassword('');
    setTotpCode('');
    setNewPassword('');
    setEmailVerifyCode('');
    setAwaitingEmailCode(false);
    setTotpSecret('');
    setTotpUri('');
    setNewCallsign(session.callsign);
    setNewEmail(session.email);
    setActiveDialog(dialog);
  };

  const closeDialog = (): void => {
    setActiveDialog(null);
    setDialogError('');
    setCurrentPassword('');
    setTotpCode('');
  };

  const handleSaveCallsign = async (e: React.FormEvent): Promise<void> => {
    e.preventDefault();
    setDialogError('');
    setBusy(true);
    try {
      const updated = await updateCallsignAttribute(
        config,
        session,
        newCallsign,
        currentPassword,
        mfaEnabled,
        totpCode
      );
      onSessionUpdate(updated);
      closeDialog();
      setNotice(`Nombre de comandante actualizado a "${updated.callsign}".`);
    } catch (err) {
      setDialogError((err as Error).message || 'No se pudo cambiar el nombre.');
    } finally {
      setBusy(false);
    }
  };

  const handleSaveEmail = async (e: React.FormEvent): Promise<void> => {
    e.preventDefault();
    setDialogError('');
    setBusy(true);
    try {
      if (!awaitingEmailCode) {
        const res = await requestEmailUpdate(
          config,
          session,
          newEmail,
          currentPassword,
          mfaEnabled,
          totpCode
        );
        if (res.needsCode) {
          setAwaitingEmailCode(true);
        } else if (res.updatedSession) {
          onSessionUpdate(res.updatedSession);
          closeDialog();
          setNotice(`Correo actualizado a ${res.updatedSession.email}.`);
        }
      } else {
        const updated = await verifyEmailUpdateCode(config, session, newEmail, emailVerifyCode);
        onSessionUpdate(updated);
        closeDialog();
        setNotice(`Correo verificado y actualizado a ${updated.email}.`);
      }
    } catch (err) {
      setDialogError((err as Error).message || 'No se pudo actualizar el correo.');
    } finally {
      setBusy(false);
    }
  };

  const handleSavePassword = async (e: React.FormEvent): Promise<void> => {
    e.preventDefault();
    setDialogError('');
    setBusy(true);
    try {
      await changeUserPassword(config, session, currentPassword, newPassword, mfaEnabled, totpCode);
      closeDialog();
      setNotice('Contraseña actualizada correctamente.');
    } catch (err) {
      setDialogError((err as Error).message || 'No se pudo cambiar la contraseña.');
    } finally {
      setBusy(false);
    }
  };

  const handleEnableMfaStep1 = async (e: React.FormEvent): Promise<void> => {
    e.preventDefault();
    setDialogError('');
    setBusy(true);
    try {
      await verifySensitiveAction(config, session, currentPassword, false);
      const setup = await beginTotpMfaSetup(config, session.email);
      setTotpSecret(setup.secretCode);
      setTotpUri(setup.otpAuthUri);
    } catch (err) {
      setDialogError((err as Error).message || 'Contraseña incorrecta.');
    } finally {
      setBusy(false);
    }
  };

  const handleEnableMfaStep2 = async (e: React.FormEvent): Promise<void> => {
    e.preventDefault();
    setDialogError('');
    setBusy(true);
    try {
      await confirmTotpMfaSetup(config, totpCode);
      setMfaEnabled(true);
      closeDialog();
      setNotice('Verificación en 2 pasos (2FA) activada correctamente.');
    } catch (err) {
      setDialogError((err as Error).message || 'Código 2FA inválido.');
    } finally {
      setBusy(false);
    }
  };

  const handleDisableMfa = async (e: React.FormEvent): Promise<void> => {
    e.preventDefault();
    setDialogError('');
    setBusy(true);
    try {
      await disableTotpMfa(config, session, currentPassword, totpCode);
      setMfaEnabled(false);
      closeDialog();
      setNotice('Verificación en 2 pasos (2FA) desactivada.');
    } catch (err) {
      setDialogError((err as Error).message || 'No se pudo desactivar 2FA.');
    } finally {
      setBusy(false);
    }
  };

  return (
    <div style={{ display: 'flex', flexDirection: 'column', gap: 14 }}>
      {/* Commander Dossier Header */}
      <div style={st.dossierHeader}>
        <div style={{ display: 'flex', alignItems: 'center', gap: 14, flexWrap: 'wrap' }}>
          <div style={st.avatarCircle}>{session.callsign.slice(0, 2).toUpperCase()}</div>
          <div>
            <div style={{ display: 'flex', alignItems: 'center', gap: 8, flexWrap: 'wrap' }}>
              <h2 style={{ margin: 0, fontSize: 22, letterSpacing: 0.5 }}>{session.callsign}</h2>
              <span
                style={{
                  fontSize: 10,
                  fontWeight: 800,
                  padding: '2px 8px',
                  borderRadius: 5,
                  background: mfaEnabled ? 'rgba(34,197,94,0.18)' : 'rgba(148,163,184,0.15)',
                  border: `1px solid ${mfaEnabled ? '#22c55e' : '#475569'}`,
                  color: mfaEnabled ? '#4ade80' : '#94a3b8',
                }}
              >
                2FA {mfaEnabled ? 'ACTIVO' : 'INACTIVO'}
              </span>
            </div>
            <div style={{ fontSize: 12, color: '#94a3b8', marginTop: 3 }}>{session.email}</div>
          </div>
        </div>

        <div style={{ display: 'flex', gap: 6, flexWrap: 'wrap' }}>
          <button
            type="button"
            onClick={() => {
              setNotice('');
              setSubTab('stats');
            }}
            style={subTab === 'stats' ? st.tabActive : st.tab}
          >
            <IconTrophy size={14} /> Estadísticas
          </button>
          <button
            type="button"
            onClick={() => {
              setNotice('');
              setSubTab('security');
            }}
            style={subTab === 'security' ? st.tabActive : st.tab}
          >
            <IconShield size={14} /> Cuenta y Seguridad
          </button>
          {isAdmin && (
            <button
              type="button"
              onClick={() => {
                setNotice('');
                setSubTab('custom');
              }}
              style={subTab === 'custom' ? st.tabActive : st.tab}
            >
              <IconTank size={14} /> Customización (Admin)
            </button>
          )}
        </div>
      </div>

      {notice && <div style={st.notice}>{notice}</div>}

      {/* TAB 1: PERSONAL STATS */}
      {subTab === 'stats' && (
        <div style={st.section}>
          <h3 style={{ margin: '0 0 12px', fontSize: 16 }}>HOJA DE SERVICIO</h3>
          {!stats ? (
            <p style={{ margin: 0, color: '#94a3b8', fontSize: 13 }}>
              Todavía no tenés partidas completadas registradas. Jugá una batalla completa para ver tu historial de combate acá.
            </p>
          ) : (
            <div style={{ display: 'grid', gridTemplateColumns: 'repeat(auto-fit, minmax(175px, 1fr))', gap: 12 }}>
              {[
                { label: 'Partidas Jugadas', value: String(stats.matches), color: '#f8fafc' },
                { label: 'Victorias', value: `${stats.wins} (${stats.winRate}%)`, color: '#4ade80' },
                { label: 'Ratio Bajas / Muertes', value: `${stats.kdRatio} (${stats.kills}/${stats.deaths})`, color: '#facc15' },
                { label: 'Daño Acumulado', value: stats.damageDealt.toLocaleString(), color: '#fb923c' },
                { label: 'Daño Promedio / Partida', value: stats.avgDamage.toLocaleString(), color: '#fbbf24' },
                { label: 'Daño Bloqueado', value: stats.damageBlocked.toLocaleString(), color: '#38bdf8' },
                { label: 'Disparos Rebotados', value: String(stats.bounces), color: '#7dd3fc' },
                { label: 'Banderas Capturadas', value: String(stats.flagsCaptured), color: '#a3e635' },
              ].map((m) => (
                <div key={m.label} style={st.statBox}>
                  <div style={{ fontSize: 11, color: '#94a3b8', fontWeight: 700 }}>{m.label}</div>
                  <div style={{ fontSize: 22, fontWeight: 900, color: m.color, marginTop: 4 }}>
                    {m.value}
                  </div>
                </div>
              ))}
            </div>
          )}
        </div>
      )}

      {/* TAB 2: CLEAN ACCOUNT & SECURITY SETTINGS LIST */}
      {subTab === 'security' && (
        <div style={st.section}>
          <h3 style={{ margin: '0 0 14px', fontSize: 16 }}>CONFIGURACIÓN DE CUENTA</h3>
          <div style={{ display: 'flex', flexDirection: 'column', gap: 10 }}>
            <div style={st.settingRow}>
              <div>
                <div style={st.settingLabel}>Nombre de Comandante</div>
                <div style={st.settingValue}>{session.callsign}</div>
              </div>
              <button type="button" onClick={() => openDialog('name')} style={st.actionBtn}>
                Cambiar nombre
              </button>
            </div>

            <div style={st.settingRow}>
              <div>
                <div style={st.settingLabel}>Correo Electrónico</div>
                <div style={st.settingValue}>{session.email}</div>
              </div>
              <button type="button" onClick={() => openDialog('email')} style={st.actionBtn}>
                Cambiar correo
              </button>
            </div>

            <div style={st.settingRow}>
              <div>
                <div style={st.settingLabel}>Contraseña</div>
                <div style={st.settingValue}>••••••••••••</div>
              </div>
              <button type="button" onClick={() => openDialog('password')} style={st.actionBtn}>
                Cambiar contraseña
              </button>
            </div>

            <div style={st.settingRow}>
              <div>
                <div style={st.settingLabel}>Verificación en 2 Pasos (2FA)</div>
                <div style={{ fontSize: 12, color: '#94a3b8', marginTop: 2 }}>
                  {mfaEnabled
                    ? 'Activa · Se solicita código de tu app Authenticator en inicios de sesión y cambios sensibles.'
                    : 'Inactiva · Protegé tu cuenta con Google Authenticator, Authy o Microsoft Authenticator.'}
                </div>
              </div>
              <button
                type="button"
                onClick={() => openDialog(mfaEnabled ? 'mfa_disable' : 'mfa_enable')}
                style={
                  mfaEnabled
                    ? { ...st.secondaryBtn, borderColor: '#ef4444', color: '#fca5a5' }
                    : st.primaryBtn
                }
              >
                {mfaEnabled ? 'Desactivar 2FA' : 'Activar 2FA'}
              </button>
            </div>
          </div>
        </div>
      )}

      {/* TAB 3: EXPERIMENTAL CUSTOMIZATION (ADMIN ONLY) */}
      {isAdmin && subTab === 'custom' && (
        <div style={{ display: 'flex', flexDirection: 'column', gap: 14 }}>
          <div style={st.card}>
            <h3 style={st.cardTitle}>Camuflaje de Blindado (Admin)</h3>
            <div style={{ display: 'grid', gridTemplateColumns: 'repeat(auto-fit, minmax(175px, 1fr))', gap: 8 }}>
              {(Object.keys(TANK_CAMOS) as TankCamoId[]).map((cid) => {
                const camo = TANK_CAMOS[cid];
                const active = prefs.tankCamo === cid;
                return (
                  <button
                    key={cid}
                    type="button"
                    onClick={() => onPrefsChange({ ...prefs, tankCamo: cid })}
                    style={{
                      padding: '9px 10px',
                      borderRadius: 8,
                      border: `2px solid ${active ? '#f59e0b' : '#334155'}`,
                      background: active ? 'rgba(245, 158, 11, 0.16)' : '#0a101d',
                      color: '#f8fafc',
                      textAlign: 'left',
                      cursor: 'pointer',
                    }}
                  >
                    <div style={{ display: 'flex', alignItems: 'center', gap: 7, marginBottom: 3 }}>
                      <span
                        style={{
                          width: 14,
                          height: 14,
                          borderRadius: 4,
                          background: camo.swatch,
                          border: '1px solid rgba(255,255,255,0.4)',
                        }}
                      />
                      <strong style={{ fontSize: 12 }}>{camo.label}</strong>
                    </div>
                    <div style={{ fontSize: 10, color: '#94a3b8' }}>{camo.desc}</div>
                  </button>
                );
              })}
            </div>
          </div>

          <div style={st.card}>
            <h3 style={st.cardTitle}>Color de Retícula / Mira</h3>
            <div style={{ display: 'flex', gap: 8, flexWrap: 'wrap' }}>
              {(Object.keys(RETICLE_THEMES) as ReticleThemeId[]).map((rid) => {
                const rt = RETICLE_THEMES[rid];
                const active = prefs.reticleTheme === rid;
                return (
                  <button
                    key={rid}
                    type="button"
                    onClick={() => onPrefsChange({ ...prefs, reticleTheme: rid })}
                    style={{
                      display: 'inline-flex',
                      alignItems: 'center',
                      gap: 7,
                      padding: '7px 11px',
                      borderRadius: 8,
                      border: `2px solid ${active ? rt.color : '#334155'}`,
                      background: active ? 'rgba(15,23,42,0.95)' : '#0a101d',
                      color: '#f8fafc',
                      fontSize: 12,
                      fontWeight: 700,
                      cursor: 'pointer',
                    }}
                  >
                    <span style={{ width: 11, height: 11, borderRadius: '50%', background: rt.color }} />
                    {rt.label}
                  </button>
                );
              })}
            </div>
          </div>

          <div style={st.card}>
            <h3 style={st.cardTitle}>
              <IconSettings size={14} /> Sensibilidad de Mira ({prefs.aimSensitivity.toFixed(2)}x)
            </h3>
            <input
              type="range"
              min={0.5}
              max={2.0}
              step={0.05}
              value={prefs.aimSensitivity}
              onChange={(e) => onPrefsChange({ ...prefs, aimSensitivity: Number(e.target.value) })}
              style={{ width: '100%', accentColor: '#f59e0b' }}
            />
            <div style={{ display: 'flex', justifyContent: 'space-between', fontSize: 10, color: '#94a3b8' }}>
              <span>Precisa (0.5x)</span>
              <span>Estándar (1.0x)</span>
              <span>Rápida (2.0x)</span>
            </div>
          </div>
        </div>
      )}

      {/* FOCUSED CONFIRMATION DIALOG (Only opens when user clicks a specific action button!) */}
      {activeDialog && (
        <div style={st.dialogBackdrop} onClick={closeDialog}>
          <div style={st.dialogBox} onClick={(e) => e.stopPropagation()}>
            {activeDialog === 'name' && (
              <form onSubmit={handleSaveCallsign} style={{ display: 'flex', flexDirection: 'column', gap: 10 }}>
                <h3 style={st.dialogTitle}>Cambiar Nombre de Comandante</h3>
                <p style={st.cardDesc}>
                  Ingresá tu nuevo nombre y confirmá con tu contraseña{mfaEnabled ? ' y código 2FA' : ''}.
                </p>
                <input
                  type="text"
                  required
                  minLength={2}
                  maxLength={20}
                  value={newCallsign}
                  onChange={(e) => setNewCallsign(e.target.value)}
                  placeholder="Nuevo nombre de comandante"
                  style={st.input}
                />
                <input
                  type="password"
                  required
                  value={currentPassword}
                  onChange={(e) => setCurrentPassword(e.target.value)}
                  placeholder="Contraseña actual para habilitar el cambio"
                  style={st.input}
                />
                {mfaEnabled && (
                  <input
                    type="text"
                    required
                    maxLength={6}
                    value={totpCode}
                    onChange={(e) => setTotpCode(e.target.value)}
                    placeholder="Código 2FA de 6 dígitos"
                    style={st.input}
                  />
                )}
                {dialogError && <div style={st.error}>{dialogError}</div>}
                <div style={st.dialogActions}>
                  <button type="button" onClick={closeDialog} style={st.secondaryBtn}>
                    Cancelar
                  </button>
                  <button type="submit" disabled={busy} style={st.primaryBtn}>
                    {busy ? 'Guardando...' : 'Confirmar Cambio'}
                  </button>
                </div>
              </form>
            )}

            {activeDialog === 'email' && (
              <form onSubmit={handleSaveEmail} style={{ display: 'flex', flexDirection: 'column', gap: 10 }}>
                <h3 style={st.dialogTitle}>Cambiar Correo Electrónico</h3>
                {!awaitingEmailCode ? (
                  <>
                    <p style={st.cardDesc}>
                      Ingresá el nuevo correo y confirmá tu identidad con tu contraseña{mfaEnabled ? ' y código 2FA' : ''}. Te enviaremos un código de verificación al nuevo correo.
                    </p>
                    <input
                      type="email"
                      required
                      value={newEmail}
                      onChange={(e) => setNewEmail(e.target.value)}
                      placeholder="nuevo@correo.com"
                      style={st.input}
                    />
                    <input
                      type="password"
                      required
                      value={currentPassword}
                      onChange={(e) => setCurrentPassword(e.target.value)}
                      placeholder="Contraseña actual"
                      style={st.input}
                    />
                    {mfaEnabled && (
                      <input
                        type="text"
                        required
                        maxLength={6}
                        value={totpCode}
                        onChange={(e) => setTotpCode(e.target.value)}
                        placeholder="Código 2FA de 6 dígitos"
                        style={st.input}
                      />
                    )}
                  </>
                ) : (
                  <>
                    <p style={st.cardDesc}>
                      Enviamos un código de 6 dígitos a <strong>{newEmail}</strong>. Ingresalo para completar el cambio:
                    </p>
                    <input
                      type="text"
                      required
                      maxLength={6}
                      value={emailVerifyCode}
                      onChange={(e) => setEmailVerifyCode(e.target.value)}
                      placeholder="Código de verificación (6 dígitos)"
                      style={st.input}
                    />
                  </>
                )}
                {dialogError && <div style={st.error}>{dialogError}</div>}
                <div style={st.dialogActions}>
                  <button type="button" onClick={closeDialog} style={st.secondaryBtn}>
                    Cancelar
                  </button>
                  <button type="submit" disabled={busy} style={st.primaryBtn}>
                    {busy ? 'Procesando...' : awaitingEmailCode ? 'Verificar Correo' : 'Continuar'}
                  </button>
                </div>
              </form>
            )}

            {activeDialog === 'password' && (
              <form onSubmit={handleSavePassword} style={{ display: 'flex', flexDirection: 'column', gap: 10 }}>
                <h3 style={st.dialogTitle}>Cambiar Contraseña</h3>
                <p style={st.cardDesc}>
                  Mínimo 8 caracteres, incluyendo mayúscula, minúscula, número y símbolo.
                </p>
                <input
                  type="password"
                  required
                  value={currentPassword}
                  onChange={(e) => setCurrentPassword(e.target.value)}
                  placeholder="Contraseña actual"
                  style={st.input}
                />
                <input
                  type="password"
                  required
                  minLength={8}
                  value={newPassword}
                  onChange={(e) => setNewPassword(e.target.value)}
                  placeholder="Nueva contraseña"
                  style={st.input}
                />
                {mfaEnabled && (
                  <input
                    type="text"
                    required
                    maxLength={6}
                    value={totpCode}
                    onChange={(e) => setTotpCode(e.target.value)}
                    placeholder="Código 2FA de 6 dígitos"
                    style={st.input}
                  />
                )}
                {dialogError && <div style={st.error}>{dialogError}</div>}
                <div style={st.dialogActions}>
                  <button type="button" onClick={closeDialog} style={st.secondaryBtn}>
                    Cancelar
                  </button>
                  <button type="submit" disabled={busy} style={st.primaryBtn}>
                    {busy ? 'Actualizando...' : 'Actualizar Contraseña'}
                  </button>
                </div>
              </form>
            )}

            {activeDialog === 'mfa_enable' && (
              !totpSecret ? (
                <form onSubmit={handleEnableMfaStep1} style={{ display: 'flex', flexDirection: 'column', gap: 10 }}>
                  <h3 style={st.dialogTitle}>Activar Verificación en 2 Pasos (2FA)</h3>
                  <p style={st.cardDesc}>
                    Confirmá tu contraseña actual para generar tu clave de vinculación con Google Authenticator o Authy.
                  </p>
                  <input
                    type="password"
                    required
                    value={currentPassword}
                    onChange={(e) => setCurrentPassword(e.target.value)}
                    placeholder="Contraseña actual"
                    style={st.input}
                  />
                  {dialogError && <div style={st.error}>{dialogError}</div>}
                  <div style={st.dialogActions}>
                    <button type="button" onClick={closeDialog} style={st.secondaryBtn}>
                      Cancelar
                    </button>
                    <button type="submit" disabled={busy} style={st.primaryBtn}>
                      {busy ? 'Generando...' : 'Continuar'}
                    </button>
                  </div>
                </form>
              ) : (
                <form onSubmit={handleEnableMfaStep2} style={{ display: 'flex', flexDirection: 'column', gap: 10 }}>
                  <h3 style={st.dialogTitle}>Vincular Aplicación 2FA</h3>
                  <p style={st.cardDesc}>
                    Cargá esta clave en tu app de autenticación e ingresá el código de 6 dígitos para confirmar:
                  </p>
                  <div
                    style={{
                      background: '#020617',
                      border: '1px solid #334155',
                      borderRadius: 7,
                      padding: '8px 10px',
                      fontSize: 11,
                      fontFamily: 'monospace',
                      color: '#fbbf24',
                      wordBreak: 'break-all',
                    }}
                  >
                    {totpSecret}
                  </div>
                  <div style={{ display: 'flex', gap: 6 }}>
                    <button
                      type="button"
                      onClick={() => void navigator.clipboard?.writeText(totpSecret)}
                      style={{ ...st.secondaryBtn, flex: 1, fontSize: 11 }}
                    >
                      Copiar clave
                    </button>
                    <a
                      href={totpUri}
                      style={{ ...st.secondaryBtn, flex: 1, fontSize: 11, textAlign: 'center', textDecoration: 'none' }}
                    >
                      Abrir App 2FA
                    </a>
                  </div>
                  <input
                    type="text"
                    required
                    maxLength={6}
                    value={totpCode}
                    onChange={(e) => setTotpCode(e.target.value)}
                    placeholder="Código de 6 dígitos de la app"
                    style={st.input}
                  />
                  {dialogError && <div style={st.error}>{dialogError}</div>}
                  <div style={st.dialogActions}>
                    <button type="button" onClick={closeDialog} style={st.secondaryBtn}>
                      Cancelar
                    </button>
                    <button type="submit" disabled={busy} style={st.primaryBtn}>
                      {busy ? 'Verificando...' : 'Confirmar y Activar'}
                    </button>
                  </div>
                </form>
              )
            )}

            {activeDialog === 'mfa_disable' && (
              <form onSubmit={handleDisableMfa} style={{ display: 'flex', flexDirection: 'column', gap: 10 }}>
                <h3 style={st.dialogTitle}>Desactivar Verificación en 2 Pasos</h3>
                <p style={st.cardDesc}>
                  Ingresá tu contraseña actual y tu código 2FA vigente para desactivar la protección.
                </p>
                <input
                  type="password"
                  required
                  value={currentPassword}
                  onChange={(e) => setCurrentPassword(e.target.value)}
                  placeholder="Contraseña actual"
                  style={st.input}
                />
                <input
                  type="text"
                  required
                  maxLength={6}
                  value={totpCode}
                  onChange={(e) => setTotpCode(e.target.value)}
                  placeholder="Código 2FA actual (6 dígitos)"
                  style={st.input}
                />
                {dialogError && <div style={st.error}>{dialogError}</div>}
                <div style={st.dialogActions}>
                  <button type="button" onClick={closeDialog} style={st.secondaryBtn}>
                    Cancelar
                  </button>
                  <button
                    type="submit"
                    disabled={busy}
                    style={{ ...st.secondaryBtn, borderColor: '#ef4444', color: '#fca5a5' }}
                  >
                    {busy ? 'Desactivando...' : 'Desactivar 2FA'}
                  </button>
                </div>
              </form>
            )}
          </div>
        </div>
      )}
    </div>
  );
}

const st: Record<string, React.CSSProperties> = {
  dossierHeader: {
    display: 'flex',
    justifyContent: 'space-between',
    alignItems: 'center',
    flexWrap: 'wrap',
    gap: 12,
    padding: '16px 18px',
    borderRadius: 12,
    background: 'rgba(24, 33, 48, 0.72)',
    border: '1px solid #334155',
  },
  avatarCircle: {
    width: 48,
    height: 48,
    borderRadius: 12,
    background: 'linear-gradient(135deg, #f59e0b, #b45309)',
    color: '#0f172a',
    display: 'flex',
    alignItems: 'center',
    justifyContent: 'center',
    fontWeight: 900,
    fontSize: 18,
    fontFamily: "'Chakra Petch', sans-serif",
    letterSpacing: 1,
  },
  section: {
    background: 'rgba(24, 33, 48, 0.65)',
    border: '1px solid #334155',
    borderRadius: 11,
    padding: 16,
  },
  settingRow: {
    display: 'flex',
    justifyContent: 'space-between',
    alignItems: 'center',
    flexWrap: 'wrap',
    gap: 12,
    padding: '12px 14px',
    borderRadius: 10,
    background: 'rgba(13, 20, 34, 0.85)',
    border: '1px solid #273449',
  },
  settingLabel: {
    fontSize: 11,
    fontWeight: 800,
    letterSpacing: 0.6,
    textTransform: 'uppercase',
    color: '#94a3b8',
  },
  settingValue: {
    fontSize: 15,
    fontWeight: 700,
    color: '#f8fafc',
    marginTop: 2,
  },
  actionBtn: {
    padding: '8px 14px',
    borderRadius: 8,
    border: '1px solid #475569',
    background: '#1e293b',
    color: '#f8fafc',
    fontWeight: 700,
    fontSize: 12,
    cursor: 'pointer',
  },
  tab: {
    display: 'inline-flex',
    alignItems: 'center',
    gap: 6,
    padding: '8px 13px',
    borderRadius: 8,
    border: '1px solid #334155',
    background: 'rgba(15, 23, 42, 0.7)',
    color: '#cbd5e1',
    fontSize: 12,
    fontWeight: 700,
    cursor: 'pointer',
  },
  tabActive: {
    display: 'inline-flex',
    alignItems: 'center',
    gap: 6,
    padding: '8px 13px',
    borderRadius: 8,
    border: '1px solid #f59e0b',
    background: 'rgba(245,158,11,0.18)',
    color: '#fef08a',
    fontSize: 12,
    fontWeight: 800,
    cursor: 'pointer',
  },
  card: {
    background: 'rgba(20, 29, 44, 0.78)',
    border: '1px solid #334155',
    borderRadius: 11,
    padding: 15,
    display: 'flex',
    flexDirection: 'column',
    gap: 9,
  },
  cardTitle: {
    margin: 0,
    fontSize: 15,
    display: 'flex',
    alignItems: 'center',
    gap: 6,
  },
  cardDesc: {
    margin: 0,
    fontSize: 12,
    color: '#94a3b8',
    lineHeight: 1.45,
  },
  statBox: {
    background: 'rgba(15, 23, 42, 0.9)',
    border: '1px solid #334155',
    borderRadius: 10,
    padding: 14,
  },
  input: {
    padding: '9px 11px',
    borderRadius: 7,
    border: '1px solid #475569',
    background: '#090f1c',
    color: '#f8fafc',
    fontSize: 13,
  },
  primaryBtn: {
    padding: '8px 14px',
    borderRadius: 8,
    border: '1px solid #fbbf24',
    background: 'linear-gradient(135deg, #d97706, #b45309)',
    color: '#ffffff',
    fontWeight: 800,
    fontSize: 12,
    cursor: 'pointer',
  },
  secondaryBtn: {
    padding: '8px 14px',
    borderRadius: 8,
    border: '1px solid #475569',
    background: '#1e293b',
    color: '#f8fafc',
    fontWeight: 700,
    fontSize: 12,
    cursor: 'pointer',
  },
  dialogBackdrop: {
    position: 'fixed',
    inset: 0,
    zIndex: 90,
    background: 'rgba(2, 6, 23, 0.78)',
    backdropFilter: 'blur(4px)',
    display: 'flex',
    alignItems: 'center',
    justifyContent: 'center',
    padding: 16,
  },
  dialogBox: {
    width: 'min(94vw, 430px)',
    background: '#0f172a',
    border: '1px solid #475569',
    borderRadius: 13,
    padding: 20,
    color: '#f8fafc',
    boxShadow: '0 24px 70px rgba(0,0,0,0.8)',
  },
  dialogTitle: {
    margin: 0,
    fontSize: 18,
    letterSpacing: 0.4,
  },
  dialogActions: {
    display: 'flex',
    justifyContent: 'flex-end',
    gap: 8,
    marginTop: 4,
  },
  notice: {
    padding: '9px 13px',
    borderRadius: 8,
    background: 'rgba(16, 185, 129, 0.16)',
    border: '1px solid #10b981',
    color: '#6ee7b7',
    fontSize: 12,
  },
  error: {
    padding: '8px 11px',
    borderRadius: 7,
    background: 'rgba(239, 68, 68, 0.16)',
    border: '1px solid #ef4444',
    color: '#fca5a5',
    fontSize: 12,
  },
};
