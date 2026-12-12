import React, { useEffect, useRef, useState } from 'react';
import {
  MAPS,
  SUPER_ADMIN_EMAIL,
  TANK_CLASSES,
  createDefaultBalanceConfig,
  createHealthyModules,
  getEffectiveTankSpec,
  type FlagState,
  type GameBalanceConfig,
  type GameType,
  type HitEvent,
  type MapId,
  type MatchSummary,
  type ModuleName,
  type ModuleStatus,
  type RoomMode,
  type RoomStatus,
  type RoomSummary,
  type ServerMessage,
  type TankClass,
  type TankModules,
  type TankState,
  type Team,
} from '@irongrid/shared';
import { AdminModal } from './AdminModal';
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

const CLASS_ORDER: readonly TankClass[] = ['light', 'medium', 'heavy', 'td'];

function moduleColor(status: ModuleStatus): string {
  if (status === 'broken') return '#ef4444';
  if (status === 'damaged') return '#f59e0b';
  return '#22c55e';
}

function teamLabel(team: Team): string {
  return team === 'allies' ? 'ALIADOS' : 'EJE';
}

function teamColor(team: Team): string {
  return team === 'allies' ? '#a3e635' : '#f87171';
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
  const [isAdmin, setIsAdmin] = useState(false);
  const [balanceConfig, setBalanceConfig] = useState<GameBalanceConfig>(() =>
    createDefaultBalanceConfig()
  );
  const [adminOpen, setAdminOpen] = useState(false);
  const [adminNotice, setAdminNotice] = useState('');
  const [rooms, setRooms] = useState<RoomSummary[]>([]);
  const [newRoomName, setNewRoomName] = useState('Valle de Banderas 2v2');
  const [newRoomMode, setNewRoomMode] = useState<RoomMode>('2v2');
  const [newGameType, setNewGameType] = useState<GameType>('capture');
  const [fillBots, setFillBots] = useState(true);
  const [activeRoom, setActiveRoom] = useState<{
    roomId: string;
    roomName: string;
    mode: RoomMode;
    gameType: GameType;
    mapId: MapId;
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
    status: 'waiting' as RoomStatus,
    countdownRemaining: 8,
    timeRemaining: 240,
    scoreToWin: 500,
    alliesScore: 0,
    axisScore: 0,
    tankClass: 'medium' as TankClass,
    pendingClass: 'medium' as TankClass,
    hp: 165,
    maxHp: 165,
    reload: 0,
    reloadTotal: 2.1,
    rocketCooldown: 0,
    repairCooldown: 0,
    modules: createHealthyModules() as TankModules,
    alive: true,
    respawn: 0,
    bounces: 0,
    damageDealt: 0,
    flags: [] as FlagState[],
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

  const selectTankClass = (tankClass: TankClass): void => {
    wsRef.current?.send({ type: 'select_class', tankClass });
  };

  useEffect(() => {
    const onKey = (e: KeyboardEvent): void => {
      if (!activeRoom) return;
      if (e.code === 'KeyM') {
        const next = !soundRef.current!.isMuted();
        soundRef.current!.setMuted(next);
        setMuted(next);
      }
      // Quick class selection via keys 1-4 during waiting, countdown, or respawn!
      const canSelect =
        hud.status === 'waiting' || hud.status === 'countdown' || !hud.alive;
      if (canSelect) {
        if (e.code === 'Digit1') selectTankClass('light');
        if (e.code === 'Digit2') selectTankClass('medium');
        if (e.code === 'Digit3') selectTankClass('heavy');
        if (e.code === 'Digit4') selectTankClass('td');
      }
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [activeRoom, hud.status, hud.alive]);

  // Sync TankScene interactive mode (Pointer Lock) strictly to alive & playing & no modal!
  useEffect(() => {
    if (!activeRoom || !sceneRef.current) return;
    const playableNow =
      hud.status === 'playing' && hud.alive && !matchSummary && !adminOpen;
    sceneRef.current.setInteractiveMode(playableNow);
  }, [activeRoom, hud.status, hud.alive, matchSummary, adminOpen]);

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
            setIsAdmin(msg.isAdmin);
            setBalanceConfig(msg.balanceConfig);
            setRooms(msg.rooms);
            break;
          case 'balance_updated':
            setBalanceConfig(msg.balanceConfig);
            setIsAdmin(msg.isAdmin);
            if (msg.notice) {
              setAdminNotice(msg.notice);
              window.setTimeout(() => setAdminNotice(''), 4000);
            }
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
              gameType: msg.gameType,
              mapId: msg.mapId,
              team: msg.team,
            });
            break;
          case 'state': {
            sceneRef.current?.applyServerState(msg.tanks, msg.projectiles, msg.flags, msg.events);
            const myId = playerIdRef.current;
            const me = msg.tanks.find((t: TankState) => t.id === myId);
            setHud({
              status: msg.status,
              countdownRemaining: msg.countdownRemaining,
              timeRemaining: msg.timeRemaining,
              scoreToWin: msg.scoreToWin,
              alliesScore: msg.alliesScore,
              axisScore: msg.axisScore,
              tankClass: me?.tankClass ?? 'medium',
              pendingClass: me?.pendingClass ?? 'medium',
              hp: me?.hp ?? 0,
              maxHp: me?.maxHp ?? 165,
              reload: me?.reloadRemaining ?? 0,
              reloadTotal: me?.reloadTotal ?? 2.1,
              rocketCooldown: me?.rocketCooldown ?? 0,
              repairCooldown: me?.repairKitCooldown ?? 0,
              modules: me?.modules ?? createHealthyModules(),
              alive: me?.alive ?? false,
              respawn: me?.respawnRemaining ?? 0,
              bounces: me?.bounces ?? 0,
              damageDealt: me?.damageDealt ?? 0,
              flags: msg.flags,
              tanks: msg.tanks,
            });

            for (const ev of msg.events as HitEvent[]) {
              if (ev.kind !== 'tank') continue;
              const modText = ev.damagedModule ? ` · ${MODULE_LABELS[ev.damagedModule]} dañado` : '';
              const projLabel = ev.projectileKind === 'rocket' ? '🚀 Cohete: ' : '';
              if (ev.attackerId === myId) {
                if (ev.outcome === 'ricochet') {
                  pushCombatFeed('⚡ ¡REBOTADO! (Blindaje inclinado)', '#7dd3fc');
                } else if (ev.outcome === 'non_pen') {
                  pushCombatFeed('🛡️ ¡SIN PENETRACIÓN! (Probá flanquear o usar Cazatanques)', '#cbd5e1');
                } else if (ev.outcome === 'absorbed') {
                  pushCombatFeed('⚙️ ¡ABSORBIDO POR ORUGAS! (Orugas rotas)', '#facc15');
                } else if (ev.destroyed) {
                  pushCombatFeed(`🔥 ${projLabel}¡TANQUE DESTRUIDO! (-${ev.damage} HP)`, '#ef4444');
                } else if (ev.outcome === 'critical') {
                  pushCombatFeed(`💥 ${projLabel}¡CRÍTICO RETAGUARDIA! -${ev.damage} HP${modText}`, '#fb923c');
                } else {
                  pushCombatFeed(`🎯 ${projLabel}Penetración -${ev.damage} HP${modText}`, '#4ade80');
                }
              } else if (ev.targetId === myId) {
                if (ev.outcome === 'ricochet') {
                  pushCombatFeed('🛡️ ¡REBOTASTE UN DISPARO ENEMIGO!', '#38bdf8');
                } else if (ev.outcome === 'non_pen') {
                  pushCombatFeed('🛡️ ¡TU BLINDAJE RESISTIÓ EL IMPACTO!', '#38bdf8');
                } else if (ev.outcome === 'absorbed') {
                  pushCombatFeed('⚙️ ¡ORUGAS ABSORBIERON EL TIRO! (Tecla R)', '#f59e0b');
                } else if (ev.damagedModule) {
                  pushCombatFeed(
                    `⚠️ ¡${MODULE_LABELS[ev.damagedModule].toUpperCase()} DAÑADO! (Tecla R)`,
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
      activeRoom.mapId,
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

  const handleQuickDevLogin = (asAdmin: boolean): void => {
    if (!config) return;
    const randomTag = Math.floor(10 + Math.random() * 89);
    const devSession: AuthSession = {
      email: asAdmin ? SUPER_ADMIN_EMAIL : `piloto${randomTag}@local.dev`,
      callsign: asAdmin ? 'WalterAdmin' : `Comandante-${randomTag}`,
      idToken: '',
      mode: 'dev',
    };
    sessionStorage.setItem('irongrid_dev_session', JSON.stringify(devSession));
    setSession(devSession);
  };

  const renderClassPicker = (team: Team, selectedClass: TankClass, title: string, subtitle: string) => (
    <div
      style={styles.classOverlay}
      onMouseDown={(e) => e.stopPropagation()}
      onClick={(e) => e.stopPropagation()}
    >
      <div style={{ marginBottom: 14 }}>
        <span style={{ ...styles.brandBadge, color: teamColor(team), borderColor: teamColor(team) }}>
          BANDO {teamLabel(team)}
        </span>
        <h2 style={{ margin: '8px 0 4px', fontSize: 24 }}>{title}</h2>
        <p style={{ margin: 0, color: '#cbd5e1', fontSize: 13 }}>{subtitle}</p>
      </div>

      <div style={styles.classGrid}>
        {CLASS_ORDER.map((cid, idx) => {
          const spec = getEffectiveTankSpec(cid, balanceConfig);
          const unitName = team === 'axis' ? spec.axisName : spec.alliesName;
          const isSelected = selectedClass === cid;
          return (
            <button
              key={cid}
              type="button"
              onClick={() => selectTankClass(cid)}
              style={{
                ...styles.classCard,
                borderColor: isSelected ? teamColor(team) : '#334155',
                background: isSelected ? 'rgba(30, 58, 138, 0.32)' : 'rgba(15, 23, 42, 0.9)',
              }}
            >
              <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center' }}>
                <span style={{ fontSize: 11, color: '#94a3b8', fontWeight: 700 }}>
                  [{idx + 1}] {spec.label.toUpperCase()}
                </span>
                {isSelected && (
                  <span style={{ fontSize: 10, color: teamColor(team), fontWeight: 800 }}>
                    SELECCIONADO
                  </span>
                )}
              </div>
              <div style={{ fontSize: 16, fontWeight: 800, color: '#f8fafc', margin: '4px 0 6px' }}>
                {unitName}
              </div>
              <div style={{ fontSize: 11, color: '#94a3b8', lineHeight: 1.4, marginBottom: 8 }}>
                {spec.role}
              </div>
              <div style={styles.statGrid}>
                <span>HP: <strong>{spec.maxHp}</strong></span>
                <span>Daño: <strong>{spec.shellDamage}</strong></span>
                <span>Pen: <strong>{spec.penetrationMm}mm</strong></span>
                <span>Blind.: <strong>{spec.armorFrontMm}mm</strong></span>
                <span>Vel: <strong>{spec.forwardSpeed}</strong></span>
                <span>Rec: <strong>{spec.reloadSeconds}s</strong></span>
              </div>
              {spec.hasRockets && (
                <div style={{ marginTop: 6, fontSize: 11, color: '#fb923c', fontWeight: 700 }}>
                  🚀 Especial: Salva de 5 Cohetes [F / Click Der.]
                </div>
              )}
              {!spec.hasTurret && (
                <div style={{ marginTop: 6, fontSize: 11, color: '#38bdf8', fontWeight: 700 }}>
                  🎯 Sin torreta · Proyectil alta velocidad
                </div>
              )}
            </button>
          );
        })}
      </div>
    </div>
  );

  if (!config) {
    return <div style={styles.center}>Inicializando IronGrid...</div>;
  }

  const isCognito = Boolean(config.userPoolId && config.userPoolClientId);

  // 1. Auth screen
  if (!session) {
    return (
      <div style={styles.page}>
        <div style={styles.authCard}>
          <div style={styles.brandBadge}>WUNDERWAFFE · AWS RETO 4</div>
          <h1 style={{ margin: '8px 0 4px', fontSize: 32, letterSpacing: 1 }}>IRONGRID 3D</h1>
          <p style={{ margin: '0 0 20px', color: '#94a3b8', fontSize: 14 }}>
            Duelo de bandos 3D online ·{' '}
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
                placeholder="Apodo / Callsign (ej. Rommel07)"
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
            <div style={{ display: 'flex', flexDirection: 'column', gap: 8, marginTop: 12 }}>
              <button
                type="button"
                onClick={() => handleQuickDevLogin(true)}
                style={{ ...styles.secondaryBtn, width: '100%' }}
              >
                ⚙️ Entrar Local como Admin ({SUPER_ADMIN_EMAIL})
              </button>
              <button
                type="button"
                onClick={() => handleQuickDevLogin(false)}
                style={{ ...styles.tab, width: '100%', textAlign: 'center' }}
              >
                ⚡ Entrar Local como Jugador normal
              </button>
            </div>
          )}
        </div>
      </div>
    );
  }

  // 2. Active 3D Match View
  if (activeRoom) {
    const mapDef = MAPS[activeRoom.mapId];
    const currentSpec = getEffectiveTankSpec(hud.tankClass, balanceConfig);
    const unitName = activeRoom.team === 'axis' ? currentSpec.axisName : currentSpec.alliesName;
    const reloadProgress =
      hud.reload <= 0 ? 1 : Math.max(0, 1 - hud.reload / Math.max(0.1, hud.reloadTotal));
    const anyModuleDamaged =
      hud.modules.tracks !== 'ok' ||
      hud.modules.engine !== 'ok' ||
      hud.modules.gun !== 'ok' ||
      hud.modules.turret !== 'ok';
    const isPlaying = hud.status === 'playing';

    return (
      <div style={{ position: 'relative', width: '100vw', height: '100vh', overflow: 'hidden', userSelect: 'none' }}>
        <div ref={canvasHostRef} style={{ width: '100%', height: '100%', cursor: 'crosshair' }} />

        {reticle.sniperMode && isPlaying && hud.alive && (
          <div style={styles.sniperOverlay}>
            <div style={styles.sniperRing} />
          </div>
        )}

        {isPlaying && hud.alive && (
          <>
            <div style={styles.cameraCrosshair}>
              <div style={styles.crosshairDot} />
            </div>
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
          </>
        )}

        {isPlaying && hud.alive && !reticle.pointerLocked && !matchSummary && (
          <div style={styles.lockHint}>
            🖱️ Hacé <strong>click en el juego</strong> para apuntar con el mouse ·{' '}
            <strong>Shift / Rueda</strong>: Zoom · <strong>ESC</strong>: liberar cursor
          </div>
        )}

        {/* Top HUD */}
        <div style={styles.hudTop}>
          <div style={{ display: 'flex', alignItems: 'center', gap: 10 }}>
            <span style={styles.modeTag}>
              {activeRoom.gameType === 'capture' ? '🚩 BANDERAS' : '💥 ELIMINACIÓN'} · {activeRoom.mode.toUpperCase()}
            </span>
            <span style={{ color: '#a3e635', fontWeight: 800, fontSize: 16 }}>
              ALIADOS {hud.alliesScore}
            </span>
            <span style={{ color: '#64748b', fontSize: 12 }}>/{hud.scoreToWin}</span>
            <span style={{ color: '#94a3b8' }}>vs</span>
            <span style={{ color: '#f87171', fontWeight: 800, fontSize: 16 }}>
              EJE {hud.axisScore}
            </span>
            <span style={styles.badge}>
              {hud.status === 'waiting'
                ? 'PAUSADO'
                : hud.status === 'countdown'
                  ? `INICIA EN ${hud.countdownRemaining}s`
                  : `${Math.floor(hud.timeRemaining / 60)}:${String(hud.timeRemaining % 60).padStart(2, '0')}`}
            </span>
          </div>

          {/* Capture flags live status pills */}
          {hud.flags.length > 0 && (
            <div style={{ display: 'flex', gap: 6 }}>
              {hud.flags.map((f) => {
                const bg = f.contested
                  ? '#ca8a04'
                  : f.owner === 'allies'
                    ? '#4d7c0f'
                    : f.owner === 'axis'
                      ? '#b91c1c'
                      : '#334155';
                return (
                  <div key={f.id} style={{ ...styles.flagPill, background: bg }}>
                    <span>{f.label}</span>
                    <span style={{ fontSize: 10, opacity: 0.9 }}>
                      {f.contested ? '⚡' : `${Math.round(Math.abs(f.captureProgress) * 100)}%`}
                    </span>
                  </div>
                );
              })}
            </div>
          )}

          <div style={{ display: 'flex', alignItems: 'center', gap: 10, fontSize: 13 }}>
            <span style={{ color: '#cbd5e1' }}>Daño: {hud.damageDealt}</span>
            <span style={{ color: '#7dd3fc' }}>Reb: {hud.bounces}</span>
            <span style={{ color: '#94a3b8' }}>{pingMs} ms</span>
            {isAdmin && (
              <button
                type="button"
                onClick={() => setAdminOpen(true)}
                style={{ ...styles.smallBtn, borderColor: '#facc15', color: '#fef08a' }}
              >
                ⚙️ Admin
              </button>
            )}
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

        {/* Bottom-Left: Unit Info, HP, Reload, Special & 4 Modules */}
        <div style={styles.hudBottomLeft}>
          <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', marginBottom: 4 }}>
            <strong style={{ color: teamColor(activeRoom.team), fontSize: 13 }}>
              {unitName} ({currentSpec.label})
            </strong>
            <span style={{ fontSize: 12, fontWeight: 700, color: hud.reload <= 0 ? '#4ade80' : '#f59e0b' }}>
              {hud.reload <= 0 ? 'CAÑÓN LISTO' : `${hud.reload.toFixed(1)}s`}
            </span>
          </div>

          <div style={{ display: 'flex', justifyContent: 'space-between', fontSize: 11, color: '#cbd5e1', marginBottom: 3 }}>
            <span>HP {hud.hp}/{hud.maxHp}</span>
            <span>Pen {currentSpec.penetrationMm}mm · Blind. {currentSpec.armorFrontMm}mm</span>
          </div>

          <div style={styles.barTrack}>
            <div
              style={{
                width: `${Math.max(0, (hud.hp / Math.max(1, hud.maxHp)) * 100)}%`,
                height: '100%',
                background: hud.hp / hud.maxHp > 0.55 ? '#22c55e' : hud.hp / hud.maxHp > 0.28 ? '#f59e0b' : '#ef4444',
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

          {/* 4 Module Badges */}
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

          {/* Special Ability / Repair Kit Row */}
          <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', marginTop: 8, fontSize: 11 }}>
            <span
              style={{
                color:
                  hud.repairCooldown > 0 ? '#94a3b8' : anyModuleDamaged ? '#facc15' : '#4ade80',
                fontWeight: 700,
              }}
            >
              [R] Reparar: {hud.repairCooldown > 0 ? `${Math.ceil(hud.repairCooldown)}s` : 'LISTO'}
            </span>
            {currentSpec.hasRockets ? (
              <span
                style={{
                  color: hud.rocketCooldown > 0 ? '#94a3b8' : '#fb923c',
                  fontWeight: 700,
                }}
              >
                [F] Cohetes: {hud.rocketCooldown > 0 ? `${Math.ceil(hud.rocketCooldown)}s` : 'LISTOS 🚀'}
              </span>
            ) : !currentSpec.hasTurret ? (
              <span style={{ color: '#38bdf8', fontWeight: 700 }}>Sin torreta (girar chasis)</span>
            ) : (
              <span style={{ color: '#94a3b8' }}>Shift: Zoom</span>
            )}
          </div>
        </div>

        {/* Bottom-Right: Live 2D Minimap (map-aware + flags!) */}
        <div style={styles.minimapBox}>
          <svg
            width="160"
            height="160"
            viewBox={`${-mapDef.arenaHalf} ${-mapDef.arenaHalf} ${mapDef.arenaSize} ${mapDef.arenaSize}`}
          >
            <rect
              x={-mapDef.arenaHalf}
              y={-mapDef.arenaHalf}
              width={mapDef.arenaSize}
              height={mapDef.arenaSize}
              fill="#0f172a"
            />
            {mapDef.obstacles.map((o) => (
              <rect
                key={o.id}
                x={o.x - o.halfW}
                y={o.z - o.halfD}
                width={o.halfW * 2}
                height={o.halfD * 2}
                fill={o.kind === 'low-cover' ? '#64748b' : '#475569'}
              />
            ))}
            {hud.flags.map((f) => (
              <g key={f.id}>
                <circle
                  cx={f.x}
                  cy={f.z}
                  r={f.radius}
                  fill={
                    f.owner === 'allies'
                      ? 'rgba(132,204,22,0.22)'
                      : f.owner === 'axis'
                        ? 'rgba(239,68,68,0.22)'
                        : 'rgba(226,232,240,0.12)'
                  }
                  stroke={
                    f.contested
                      ? '#facc15'
                      : f.owner === 'allies'
                        ? '#a3e635'
                        : f.owner === 'axis'
                          ? '#f87171'
                          : '#cbd5e1'
                  }
                  strokeWidth={1.6}
                />
                <text
                  x={f.x}
                  y={f.z + 3}
                  textAnchor="middle"
                  fill="#ffffff"
                  fontSize="9"
                  fontWeight="bold"
                >
                  {f.label}
                </text>
              </g>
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
                        x2={Math.sin(reticle.cameraYaw) * 24}
                        y2={Math.cos(reticle.cameraYaw) * 24}
                        stroke="#facc15"
                        strokeWidth={1.8}
                        strokeOpacity={0.8}
                      />
                    )}
                    <circle
                      r={isSelf ? 4.4 : 3.4}
                      fill={isSelf ? '#facc15' : t.team === 'allies' ? '#a3e635' : '#f87171'}
                      stroke="#020617"
                      strokeWidth={1}
                    />
                  </g>
                );
              })}
          </svg>
        </div>

        {/* Waiting / Countdown / Respawn Class Selector Overlays */}
        {hud.status === 'waiting' &&
          !matchSummary &&
          renderClassPicker(
            activeRoom.team,
            hud.pendingClass,
            'Esperando jugadores mínimos...',
            'La partida sin bots está pausada hasta que haya al menos 1 jugador por bando. Mientras tanto, elegí tu tanque (teclas 1-4):'
          )}

        {hud.status === 'countdown' &&
          !matchSummary &&
          renderClassPicker(
            activeRoom.team,
            hud.pendingClass,
            `¡LA BATALLA INICIA EN ${hud.countdownRemaining}s!`,
            `Mapa: ${mapDef.name} · Elegí tu clase antes de desplegar (teclas 1-4, tu tanque 3D cambia en vivo):`
          )}

        {isPlaying &&
          !hud.alive &&
          !matchSummary &&
          renderClassPicker(
            activeRoom.team,
            hud.pendingClass,
            `Tanque destruido · Reapareciendo en ${Math.ceil(hud.respawn)}s`,
            'Podés cambiar de clase (teclas 1-4) antes de volver a entrar al campo de batalla:'
          )}

        {matchSummary && (
          <div style={styles.overlayCenter}>
            <h2 style={{ marginTop: 0 }}>
              {matchSummary.winner === 'draw'
                ? 'Empate táctico'
                : `Victoria ${teamLabel(matchSummary.winner)}`}
            </h2>
            <p style={{ fontSize: 18, fontWeight: 700 }}>
              Aliados {matchSummary.alliesScore} — Eje {matchSummary.axisScore}
            </p>
            <div style={{ textAlign: 'left', fontSize: 13, marginBottom: 16 }}>
              {matchSummary.players.map((p) => (
                <div
                  key={p.id}
                  style={{ display: 'flex', justifyContent: 'space-between', gap: 18, padding: '2px 0' }}
                >
                  <span style={{ color: teamColor(p.team) }}>
                    {p.name} ({TANK_CLASSES[p.tankClass].label}) {p.isBot ? 'IA' : ''}
                  </span>
                  <span style={{ color: '#cbd5e1' }}>
                    {p.kills}K/{p.deaths}D · {p.damageDealt} DMG · {p.bounces} Reb.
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

        {isAdmin && adminOpen && (
          <AdminModal
            config={balanceConfig}
            notice={adminNotice}
            onSave={(cfg) => wsRef.current?.send({ type: 'admin_save_config', config: cfg })}
            onReset={() => wsRef.current?.send({ type: 'admin_reset_config' })}
            onClose={() => setAdminOpen(false)}
          />
        )}
      </div>
    );
  }

  // 3. Upgraded Tactical Lobby / Hangar
  return (
    <div style={styles.page}>
      <div style={styles.lobbyShell}>
        <div style={styles.lobbyHeader}>
          <div>
            <div style={{ display: 'flex', alignItems: 'center', gap: 10 }}>
              <h1 style={{ margin: 0, fontSize: 26, letterSpacing: 0.8 }}>IRONGRID 3D</h1>
              <span style={styles.brandBadge}>WUNDERWAFFE · EJE vs ALIADOS</span>
            </div>
            <div style={{ fontSize: 13, color: '#94a3b8', marginTop: 4 }}>
              Piloto: <strong style={{ color: '#f8fafc' }}>{session.callsign}</strong> ({session.email}) ·
              Servidor:{' '}
              <span style={{ color: wsConnected ? '#34d399' : '#f87171', fontWeight: 600 }}>
                {wsConnected ? `Online (${pingMs} ms)` : 'Conectando...'}
              </span>
            </div>
          </div>
          <div style={{ display: 'flex', gap: 8, alignItems: 'center' }}>
            {isAdmin && (
              <button
                type="button"
                onClick={() => setAdminOpen(true)}
                style={{ ...styles.tabActive, borderColor: '#facc15', color: '#fef08a' }}
              >
                ⚙️ Panel Admin
              </button>
            )}
            <button type="button" onClick={handleLogout} style={styles.tab}>
              Cerrar sesión
            </button>
          </div>
        </div>

        {wsError && <div style={{ color: '#f87171', marginBottom: 12 }}>{wsError}</div>}

        <div style={styles.lobbyGrid}>
          {/* Left: Create & Join Rooms */}
          <div style={{ display: 'flex', flexDirection: 'column', gap: 14 }}>
            <div style={styles.section}>
              <h3 style={{ margin: '0 0 10px' }}>Desplegar nueva batalla</h3>

              {/* Game Mode + Map Selector */}
              <div style={{ display: 'grid', gridTemplateColumns: '1fr 1fr', gap: 8, marginBottom: 10 }}>
                <button
                  type="button"
                  onClick={() => {
                    setNewGameType('capture');
                    setNewRoomName(`Valle de Banderas ${newRoomMode}`);
                  }}
                  style={newGameType === 'capture' ? styles.tabActive : styles.tab}
                >
                  <div><strong>🚩 Captura de Banderas</strong></div>
                  <div style={{ fontSize: 11, opacity: 0.85 }}>Mapa: Valle de Banderas (A/B/C)</div>
                </button>
                <button
                  type="button"
                  onClick={() => {
                    setNewGameType('elimination');
                    setNewRoomName(`Fortaleza ${newRoomMode}`);
                  }}
                  style={newGameType === 'elimination' ? styles.tabActive : styles.tab}
                >
                  <div><strong>💥 Eliminación</strong></div>
                  <div style={{ fontSize: 11, opacity: 0.85 }}>Mapa: Fortaleza Central</div>
                </button>
              </div>

              {/* Team Size Selector */}
              <div style={{ display: 'flex', gap: 8, marginBottom: 12 }}>
                {(['2v2', '1v1', '7v7'] as const).map((m) => (
                  <button
                    key={m}
                    type="button"
                    onClick={() => {
                      setNewRoomMode(m);
                      setNewRoomName(
                        `${newGameType === 'capture' ? 'Valle de Banderas' : 'Fortaleza'} ${m}`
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
                      gameType: newGameType,
                      mapId: newGameType === 'capture' ? 'flag_valley' : 'fortress',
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
                Completar con Bots IA (sin bots, la partida se pausa hasta juntar mínimo 1 por bando)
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
                  Sin salas en curso. Creá una partida de Captura de Banderas o Eliminación arriba.
                </p>
              ) : (
                <div style={{ display: 'flex', flexDirection: 'column', gap: 8 }}>
                  {rooms.map((r) => (
                    <div key={r.roomId} style={styles.roomRow}>
                      <div>
                        <div style={{ display: 'flex', alignItems: 'center', gap: 6 }}>
                          <span style={styles.modeTag}>
                            {r.gameType === 'capture' ? '🚩' : '💥'} {r.mode.toUpperCase()}
                          </span>
                          <strong>{r.name}</strong>
                        </div>
                        <div style={{ fontSize: 12, color: '#94a3b8', marginTop: 3 }}>
                          {MAPS[r.mapId].name} · Aliados {r.alliesCount}/{r.maxPerTeam} · Eje {r.axisCount}/{r.maxPerTeam} · Humanos: {r.humanCount}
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

          {/* Right: 4 Wunderwaffe Classes Guide + Leaderboard */}
          <div style={{ display: 'flex', flexDirection: 'column', gap: 14 }}>
            <div style={styles.section}>
              <h3 style={{ margin: '0 0 8px' }}>4 Clases Wunderwaffe (Eje / Aliados)</h3>
              <div style={{ display: 'flex', flexDirection: 'column', gap: 8, fontSize: 12, color: '#cbd5e1' }}>
                <div>
                  <strong style={{ color: '#38bdf8' }}>Ligero</strong> (Kugelblitz / Gyro-Strike): Torreta esférica, altísima velocidad y cadencia. Penetra laterales de Mediano/TD y solo retaguardia de Pesados.
                </div>
                <div>
                  <strong style={{ color: '#fb923c' }}>Mediano</strong> (Panzer-Wurf E-45 / T69-Calliope): Blindaje inclinado + <strong>salva de 5 cohetes [F / Click Der.]</strong>.
                </div>
                <div>
                  <strong style={{ color: '#f87171' }}>Pesado</strong> (VK-45P Koloss / TOG-W Leviathan): Blindaje recto grueso, torreta adelantada, aguanta Medianos de frente, lento y letal.
                </div>
                <div>
                  <strong style={{ color: '#a3e635' }}>Cazatanques</strong> (StuG-X Viper / SU-85X Molot): Sin torreta, blindaje muy inclinado, <strong>perfora Pesados de frente</strong> con mínima caída balística.
                </div>
              </div>
            </div>

            <div style={styles.section}>
              <h3 style={{ margin: '0 0 8px' }}>Ranking Global (DynamoDB)</h3>
              {leaderboard.length === 0 ? (
                <p style={{ color: '#94a3b8', fontSize: 13, margin: 0 }}>
                  Completá una partida para registrar tus victorias y eliminaciones.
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

      {isAdmin && adminOpen && (
        <AdminModal
          config={balanceConfig}
          notice={adminNotice}
          onSave={(cfg) => wsRef.current?.send({ type: 'admin_save_config', config: cfg })}
          onReset={() => wsRef.current?.send({ type: 'admin_reset_config' })}
          onClose={() => setAdminOpen(false)}
        />
      )}
    </div>
  );
}

const styles: Record<string, React.CSSProperties> = {
  page: {
    minHeight: '100vh',
    display: 'flex',
    alignItems: 'center',
    justifyContent: 'center',
    background: 'radial-gradient(circle at top, #1e293b 0%, #0b1120 55%, #020617 100%)',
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
    maxWidth: 1020,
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
    gridTemplateColumns: 'repeat(auto-fit, minmax(340px, 1fr))',
    gap: 16,
  },
  brandBadge: {
    display: 'inline-block',
    fontSize: 11,
    fontWeight: 700,
    letterSpacing: 1,
    padding: '3px 8px',
    borderRadius: 999,
    background: 'rgba(56, 189, 248, 0.14)',
    border: '1px solid rgba(56, 189, 248, 0.45)',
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
  flagPill: {
    display: 'flex',
    alignItems: 'center',
    gap: 5,
    padding: '3px 9px',
    borderRadius: 6,
    color: '#ffffff',
    fontSize: 12,
    fontWeight: 800,
    border: '1px solid rgba(255,255,255,0.2)',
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
    padding: '8px 12px',
    borderRadius: 8,
    border: '1px solid #475569',
    background: 'transparent',
    color: '#cbd5e1',
    cursor: 'pointer',
    fontSize: 13,
    textAlign: 'left',
  },
  tabActive: {
    padding: '8px 12px',
    borderRadius: 8,
    border: '1px solid #38bdf8',
    background: 'rgba(14, 165, 233, 0.22)',
    color: '#f8fafc',
    fontWeight: 700,
    cursor: 'pointer',
    fontSize: 13,
    textAlign: 'left',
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
    flexWrap: 'wrap',
    gap: 8,
    background: 'rgba(2, 6, 23, 0.84)',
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
    width: 325,
    background: 'rgba(2, 6, 23, 0.86)',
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
    background: 'rgba(15, 23, 42, 0.85)',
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
    fontWeight: 700,
  },
  lockHint: {
    position: 'absolute',
    top: 66,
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
    top: 110,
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
    background: 'rgba(2, 6, 23, 0.84)',
    border: '1px solid rgba(148, 163, 184, 0.3)',
    borderRadius: 6,
    padding: '4px 12px',
    fontSize: 13,
    fontWeight: 700,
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
  classOverlay: {
    position: 'absolute',
    zIndex: 50,
    top: '50%',
    left: '50%',
    transform: 'translate(-50%, -50%)',
    background: 'rgba(2, 6, 23, 0.92)',
    border: '1px solid #475569',
    borderRadius: 14,
    padding: 22,
    textAlign: 'center',
    color: '#f8fafc',
    fontFamily: 'system-ui, sans-serif',
    width: 'min(92vw, 840px)',
    boxShadow: '0 25px 70px rgba(0,0,0,0.7)',
  },
  classGrid: {
    display: 'grid',
    gridTemplateColumns: 'repeat(auto-fit, minmax(175px, 1fr))',
    gap: 10,
    textAlign: 'left',
  },
  classCard: {
    border: '2px solid',
    borderRadius: 10,
    padding: 12,
    cursor: 'pointer',
    color: '#f8fafc',
    display: 'flex',
    flexDirection: 'column',
  },
  statGrid: {
    display: 'grid',
    gridTemplateColumns: '1fr 1fr',
    gap: 3,
    fontSize: 11,
    color: '#cbd5e1',
    borderTop: '1px solid #1e293b',
    paddingTop: 6,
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
    minWidth: 340,
  },
};
