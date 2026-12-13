import React from 'react';
import {
  TANK_CLASSES,
  type LeaderboardClassFilter,
  type LeaderboardModeFilter,
  type LeaderboardRow,
  type LeaderboardSortBy,
} from '@irongrid/shared';
import { IconTrophy } from './TacticalIcons';

interface LeaderboardPanelProps {
  rows: LeaderboardRow[];
  loading: boolean;
  mode: LeaderboardModeFilter;
  tankClass: LeaderboardClassFilter;
  sortBy: LeaderboardSortBy;
  onModeChange: (m: LeaderboardModeFilter) => void;
  onClassChange: (c: LeaderboardClassFilter) => void;
  onSortChange: (s: LeaderboardSortBy) => void;
  onRefresh: () => void;
}

const MODE_OPTIONS: ReadonlyArray<{ id: LeaderboardModeFilter; label: string }> = [
  { id: 'all', label: 'Todos los Modos' },
  { id: 'capture', label: 'Captura de Banderas' },
  { id: 'elimination', label: 'Eliminación' },
];

const CLASS_OPTIONS: ReadonlyArray<{ id: LeaderboardClassFilter; label: string }> = [
  { id: 'all', label: 'Todas las Clases' },
  { id: 'light', label: `Ligero (${TANK_CLASSES.light.axisName}/${TANK_CLASSES.light.alliesName})` },
  { id: 'medium', label: `Mediano (${TANK_CLASSES.medium.axisName}/${TANK_CLASSES.medium.alliesName})` },
  { id: 'heavy', label: `Pesado (${TANK_CLASSES.heavy.axisName}/${TANK_CLASSES.heavy.alliesName})` },
  { id: 'td', label: `Cazatanques (${TANK_CLASSES.td.axisName}/${TANK_CLASSES.td.alliesName})` },
];

const SORT_OPTIONS: ReadonlyArray<{ id: LeaderboardSortBy; label: string }> = [
  { id: 'damage', label: 'Daño Total' },
  { id: 'kills', label: 'Kills (Bajas)' },
  { id: 'winRate', label: '% Victorias' },
  { id: 'flags', label: 'Banderas Capturadas' },
  { id: 'bounces', label: 'Rebotes / Bloqueo' },
  { id: 'matches', label: 'Partidas' },
];

export function LeaderboardPanel({
  rows,
  loading,
  mode,
  tankClass,
  sortBy,
  onModeChange,
  onClassChange,
  onSortChange,
  onRefresh,
}: LeaderboardPanelProps): React.ReactElement {
  return (
    <div style={st.wrap}>
      <div style={st.topBar}>
        <div>
          <h2 style={{ margin: 0, fontSize: 20, letterSpacing: 0.6, display: 'flex', alignItems: 'center', gap: 8, fontFamily: "'Chakra Petch', sans-serif" }}>
            <IconTrophy size={19} color="#f59e0b" /> Tabla de Posiciones — ProtoBlitz
          </h2>
          <div style={{ fontSize: 12, color: '#94a3b8', marginTop: 2 }}>
            Estadísticas autoritativas en Amazon DynamoDB filtrables por modo de juego y clase de tanque
          </div>
        </div>
        <button type="button" onClick={onRefresh} style={st.refreshBtn}>
          {loading ? 'Cargando...' : '↻ Actualizar'}
        </button>
      </div>

      {/* Filters Row */}
      <div style={st.filtersBox}>
        <div>
          <div style={st.filterLabel}>MODO DE JUEGO</div>
          <div style={st.pillRow}>
            {MODE_OPTIONS.map((o) => (
              <button
                key={o.id}
                type="button"
                onClick={() => onModeChange(o.id)}
                style={mode === o.id ? st.pillActive : st.pill}
              >
                {o.label}
              </button>
            ))}
          </div>
        </div>

        <div>
          <div style={st.filterLabel}>TIPO DE TANQUE</div>
          <div style={st.pillRow}>
            {CLASS_OPTIONS.map((o) => (
              <button
                key={o.id}
                type="button"
                onClick={() => onClassChange(o.id)}
                style={tankClass === o.id ? st.pillActive : st.pill}
              >
                {o.label}
              </button>
            ))}
          </div>
        </div>

        <div>
          <div style={st.filterLabel}>ORDENAR POR</div>
          <div style={st.pillRow}>
            {SORT_OPTIONS.map((o) => (
              <button
                key={o.id}
                type="button"
                onClick={() => onSortChange(o.id)}
                style={sortBy === o.id ? st.sortActive : st.pill}
              >
                {o.label}
              </button>
            ))}
          </div>
        </div>
      </div>

      {/* Table */}
      <div style={st.tableScroll}>
        {rows.length === 0 ? (
          <div style={st.empty}>
            Todavía no hay registros para este filtro. ¡Jugá una partida completa para inaugurar la tabla!
          </div>
        ) : (
          <table style={st.table}>
            <thead>
              <tr style={st.theadRow}>
                <th style={st.th}>#</th>
                <th style={{ ...st.th, textAlign: 'left' }}>Comandante</th>
                <th style={st.th}>Partidas</th>
                <th style={st.th}>% Victorias</th>
                <th style={st.th}>Daño (Prom.)</th>
                <th style={st.th}>Kills / K:D</th>
                <th style={st.th}>Banderas</th>
                <th style={st.th}>Rebotes (Bloq.)</th>
              </tr>
            </thead>
            <tbody>
              {rows.map((r, i) => {
                const medal = i === 0 ? '🥇' : i === 1 ? '🥈' : i === 2 ? '🥉' : `${i + 1}`;
                const wrColor = r.winRate >= 55 ? '#4ade80' : r.winRate >= 45 ? '#facc15' : '#f87171';
                return (
                  <tr key={`${r.playerId || r.callsign}-${i}`} style={st.tr}>
                    <td style={{ ...st.td, fontWeight: 800, color: i < 3 ? '#facc15' : '#94a3b8' }}>
                      {medal}
                    </td>
                    <td style={{ ...st.td, textAlign: 'left', fontWeight: 700, color: '#f8fafc' }}>
                      {r.callsign}
                    </td>
                    <td style={st.td}>
                      {r.matches} <span style={{ color: '#64748b', fontSize: 11 }}>({r.wins}V)</span>
                    </td>
                    <td style={st.td}>
                      <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'center', gap: 6 }}>
                        <strong style={{ color: wrColor, minWidth: 42 }}>{r.winRate.toFixed(1)}%</strong>
                        <div style={st.wrTrack}>
                          <div
                            style={{
                              width: `${Math.min(100, r.winRate)}%`,
                              height: '100%',
                              background: wrColor,
                              borderRadius: 3,
                            }}
                          />
                        </div>
                      </div>
                    </td>
                    <td style={st.td}>
                      <strong style={{ color: '#fb923c' }}>{r.damageDealt.toLocaleString()}</strong>
                      <div style={{ fontSize: 10, color: '#94a3b8' }}>{r.avgDamage}/part.</div>
                    </td>
                    <td style={st.td}>
                      <strong style={{ color: '#f8fafc' }}>{r.kills}</strong>
                      <span style={{ color: '#64748b' }}>/{r.deaths}</span>
                      <div style={{ fontSize: 10, color: '#38bdf8' }}>K/D {r.kdRatio.toFixed(2)}</div>
                    </td>
                    <td style={st.td}>
                      <strong style={{ color: '#a3e635' }}>{r.flagsCaptured}</strong>
                    </td>
                    <td style={st.td}>
                      <strong style={{ color: '#7dd3fc' }}>{r.bounces}</strong>
                      <div style={{ fontSize: 10, color: '#94a3b8' }}>{r.damageBlocked} blq</div>
                    </td>
                  </tr>
                );
              })}
            </tbody>
          </table>
        )}
      </div>
    </div>
  );
}

