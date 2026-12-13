import React, { useRef, useState } from 'react';
import { IconRocket, IconScope, IconShell, IconWrench } from './TacticalIcons';

interface MobileControlsProps {
  sniperMode: boolean;
  hasRockets: boolean;
  rocketCooldown: number;
  repairCooldown: number;
  anyModuleDamaged: boolean;
  reloadRemaining: number;
  onDrive: (throttle: number, turn: number) => void;
  onFireChange: (firing: boolean) => void;
  onToggleSniper: () => void;
  onRockets: () => void;
  onRepair: () => void;
}

/**
 * WoTB Blitz multi-touch controls using native Pointer Events + setPointerCapture:
 * - Zero React passive touch listener bugs, zero touch+click double-firing!
 * - Bottom-left virtual driving joystick (throttle + hull turn)
 * - Bottom-right ergonomic Fire (hold for Light autocannon!), Sniper 2.5x, Rockets & Repair
 * - Canvas touch-drag handles 360° turret aiming simultaneously!
 */
export function MobileControls({
  sniperMode,
  hasRockets,
  rocketCooldown,
  repairCooldown,
  anyModuleDamaged,
  reloadRemaining,
  onDrive,
  onFireChange,
  onToggleSniper,
  onRockets,
  onRepair,
}: MobileControlsProps): React.ReactElement {
  const padRef = useRef<HTMLDivElement | null>(null);
  const activePointerId = useRef<number | null>(null);
  const firePointerId = useRef<number | null>(null);
  const [knob, setKnob] = useState({ x: 0, y: 0 });
  const [firingVisual, setFiringVisual] = useState(false);
  const MAX_R = 42;

  const updateStick = (clientX: number, clientY: number): void => {
    const el = padRef.current;
    if (!el) return;
    const rect = el.getBoundingClientRect();
    const cx = rect.left + rect.width / 2;
    const cy = rect.top + rect.height / 2;
    let dx = clientX - cx;
    let dy = clientY - cy;
    const dist = Math.hypot(dx, dy);
    if (dist > MAX_R) {
      dx = (dx / dist) * MAX_R;
      dy = (dy / dist) * MAX_R;
    }
    setKnob({ x: dx, y: dy });
    const throttle = Math.abs(dy) < 7 ? 0 : -dy / MAX_R;
    const turn = Math.abs(dx) < 7 ? 0 : -dx / MAX_R;
    onDrive(throttle, turn);
  };

  const resetStick = (): void => {
    activePointerId.current = null;
    setKnob({ x: 0, y: 0 });
    onDrive(0, 0);
  };

  return (
    <>
      {/* Left Thumb Virtual Driving Joystick */}
      <div
        ref={padRef}
        onPointerDown={(e) => {
          e.stopPropagation();
          if (activePointerId.current !== null) return;
          activePointerId.current = e.pointerId;
          try {
            e.currentTarget.setPointerCapture(e.pointerId);
          } catch {
            // ignore on browsers without pointer capture
          }
          updateStick(e.clientX, e.clientY);
        }}
        onPointerMove={(e) => {
          if (e.pointerId !== activePointerId.current) return;
          e.stopPropagation();
          updateStick(e.clientX, e.clientY);
        }}
        onPointerUp={(e) => {
          if (e.pointerId !== activePointerId.current) return;
          e.stopPropagation();
          resetStick();
        }}
        onPointerCancel={(e) => {
          if (e.pointerId !== activePointerId.current) return;
          e.stopPropagation();
          resetStick();
        }}
        style={st.joystickBase}
      >
        <div style={st.joystickGuide}>▲</div>
        <div style={{ ...st.joystickGuide, bottom: 6, top: 'auto' }}>▼</div>
        <div
          style={{
            ...st.joystickKnob,
            transform: `translate(${knob.x}px, ${knob.y}px)`,
          }}
        />
      </div>

      {/* Right Thumb Tactical Combat Cluster */}
      <div
        style={st.actionCluster}
        onPointerDown={(e) => e.stopPropagation()}
        onPointerMove={(e) => e.stopPropagation()}
        onPointerUp={(e) => e.stopPropagation()}
      >
        <div style={{ display: 'flex', gap: 8, alignItems: 'center' }}>
          {/* Repair Kit */}
          <button
            type="button"
            onPointerDown={(e) => {
              e.stopPropagation();
              onRepair();
            }}
            style={{
              ...st.roundBtn,
              borderColor:
                repairCooldown > 0 ? '#475569' : anyModuleDamaged ? '#facc15' : '#22c55e',
              background:
                anyModuleDamaged && repairCooldown <= 0
                  ? 'rgba(202, 138, 4, 0.52)'
                  : 'rgba(15, 23, 42, 0.82)',
            }}
          >
            <IconWrench size={18} color="#f8fafc" />
            <span style={st.btnSub}>
              {repairCooldown > 0 ? `${Math.ceil(repairCooldown)}s` : 'REP'}
            </span>
          </button>

          {/* Medium Rocket Barrage */}
          {hasRockets && (
            <button
              type="button"
              onPointerDown={(e) => {
                e.stopPropagation();
                onRockets();
              }}
              style={{
                ...st.roundBtn,
                borderColor: rocketCooldown > 0 ? '#475569' : '#fb923c',
                background:
                  rocketCooldown <= 0 ? 'rgba(194, 65, 12, 0.48)' : 'rgba(15, 23, 42, 0.82)',
              }}
            >
              <IconRocket size={18} color="#fdba74" />
              <span style={st.btnSub}>
                {rocketCooldown > 0 ? `${Math.ceil(rocketCooldown)}s` : 'COH'}
              </span>
            </button>
          )}

          {/* Sniper Optic 2.5x */}
          <button
            type="button"
            onPointerDown={(e) => {
              e.stopPropagation();
              onToggleSniper();
            }}
            style={{
              ...st.roundBtn,
              borderColor: sniperMode ? '#38bdf8' : '#64748b',
              background: sniperMode ? 'rgba(14, 165, 233, 0.5)' : 'rgba(15, 23, 42, 0.82)',
            }}
          >
            <IconScope size={18} color={sniperMode ? '#bae6fd' : '#e2e8f0'} />
            <span style={st.btnSub}>{sniperMode ? '2.5x' : 'ZOOM'}</span>
          </button>
        </div>

        {/* Big Main Cannon Fire Button (Supports BOTH quick taps & hold-to-fire!) */}
        <button
          type="button"
          onPointerDown={(e) => {
            e.stopPropagation();
            firePointerId.current = e.pointerId;
            try {
              e.currentTarget.setPointerCapture(e.pointerId);
            } catch {
              // ignore
            }
            setFiringVisual(true);
            onFireChange(true);
          }}
          onPointerUp={(e) => {
            if (e.pointerId !== firePointerId.current) return;
            e.stopPropagation();
            firePointerId.current = null;
            setFiringVisual(false);
            onFireChange(false);
          }}
          onPointerCancel={(e) => {
            if (e.pointerId !== firePointerId.current) return;
            e.stopPropagation();
            firePointerId.current = null;
            setFiringVisual(false);
            onFireChange(false);
          }}
          style={{
            ...st.fireBtn,
            transform: firingVisual ? 'scale(0.93)' : 'scale(1)',
            borderColor: reloadRemaining <= 0 ? '#ef4444' : '#f59e0b',
            background:
              reloadRemaining <= 0
                ? 'radial-gradient(circle, rgba(220,38,38,0.92), rgba(153,27,27,0.92))'
                : 'rgba(30, 41, 59, 0.82)',
          }}
        >
          <IconShell size={26} color="#ffffff" />
          <span style={{ fontSize: 11, fontWeight: 900, marginTop: 1 }}>
            {reloadRemaining <= 0 ? 'FUEGO' : `${reloadRemaining.toFixed(1)}s`}
          </span>
        </button>
      </div>
    </>
  );
}

