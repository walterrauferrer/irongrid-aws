import React, { useEffect, useState } from 'react';
import {
  SUPER_ADMIN_EMAIL,
  TANK_CLASSES,
  createDefaultMatchRules,
  createDefaultRocketBalance,
  type GameBalanceConfig,
  type MatchRulesBalance,
  type RocketBalance,
  type TankClass,
  type TankClassBalance,
} from '@irongrid/shared';
import { IconFlag, IconRocket, IconSettings, IconShield } from './TacticalIcons';

interface AdminModalProps {
  config: GameBalanceConfig;
  notice: string;
  onSave: (cfg: GameBalanceConfig) => void;
  onReset: () => void;
  onClose: () => void;
}

const FIELDS: ReadonlyArray<{
  key: keyof TankClassBalance;
  label: string;
  step: number;
  min: number;
  max: number;
}> = [
  { key: 'maxHp', label: 'Puntos de Vida (HP)', step: 5, min: 30, max: 1500 },
  { key: 'shellDamage', label: 'Daño por disparo', step: 2, min: 5, max: 300 },
  { key: 'penetrationMm', label: 'Penetración (mm)', step: 2, min: 10, max: 400 },
  { key: 'reloadSeconds', label: 'Tiempo de recarga (s)', step: 0.05, min: 0.2, max: 15 },
  { key: 'forwardSpeed', label: 'Velocidad avance (m/s)', step: 0.5, min: 2, max: 35 },
  { key: 'reverseSpeed', label: 'Velocidad reversa (m/s)', step: 0.5, min: 1, max: 25 },
  { key: 'turnSpeed', label: 'Giro del chasis (rad/s)', step: 0.05, min: 0.3, max: 6 },
  { key: 'turretTurnSpeed', label: 'Giro de torreta (rad/s)', step: 0.1, min: 0.3, max: 8 },
  { key: 'shellSpeed', label: 'Velocidad proyectil (m/s)', step: 2, min: 15, max: 160 },
  { key: 'shellGravity', label: 'Caída / Gravedad proyectil', step: 0.5, min: 1, max: 30 },
  { key: 'armorFrontMm', label: 'Blindaje Frontal (mm)', step: 2, min: 5, max: 400 },
  { key: 'armorSideMm', label: 'Blindaje Lateral (mm)', step: 2, min: 5, max: 300 },
  { key: 'armorRearMm', label: 'Blindaje Trasero (mm)', step: 2, min: 5, max: 250 },
  { key: 'ricochetAngleDeg', label: 'Ángulo de rebote (°)', step: 1, min: 35, max: 85 },
];

const ROCKET_FIELDS: ReadonlyArray<{
  key: keyof RocketBalance;
  label: string;
  step: number;
  min: number;
  max: number;
}> = [
  { key: 'count', label: 'Cantidad de cohetes por salva', step: 1, min: 1, max: 12 },
  { key: 'damage', label: 'Daño por cohete (HP)', step: 2, min: 5, max: 150 },
  { key: 'penetrationMm', label: 'Penetración (mm)', step: 2, min: 20, max: 260 },
  { key: 'cooldownSeconds', label: 'Enfriamiento de salva (s)', step: 0.5, min: 3, max: 45 },
  { key: 'salvoInterval', label: 'Cadencia entre cohetes (s)', step: 0.02, min: 0.05, max: 0.6 },
  { key: 'speed', label: 'Velocidad de cohete (m/s)', step: 2, min: 20, max: 130 },
  { key: 'gravity', label: 'Caída / Gravedad cohete', step: 0.2, min: 0.5, max: 20 },
  { key: 'spreadRad', label: 'Dispersión (rad)', step: 0.005, min: 0.01, max: 0.25 },
];

