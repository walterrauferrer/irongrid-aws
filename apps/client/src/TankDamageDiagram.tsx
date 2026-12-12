import React from 'react';
import type { ModuleStatus, TankModules } from '@irongrid/shared';

interface TankDamageDiagramProps {
  modules: TankModules;
  hasTurret: boolean;
}

function statusStroke(st: ModuleStatus): string {
  if (st === 'broken') return '#ef4444';
  if (st === 'damaged') return '#f59e0b';
  return '#22c55e';
}

function statusFill(st: ModuleStatus): string {
  if (st === 'broken') return 'rgba(239, 68, 68, 0.45)';
  if (st === 'damaged') return 'rgba(245, 158, 11, 0.35)';
  return 'rgba(34, 197, 94, 0.16)';
}

/**
 * WoTB-style top-down visual tank blueprint showing live module damage
 * (Tracks, Engine, Turret ring, Main Gun).
 */
export function TankDamageDiagram({
  modules,
  hasTurret,
}: TankDamageDiagramProps): React.ReactElement {
  const trkCls = modules.tracks === 'broken' ? 'irongrid-pulse' : undefined;
  const engCls = modules.engine === 'broken' ? 'irongrid-pulse' : undefined;
  const turCls = modules.turret === 'broken' ? 'irongrid-pulse' : undefined;
  const gunCls = modules.gun === 'broken' ? 'irongrid-pulse' : undefined;

  return (
    <svg width="86" height="104" viewBox="0 0 86 104" style={{ flexShrink: 0 }}>
      {/* Left & Right Tracks */}
      <g className={trkCls}>
        <rect
          x="6"
          y="20"
          width="13"
          height="74"
          rx="3"
          fill={statusFill(modules.tracks)}
          stroke={statusStroke(modules.tracks)}
          strokeWidth="2.2"
        />
        <rect
          x="67"
          y="20"
          width="13"
          height="74"
          rx="3"
          fill={statusFill(modules.tracks)}
          stroke={statusStroke(modules.tracks)}
          strokeWidth="2.2"
        />
        {/* Track tread notches */}
        {[28, 40, 52, 64, 76, 86].map((y) => (
          <g key={y} stroke={statusStroke(modules.tracks)} strokeWidth="1" opacity="0.65">
            <line x1="7" y1={y} x2="18" y2={y} />
            <line x1="68" y1={y} x2="79" y2={y} />
          </g>
        ))}
      </g>

      {/* Main Armored Hull Outline */}
      <rect
        x="21"
        y="24"
        width="44"
        height="66"
        rx="4"
        fill="rgba(30, 41, 59, 0.9)"
        stroke="#64748b"
        strokeWidth="1.6"
      />

      {/* Rear Engine Block */}
      <g className={engCls}>
        <rect
          x="26"
          y="69"
          width="34"
          height="17"
          rx="2"
          fill={statusFill(modules.engine)}
          stroke={statusStroke(modules.engine)}
          strokeWidth="2"
        />
        <line x1="32" y1="74" x2="54" y2="74" stroke={statusStroke(modules.engine)} strokeWidth="1.2" />
        <line x1="32" y1="79" x2="54" y2="79" stroke={statusStroke(modules.engine)} strokeWidth="1.2" />
      </g>

      {/* Turret or Fixed Casemate */}
      <g className={turCls}>
        {hasTurret ? (
          <circle
            cx="43"
            cy="49"
            r="15"
            fill={statusFill(modules.turret)}
            stroke={statusStroke(modules.turret)}
            strokeWidth="2.2"
          />
        ) : (
          <polygon
            points="27,62 59,62 54,36 32,36"
            fill={statusFill(modules.turret)}
            stroke={statusStroke(modules.turret)}
            strokeWidth="2.2"
          />
        )}
      </g>

      {/* Main Gun Barrel */}
      <g className={gunCls}>
        <rect
          x="39.5"
          y="4"
          width="7"
          height="36"
          rx="2"
          fill={statusFill(modules.gun)}
          stroke={statusStroke(modules.gun)}
          strokeWidth="2"
        />
        <rect
          x="37.5"
          y="3"
          width="11"
          height="5"
          rx="1"
          fill={statusStroke(modules.gun)}
        />
      </g>
    </svg>
  );
}
