import React, { useEffect, useRef, useState } from 'react';
import {
  ARENA_HALF,
  ARENA_SIZE,
  OBSTACLES,
  createHealthyModules,
  type HitEvent,
  type MatchSummary,
  type ModuleName,
  type ModuleStatus,
  type RoomMode,
  type RoomSummary,
  type ServerMessage,
  type TankModules,
  type TankState,
  type Team,
} from '@irongrid/shared';
import {
  confirmSignUpCode,
  loadRuntimeConfig,
  restoreSession,
  signInEmail,
  signOut,
  signUpEmail,
  type AuthSession,
  type RuntimeConfig,
} from './auth';
import { GameWsClient } from './game/wsClient';
import { SoundEngine } from './game/soundEngine';
import { TankScene, type ReticleTelemetry } from './game/TankScene';

interface LeaderboardRow {
  callsign: string;
  wins: number;
  kills: number;
  deaths: number;
  matches: number;
}

interface CombatFeedItem {
  id: number;
  text: string;
  color: string;
}

const MODULE_LABELS: Record<ModuleName, string> = {
  tracks: 'Orugas',
  engine: 'Motor',
  gun: 'Cañón',
  turret: 'Torreta',
};

function moduleColor(status: ModuleStatus): string {
  if (status === 'broken') return '#ef4444';
  if (status === 'damaged') return '#f59e0b';
  return '#22c55e';
}

