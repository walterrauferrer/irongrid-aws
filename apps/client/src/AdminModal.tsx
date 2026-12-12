import React, { useEffect, useState } from 'react';
import {
  SUPER_ADMIN_EMAIL,
  TANK_CLASSES,
  type GameBalanceConfig,
  type TankClass,
  type TankClassBalance,
} from '@irongrid/shared';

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

export function AdminModal({
  config,
  notice,
  onSave,
  onReset,
  onClose,
}: AdminModalProps): React.ReactElement {
  const [draft, setDraft] = useState<GameBalanceConfig>(() =>
    JSON.parse(JSON.stringify(config)) as GameBalanceConfig
  );
  const [tab, setTab] = useState<TankClass | 'admins'>('light');
  const [newAdminEmail, setNewAdminEmail] = useState('');

  useEffect(() => {
    setDraft(JSON.parse(JSON.stringify(config)) as GameBalanceConfig);
  }, [config]);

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
            <h2 style={{ margin: 0, fontSize: 20 }}>⚙️ Panel Administrador — Balanceo en Vivo</h2>
            <div style={{ fontSize: 12, color: '#94a3b8', marginTop: 2 }}>
              Los cambios se guardan en DynamoDB (AWS) / disco local y aplican al instante a todas las salas.
            </div>
          </div>
          <button type="button" onClick={onClose} style={styles.closeBtn}>
            ✕ Cerrar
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
            onClick={() => setTab('admins')}
            style={tab === 'admins' ? styles.tabActive : styles.tab}
          >
            🔑 Cuentas Admin ({draft.adminEmails.length})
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