const MATCH_RULES_FIELDS: ReadonlyArray<{
  key: keyof MatchRulesBalance;
  label: string;
  step: number;
  min: number;
  max: number;
}> = [
  { key: 'blitzDurationSec', label: 'Duración base Blitz (segundos)', step: 15, min: 60, max: 900 },
  { key: 'capturePointsBase', label: 'Puntos base Captura Banderas (Blitz)', step: 50, min: 100, max: 5000 },
  { key: 'kills1v1', label: 'Bajas base Eliminación 1v1 (Blitz)', step: 1, min: 1, max: 50 },
  { key: 'kills2v2', label: 'Bajas base Eliminación 2v2 (Blitz)', step: 1, min: 2, max: 100 },
  { key: 'kills5v5', label: 'Bajas base Eliminación 5v5 (Blitz)', step: 1, min: 5, max: 200 },
  { key: 'kills7v7', label: 'Bajas base Eliminación 7v7 (Blitz)', step: 1, min: 5, max: 300 },
];

export function AdminModal({
  config,
  notice,
  onSave,
  onReset,
  onClose,
}: AdminModalProps): React.ReactElement {
  const [draft, setDraft] = useState<GameBalanceConfig>(() => {
    const cloned = JSON.parse(JSON.stringify(config)) as GameBalanceConfig;
    if (!cloned.rockets) cloned.rockets = createDefaultRocketBalance();
    if (!cloned.matchRules) cloned.matchRules = createDefaultMatchRules();
    return cloned;
  });
  const [tab, setTab] = useState<TankClass | 'rockets' | 'rules' | 'admins'>('light');
  const [newAdminEmail, setNewAdminEmail] = useState('');

  useEffect(() => {
    const cloned = JSON.parse(JSON.stringify(config)) as GameBalanceConfig;
    if (!cloned.rockets) cloned.rockets = createDefaultRocketBalance();
    if (!cloned.matchRules) cloned.matchRules = createDefaultMatchRules();
    setDraft(cloned);
  }, [config]);

  const updateMatchRuleField = (field: keyof MatchRulesBalance, value: number): void => {
    setDraft((prev) => ({
      ...prev,
      matchRules: {
        ...(prev.matchRules ?? createDefaultMatchRules()),
        [field]: value,
      },
    }));
  };

  const updateRocketField = (field: keyof RocketBalance, value: number): void => {
    setDraft((prev) => ({
      ...prev,
      rockets: {
        ...(prev.rockets ?? createDefaultRocketBalance()),
        [field]: value,
      },
    }));
  };

  const updateField = (cls: TankClass, field: keyof TankClassBalance, value: number): void => {
    setDraft((prev) => ({
      ...prev,
      classes: {
        ...prev.classes,
        [cls]: {
          ...prev.classes[cls],
          [field]: value,
        },
      },
    }));
  };

  const addAdmin = (): void => {
    const clean = newAdminEmail.trim().toLowerCase();
    if (!clean || !clean.includes('@')) return;
    if (draft.adminEmails.includes(clean)) {
      setNewAdminEmail('');
      return;
    }
    setDraft((prev) => ({
      ...prev,
      adminEmails: [...prev.adminEmails, clean],
    }));
    setNewAdminEmail('');
  };

  const removeAdmin = (email: string): void => {
    if (email === SUPER_ADMIN_EMAIL) return;
    setDraft((prev) => ({
      ...prev,
      adminEmails: prev.adminEmails.filter((e) => e !== email),
    }));
  };

  return (
    <div
      style={styles.backdrop}
      onMouseDown={(e) => e.stopPropagation()}
      onClick={(e) => e.stopPropagation()}
    >
      <div style={styles.modal}>
        <div style={styles.header}>
          <div>
            <h2 style={{ margin: 0, fontSize: 20, display: 'flex', alignItems: 'center', gap: 8 }}>
              <IconSettings size={18} color="#facc15" /> Panel Administrador — Balanceo en Vivo
            </h2>
            <div style={{ fontSize: 12, color: '#94a3b8', marginTop: 2 }}>
              Los cambios se guardan en DynamoDB (AWS) y aplican al instante a todas las salas de ProtoBlitz.
            </div>
          </div>
          <button type="button" onClick={onClose} style={styles.closeBtn}>
            Cerrar
          </button>
        </div>

        {/* Tabs */}
        <div style={{ display: 'flex', gap: 6, flexWrap: 'wrap', marginBottom: 14 }}>
          {(['light', 'medium', 'heavy', 'td'] as const).map((cid) => (
            <button
              key={cid}
              type="button"
              onClick={() => setTab(cid)}
              style={tab === cid ? styles.tabActive : styles.tab}
            >
              {TANK_CLASSES[cid].label} ({TANK_CLASSES[cid].axisName} / {TANK_CLASSES[cid].alliesName})
            </button>
          ))}
          <button
            type="button"
            onClick={() => setTab('rockets')}
            style={{
              ...(tab === 'rockets' ? styles.tabActive : styles.tab),
              display: 'inline-flex',
              alignItems: 'center',
              gap: 6,
            }}
          >
            <IconRocket size={13} color="#fb923c" /> Cohetes (Mediano [F])
          </button>
          <button
            type="button"
            onClick={() => setTab('rules')}
            style={{
              ...(tab === 'rules' ? styles.tabActive : styles.tab),
              display: 'inline-flex',
              alignItems: 'center',
              gap: 6,
            }}
          >
            <IconFlag size={13} color="#38bdf8" /> Puntos y Modos
          </button>
          <button
            type="button"
            onClick={() => setTab('admins')}
            style={{
              ...(tab === 'admins' ? styles.tabActive : styles.tab),
              display: 'inline-flex',
              alignItems: 'center',
              gap: 6,
            }}
          >
            <IconShield size={13} color="#facc15" /> Cuentas Admin ({draft.adminEmails.length})
          </button>
        </div>

        {notice && <div style={styles.notice}>{notice}</div>}

        {tab === 'admins' ? (
          <div style={styles.body}>
            <p style={{ marginTop: 0, fontSize: 13, color: '#cbd5e1' }}>
              Agregá otros correos registrados en Cognito para otorgarles acceso a este panel. Recordá presionar{' '}
              <strong>Guardar configuración</strong> abajo.
            </p>
            <div style={{ display: 'flex', gap: 8, marginBottom: 14 }}>
              <input
                type="email"
                value={newAdminEmail}
                onChange={(e) => setNewAdminEmail(e.target.value)}
                placeholder="nuevo.admin@correo.com"
                style={{ ...styles.input, flex: 1 }}
              />
              <button type="button" onClick={addAdmin} style={styles.addBtn}>
                + Agregar Admin
              </button>
            </div>

            <div style={{ display: 'flex', flexDirection: 'column', gap: 8 }}>
              {draft.adminEmails.map((em) => (
                <div key={em} style={styles.adminRow}>
                  <span>
                    <strong>{em}</strong>{' '}
                    {em === SUPER_ADMIN_EMAIL && (
                      <span style={{ color: '#facc15', fontSize: 11 }}>(Super Admin permanente)</span>
                    )}
                  </span>
                  {em !== SUPER_ADMIN_EMAIL && (
                    <button type="button" onClick={() => removeAdmin(em)} style={styles.removeBtn}>
                      Quitar
                    </button>
                  )}
                </div>
              ))}
            </div>
          </div>
        ) : tab === 'rules' ? (
          <div style={styles.body}>
            <p style={{ marginTop: 0, marginBottom: 12, fontSize: 12, color: '#cbd5e1' }}>
              Configurá los puntos y tiempos base del modo <strong>Blitz (1x)</strong>. El modo{' '}
              <strong>Batalla</strong> multiplica automáticamente por <strong>2x</strong> y el modo{' '}
              <strong>Guerra</strong> por <strong>4x</strong>. Aplica a las nuevas salas creadas.
            </p>
            <div style={styles.fieldsGrid}>
              {MATCH_RULES_FIELDS.map((f) => {
                const rules = draft.matchRules ?? createDefaultMatchRules();
                return (
                  <label key={f.key} style={styles.fieldBox}>
                    <span style={{ fontSize: 11, color: '#94a3b8', fontWeight: 600 }}>{f.label}</span>
                    <input
                      type="number"
                      step={f.step}
                      min={f.min}
                      max={f.max}
                      value={rules[f.key]}
                      onChange={(e) => updateMatchRuleField(f.key, Number(e.target.value))}
                      style={styles.input}
                    />
                  </label>
                );
              })}
            </div>
            {(() => {
              const r = draft.matchRules ?? createDefaultMatchRules();
              const fmtTime = (sec: number): string =>
                `${Math.floor(sec / 60)}m${sec % 60 ? ` ${sec % 60}s` : ''}`;
              return (
                <div
                  style={{
                    marginTop: 14,
                    padding: 10,
                    borderRadius: 8,
                    background: '#020617',
                    border: '1px solid #334155',
                    fontSize: 11,
                    color: '#cbd5e1',
                    display: 'grid',
                    gridTemplateColumns: 'repeat(3, 1fr)',
                    gap: 8,
                  }}
                >
                  {[
                    { name: 'BLITZ (Rápido · 1x)', mult: 1, color: '#38bdf8' },
                    { name: 'BATALLA (Normal · 2x)', mult: 2, color: '#fbbf24' },
                    { name: 'GUERRA (Largo · 4x)', mult: 4, color: '#f87171' },
                  ].map((tier) => (
                    <div key={tier.name} style={{ lineHeight: 1.55 }}>
                      <div style={{ fontWeight: 800, color: tier.color }}>{tier.name}</div>
                      <div>Tiempo: <strong>{fmtTime(r.blitzDurationSec * tier.mult)}</strong></div>
                      <div>Banderas: <strong>{r.capturePointsBase * tier.mult} pts</strong></div>
                      <div>
                        Elim.: 1v1 <strong>{r.kills1v1 * tier.mult}</strong> · 2v2{' '}
                        <strong>{r.kills2v2 * tier.mult}</strong> · 5v5{' '}
                        <strong>{r.kills5v5 * tier.mult}</strong> · 7v7{' '}
                        <strong>{r.kills7v7 * tier.mult}</strong>
                      </div>
                    </div>
                  ))}
                </div>
              );
            })()}
          </div>
        ) : tab === 'rockets' ? (
          <div style={styles.body}>
            <p style={{ marginTop: 0, marginBottom: 12, fontSize: 12, color: '#cbd5e1' }}>
              Ajustá los parámetros de la salva de cohetes de los tanques Medianos (<strong>Panzer-Wurf</strong> y{' '}
              <strong>T64-Calliope</strong>, activación con tecla <strong>[F]</strong>).
            </p>
            <div style={styles.fieldsGrid}>
              {ROCKET_FIELDS.map((f) => (
                <label key={f.key} style={styles.fieldBox}>
                  <span style={{ fontSize: 11, color: '#94a3b8', fontWeight: 600 }}>{f.label}</span>
                  <input
                    type="number"
                    step={f.step}
                    min={f.min}
                    max={f.max}
                    value={draft.rockets[f.key]}
                    onChange={(e) => updateRocketField(f.key, Number(e.target.value))}
                    style={styles.input}
                  />
                </label>
              ))}
            </div>
          </div>
        ) : (
          <div style={styles.body}>
            <div style={styles.fieldsGrid}>
              {FIELDS.map((f) => (
                <label key={f.key} style={styles.fieldBox}>
                  <span style={{ fontSize: 11, color: '#94a3b8', fontWeight: 600 }}>{f.label}</span>
                  <input
                    type="number"
                    step={f.step}
                    min={f.min}
                    max={f.max}
                    value={draft.classes[tab][f.key]}
                    onChange={(e) => updateField(tab, f.key, Number(e.target.value))}
                    style={styles.input}
                  />
                </label>
              ))}
            </div>
          </div>
        )}

        <div style={styles.footer}>
          <button type="button" onClick={onReset} style={styles.resetBtn}>
            ↺ Restablecer valores por defecto
          </button>
          <div style={{ display: 'flex', gap: 8 }}>
            <button type="button" onClick={onClose} style={styles.closeBtn}>
              Cancelar
            </button>
            <button type="button" onClick={() => onSave(draft)} style={styles.saveBtn}>
              💾 Guardar configuración
            </button>
          </div>
        </div>
      </div>
    </div>
  );
}