const st: Record<string, React.CSSProperties> = {
  joystickBase: {
    position: 'fixed',
    bottom: 'max(14px, env(safe-area-inset-bottom))',
    left: 'max(14px, env(safe-area-inset-left))',
    zIndex: 55,
    width: 118,
    height: 118,
    borderRadius: '50%',
    background: 'rgba(15, 23, 42, 0.56)',
    border: '2px solid rgba(148, 163, 184, 0.65)',
    display: 'flex',
    alignItems: 'center',
    justifyContent: 'center',
    touchAction: 'none',
    userSelect: 'none',
    pointerEvents: 'auto',
  },
  joystickGuide: {
    position: 'absolute',
    top: 5,
    fontSize: 10,
    color: 'rgba(226, 232, 240, 0.45)',
    pointerEvents: 'none',
  },
  joystickKnob: {
    width: 48,
    height: 48,
    borderRadius: '50%',
    background: 'radial-gradient(circle, rgba(248,250,252,0.88), rgba(148,163,184,0.78))',
    border: '2px solid #0f172a',
    boxShadow: '0 4px 12px rgba(0,0,0,0.45)',
    pointerEvents: 'none',
  },
  actionCluster: {
    position: 'fixed',
    bottom: 'max(14px, env(safe-area-inset-bottom))',
    right: 'max(14px, env(safe-area-inset-right))',
    zIndex: 55,
    display: 'flex',
    flexDirection: 'column',
    alignItems: 'flex-end',
    gap: 8,
    touchAction: 'none',
    userSelect: 'none',
    pointerEvents: 'auto',
  },
  roundBtn: {
    width: 50,
    height: 50,
    borderRadius: '50%',
    border: '2px solid',
    color: '#f8fafc',
    display: 'flex',
    flexDirection: 'column',
    alignItems: 'center',
    justifyContent: 'center',
    padding: 0,
    cursor: 'pointer',
    touchAction: 'none',
  },
  btnSub: {
    fontSize: 9,
    fontWeight: 800,
    marginTop: -2,
  },
  fireBtn: {
    width: 78,
    height: 78,
    borderRadius: '50%',
    border: '3px solid',
    color: '#ffffff',
    display: 'flex',
    flexDirection: 'column',
    alignItems: 'center',
    justifyContent: 'center',
    boxShadow: '0 6px 20px rgba(0,0,0,0.55)',
    cursor: 'pointer',
    touchAction: 'none',
    transition: 'transform 60ms ease-out',
  },
};