export function App(): React.ReactElement {
  const [config, setConfig] = useState<RuntimeConfig | null>(null);
  const [session, setSession] = useState<AuthSession | null>(null);
  const [authTab, setAuthTab] = useState<'login' | 'signup' | 'confirm'>('login');
  const [email, setEmail] = useState('');
  const [password, setPassword] = useState('');
  const [callsign, setCallsign] = useState('');
  const [confirmCode, setConfirmCode] = useState('');
  const [authMsg, setAuthMsg] = useState('');
  const [authError, setAuthError] = useState('');
  const [busy, setBusy] = useState(false);

  // Lobby & Match state
  const [wsConnected, setWsConnected] = useState(false);
  const [playerId, setPlayerId] = useState('');
  const [rooms, setRooms] = useState<RoomSummary[]>([]);
  const [newRoomName, setNewRoomName] = useState('Escaramuza 2v2');
  const [newRoomMode, setNewRoomMode] = useState<RoomMode>('2v2');
  const [fillBots, setFillBots] = useState(true);
  const [activeRoom, setActiveRoom] = useState<{
    roomId: string;
    roomName: string;
    mode: RoomMode;
    team: Team;
  } | null>(null);
  const [pingMs, setPingMs] = useState(0);
  const [muted, setMuted] = useState(false);
  const [reticle, setReticle] = useState<ReticleTelemetry>({
    gunScreenX: 50,
    gunScreenY: 50,
    gunVisible: true,
    sniperMode: false,
    pointerLocked: false,
    cameraYaw: Math.PI,
  });
  const [hud, setHud] = useState({
    status: 'waiting' as 'waiting' | 'playing' | 'finished',
    timeRemaining: 240,
    killsToWin: 10,
    blueScore: 0,
    orangeScore: 0,
    hp: 150,
    maxHp: 150,
    reload: 0,
    reloadTotal: 2,
    repairCooldown: 0,
    modules: createHealthyModules() as TankModules,
    alive: true,
    respawn: 0,
    bounces: 0,
    damageDealt: 0,
    tanks: [] as TankState[],
  });
  const [combatFeed, setCombatFeed] = useState<CombatFeedItem[]>([]);
  const [matchSummary, setMatchSummary] = useState<MatchSummary | null>(null);
  const [leaderboard, setLeaderboard] = useState<LeaderboardRow[]>([]);
  const [wsError, setWsError] = useState('');

  const wsRef = useRef<GameWsClient | null>(null);
  const sceneRef = useRef<TankScene | null>(null);
  const soundRef = useRef<SoundEngine | null>(null);
  const canvasHostRef = useRef<HTMLDivElement | null>(null);
  const playerIdRef = useRef('');
  const feedSeqRef = useRef(0);

  if (!soundRef.current) {
    soundRef.current = new SoundEngine();
  }

  useEffect(() => {
    playerIdRef.current = playerId;
  }, [playerId]);

  useEffect(() => {
    void (async () => {
      const cfg = await loadRuntimeConfig();
      setConfig(cfg);
      const restored = await restoreSession(cfg);
      if (restored) setSession(restored);
    })();
  }, []);

  useEffect(() => {
    const onKey = (e: KeyboardEvent): void => {
      if (e.code === 'KeyM' && activeRoom) {
        const next = !soundRef.current!.isMuted();
        soundRef.current!.setMuted(next);
        setMuted(next);
      }
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [activeRoom]);

  const pushCombatFeed = (text: string, color: string): void => {
    const id = ++feedSeqRef.current;
    setCombatFeed((prev) => [...prev.slice(-3), { id, text, color }]);
    window.setTimeout(() => {
      setCombatFeed((prev) => prev.filter((item) => item.id !== id));
    }, 3200);
  };

  const fetchLeaderboard = async (): Promise<void> => {
    try {
      const res = await fetch('/api/leaderboard');
      if (res.ok) {
        const data = (await res.json()) as { items?: LeaderboardRow[] };
        if (Array.isArray(data.items)) setLeaderboard(data.items);
      }
    } catch {
      // Optional in local dev
    }
  };

  useEffect(() => {
    if (!session) return;
    void fetchLeaderboard();

    const client = new GameWsClient(
      (msg: ServerMessage) => {
        switch (msg.type) {
          case 'welcome':
            setPlayerId(msg.playerId);
            setRooms(msg.rooms);
            break;
          case 'rooms_list':
            setRooms(msg.rooms);
            break;
          case 'room_joined':
            setWsError('');
            setMatchSummary(null);
            setCombatFeed([]);
            setActiveRoom({
              roomId: msg.roomId,
              roomName: msg.roomName,
              mode: msg.mode,
              team: msg.team,
            });
            break;
          case 'state': {
            sceneRef.current?.applyServerState(msg.tanks, msg.projectiles, msg.events);
            const myId = playerIdRef.current;
            const me = msg.tanks.find((t: TankState) => t.id === myId);
            setHud({
              status: msg.status,
              timeRemaining: msg.timeRemaining,
              killsToWin: msg.killsToWin,
              blueScore: msg.blueScore,
              orangeScore: msg.orangeScore,
              hp: me?.hp ?? 0,
              maxHp: me?.maxHp ?? 150,
              reload: me?.reloadRemaining ?? 0,
              reloadTotal: me?.reloadTotal ?? 2,
              repairCooldown: me?.repairKitCooldown ?? 0,
              modules: me?.modules ?? createHealthyModules(),
              alive: me?.alive ?? false,
              respawn: me?.respawnRemaining ?? 0,
              bounces: me?.bounces ?? 0,
              damageDealt: me?.damageDealt ?? 0,
              tanks: msg.tanks,
            });

            // Show rich combat notifications for shots involving player
            for (const ev of msg.events as HitEvent[]) {
              if (ev.kind !== 'tank') continue;
              const modText = ev.damagedModule ? ` · ${MODULE_LABELS[ev.damagedModule]} dañado` : '';
              if (ev.attackerId === myId) {
                if (ev.outcome === 'ricochet') {
                  pushCombatFeed('⚡ ¡REBOTADO! (Ángulo muy oblicuo)', '#7dd3fc');
                } else if (ev.outcome === 'non_pen') {
                  pushCombatFeed('🛡️ ¡SIN PENETRACIÓN! (Blindaje grueso)', '#cbd5e1');
                } else if (ev.outcome === 'absorbed') {
                  pushCombatFeed('⚙️ ¡ABSORBIDO POR ORUGAS! (Orugas rotas)', '#facc15');
                } else if (ev.destroyed) {
                  pushCombatFeed(`🔥 ¡TANQUE DESTRUIDO! (-${ev.damage} HP)`, '#ef4444');
                } else if (ev.outcome === 'critical') {
                  pushCombatFeed(`💥 ¡CRÍTICO RETAGUARDIA! -${ev.damage} HP${modText}`, '#fb923c');
                } else {
                  pushCombatFeed(`🎯 Penetración -${ev.damage} HP${modText}`, '#4ade80');
                }
              } else if (ev.targetId === myId) {
                if (ev.outcome === 'ricochet') {
                  pushCombatFeed('🛡️ ¡REBOTASTE UN DISPARO ENEMIGO!', '#38bdf8');
                } else if (ev.outcome === 'non_pen') {
                  pushCombatFeed('🛡️ ¡TU BLINDAJE DETUVO EL IMPACTO!', '#38bdf8');
                } else if (ev.outcome === 'absorbed') {
                  pushCombatFeed('⚙️ ¡ORUGAS ABSORBIERON EL TIRO! (Tecla R para reparar)', '#f59e0b');
                } else if (ev.damagedModule) {
                  pushCombatFeed(
                    `⚠️ ¡${MODULE_LABELS[ev.damagedModule].toUpperCase()} DAÑADO! (Tecla R para reparar)`,
                    '#f87171'
                  );
                }
              }
            }
            break;
          }
          case 'match_ended':
            setMatchSummary(msg.summary);
            void fetchLeaderboard();
            break;
          case 'pong':
            setPingMs(Math.round(performance.now() - msg.clientTime));
            break;
          case 'error':
            setWsError(msg.message);
            break;
        }
      },
      (connected) => setWsConnected(connected)
    );

    wsRef.current = client;
    client.connect(session);

    return () => {
      client.disconnect();
      wsRef.current = null;
    };
  }, [session]);

  useEffect(() => {
    if (!activeRoom || !canvasHostRef.current || !playerId) return;
    const scene = new TankScene(
      canvasHostRef.current,
      playerId,
      soundRef.current!,
      (input) => wsRef.current?.send({ type: 'input', input }),
      (tel) => setReticle(tel)
    );
    sceneRef.current = scene;
    return () => {
      scene.dispose();
      sceneRef.current = null;
    };
  }, [activeRoom, playerId]);

  const handleAuthSubmit = async (e: React.FormEvent): Promise<void> => {
    e.preventDefault();
    if (!config) return;
    setAuthError('');
    setAuthMsg('');
    setBusy(true);
    try {
      if (authTab === 'signup') {
        const res = await signUpEmail(config, email, password, callsign);
        if (res.needsConfirmation) {
          setAuthMsg('Te enviamos un código de 6 dígitos a tu correo. Ingresalo abajo.');
          setAuthTab('confirm');
        } else if (res.session) {
          setSession(res.session);
        }
      } else if (authTab === 'confirm') {
        await confirmSignUpCode(config, email, confirmCode);
        const logged = await signInEmail(config, email, password, callsign);
        setSession(logged);
      } else {
        const logged = await signInEmail(config, email, password, callsign);
        setSession(logged);
      }
    } catch (err) {
      setAuthError((err as Error).message || 'Error de autenticación');
    } finally {
      setBusy(false);
    }
  };

  const handleLogout = (): void => {
    if (config) signOut(config);
    setActiveRoom(null);
    setSession(null);
  };

  const handleQuickDevLogin = (): void => {
    if (!config) return;
    const randomTag = Math.floor(10 + Math.random() * 89);
    const devSession: AuthSession = {
      email: `piloto${randomTag}@local.dev`,
      callsign: `Comandante-${randomTag}`,
      idToken: '',
      mode: 'dev',
    };
    sessionStorage.setItem('irongrid_dev_session', JSON.stringify(devSession));
    setSession(devSession);
  };

  if (!config) {
    return <div style={styles.center}>Inicializando IronGrid...</div>;
  }

  const isCognito = Boolean(config.userPoolId && config.userPoolClientId);

  // 1. Auth screen
  if (!session) {
    return (
      <div style={styles.page}>
        <div style={styles.authCard}>
          <div style={styles.brandBadge}>AWS HACKATHON · RETO 4</div>
          <h1 style={{ margin: '8px 0 4px', fontSize: 32, letterSpacing: 1 }}>IRONGRID 3D</h1>
          <p style={{ margin: '0 0 20px', color: '#94a3b8', fontSize: 14 }}>
            Combate táctico de tanques multijugador online ·{' '}
            <strong style={{ color: isCognito ? '#38bdf8' : '#34d399' }}>
              {isCognito ? 'Amazon Cognito' : 'Modo Local Dev'}
            </strong>
          </p>

          <div style={{ display: 'flex', gap: 8, marginBottom: 16 }}>
            <button
              type="button"
              onClick={() => setAuthTab('login')}
              style={authTab === 'login' ? styles.tabActive : styles.tab}
            >
              Iniciar sesión
            </button>
            <button
              type="button"
              onClick={() => setAuthTab('signup')}
              style={authTab === 'signup' ? styles.tabActive : styles.tab}
            >
              Registrarse
            </button>
          </div>

          <form onSubmit={handleAuthSubmit} style={{ display: 'flex', flexDirection: 'column', gap: 10 }}>
            <input
              type="email"
              required
              placeholder="tu@correo.com"
              value={email}
              onChange={(e) => setEmail(e.target.value)}
              style={styles.input}
            />

            {authTab === 'signup' && (
              <input
                type="text"
                placeholder="Apodo / Callsign (ej. Tiger01)"
                value={callsign}
                onChange={(e) => setCallsign(e.target.value)}
                style={styles.input}
              />
            )}

            {authTab !== 'confirm' && (
              <input
                type="password"
                required={isCognito}
                placeholder={
                  isCognito
                    ? 'Contraseña (min 8, Mayús, mín, núm, símbolo)'
                    : 'Contraseña (opcional en dev)'
                }
                value={password}
                onChange={(e) => setPassword(e.target.value)}
                style={styles.input}
              />
            )}

            {authTab === 'confirm' && (
              <input
                type="text"
                required
                placeholder="Código de verificación de 6 dígitos"
                value={confirmCode}
                onChange={(e) => setConfirmCode(e.target.value)}
                style={styles.input}
              />
            )}

            {authMsg && <div style={{ color: '#34d399', fontSize: 13 }}>{authMsg}</div>}
            {authError && <div style={{ color: '#f87171', fontSize: 13 }}>{authError}</div>}

            <button type="submit" disabled={busy} style={styles.primaryBtn}>
              {busy
                ? 'Procesando...'
                : authTab === 'signup'
                  ? 'Crear cuenta'
                  : authTab === 'confirm'
                    ? 'Confirmar y entrar'
                    : 'Entrar al Hangar'}
            </button>
          </form>

          {!isCognito && (
            <button
              type="button"
              onClick={handleQuickDevLogin}
              style={{ ...styles.secondaryBtn, width: '100%', marginTop: 12 }}
            >
              ⚡ Entrada instantánea Local Dev (1 clic)
            </button>
          )}
        </div>
      </div>
    );
  }

  // 2. Active 3D Match View
  if (activeRoom) {
    const reloadProgress =
      hud.reload <= 0 ? 1 : Math.max(0, 1 - hud.reload / Math.max(0.1, hud.reloadTotal));
    const anyModuleDamaged =
      hud.modules.tracks !== 'ok' ||
      hud.modules.engine !== 'ok' ||
      hud.modules.gun !== 'ok' ||
      hud.modules.turret !== 'ok';

    return (
      <div style={{ position: 'relative', width: '100vw', height: '100vh', overflow: 'hidden', userSelect: 'none' }}>
        <div ref={canvasHostRef} style={{ width: '100%', height: '100%', cursor: 'crosshair' }} />

        {/* Sniper scope vignette */}
        {reticle.sniperMode && (
          <div style={styles.sniperOverlay}>
            <div style={styles.sniperRing} />
          </div>
        )}

        {/* Center Camera Crosshair (where you want to aim) */}
        <div style={styles.cameraCrosshair}>
          <div style={styles.crosshairDot} />
        </div>

        {/* Dynamic Actual Gun Barrel Reticle (moves smoothly as turret catches up!) */}
        {reticle.gunVisible && (
          <div
            style={{
              ...styles.gunReticle,
              left: `${reticle.gunScreenX}%`,
              top: `${reticle.gunScreenY}%`,
              borderColor: hud.reload <= 0 ? '#4ade80' : '#f59e0b',
            }}
          />
        )}

        {/* Pointer lock helper banner */}
        {!reticle.pointerLocked && !matchSummary && (
          <div style={styles.lockHint}>
            🖱️ Hacé <strong>click en el juego</strong> para mover cámara y cañón con el mouse ·{' '}
            <strong>Shift / Rueda</strong>: Zoom Francotirador · <strong>ESC</strong>: liberar cursor
          </div>
        )}

        {/* Top HUD */}
        <div style={styles.hudTop}>
          <div style={{ display: 'flex', alignItems: 'center', gap: 12 }}>
            <span style={styles.modeTag}>{activeRoom.mode.toUpperCase()}</span>
            <span style={{ color: '#38bdf8', fontWeight: 800, fontSize: 16 }}>
              AZUL {hud.blueScore}
            </span>
            <span style={{ color: '#64748b', fontSize: 12 }}>/{hud.killsToWin}</span>
            <span style={{ color: '#94a3b8' }}>vs</span>
            <span style={{ color: '#fb923c', fontWeight: 800, fontSize: 16 }}>
              NARANJA {hud.orangeScore}
            </span>
            <span style={styles.badge}>
              {hud.status === 'waiting'
                ? 'Esperando rival...'
                : `${Math.floor(hud.timeRemaining / 60)}:${String(hud.timeRemaining % 60).padStart(2, '0')}`}
            </span>
          </div>
          <div style={{ display: 'flex', alignItems: 'center', gap: 10, fontSize: 13 }}>
            <span style={{ color: '#cbd5e1' }}>Daño: {hud.damageDealt}</span>
            <span style={{ color: '#7dd3fc' }}>Rebotes: {hud.bounces}</span>
            <span style={{ color: '#94a3b8' }}>Ping: {pingMs} ms</span>
            <button
              type="button"
              onClick={() => {
                const next = !soundRef.current!.isMuted();
                soundRef.current!.setMuted(next);
                setMuted(next);
              }}
              style={styles.smallBtn}
            >
              {muted ? '🔇' : '🔊'}
            </button>
            <button
              type="button"
              onClick={() => {
                wsRef.current?.send({ type: 'leave_room' });
                setActiveRoom(null);
              }}
              style={styles.dangerBtn}
            >
              Salir
            </button>
          </div>
        </div>

        {/* Combat Event Feed */}
        <div style={styles.combatFeed}>
          {combatFeed.map((item) => (
            <div key={item.id} style={{ ...styles.feedPill, color: item.color }}>
              {item.text}
            </div>
          ))}
        </div>

        {/* Bottom-Left: HP, Reload & 4 Modules Panel */}
        <div style={styles.hudBottomLeft}>
          <div style={{ display: 'flex', justifyContent: 'space-between', fontSize: 12, marginBottom: 4 }}>
            <strong>
              HP {hud.hp}/{hud.maxHp}
            </strong>
            <span style={{ color: hud.reload <= 0 ? '#4ade80' : '#f59e0b', fontWeight: 700 }}>
              {hud.reload <= 0 ? 'CAÑÓN LISTO' : `RECARGANDO ${hud.reload.toFixed(1)}s`}
            </span>
          </div>

          <div style={styles.barTrack}>
            <div
              style={{
                width: `${Math.max(0, (hud.hp / hud.maxHp) * 100)}%`,
                height: '100%',
                background: hud.hp > 85 ? '#22c55e' : hud.hp > 45 ? '#f59e0b' : '#ef4444',
                borderRadius: 4,
                transition: 'width 120ms linear',
              }}
            />
          </div>

          <div style={{ ...styles.barTrack, height: 6, marginTop: 6 }}>
            <div
              style={{
                width: `${reloadProgress * 100}%`,
                height: '100%',
                background: hud.reload <= 0 ? '#38bdf8' : '#f59e0b',
                borderRadius: 4,
              }}
            />
          </div>

          {/* Module status badges */}
          <div style={{ display: 'grid', gridTemplateColumns: 'repeat(4, 1fr)', gap: 6, marginTop: 10 }}>
            {(['tracks', 'engine', 'gun', 'turret'] as const).map((mod) => {
              const status = hud.modules[mod];
              const timer = hud.modules[`${mod}Timer`];
              return (
                <div
                  key={mod}
                  style={{
                    ...styles.modulePill,
                    borderColor: moduleColor(status),
                    color: moduleColor(status),
                  }}
                >
                  <div style={{ fontSize: 10, fontWeight: 700 }}>{MODULE_LABELS[mod].toUpperCase()}</div>
                  <div style={{ fontSize: 10, opacity: 0.9 }}>
                    {status === 'ok' ? 'OK' : `${timer.toFixed(0)}s`}
                  </div>
                </div>
              );
            })}
          </div>

          {/* Repair Kit bar */}
          <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', marginTop: 8, fontSize: 11 }}>
            <span
              style={{
                color:
                  hud.repairCooldown > 0
                    ? '#94a3b8'
                    : anyModuleDamaged
                      ? '#facc15'
                      : '#4ade80',
                fontWeight: 600,
              }}
            >
              [R] Kit de Reparación:{' '}
              {hud.repairCooldown > 0 ? `${Math.ceil(hud.repairCooldown)}s` : 'LISTO'}
            </span>
            <span style={{ color: '#94a3b8' }}>WASD · Mouse · Shift Zoom</span>
          </div>
        </div>

        {/* Bottom-Right: Live 2D Tactical Minimap */}
        <div style={styles.minimapBox}>
          <svg width="150" height="150" viewBox={`${-ARENA_HALF} ${-ARENA_HALF} ${ARENA_SIZE} ${ARENA_SIZE}`}>
            <rect x={-ARENA_HALF} y={-ARENA_HALF} width={ARENA_SIZE} height={ARENA_SIZE} fill="#0f172a" />
            <circle cx={0} cy={0} r={16} fill="none" stroke="#38bdf8" strokeOpacity={0.35} strokeWidth={1.2} />
            {OBSTACLES.map((o) => (
              <rect
                key={o.id}
                x={o.x - o.halfW}
                y={o.z - o.halfD}
                width={o.halfW * 2}
                height={o.halfD * 2}
                fill={o.kind === 'low-cover' ? '#64748b' : '#475569'}
              />
            ))}
            {hud.tanks
              .filter((t) => t.alive)
              .map((t) => {
                const isSelf = t.id === playerId;
                return (
                  <g key={t.id} transform={`translate(${t.x}, ${t.z})`}>
                    {isSelf && (
                      <line
                        x1={0}
                        y1={0}
                        x2={Math.sin(reticle.cameraYaw) * 22}
                        y2={Math.cos(reticle.cameraYaw) * 22}
                        stroke="#facc15"
                        strokeWidth={1.6}
                        strokeOpacity={0.75}
                      />
                    )}
                    <circle
                      r={isSelf ? 4 : 3.2}
                      fill={isSelf ? '#facc15' : t.team === 'blue' ? '#38bdf8' : '#fb923c'}
                      stroke="#020617"
                      strokeWidth={1}
                    />
                  </g>
                );
              })}
          </svg>
        </div>

        {!hud.alive && !matchSummary && (
          <div style={styles.overlayCenter}>
            <h2 style={{ margin: '0 0 6px', color: '#f87171' }}>Tanque destruido</h2>
            <p style={{ margin: 0, color: '#cbd5e1' }}>
              Reapareciendo en {Math.ceil(hud.respawn)}s...
            </p>
          </div>
        )}

        {matchSummary && (
          <div style={styles.overlayCenter}>
            <h2 style={{ marginTop: 0 }}>
              {matchSummary.winner === 'draw'
                ? 'Empate táctico'
                : `Victoria equipo ${matchSummary.winner === 'blue' ? 'AZUL' : 'NARANJA'}`}
            </h2>
            <p style={{ fontSize: 18, fontWeight: 700 }}>
              Azul {matchSummary.blueScore} — Naranja {matchSummary.orangeScore}
            </p>
            <div style={{ textAlign: 'left', fontSize: 13, marginBottom: 16 }}>
              {matchSummary.players.map((p) => (
                <div key={p.id} style={{ display: 'flex', justifyContent: 'space-between', gap: 18, padding: '2px 0' }}>
                  <span style={{ color: p.team === 'blue' ? '#38bdf8' : '#fb923c' }}>
                    {p.name} {p.isBot ? '(IA)' : ''}
                  </span>
                  <span style={{ color: '#cbd5e1' }}>
                    {p.kills}K / {p.deaths}D · {p.damageDealt} DMG · {p.bounces} Reb.
                  </span>
                </div>
              ))}
            </div>
            <button
              type="button"
              onClick={() => {
                wsRef.current?.send({ type: 'leave_room' });
                setActiveRoom(null);
              }}
              style={styles.primaryBtn}
            >
              Volver al Hangar
            </button>
          </div>
        )}
      </div>
    );
  }

  // 3. Upgraded Tactical Lobby / Hangar
  return (
    <div style={styles.page}>
      <div style={styles.lobbyShell}>
        {/* Header */}
        <div style={styles.lobbyHeader}>
          <div>
            <div style={{ display: 'flex', alignItems: 'center', gap: 10 }}>
              <h1 style={{ margin: 0, fontSize: 26, letterSpacing: 0.8 }}>IRONGRID 3D</h1>
              <span style={styles.brandBadge}>HANGAR ONLINE</span>
            </div>
            <div style={{ fontSize: 13, color: '#94a3b8', marginTop: 4 }}>
              Piloto: <strong style={{ color: '#f8fafc' }}>{session.callsign}</strong> ({session.email}) ·
              Servidor:{' '}
              <span style={{ color: wsConnected ? '#34d399' : '#f87171', fontWeight: 600 }}>
                {wsConnected ? `Online (${pingMs} ms)` : 'Conectando...'}
              </span>
            </div>
          </div>
          <button type="button" onClick={handleLogout} style={styles.tab}>
            Cerrar sesión
          </button>
        </div>

        {wsError && <div style={{ color: '#f87171', marginBottom: 12 }}>{wsError}</div>}

        <div style={styles.lobbyGrid}>
          {/* Left column: Create Room + Active Rooms */}
          <div style={{ display: 'flex', flexDirection: 'column', gap: 14 }}>
            <div style={styles.section}>
              <h3 style={{ margin: '0 0 12px' }}>Desplegar nueva batalla</h3>

              <div style={{ display: 'flex', gap: 8, marginBottom: 12 }}>
                {(['2v2', '1v1', '7v7'] as const).map((m) => (
                  <button
                    key={m}
                    type="button"
                    onClick={() => {
                      setNewRoomMode(m);
                      setNewRoomName(
                        m === '2v2' ? 'Escaramuza 2v2' : m === '1v1' ? 'Duelo 1v1' : 'Batalla 7v7'
                      );
                    }}
                    style={newRoomMode === m ? styles.tabActive : styles.tab}
                  >
                    {m === '2v2' ? '2vs2 (4 jug.)' : m === '1v1' ? '1vs1' : '7vs7 (14 tanques)'}
                  </button>
                ))}
              </div>

              <div style={{ display: 'flex', gap: 10, flexWrap: 'wrap', alignItems: 'center' }}>
                <input
                  type="text"
                  value={newRoomName}
                  onChange={(e) => setNewRoomName(e.target.value)}
                  placeholder="Nombre de la sala"
                  style={{ ...styles.input, flex: 1, minWidth: 160 }}
                />
                <button
                  type="button"
                  disabled={!wsConnected}
                  onClick={() =>
                    wsRef.current?.send({
                      type: 'create_room',
                      name: newRoomName,
                      mode: newRoomMode,
                      fillBots,
                      callsign: session.callsign,
                    })
                  }
                  style={styles.primaryBtn}
                >
                  ¡A la batalla!
                </button>
              </div>

              <label
                style={{
                  display: 'flex',
                  alignItems: 'center',
                  gap: 8,
                  fontSize: 13,
                  color: '#cbd5e1',
                  marginTop: 10,
                }}
              >
                <input
                  type="checkbox"
                  checked={fillBots}
                  onChange={(e) => setFillBots(e.target.checked)}
                />
                Completar equipos con Bots IA (se reemplazan automáticamente cuando entran humanos)
              </label>
            </div>

            <div style={styles.section}>
              <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', marginBottom: 10 }}>
                <h3 style={{ margin: 0 }}>Salas activas ({rooms.length})</h3>
                <button
                  type="button"
                  onClick={() => wsRef.current?.send({ type: 'list_rooms' })}
                  style={styles.smallBtn}
                >
                  Actualizar
                </button>
              </div>

              {rooms.length === 0 ? (
                <p style={{ color: '#94a3b8', fontSize: 14, margin: 0 }}>
                  Sin partidas en curso. Creá una sala 2vs2 arriba para jugar al instante (incluso solo contra bots IA).
                </p>
              ) : (
                <div style={{ display: 'flex', flexDirection: 'column', gap: 8 }}>
                  {rooms.map((r) => (
                    <div key={r.roomId} style={styles.roomRow}>
                      <div>
                        <div style={{ display: 'flex', alignItems: 'center', gap: 8 }}>
                          <span style={styles.modeTag}>{r.mode.toUpperCase()}</span>
                          <strong>{r.name}</strong>
                        </div>
                        <div style={{ fontSize: 12, color: '#94a3b8', marginTop: 3 }}>
                          Azul {r.blueCount}/{r.maxPerTeam} · Naranja {r.orangeCount}/{r.maxPerTeam} ·
                          Humanos: {r.humanCount}
                        </div>
                      </div>
                      <button
                        type="button"
                        onClick={() =>
                          wsRef.current?.send({
                            type: 'join_room',
                            roomId: r.roomId,
                            callsign: session.callsign,
                          })
                        }
                        style={styles.primaryBtn}
                      >
                        Unirse
                      </button>
                    </div>
                  ))}
                </div>
              )}
            </div>
          </div>

          {/* Right column: Tactical Guide + Global Leaderboard */}
          <div style={{ display: 'flex', flexDirection: 'column', gap: 14 }}>
            <div style={styles.section}>
              <h3 style={{ margin: '0 0 8px' }}>Controles & Mecánicas</h3>
              <ul style={{ margin: 0, paddingLeft: 18, fontSize: 13, color: '#cbd5e1', lineHeight: 1.65 }}>
                <li><strong>WASD:</strong> Conducir y rotar el chasis.</li>
                <li><strong>Mouse (click en arena):</strong> Cámara libre 360° + giro de torreta y elevación/depresión real del cañón.</li>
                <li><strong>Shift / Rueda:</strong> Modo Mira Francotirador (Zoom).</li>
                <li><strong>Click / Espacio:</strong> Disparar proyectil balístico.</li>
                <li><strong>R:</strong> Kit de Reparación (repara Orugas, Motor, Cañón y Torreta).</li>
                <li><strong>Blindaje:</strong> Angulá el chasis para provocar <strong>rebotes</strong>; buscá la <strong>retaguardia</strong> para daño crítico y dañar el motor.</li>
              </ul>
            </div>

            <div style={styles.section}>
              <h3 style={{ margin: '0 0 8px' }}>Ranking Global (DynamoDB)</h3>
              {leaderboard.length === 0 ? (
                <p style={{ color: '#94a3b8', fontSize: 13, margin: 0 }}>
                  Completá una partida para registrar tus victorias y eliminaciones en el ranking.
                </p>
              ) : (
                <div style={{ fontSize: 13, display: 'flex', flexDirection: 'column', gap: 6 }}>
                  {leaderboard.slice(0, 6).map((row, idx) => (
                    <div key={`${row.callsign}-${idx}`} style={{ display: 'flex', justifyContent: 'space-between' }}>
                      <span>
                        <strong style={{ color: '#38bdf8' }}>#{idx + 1}</strong> {row.callsign}
                      </span>
                      <span style={{ color: '#94a3b8' }}>
                        {row.wins}V · {row.kills}K/{row.deaths}D
                      </span>
                    </div>
                  ))}
                </div>
              )}
            </div>
          </div>
        </div>
      </div>
    </div>
  );
}

const styles: Record<string, React.CSSProperties> = {
  page: {
    minHeight: '100vh',
    display: 'flex',
    alignItems: 'center',
    justifyContent: 'center',
    background: 'radial-gradient(circle at top, #172554 0%, #0b1120 55%, #020617 100%)',
    color: '#f8fafc',
    fontFamily: 'system-ui, -apple-system, sans-serif',
    padding: 16,
  },
  center: {
    minHeight: '100vh',
    display: 'flex',
    alignItems: 'center',
    justifyContent: 'center',
    background: '#020617',
    color: '#f8fafc',
    fontFamily: 'system-ui, sans-serif',
  },
  authCard: {
    background: 'rgba(15, 23, 42, 0.94)',
    border: '1px solid #334155',
    borderRadius: 14,
    padding: 28,
    width: '100%',
    maxWidth: 430,
    boxShadow: '0 25px 60px rgba(0,0,0,0.55)',
  },
  lobbyShell: {
    background: 'rgba(15, 23, 42, 0.92)',
    border: '1px solid #334155',
    borderRadius: 14,
    padding: 22,
    width: '100%',
    maxWidth: 980,
    boxShadow: '0 25px 60px rgba(0,0,0,0.55)',
  },
  lobbyHeader: {
    display: 'flex',
    justifyContent: 'space-between',
    alignItems: 'center',
    borderBottom: '1px solid #1e293b',
    paddingBottom: 14,
    marginBottom: 16,
  },
  lobbyGrid: {
    display: 'grid',
    gridTemplateColumns: 'repeat(auto-fit, minmax(320px, 1fr))',
    gap: 16,
  },
  brandBadge: {
    display: 'inline-block',
    fontSize: 11,
    fontWeight: 700,
    letterSpacing: 1,
    padding: '3px 8px',
    borderRadius: 999,
    background: 'rgba(56, 189, 248, 0.16)',
    border: '1px solid rgba(56, 189, 248, 0.4)',
    color: '#38bdf8',
  },
  modeTag: {
    fontSize: 11,
    fontWeight: 800,
    padding: '2px 7px',
    borderRadius: 4,
    background: '#1e293b',
    border: '1px solid #475569',
    color: '#e2e8f0',
  },
  section: {
    background: 'rgba(30, 41, 59, 0.5)',
    border: '1px solid #334155',
    borderRadius: 10,
    padding: 16,
  },
  input: {
    padding: '10px 12px',
    borderRadius: 8,
    border: '1px solid #475569',
    background: '#0f172a',
    color: '#f8fafc',
    fontSize: 14,
  },
  primaryBtn: {
    padding: '10px 18px',
    borderRadius: 8,
    border: 'none',
    background: 'linear-gradient(135deg, #2563eb, #0284c7)',
    color: '#fff',
    fontWeight: 700,
    cursor: 'pointer',
  },
  secondaryBtn: {
    padding: '10px 16px',
    borderRadius: 8,
    border: '1px solid #34d399',
    background: 'rgba(16, 185, 129, 0.14)',
    color: '#6ee7b7',
    fontWeight: 600,
    cursor: 'pointer',
  },
  smallBtn: {
    padding: '6px 10px',
    borderRadius: 6,
    border: '1px solid #475569',
    background: '#1e293b',
    color: '#f8fafc',
    cursor: 'pointer',
  },
  dangerBtn: {
    padding: '6px 12px',
    borderRadius: 6,
    border: 'none',
    background: '#dc2626',
    color: '#fff',
    fontWeight: 600,
    cursor: 'pointer',
  },
  tab: {
    padding: '8px 13px',
    borderRadius: 8,
    border: '1px solid #475569',
    background: 'transparent',
    color: '#cbd5e1',
    cursor: 'pointer',
    fontSize: 13,
  },
  tabActive: {
    padding: '8px 13px',
    borderRadius: 8,
    border: '1px solid #38bdf8',
    background: 'rgba(14, 165, 233, 0.2)',
    color: '#f8fafc',
    fontWeight: 700,
    cursor: 'pointer',
    fontSize: 13,
  },
  roomRow: {
    display: 'flex',
    justifyContent: 'space-between',
    alignItems: 'center',
    padding: '10px 12px',
    background: '#0f172a',
    borderRadius: 8,
    border: '1px solid #334155',
  },
  hudTop: {
    position: 'absolute',
    top: 12,
    left: 12,
    right: 12,
    display: 'flex',
    justifyContent: 'space-between',
    alignItems: 'center',
    background: 'rgba(2, 6, 23, 0.82)',
    border: '1px solid #334155',
    borderRadius: 10,
    padding: '8px 14px',
    color: '#f8fafc',
    fontFamily: 'system-ui, sans-serif',
  },
  hudBottomLeft: {
    position: 'absolute',
    bottom: 14,
    left: 14,
    width: 310,
    background: 'rgba(2, 6, 23, 0.84)',
    border: '1px solid #334155',
    borderRadius: 10,
    padding: '12px 14px',
    color: '#f8fafc',
    fontFamily: 'system-ui, sans-serif',
  },
  barTrack: {
    width: '100%',
    height: 11,
    background: '#1e293b',
    borderRadius: 4,
    overflow: 'hidden',
  },
  modulePill: {
    border: '1px solid',
    borderRadius: 6,
    padding: '4px 4px',
    textAlign: 'center',
    background: 'rgba(15, 23, 42, 0.8)',
  },
  minimapBox: {
    position: 'absolute',
    bottom: 14,
    right: 14,
    border: '2px solid #475569',
    borderRadius: 10,
    overflow: 'hidden',
    boxShadow: '0 10px 28px rgba(0,0,0,0.55)',
    background: '#0f172a',
    lineHeight: 0,
  },
  badge: {
    background: '#1e293b',
    border: '1px solid #475569',
    borderRadius: 6,
    padding: '3px 8px',
    fontSize: 13,
  },
  lockHint: {
    position: 'absolute',
    top: 64,
    left: '50%',
    transform: 'translateX(-50%)',
    background: 'rgba(2, 6, 23, 0.88)',
    border: '1px solid #38bdf8',
    borderRadius: 8,
    padding: '7px 14px',
    fontSize: 12,
    color: '#e2e8f0',
    fontFamily: 'system-ui, sans-serif',
    pointerEvents: 'none',
  },
  combatFeed: {
    position: 'absolute',
    top: 108,
    left: '50%',
    transform: 'translateX(-50%)',
    display: 'flex',
    flexDirection: 'column',
    gap: 5,
    alignItems: 'center',
    pointerEvents: 'none',
    fontFamily: 'system-ui, sans-serif',
  },
  feedPill: {
    background: 'rgba(2, 6, 23, 0.8)',
    border: '1px solid rgba(148, 163, 184, 0.28)',
    borderRadius: 6,
    padding: '4px 12px',
    fontSize: 13,
    fontWeight: 700,
    textShadow: '0 1px 2px #000',
  },
  cameraCrosshair: {
    position: 'absolute',
    left: '50%',
    top: '50%',
    width: 24,
    height: 24,
    transform: 'translate(-50%, -50%)',
    border: '1.5px solid rgba(255, 255, 255, 0.82)',
    borderRadius: '50%',
    display: 'flex',
    alignItems: 'center',
    justifyContent: 'center',
    pointerEvents: 'none',
  },
  crosshairDot: {
    width: 4,
    height: 4,
    borderRadius: '50%',
    background: '#ffffff',
  },
  gunReticle: {
    position: 'absolute',
    width: 34,
    height: 34,
    transform: 'translate(-50%, -50%)',
    border: '2px dashed #4ade80',
    borderRadius: '50%',
    pointerEvents: 'none',
    transition: 'border-color 120ms ease',
  },
  sniperOverlay: {
    position: 'absolute',
    inset: 0,
    background: 'radial-gradient(circle, transparent 42%, rgba(2, 6, 23, 0.78) 80%)',
    pointerEvents: 'none',
    display: 'flex',
    alignItems: 'center',
    justifyContent: 'center',
  },
  sniperRing: {
    width: '55vmin',
    height: '55vmin',
    borderRadius: '50%',
    border: '1px solid rgba(56, 189, 248, 0.45)',
  },
  overlayCenter: {
    position: 'absolute',
    top: '50%',
    left: '50%',
    transform: 'translate(-50%, -50%)',
    background: 'rgba(2, 6, 23, 0.92)',
    border: '1px solid #475569',
    borderRadius: 14,
    padding: 26,
    textAlign: 'center',
    color: '#f8fafc',
    fontFamily: 'system-ui, sans-serif',
    minWidth: 320,
  },
};
