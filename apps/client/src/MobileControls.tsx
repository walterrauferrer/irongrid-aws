import React, { useRef, useState } from 'react';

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
 * WoTB Blitz multi-touch controls overlay:
 * - Bottom-left virtual joystick (throttle + hull steering)
 * - Bottom-right ergonomic Fire, Sniper 2.5x, Rockets & Repair buttons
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
  const activeTouchId = useRef<number | null>(null);
  const [knob, setKnob] = useState({ x: 0, y: 0 });
  const MAX_R = 44;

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
    // Up = +throttle, Left = +turn (matches WASD conventions)
    const throttle = Math.abs(dy) < 7 ? 0 : -dy / MAX_R;
    const turn = Math.abs(dx) < 7 ? 0 : -dx / MAX_R;
    onDrive(throttle, turn);
  };

  const resetStick = (): void => {
    activeTouchId.current = null;
    setKnob({ x: 0, y: 0 });
    onDrive(0, 0);
  };

  return (
    <>
      {/* Left Thumb Virtual Driving Joystick */}
      <div
        ref={padRef}
        onTouchStart={(e) => {
          e.stopPropagation();
          if (activeTouchId.current === null && e.changedTouches.length > 0) {
            const t = e.changedTouches[0];
            activeTouchId.current = t.identifier;
            updateStick(t.clientX, t.clientY);
          }
        }}
        onTouchMove={(e) => {
          e.stopPropagation();
          if (activeTouchId.current === null) return;
          for (let i = 0; i < e.changedTouches.length; i++) {
            const t = e.changedTouches[i];
            if (t.identifier === activeTouchId.current) {
              updateStick(t.clientX, t.clientY);
              break;
            }
          }
        }}
        onTouchEnd={(e) => {
          e.stopPropagation();
          for (let i = 0; i < e.changedTouches.length; i++) {
            if (e.changedTouches[i].identifier === activeTouchId.current) {
              resetStick();
              break;
            }
          }
        }}
        onTouchCancel={(e) => {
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
        onTouchStart={(e) => e.stopPropagation()}
        onTouchMove={(e) => e.stopPropagation()}
        onTouchEnd={(e) => e.stopPropagation()}
      >
        <div style={{ display: 'flex', gap: 10, alignItems: 'center' }}>
          {/* Repair Kit */}
          <button
            type="button"
            onTouchStart={(e) => {
              e.preventDefault();
              onRepair();
            }}
            onClick={onRepair}
            className={anyModuleDamaged && repairCooldown <= 0 ? 'irongrid-pulse' : undefined}
            style={{
              ...st.roundBtn,
              borderColor:
                repairCooldown > 0 ? '#475569' : anyModuleDamaged ? '#facc15' : '#22c55e',
              background:
                anyModuleDamaged && repairCooldown <= 0
                  ? 'rgba(202, 138, 4, 0.45)'
                  : 'rgba(15, 23, 42, 0.78)',
            }}
          >
            <span style={{ fontSize: 18 }}>🔧</span>
            <span style={st.btnSub}>
              {repairCooldown > 0 ? `${Math.ceil(repairCooldown)}s` : 'REP'}
            </span>
          </button>

          {/* Medium Rocket Barrage */}
          {hasRockets && (
            <button
              type="button"
              onTouchStart={(e) => {
                e.preventDefault();
                onRockets();
              }}
              onClick={onRockets}
              style={{
                ...st.roundBtn,
                borderColor: rocketCooldown > 0 ? '#475569' : '#fb923c',
                background:
                  rocketCooldown <= 0 ? 'rgba(194, 65, 12, 0.42)' : 'rgba(15, 23, 42, 0.78)',
              }}
            >
              <span style={{ fontSize: 18 }}>🚀</span>
              <span style={st.btnSub}>
                {rocketCooldown > 0 ? `${Math.ceil(rocketCooldown)}s` : 'COH'}
              </span>
            </button>
          )}

          {/* Sniper Optic 2.5x */}
          <button
            type="button"
            onTouchStart={(e) => {
              e.preventDefault();
              onToggleSniper();
            }}
            onClick={onToggleSniper}
            style={{
              ...st.roundBtn,
              borderColor: sniperMode ? '#38bdf8' : '#64748b',
              background: sniperMode ? 'rgba(14, 165, 233, 0.45)' : 'rgba(15, 23, 42, 0.78)',
            }}
          >
            <span style={{ fontSize: 18 }}>🔭</span>
            <span style={st.btnSub}>{sniperMode ? '2.5x' : 'ZOOM'}</span>
          </button>
        </div>

        {/* Big Main Cannon Fire Button */}
        <button
          type="button"
          onTouchStart={(e) => {
            e.preventDefault();
            onFireChange(true);
          }}
          onTouchEnd={(e) => {
            e.preventDefault();
            onFireChange(false);
          }}
          onTouchCancel={() => onFireChange(false)}
          onMouseDown={() => onFireChange(true)}
          onMouseUp={() => onFireChange(false)}
          style={{
            ...st.fireBtn,
            borderColor: reloadRemaining <= 0 ? '#ef4444' : '#f59e0b',
            background:
              reloadRemaining <= 0
                ? 'radial-gradient(circle, rgba(220,38,38,0.88), rgba(153,27,27,0.88))'
                : 'rgba(30, 41, 59, 0.78)',
          }}
        >
          <span style={{ fontSize: 26 }}>🔥</span>
          <span style={{ fontSize: 11, fontWeight: 900 }}>
            {reloadRemaining <= 0 ? 'FUEGO' : `${reloadRemaining.toFixed(1)}s`}
          </span>
        </button>
      </div>
    </>
  );
}

const st: Record<string, React.CSSProperties> = {
  joystickBase: {
    position: 'absolute',
    bottom: 20,
    left: 20,
    zIndex: 35,
    width: 126,
    height: 126,
    borderRadius: '50%',
    background: 'rgba(15, 23, 42, 0.52)',
    border: '2px solid rgba(148, 163, 184, 0.55)',
    display: 'flex',
    alignItems: 'center',
    justifyContent: 'center',
    touchAction: 'none',
    userSelect: 'none',
  },
  joystickGuide: {
    position: 'absolute',
    top: 6,
    fontSize: 10,
    color: 'rgba(226, 232, 240, 0.45)',
    pointerEvents: 'none',
  },
  joystickKnob: {
    width: 50,
    height: 50,
    borderRadius: '50%',
    background: 'radial-gradient(circle, rgba(248,250,252,0.85), rgba(148,163,184,0.75))',
    border: '2px solid #0f172a',
    boxShadow: '0 4px 12px rgba(0,0,0,0.45)',
    pointerEvents: 'none',
  },
  actionCluster: {
    position: 'absolute',
    bottom: 18,
    right: 18,
    zIndex: 35,
    display: 'flex',
    flexDirection: 'column',
    alignItems: 'flex-end',
    gap: 10,
    touchAction: 'none',
    userSelect: 'none',
  },
  roundBtn: {
    width: 54,
    height: 54,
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
    width: 82,
    height: 82,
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
  },
};