const styles: Record<string, React.CSSProperties> = {
  backdrop: {
    position: 'fixed',
    inset: 0,
    zIndex: 100,
    background: 'rgba(2, 6, 23, 0.78)',
    display: 'flex',
    alignItems: 'center',
    justifyContent: 'center',
    padding: 16,
    fontFamily: 'system-ui, sans-serif',
    color: '#f8fafc',
  },
  modal: {
    width: 'min(94vw, 860px)',
    maxHeight: '90vh',
    overflowY: 'auto',
    background: '#0f172a',
    border: '1px solid #475569',
    borderRadius: 14,
    padding: 20,
    boxShadow: '0 25px 70px rgba(0,0,0,0.75)',
  },
  header: {
    display: 'flex',
    justifyContent: 'space-between',
    alignItems: 'flex-start',
    borderBottom: '1px solid #1e293b',
    paddingBottom: 12,
    marginBottom: 14,
  },
  body: {
    background: 'rgba(30, 41, 59, 0.45)',
    border: '1px solid #334155',
    borderRadius: 10,
    padding: 14,
  },
  fieldsGrid: {
    display: 'grid',
    gridTemplateColumns: 'repeat(auto-fit, minmax(175px, 1fr))',
    gap: 10,
  },
  fieldBox: {
    display: 'flex',
    flexDirection: 'column',
    gap: 4,
  },
  input: {
    padding: '7px 10px',
    borderRadius: 6,
    border: '1px solid #475569',
    background: '#020617',
    color: '#f8fafc',
    fontSize: 13,
  },
  tab: {
    padding: '7px 11px',
    borderRadius: 6,
    border: '1px solid #475569',
    background: 'transparent',
    color: '#cbd5e1',
    cursor: 'pointer',
    fontSize: 12,
  },
  tabActive: {
    padding: '7px 11px',
    borderRadius: 6,
    border: '1px solid #facc15',
    background: 'rgba(250, 204, 21, 0.16)',
    color: '#fef08a',
    fontWeight: 700,
    cursor: 'pointer',
    fontSize: 12,
  },
  notice: {
    background: 'rgba(16, 185, 129, 0.18)',
    border: '1px solid #34d399',
    color: '#6ee7b7',
    borderRadius: 8,
    padding: '8px 12px',
    fontSize: 13,
    marginBottom: 12,
  },
  adminRow: {
    display: 'flex',
    justifyContent: 'space-between',
    alignItems: 'center',
    padding: '8px 12px',
    background: '#020617',
    border: '1px solid #334155',
    borderRadius: 6,
    fontSize: 13,
  },
  footer: {
    display: 'flex',
    justifyContent: 'space-between',
    alignItems: 'center',
    flexWrap: 'wrap',
    gap: 10,
    marginTop: 16,
    paddingTop: 12,
    borderTop: '1px solid #1e293b',
  },
  saveBtn: {
    padding: '9px 16px',
    borderRadius: 8,
    border: 'none',
    background: 'linear-gradient(135deg, #2563eb, #0284c7)',
    color: '#fff',
    fontWeight: 700,
    cursor: 'pointer',
  },
  addBtn: {
    padding: '8px 14px',
    borderRadius: 6,
    border: 'none',
    background: '#0284c7',
    color: '#fff',
    fontWeight: 700,
    cursor: 'pointer',
  },
  resetBtn: {
    padding: '9px 14px',
    borderRadius: 8,
    border: '1px solid #f59e0b',
    background: 'rgba(245, 158, 11, 0.14)',
    color: '#fcd34d',
    fontWeight: 600,
    cursor: 'pointer',
  },
  removeBtn: {
    padding: '4px 10px',
    borderRadius: 5,
    border: 'none',
    background: '#b91c1c',
    color: '#fff',
    cursor: 'pointer',
    fontSize: 12,
  },
  closeBtn: {
    padding: '8px 12px',
    borderRadius: 6,
    border: '1px solid #475569',
    background: '#1e293b',
    color: '#f8fafc',
    cursor: 'pointer',
  },
};