const st: Record<string, React.CSSProperties> = {
  wrap: {
    display: 'flex',
    flexDirection: 'column',
    gap: 14,
  },
  topBar: {
    display: 'flex',
    justifyContent: 'space-between',
    alignItems: 'center',
    flexWrap: 'wrap',
    gap: 10,
  },
  refreshBtn: {
    padding: '7px 14px',
    borderRadius: 8,
    border: '1px solid #475569',
    background: '#1e293b',
    color: '#f8fafc',
    fontWeight: 600,
    cursor: 'pointer',
    fontSize: 13,
  },
  filtersBox: {
    background: 'rgba(15, 23, 42, 0.72)',
    border: '1px solid #334155',
    borderRadius: 10,
    padding: 14,
    display: 'flex',
    flexDirection: 'column',
    gap: 10,
  },
  filterLabel: {
    fontSize: 10,
    fontWeight: 800,
    color: '#94a3b8',
    letterSpacing: 0.9,
    marginBottom: 5,
  },
  pillRow: {
    display: 'flex',
    flexWrap: 'wrap',
    gap: 6,
  },
  pill: {
    padding: '6px 11px',
    borderRadius: 7,
    border: '1px solid #334155',
    background: 'rgba(30, 41, 59, 0.55)',
    color: '#cbd5e1',
    cursor: 'pointer',
    fontSize: 12,
  },
  pillActive: {
    padding: '6px 11px',
    borderRadius: 7,
    border: '1px solid #f59e0b',
    background: 'rgba(245, 158, 11, 0.2)',
    color: '#fef08a',
    fontWeight: 700,
    cursor: 'pointer',
    fontSize: 12,
  },
  sortActive: {
    padding: '6px 11px',
    borderRadius: 7,
    border: '1px solid #38bdf8',
    background: 'rgba(14, 165, 233, 0.22)',
    color: '#e0f2fe',
    fontWeight: 700,
    cursor: 'pointer',
    fontSize: 12,
  },
  tableScroll: {
    overflowX: 'auto',
    background: 'rgba(15, 23, 42, 0.78)',
    border: '1px solid #334155',
    borderRadius: 10,
  },
  table: {
    width: '100%',
    borderCollapse: 'collapse',
    fontSize: 13,
  },
  theadRow: {
    background: 'rgba(30, 41, 59, 0.85)',
    borderBottom: '1px solid #334155',
  },
  th: {
    padding: '10px 10px',
    textAlign: 'center',
    fontSize: 11,
    textTransform: 'uppercase',
    letterSpacing: 0.7,
    color: '#94a3b8',
    fontWeight: 800,
  },
  tr: {
    borderBottom: '1px solid rgba(51, 65, 85, 0.45)',
  },
  td: {
    padding: '9px 10px',
    textAlign: 'center',
    color: '#cbd5e1',
  },
  wrTrack: {
    width: 46,
    height: 6,
    background: '#1e293b',
    borderRadius: 3,
    overflow: 'hidden',
  },
  empty: {
    padding: 28,
    textAlign: 'center',
    color: '#94a3b8',
    fontSize: 14,
  },
};
