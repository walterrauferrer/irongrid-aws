import React, { useEffect, useRef, useState } from 'react';
import type {
  MatchSummary,
  RoomSummary,
  ServerMessage,
  TankState,
  Team,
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
import { TankScene } from './game/TankScene';

interface LeaderboardRow {
  callsign: string;
  wins: number;
  kills: number;
  deaths: number;
  matches: number;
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
  const [newRoomName, setNewRoomName] = useState('Duelo 1v1');
  const [withBot, setWithBot] = useState(false);
  const [activeRoom, setActiveRoom] = useState<{
    roomId: string;
    roomName: string;
    team: Team;
  } | null>(null);
  const [pingMs, setPingMs] = useState(0);
  const [hud, setHud] = useState({
    status: 'waiting' as 'waiting' | 'playing' | 'finished',
    timeRemaining: 180,
    blueScore: 0,
    orangeScore: 0,
    hp: 100,
    maxHp: 100,
    reload: 0,
    alive: true,
    respawn: 0,
    tanksCount: 0,
  });
  const [matchSummary, setMatchSummary] = useState<MatchSummary | null>(null);
  const [leaderboard, setLeaderboard] = useState<LeaderboardRow[]>([]);
  const [wsError, setWsError] = useState('');

  const wsRef = useRef<GameWsClient | null>(null);
  const sceneRef = useRef<TankScene | null>(null);
  const canvasHostRef = useRef<HTMLDivElement | null>(null);
  const playerIdRef = useRef('');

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

  const fetchLeaderboard = async (): Promise<void> => {
    try {
      const res = await fetch('/api/leaderboard');
      if (res.ok) {
        const data = (await res.json()) as { items?: LeaderboardRow[] };
        if (Array.isArray(data.items)) setLeaderboard(data.items);
      }
    } catch {
      // Optional in local dev before API is started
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
            setActiveRoom({ roomId: msg.roomId, roomName: msg.roomName, team: msg.team });
            break;
          case 'state': {
            sceneRef.current?.applyServerState(msg.tanks, msg.projectiles, msg.events);
            const me = msg.tanks.find((t: TankState) => t.id === playerIdRef.current);
            setHud({
              status: msg.status,
              timeRemaining: msg.timeRemaining,
              blueScore: msg.blueScore,
              orangeScore: msg.orangeScore,
              hp: me?.hp ?? 0,
              maxHp: me?.maxHp ?? 100,
              reload: me?.reloadRemaining ?? 0,
              alive: me?.alive ?? false,
              respawn: me?.respawnRemaining ?? 0,
              tanksCount: msg.tanks.length,
            });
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
    const scene = new TankScene(canvasHostRef.current, playerId, (input) => {
      wsRef.current?.send({ type: 'input', input });
    });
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

  if (!config) {
    return <div style={styles.center}>Cargando configuración...</div>;
  }

  const isCognito = Boolean(config.userPoolId && config.userPoolClientId);

  // 1. Auth screen
  if (!session) {
    return (
      <div style={styles.page}>
        <div style={styles.card}>
          <h1 style={{ margin: '0 0 6px', fontSize: 28 }}>IronGrid 3D</h1>
          <p style={{ margin: '0 0 18px', color: '#94a3b8', fontSize: 14 }}>
            Batalla de tanques 3D online sobre AWS ·{' '}
            {isCognito ? 'Autenticación Amazon Cognito' : 'Modo Local Dev'}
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
        </div>
      </div>
    );
  }

  // 2. Active 3D Match View
  if (activeRoom) {
    return (
      <div style={{ position: 'relative', width: '100vw', height: '100vh', overflow: 'hidden' }}>
        <div ref={canvasHostRef} style={{ width: '100%', height: '100%' }} />

        {/* Top HUD */}
        <div style={styles.hudTop}>
          <div style={{ display: 'flex', alignItems: 'center', gap: 14 }}>
            <span style={{ color: '#38bdf8', fontWeight: 700 }}>AZUL {hud.blueScore}</span>
            <span style={{ color: '#94a3b8' }}>vs</span>
            <span style={{ color: '#fb923c', fontWeight: 700 }}>NARANJA {hud.orangeScore}</span>
            <span style={styles.badge}>
              {hud.status === 'waiting'
                ? 'Esperando rival...'
                : `${Math.floor(hud.timeRemaining / 60)}:${String(hud.timeRemaining % 60).padStart(2, '0')}`}
            </span>
          </div>
          <div style={{ display: 'flex', alignItems: 'center', gap: 12, fontSize: 13 }}>
            <span>Sala: {activeRoom.roomName}</span>
            <span>Tanques: {hud.tanksCount}</span>
            <span>Ping: {pingMs} ms</span>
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

        {/* Bottom HUD */}
        <div style={styles.hudBottom}>
          <div>
            <div style={{ fontSize: 12, color: '#94a3b8' }}>
              HP: {hud.hp}/{hud.maxHp} ·{' '}
              {hud.reload > 0 ? `Recargando ${hud.reload.toFixed(1)}s` : 'LISTO PARA DISPARAR'}
            </div>
            <div style={{ width: 220, height: 10, background: '#1e293b', borderRadius: 4, marginTop: 4 }}>
              <div
                style={{
                  width: `${Math.max(0, (hud.hp / hud.maxHp) * 100)}%`,
                  height: '100%',
                  background: hud.hp > 50 ? '#22c55e' : hud.hp > 25 ? '#f59e0b' : '#ef4444',
                  borderRadius: 4,
                }}
              />
            </div>
          </div>
          <div style={{ fontSize: 12, color: '#cbd5e1' }}>
            WASD: Mover chasis · Mouse: Apuntar torreta · Q/E: Elevación cañón · Click / Espacio: Disparar
          </div>
        </div>

        {!hud.alive && !matchSummary && (
          <div style={styles.overlayCenter}>
            <h2>Tanque destruido</h2>
            <p>Reapareciendo en {Math.ceil(hud.respawn)}s...</p>
          </div>
        )}

        {matchSummary && (
          <div style={styles.overlayCenter}>
            <h2 style={{ marginTop: 0 }}>
              {matchSummary.winner === 'draw'
                ? 'Empate'
                : `Victoria equipo ${matchSummary.winner === 'blue' ? 'AZUL' : 'NARANJA'}`}
            </h2>
            <p>
              Marcador final: Azul {matchSummary.blueScore} — Naranja {matchSummary.orangeScore}
            </p>
            <button
              type="button"
              onClick={() => {
                wsRef.current?.send({ type: 'leave_room' });
                setActiveRoom(null);
              }}
              style={styles.primaryBtn}
            >
              Volver al Lobby
            </button>
          </div>
        )}
      </div>
    );
  }

  // 3. Lobby View (Create / Join 1v1)
  return (
    <div style={styles.page}>
      <div style={{ ...styles.card, maxWidth: 760, width: '95%' }}>
        <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', marginBottom: 16 }}>
          <div>
            <h1 style={{ margin: 0, fontSize: 24 }}>IronGrid — Lobby 1vs1</h1>
            <div style={{ fontSize: 13, color: '#94a3b8' }}>
              Piloto: <strong>{session.callsign}</strong> ({session.email}) · Servidor:{' '}
              <span style={{ color: wsConnected ? '#34d399' : '#f87171' }}>
                {wsConnected ? `Conectado (${pingMs} ms)` : 'Desconectado'}
              </span>
            </div>
          </div>
          <button type="button" onClick={handleLogout} style={styles.tab}>
            Cerrar sesión
          </button>
        </div>

        {wsError && <div style={{ color: '#f87171', marginBottom: 12 }}>{wsError}</div>}

        {/* Create room */}
        <div style={styles.section}>
          <h3 style={{ margin: '0 0 10px' }}>Crear nueva partida 1vs1</h3>
          <div style={{ display: 'flex', gap: 10, flexWrap: 'wrap', alignItems: 'center' }}>
            <input
              type="text"
              value={newRoomName}
              onChange={(e) => setNewRoomName(e.target.value)}
              placeholder="Nombre de sala"
              style={{ ...styles.input, flex: 1, minWidth: 180 }}
            />
            <label style={{ display: 'flex', alignItems: 'center', gap: 6, fontSize: 13, color: '#cbd5e1' }}>
              <input
                type="checkbox"
                checked={withBot}
                onChange={(e) => setWithBot(e.target.checked)}
              />
              Incluir 1 Bot de práctica
            </label>
            <button
              type="button"
              disabled={!wsConnected}
              onClick={() =>
                wsRef.current?.send({
                  type: 'create_room',
                  name: newRoomName,
                  withBot,
                  callsign: session.callsign,
                })
              }
              style={styles.primaryBtn}
            >
              Crear y entrar
            </button>
          </div>
        </div>

        {/* Active rooms list */}
        <div style={styles.section}>
          <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', marginBottom: 10 }}>
            <h3 style={{ margin: 0 }}>Partidas activas ({rooms.length})</h3>
            <button
              type="button"
              onClick={() => wsRef.current?.send({ type: 'list_rooms' })}
              style={styles.tab}
            >
              Actualizar
            </button>
          </div>

          {rooms.length === 0 ? (
            <p style={{ color: '#94a3b8', fontSize: 14, margin: 0 }}>
              No hay salas activas todavía. ¡Creá la primera partida 1vs1 arriba!
            </p>
          ) : (
            <div style={{ display: 'flex', flexDirection: 'column', gap: 8 }}>
              {rooms.map((r) => (
                <div key={r.roomId} style={styles.roomRow}>
                  <div>
                    <strong>{r.name}</strong>{' '}
                    <span style={{ color: '#94a3b8', fontSize: 12 }}>({r.roomId})</span>
                    <div style={{ fontSize: 12, color: '#cbd5e1' }}>
                      Azul {r.blueCount}/{r.maxPerTeam} · Naranja {r.orangeCount}/{r.maxPerTeam} · Humanos: {r.humanCount}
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

        {/* Leaderboard from Serverless API */}
        {leaderboard.length > 0 && (
          <div style={styles.section}>
            <h3 style={{ margin: '0 0 8px' }}>Ranking Global (DynamoDB)</h3>
            <div style={{ fontSize: 13, display: 'flex', flexDirection: 'column', gap: 4 }}>
              {leaderboard.slice(0, 5).map((row, idx) => (
                <div key={`${row.callsign}-${idx}`} style={{ display: 'flex', justifyContent: 'space-between' }}>
                  <span>
                    #{idx + 1} {row.callsign}
                  </span>
                  <span style={{ color: '#94a3b8' }}>
                    {row.wins}V · {row.kills}K / {row.deaths}D ({row.matches} partidas)
                  </span>
                </div>
              ))}
            </div>
          </div>
        )}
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
    background: 'radial-gradient(circle at top, #1e293b, #020617)',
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
  card: {
    background: 'rgba(15, 23, 42, 0.92)',
    border: '1px solid #334155',
    borderRadius: 12,
    padding: 24,
    width: '100%',
    maxWidth: 420,
    boxShadow: '0 20px 50px rgba(0,0,0,0.5)',
  },
  section: {
    background: 'rgba(30, 41, 59, 0.55)',
    border: '1px solid #334155',
    borderRadius: 8,
    padding: 14,
    marginBottom: 14,
  },
  input: {
    padding: '10px 12px',
    borderRadius: 6,
    border: '1px solid #475569',
    background: '#0f172a',
    color: '#f8fafc',
    fontSize: 14,
  },
  primaryBtn: {
    padding: '10px 16px',
    borderRadius: 6,
    border: 'none',
    background: '#2563eb',
    color: '#fff',
    fontWeight: 600,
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
    padding: '8px 14px',
    borderRadius: 6,
    border: '1px solid #475569',
    background: 'transparent',
    color: '#cbd5e1',
    cursor: 'pointer',
  },
  tabActive: {
    padding: '8px 14px',
    borderRadius: 6,
    border: '1px solid #38bdf8',
    background: '#0369a1',
    color: '#fff',
    fontWeight: 600,
    cursor: 'pointer',
  },
  roomRow: {
    display: 'flex',
    justifyContent: 'space-between',
    alignItems: 'center',
    padding: '10px 12px',
    background: '#0f172a',
    borderRadius: 6,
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
    background: 'rgba(2, 6, 23, 0.78)',
    border: '1px solid #334155',
    borderRadius: 8,
    padding: '10px 16px',
    color: '#f8fafc',
    fontFamily: 'system-ui, sans-serif',
  },
  hudBottom: {
    position: 'absolute',
    bottom: 12,
    left: 12,
    right: 12,
    display: 'flex',
    justifyContent: 'space-between',
    alignItems: 'center',
    background: 'rgba(2, 6, 23, 0.78)',
    border: '1px solid #334155',
    borderRadius: 8,
    padding: '10px 16px',
    color: '#f8fafc',
    fontFamily: 'system-ui, sans-serif',
  },
  badge: {
    background: '#1e293b',
    border: '1px solid #475569',
    borderRadius: 6,
    padding: '3px 8px',
    fontSize: 13,
  },
  overlayCenter: {
    position: 'absolute',
    top: '50%',
    left: '50%',
    transform: 'translate(-50%, -50%)',
    background: 'rgba(2, 6, 23, 0.9)',
    border: '1px solid #475569',
    borderRadius: 12,
    padding: 24,
    textAlign: 'center',
    color: '#f8fafc',
    fontFamily: 'system-ui, sans-serif',
  },
};
