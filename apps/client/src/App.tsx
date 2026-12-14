import React, { useCallback, useEffect, useRef, useState } from 'react';
import {
  MAPS,
  MAPS_BY_GAME_TYPE,
  SUPER_ADMIN_EMAIL,
  TANK_CLASSES,
  createDefaultBalanceConfig,
  createHealthyModules,
  getEffectiveTankSpec,
  type ChatMessage,
  type FlagState,
  type GameBalanceConfig,
  type GameType,
  type HitEvent,
  type LeaderboardClassFilter,
  type LeaderboardModeFilter,
  type LeaderboardRow,
  type LeaderboardSortBy,
  type MapId,
  type MatchLength,
  type MatchSummary,
  type ModuleName,
  type ModuleStatus,
  type PresenceStats,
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
import { ConnectionOverlay } from './ConnectionOverlay';
import {
  completeTotpSignIn,
  confirmForgotPassword,
  confirmSignUpCode,
  createGuestSession,
  getRememberMePreference,
  loadRuntimeConfig,
  restoreSession,
  signInEmail,
  signOut,
  signUpEmail,
  startForgotPassword,
  type AuthSession,
  type RuntimeConfig,
} from './auth';
import { LeaderboardPanel } from './LeaderboardPanel';
import { MobileControls } from './MobileControls';
import { ProfilePanel } from './ProfilePanel';
import {
  RETICLE_THEMES,
  TANK_CAMOS,
  loadPlayerPreferences,
  savePlayerPreferences,
  type PlayerPreferences,
  type ReticleThemeId,
  type TankCamoId,
} from './playerPrefs';
import {
  IconCrosshair,
  IconFlag,
  IconPhone,
  IconRadar,
  IconRocket,
  IconSettings,
  IconShield,
  IconSound,
  IconTank,
  IconTelemetry,
  IconTrophy,
  IconWrench,
} from './TacticalIcons';
import { TankDamageDiagram } from './TankDamageDiagram';
import { TankGaragePreview } from './TankGaragePreview';
import { reportClientError } from './game/errorTelemetry';
import { GameWsClient, type WsConnectionInfo } from './game/wsClient';
import { SoundEngine } from './game/soundEngine';
import { TankScene, type ReticleTelemetry } from './game/TankScene';

interface AnalyticsData {
  region: string;
  totalMatches: number;
  totalKills: number;
  totalDamage: number;
  totalBounces: number;
  totalFlagsCaptured: number;
  alliesWins: number;
  axisWins: number;
  avgDurationSeconds: number;
  estimatedCostPerHourUsd: number;
}

interface CombatFeedItem {
  id: number;
  baseText: string;
  text: string;
  count: number;
  color: string;
  ts: number;
}

interface KillFeedItem {
  id: number;
  attackerName: string;
  attackerTeam: Team;
  attackerUnit: string;
  targetName: string;
  targetTeam: Team;
  targetUnit: string;
}

interface DamageIndicator {
  id: number;
  worldAngle: number; // atan2(attackerX - myX, attackerZ - myZ)
}

interface FeedbackItem {
  reportId: string;
  kind: 'bug' | 'suggestion';
  category: string;
  title: string;
  message: string;
  callsign: string;
  email: string;
  viewport: string;
  createdAt: string;
}

function matchLengthLabel(length: MatchLength): string {
  if (length === 'war') return 'GUERRA';
  if (length === 'battle') return 'BATALLA';
  return 'BLITZ';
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

function penColor(
  status: ReticleTelemetry['aimPenStatus'],
  reloaded: boolean,
  defaultReadyColor = '#4ade80'
): string {
  if (status === 'pen') return '#4ade80';
  if (status === 'risk') return '#facc15';
  if (status === 'bounce') return '#ef4444';
  return reloaded ? defaultReadyColor : '#f59e0b';
}

export function App(): React.ReactElement {
  const [config, setConfig] = useState<RuntimeConfig | null>(null);
  const [session, setSession] = useState<AuthSession | null>(null);
  const [authTab, setAuthTab] = useState<
    'login' | 'signup' | 'confirm' | 'totp' | 'forgot' | 'forgot_confirm'
  >('login');
  const [email, setEmail] = useState('');
  const [password, setPassword] = useState('');
  const [callsign, setCallsign] = useState('');
  const [confirmCode, setConfirmCode] = useState('');
  const [rememberMe, setRememberMe] = useState<boolean>(() => getRememberMePreference());
  const [authMsg, setAuthMsg] = useState('');
  const [authError, setAuthError] = useState('');
  const [busy, setBusy] = useState(false);

  // Lobby & Hangar state
  const [lobbyTab, setLobbyTab] = useState<'garage' | 'leaderboard' | 'profile' | 'analytics'>('garage');
  const [playerPrefs, setPlayerPrefs] = useState<PlayerPreferences>(() => loadPlayerPreferences());
  const [previewTeam, setPreviewTeam] = useState<Team>('axis');
  const [previewClass, setPreviewClass] = useState<TankClass>('medium');
  const [wsInfo, setWsInfo] = useState<WsConnectionInfo>({
    connected: false,
    phase: 'connecting',
    attempt: 0,
  });
  const wsConnected = wsInfo.connected;
  const [webglLost, setWebglLost] = useState(false);
  const [apiError, setApiError] = useState('');
  const [playerId, setPlayerId] = useState('');
  const [isAdmin, setIsAdmin] = useState(false);
  const [balanceConfig, setBalanceConfig] = useState<GameBalanceConfig>(() =>
    createDefaultBalanceConfig()
  );
  const [adminOpen, setAdminOpen] = useState(false);
  const [adminNotice, setAdminNotice] = useState('');
  const [rooms, setRooms] = useState<RoomSummary[]>([]);
  const [presence, setPresence] = useState<PresenceStats>({
    onlineCount: 0,
    inLobbyCount: 0,
    inMatchCount: 0,
  });
  const [lobbyChat, setLobbyChat] = useState<ChatMessage[]>([]);
  const [roomChat, setRoomChat] = useState<ChatMessage[]>([]);
  const [lobbyChatInput, setLobbyChatInput] = useState('');
  const [battleChatInput, setBattleChatInput] = useState('');
  const [battleChatOpen, setBattleChatOpen] = useState(false);
  const [battleOptionsOpen, setBattleOptionsOpen] = useState(false);
  const [chatNotice, setChatNotice] = useState('');
  const [inviteToast, setInviteToast] = useState('');
  const [scoreboardOpen, setScoreboardOpen] = useState(false);
  const [guestQueue, setGuestQueue] = useState<{
    position: number;
    totalWaiting: number;
    maxSlots: number;
  } | null>(null);
  const [killFeed, setKillFeed] = useState<KillFeedItem[]>([]);
  const [damageIndicators, setDamageIndicators] = useState<DamageIndicator[]>([]);
  const [portraitDismissed, setPortraitDismissed] = useState(false);
  const [isPortrait, setIsPortrait] = useState<boolean>(() =>
    typeof window !== 'undefined' ? window.innerHeight > window.innerWidth : false
  );
  const [newRoomName, setNewRoomName] = useState('Valle de Banderas 2v2');
  const [newRoomMode, setNewRoomMode] = useState<RoomMode>('2v2');
  const [newMatchLength, setNewMatchLength] = useState<MatchLength>('blitz');
  const [newGameType, setNewGameType] = useState<GameType>('capture');
  const [newMapId, setNewMapId] = useState<MapId>('flag_valley');
  const [fillBots, setFillBots] = useState(true);
  const [waitInLobby, setWaitInLobby] = useState(false);
  const [activeRoom, setActiveRoom] = useState<{
    roomId: string;
    roomName: string;
    mode: RoomMode;
    matchLength: MatchLength;
    gameType: GameType;
    mapId: MapId;
    team: Team;
    hostId: string;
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
    speedKmh: 0,
    aimPenStatus: 'none',
    aimDistanceM: 0,
    aimTargetName: '',
    aimTargetClass: '',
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
    hp: 420,
    maxHp: 420,
    reload: 0,
    reloadTotal: 3.6,
    rocketCooldown: 0,
    repairCooldown: 0,
    modules: createHealthyModules() as TankModules,
    alive: true,
    respawn: 0,
    spawnProtection: 0,
    bounces: 0,
    damageDealt: 0,
    damageBlocked: 0,
    flagsCaptured: 0,
    flags: [] as FlagState[],
    tanks: [] as TankState[],
  });
  const [combatFeed, setCombatFeed] = useState<CombatFeedItem[]>([]);
  const [matchSummary, setMatchSummary] = useState<MatchSummary | null>(null);

  // Leaderboard, Personal Profile Stats, Feedback & Analytics state
  const [lbMode, setLbMode] = useState<LeaderboardModeFilter>('all');
  const [lbClass, setLbClass] = useState<LeaderboardClassFilter>('all');
  const [lbSort, setLbSort] = useState<LeaderboardSortBy>('damage');
  const [lbLoading, setLbLoading] = useState(false);
  const [leaderboard, setLeaderboard] = useState<LeaderboardRow[]>([]);
  const [personalStats, setPersonalStats] = useState<LeaderboardRow | null>(null);
  const [analytics, setAnalytics] = useState<AnalyticsData | null>(null);
  const [feedbackOpen, setFeedbackOpen] = useState(false);
  const [fbKind, setFbKind] = useState<'bug' | 'suggestion'>('bug');
  const [fbCategory, setFbCategory] = useState<'gameplay' | 'ui' | 'mobile' | 'balance' | 'other'>('gameplay');
  const [fbTitle, setFbTitle] = useState('');
  const [fbMessage, setFbMessage] = useState('');
  const [fbBusy, setFbBusy] = useState(false);
  const [fbStatus, setFbStatus] = useState('');
  const [fbError, setFbError] = useState('');
  const [feedbackList, setFeedbackList] = useState<FeedbackItem[]>([]);
  const [feedbackLoading, setFeedbackLoading] = useState(false);
  const [wsError, setWsError] = useState('');
  const detectTouch = (): boolean =>
    typeof window !== 'undefined'
      ? window.matchMedia('(pointer: coarse)').matches ||
        'ontouchstart' in window ||
        (typeof navigator !== 'undefined' && navigator.maxTouchPoints > 0)
      : false;
  const [isTouchDevice, setIsTouchDevice] = useState<boolean>(detectTouch);
  const [touchControlsOverride, setTouchControlsOverride] = useState<boolean | null>(null);
  const [isCompact, setIsCompact] = useState<boolean>(() =>
    typeof window !== 'undefined' ? window.innerWidth < 920 || window.innerHeight < 540 : false
  );

  useEffect(() => {
    const onResize = (): void => {
      setIsCompact(window.innerWidth < 920 || window.innerHeight < 540);
      setIsTouchDevice(detectTouch());
      setIsPortrait(window.innerHeight > window.innerWidth);
    };
    window.addEventListener('resize', onResize);
    return () => window.removeEventListener('resize', onResize);
  }, []);

  const wsRef = useRef<GameWsClient | null>(null);
  const sceneRef = useRef<TankScene | null>(null);
  const soundRef = useRef<SoundEngine | null>(null);
  const canvasHostRef = useRef<HTMLDivElement | null>(null);
  const gunReticleRef = useRef<HTMLDivElement | null>(null);
  const battleChatInputRef = useRef<HTMLInputElement | null>(null);
  const lobbyChatListRef = useRef<HTMLDivElement | null>(null);
  const roomChatListRef = useRef<HTMLDivElement | null>(null);
  const lastHudUpdateRef = useRef(0);
  const playerIdRef = useRef('');
  const activeRoomRef = useRef(activeRoom);
  const previewClassRef = useRef(previewClass);
  const feedSeqRef = useRef(0);
  const prevCountdownRef = useRef<number | null>(null);
  const prevRoomStatusRef = useRef<RoomStatus | null>(null);
  const pendingInviteRoomRef = useRef<string | null>(
    typeof window !== 'undefined' ? new URLSearchParams(window.location.search).get('room') : null
  );

  if (!soundRef.current) {
    soundRef.current = new SoundEngine();
  }

  useEffect(() => {
    playerIdRef.current = playerId;
  }, [playerId]);

  useEffect(() => {
    activeRoomRef.current = activeRoom;
  }, [activeRoom]);

  useEffect(() => {
    previewClassRef.current = previewClass;
  }, [previewClass]);

  useEffect(() => {
    sceneRef.current?.setBalanceConfig(balanceConfig);
  }, [balanceConfig]);

  useEffect(() => {
    savePlayerPreferences(playerPrefs);
    const adminAllowed =
      isAdmin ||
      session?.email.trim().toLowerCase() === SUPER_ADMIN_EMAIL ||
      Boolean(session && balanceConfig.adminEmails.includes(session.email.trim().toLowerCase()));
    sceneRef.current?.setPreferences({
      ...playerPrefs,
      tankCamo: adminAllowed ? playerPrefs.tankCamo : 'standard',
    });
  }, [playerPrefs, isAdmin, session, balanceConfig.adminEmails]);

  const toggleFullscreen = useCallback((): void => {
    const orient = screen.orientation as ScreenOrientation & {
      lock?: (orientation: string) => Promise<void>;
      unlock?: () => void;
    };
    if (!document.fullscreenElement) {
      const req = document.documentElement.requestFullscreen?.();
      if (req) {
        void req
          .then(() => {
            if (isTouchDevice || isCompact) {
              void orient?.lock?.('landscape').catch(() => {});
            }
          })
          .catch(() => {});
      }
    } else {
      orient?.unlock?.();
      void document.exitFullscreen?.().catch(() => {});
    }
  }, [isTouchDevice, isCompact]);

  useEffect(() => {
    void (async () => {
      const cfg = await loadRuntimeConfig();
      setConfig(cfg);
      const restored = await restoreSession(cfg);
      if (restored) setSession(restored);
    })();
  }, []);

  const fetchLeaderboard = useCallback(
    async (m = lbMode, c = lbClass, s = lbSort): Promise<void> => {
      setLbLoading(true);
      setApiError('');
      try {
        const res = await fetch(
          `/api/leaderboard?mode=${encodeURIComponent(m)}&tankClass=${encodeURIComponent(c)}&sort=${encodeURIComponent(s)}`
        );
        if (!res.ok) {
          throw new Error(`HTTP ${res.status}`);
        }
        const data = (await res.json()) as { items?: LeaderboardRow[] };
        if (Array.isArray(data.items)) setLeaderboard(data.items);
      } catch (err) {
        const msg = err instanceof Error ? err.message : 'Error de red';
        setApiError(`No se pudo cargar la tabla de posiciones (${msg}).`);
        reportClientError('api_error', `Leaderboard fetch failed: ${msg}`);
      } finally {
        setLbLoading(false);
      }
    },
    [lbMode, lbClass, lbSort]
  );

  const fetchAnalytics = useCallback(async (): Promise<void> => {
    try {
      const res = await fetch('/api/analytics');
      if (!res.ok) throw new Error(`HTTP ${res.status}`);
      setAnalytics((await res.json()) as AnalyticsData);
      setApiError('');
    } catch (err) {
      const msg = err instanceof Error ? err.message : 'Error de red';
      setApiError(`Telemetría AWS temporalmente no disponible (${msg}).`);
      reportClientError('api_error', `Analytics fetch failed: ${msg}`);
    }
  }, []);

  const fetchPersonalStats = useCallback(
    async (activeSession = session, activePid = playerId): Promise<void> => {
      if (!activeSession || activeSession.mode === 'guest') {
        setPersonalStats(null);
        return;
      }
      try {
        if (activeSession.idToken) {
          const res = await fetch('/api/profile', {
            headers: { Authorization: `Bearer ${activeSession.idToken}` },
          });
          if (res.ok) {
            const p = (await res.json()) as {
              playerId?: string;
              callsign?: string;
              wins?: number;
              matches?: number;
              winRate?: number;
              kills?: number;
              deaths?: number;
              damageDealt?: number;
              damageBlocked?: number;
              bounces?: number;
              flagsCaptured?: number;
            };
            const matches = Math.max(0, Number(p.matches || 0));
            const kills = Number(p.kills || 0);
            const deaths = Number(p.deaths || 0);
            const damageDealt = Number(p.damageDealt || 0);
            setPersonalStats({
              playerId: p.playerId || activePid,
              callsign: p.callsign || activeSession.callsign,
              wins: Number(p.wins || 0),
              matches,
              winRate: Number(p.winRate || 0),
              kills,
              deaths,
              kdRatio: deaths > 0 ? Math.round((kills / deaths) * 100) / 100 : kills,
              damageDealt,
              avgDamage: matches > 0 ? Math.round(damageDealt / matches) : 0,
              damageBlocked: Number(p.damageBlocked || 0),
              bounces: Number(p.bounces || 0),
              flagsCaptured: Number(p.flagsCaptured || 0),
            });
            return;
          }
        }
        // Fallback (local dev or unauthenticated profile): ALWAYS fetch unfiltered overall stats (all/all)!
        const res = await fetch('/api/leaderboard?mode=all&tankClass=all&sort=damage');
        if (!res.ok) return;
        const data = (await res.json()) as { items?: LeaderboardRow[] };
        const rows = Array.isArray(data.items) ? data.items : [];
        const match =
          rows.find(
            (r) =>
              (r.playerId && activePid && r.playerId === activePid) ||
              r.callsign.toLowerCase() === activeSession.callsign.toLowerCase()
          ) ?? null;
        setPersonalStats(match);
      } catch {
        // Non-blocking
      }
    },
    [session, playerId]
  );

  const fetchFeedbackList = useCallback(async (): Promise<void> => {
    if (!session?.idToken) return;
    setFeedbackLoading(true);
    try {
      const res = await fetch('/api/feedback', {
        headers: { Authorization: `Bearer ${session.idToken}` },
      });
      if (!res.ok) return;
      const data = (await res.json()) as { items?: FeedbackItem[] };
      if (Array.isArray(data.items)) {
        setFeedbackList(data.items);
      }
    } catch {
      // Non-blocking
    } finally {
      setFeedbackLoading(false);
    }
  }, [session?.idToken]);

  const handleSubmitFeedback = async (e: React.FormEvent): Promise<void> => {
    e.preventDefault();
    if (!session) return;
    setFbError('');
    setFbStatus('');
    if (fbTitle.trim().length < 3 || fbMessage.trim().length < 5) {
      setFbError('Completá un título (mín. 3 caracteres) y una descripción (mín. 5 caracteres).');
      return;
    }
    setFbBusy(true);
    try {
      const res = await fetch('/api/feedback', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          kind: fbKind,
          category: fbCategory,
          title: fbTitle.trim(),
          message: fbMessage.trim(),
          callsign: session.callsign,
          email: session.email,
          viewport: `${window.innerWidth}x${window.innerHeight}`,
        }),
      });
      const data = (await res.json().catch(() => ({}))) as { error?: string; ok?: boolean };
      if (!res.ok) {
        throw new Error(data.error || `Error HTTP ${res.status}`);
      }
      setFbStatus('¡Gracias! Tu reporte fue enviado correctamente.');
      setFbTitle('');
      setFbMessage('');
    } catch (err) {
      setFbError((err as Error).message || 'No se pudo enviar el reporte. Intentá de nuevo.');
    } finally {
      setFbBusy(false);
    }
  };

  useEffect(() => {
    if (!session) return;
    void fetchLeaderboard(lbMode, lbClass, lbSort);
  }, [session, lbMode, lbClass, lbSort, fetchLeaderboard]);

  useEffect(() => {
    if (!session) {
      setPersonalStats(null);
      return;
    }
    void fetchPersonalStats(session, playerId);
  }, [session, playerId, fetchPersonalStats]);

  const selectTankClass = (tankClass: TankClass): void => {
    wsRef.current?.send({ type: 'select_class', tankClass });
  };

  const sendChatMessage = (channel: 'lobby' | 'room', rawText: string): void => {
    const clean = rawText.trim();
    if (!clean) return;
    wsRef.current?.send({ type: 'chat_send', channel, text: clean.slice(0, 160) });
  };

  useEffect(() => {
    if (lobbyChatListRef.current) {
      lobbyChatListRef.current.scrollTop = lobbyChatListRef.current.scrollHeight;
    }
  }, [lobbyChat]);

  useEffect(() => {
    if (roomChatListRef.current) {
      roomChatListRef.current.scrollTop = roomChatListRef.current.scrollHeight;
    }
  }, [roomChat]);

  useEffect(() => {
    const onKeyDown = (e: KeyboardEvent): void => {
      if (!activeRoom) return;
      const activeTag = (document.activeElement as HTMLElement | null)?.tagName;
      const typing = activeTag === 'INPUT' || activeTag === 'TEXTAREA';

      if (e.code === 'Tab' && !typing) {
        e.preventDefault();
        setScoreboardOpen(true);
        return;
      }

      if (e.code === 'Enter' && !typing && !matchSummary && !adminOpen) {
        e.preventDefault();
        setBattleChatOpen(true);
        window.setTimeout(() => battleChatInputRef.current?.focus(), 20);
        return;
      }

      if (e.code === 'Escape' && battleChatOpen) {
        e.preventDefault();
        setBattleChatOpen(false);
        battleChatInputRef.current?.blur();
        return;
      }

      if (typing) return;

      if (e.code === 'KeyM') {
        const next = !soundRef.current!.isMuted();
        soundRef.current!.setMuted(next);
        setMuted(next);
      }
      const canSelect = hud.status === 'waiting' || hud.status === 'countdown' || !hud.alive;
      if (canSelect) {
        if (e.code === 'Digit1') selectTankClass('light');
        if (e.code === 'Digit2') selectTankClass('medium');
        if (e.code === 'Digit3') selectTankClass('heavy');
        if (e.code === 'Digit4') selectTankClass('td');
      }
    };
    const onKeyUp = (e: KeyboardEvent): void => {
      if (e.code === 'Tab') {
        setScoreboardOpen(false);
      }
    };
    const onBlur = (): void => setScoreboardOpen(false);
    window.addEventListener('keydown', onKeyDown);
    window.addEventListener('keyup', onKeyUp);
    window.addEventListener('blur', onBlur);
    return () => {
      window.removeEventListener('keydown', onKeyDown);
      window.removeEventListener('keyup', onKeyUp);
      window.removeEventListener('blur', onBlur);
    };
  }, [activeRoom, hud.status, hud.alive, battleChatOpen, matchSummary, adminOpen]);

  const copyInviteLink = (roomId: string): void => {
    const url = `${window.location.origin}/?room=${encodeURIComponent(roomId)}`;
    void navigator.clipboard?.writeText(url).catch(() => {});
    setInviteToast('Link de invitación copiado al portapapeles');
    window.setTimeout(() => setInviteToast(''), 2800);
  };

  useEffect(() => {
    if (!activeRoom || !sceneRef.current) return;
    const playableNow =
      hud.status === 'playing' &&
      hud.alive &&
      !matchSummary &&
      !adminOpen &&
      !battleChatOpen &&
      !battleOptionsOpen;
    sceneRef.current.setInteractiveMode(playableNow);
  }, [activeRoom, hud.status, hud.alive, matchSummary, adminOpen, battleChatOpen, battleOptionsOpen]);

  const pushCombatFeed = (text: string, color: string): void => {
    const now = performance.now();
    const id = ++feedSeqRef.current;
    const ttlMs = isCompact || isTouchDevice ? 1850 : 2400;
    const maxItems = isCompact || isTouchDevice ? 2 : 3;
    setCombatFeed((prev) => {
      // Coalesce identical rapid notifications (e.g. autocannon hits/bounces) so they NEVER flicker or flood!
      const last = prev[prev.length - 1];
      if (last && last.baseText === text && now - last.ts < 1500) {
        const nextCount = last.count + 1;
        return [
          ...prev.slice(0, -1),
          { ...last, id, count: nextCount, text: `${text} ×${nextCount}`, ts: now },
        ];
      }
      return [...prev.slice(-(maxItems - 1)), { id, baseText: text, text, count: 1, color, ts: now }];
    });
    window.setTimeout(() => {
      setCombatFeed((prev) => prev.filter((item) => item.id !== id));
    }, ttlMs);
  };

  useEffect(() => {
    if (!session) return;
    void fetchAnalytics();

    const client = new GameWsClient(
      (msg: ServerMessage) => {
        switch (msg.type) {
          case 'welcome':
            setGuestQueue(null);
            setPlayerId(msg.playerId);
            setIsAdmin(msg.isAdmin);
            setBalanceConfig(msg.balanceConfig);
            setRooms(msg.rooms);
            if (msg.presence) setPresence(msg.presence);
            if (Array.isArray(msg.lobbyChat)) setLobbyChat(msg.lobbyChat);
            // Auto-join invited room link (?room=room-xxx) once connected!
            if (pendingInviteRoomRef.current) {
              const targetRoom = pendingInviteRoomRef.current;
              pendingInviteRoomRef.current = null;
              window.history.replaceState({}, '', window.location.pathname);
              if (msg.rooms.some((r) => r.roomId === targetRoom)) {
                wsRef.current?.send({
                  type: 'join_room',
                  roomId: targetRoom,
                  callsign: session.callsign,
                });
                break;
              }
            }
            // If socket auto-reconnected mid-match, smoothly rejoin the active room if it still exists!
            if (activeRoomRef.current) {
              const stillExists = msg.rooms.some((r) => r.roomId === activeRoomRef.current?.roomId);
              if (stillExists) {
                wsRef.current?.send({
                  type: 'join_room',
                  roomId: activeRoomRef.current.roomId,
                  callsign: session.callsign,
                });
              } else {
                setActiveRoom(null);
              }
            }
            break;
          case 'guest_queue':
            setGuestQueue({
              position: msg.position,
              totalWaiting: msg.totalWaiting,
              maxSlots: msg.maxSlots,
            });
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
            if (msg.presence) setPresence(msg.presence);
            break;
          case 'presence':
            setPresence(msg.presence);
            break;
          case 'chat_message':
            if (msg.message.channel === 'room') {
              setRoomChat((prev) => [...prev.slice(-49), msg.message]);
            } else {
              setLobbyChat((prev) => [...prev.slice(-49), msg.message]);
            }
            break;
          case 'room_joined':
            setWsError('');
            setChatNotice('');
            setMatchSummary(null);
            setCombatFeed([]);
            setKillFeed([]);
            setDamageIndicators([]);
            setBattleChatOpen(false);
            setBattleOptionsOpen(false);
            setScoreboardOpen(false);
            prevCountdownRef.current = null;
            prevRoomStatusRef.current = null;
            setRoomChat(Array.isArray(msg.roomChat) ? msg.roomChat : []);
            setActiveRoom({
              roomId: msg.roomId,
              roomName: msg.roomName,
              mode: msg.mode,
              matchLength: msg.matchLength ?? 'blitz',
              gameType: msg.gameType,
              mapId: msg.mapId,
              team: msg.team,
              hostId: msg.hostId,
            });
            // Pre-select the garage tank class automatically when joining!
            wsRef.current?.send({ type: 'select_class', tankClass: previewClassRef.current });
            break;
          case 'state': {
            sceneRef.current?.applyServerState(msg.tanks, msg.projectiles, msg.flags, msg.events);
            const myId = playerIdRef.current;
            const me = msg.tanks.find((t: TankState) => t.id === myId);

            // Audio cue for 3-2-1 countdown & "¡FUEGO!" start horn!
            if (msg.status === 'countdown' && msg.countdownRemaining <= 3 && msg.countdownRemaining >= 1) {
              if (prevCountdownRef.current !== msg.countdownRemaining) {
                prevCountdownRef.current = msg.countdownRemaining;
                soundRef.current?.playCountdownTick(false);
              }
            }
            if (prevRoomStatusRef.current === 'countdown' && msg.status === 'playing') {
              soundRef.current?.playCountdownTick(true);
            }
            prevRoomStatusRef.current = msg.status;

            if (
              activeRoomRef.current &&
              ((me && me.team !== activeRoomRef.current.team) ||
                (msg.hostId && msg.hostId !== activeRoomRef.current.hostId))
            ) {
              const teamChanged = Boolean(me && me.team !== activeRoomRef.current.team);
              setActiveRoom((prev) =>
                prev
                  ? { ...prev, team: me ? me.team : prev.team, hostId: msg.hostId || prev.hostId }
                  : null
              );
              if (teamChanged && me && msg.status === 'playing') {
                pushCombatFeed(`Ahora combatís para ${teamLabel(me.team)}`, '#facc15');
              }
            }
            const nowHud = performance.now();
            // Always update HUD immediately on status/alive transitions; otherwise cap React HUD renders at 10 Hz
            if (
              nowHud - lastHudUpdateRef.current >= 95 ||
              msg.status !== 'playing' ||
              !(me?.alive ?? false)
            ) {
              lastHudUpdateRef.current = nowHud;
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
                maxHp: me?.maxHp ?? 420,
                reload: me?.reloadRemaining ?? 0,
                reloadTotal: me?.reloadTotal ?? 3.6,
                rocketCooldown: me?.rocketCooldown ?? 0,
                repairCooldown: me?.repairKitCooldown ?? 0,
                modules: me?.modules ?? createHealthyModules(),
                alive: me?.alive ?? false,
                respawn: me?.respawnRemaining ?? 0,
                spawnProtection: me?.spawnProtection ?? 0,
                bounces: me?.bounces ?? 0,
                damageDealt: me?.damageDealt ?? 0,
                damageBlocked: me?.damageBlocked ?? 0,
                flagsCaptured: me?.flagsCaptured ?? 0,
                flags: msg.flags,
                tanks: msg.tanks,
              });
            }

            for (const ev of msg.events as HitEvent[]) {
              if (ev.kind !== 'tank') continue;

              // Global Kill Feed entry (top-right!)
              if (ev.destroyed && ev.attackerName && ev.targetName && ev.attackerTeam && ev.targetTeam) {
                const kfId = ++feedSeqRef.current;
                const aUnit = ev.attackerClass
                  ? ev.attackerTeam === 'axis'
                    ? TANK_CLASSES[ev.attackerClass].axisName
                    : TANK_CLASSES[ev.attackerClass].alliesName
                  : '';
                const tUnit = ev.targetClass
                  ? ev.targetTeam === 'axis'
                    ? TANK_CLASSES[ev.targetClass].axisName
                    : TANK_CLASSES[ev.targetClass].alliesName
                  : '';
                setKillFeed((prev) => [
                  ...prev.slice(-3),
                  {
                    id: kfId,
                    attackerName: ev.attackerName!,
                    attackerTeam: ev.attackerTeam!,
                    attackerUnit: aUnit,
                    targetName: ev.targetName!,
                    targetTeam: ev.targetTeam!,
                    targetUnit: tUnit,
                  },
                ]);
                window.setTimeout(() => {
                  setKillFeed((prev) => prev.filter((k) => k.id !== kfId));
                }, 5500);
              }

              // Directional incoming damage arc indicator around center crosshair!
              if (
                ev.targetId === myId &&
                (ev.damage ?? 0) > 0 &&
                me &&
                typeof ev.attackerX === 'number' &&
                typeof ev.attackerZ === 'number'
              ) {
                const dId = ++feedSeqRef.current;
                const worldAngle = Math.atan2(ev.attackerX - me.x, ev.attackerZ - me.z);
                setDamageIndicators((prev) => [...prev.slice(-2), { id: dId, worldAngle }]);
                window.setTimeout(() => {
                  setDamageIndicators((prev) => prev.filter((d) => d.id !== dId));
                }, 1150);
              }

              const modText = ev.damagedModule ? ` · ${MODULE_LABELS[ev.damagedModule]} roto` : '';
              const projLabel = ev.projectileKind === 'rocket' ? '🚀 Cohete: ' : '';
              if (ev.attackerId === myId) {
                if (ev.outcome === 'ricochet') {
                  pushCombatFeed('⚡ ¡REBOTADO!', '#7dd3fc');
                } else if (ev.outcome === 'non_pen') {
                  pushCombatFeed('🛡️ ¡SIN PENETRACIÓN!', '#cbd5e1');
                } else if (ev.outcome === 'absorbed') {
                  pushCombatFeed('⚙️ ¡ORUGA ENEMIGA DESTRUIDA! (Inmovilizado)', '#facc15');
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
                  pushCombatFeed('⛔ ¡ORUGAS ROTAS! INMOVILIZADO — PULSÁ [R]', '#ef4444');
                } else if (ev.damagedModule) {
                  pushCombatFeed(
                    `⚠️ ¡${MODULE_LABELS[ev.damagedModule].toUpperCase()} AVERIADO! (Tecla R)`,
                    '#f87171'
                  );
                }
              }
            }
            break;
          }
          case 'match_ended':
            setMatchSummary(msg.summary);
            if (activeRoomRef.current) {
              const out =
                msg.summary.winner === 'draw'
                  ? 'draw'
                  : msg.summary.winner === activeRoomRef.current.team
                    ? 'win'
                    : 'loss';
              soundRef.current?.playMatchResult(out);
            }
            void fetchLeaderboard();
            void fetchPersonalStats();
            void fetchAnalytics();
            break;
          case 'pong': {
            const rtt = Math.round(performance.now() - msg.clientTime);
            setPingMs(rtt);
            sceneRef.current?.setPingMs(rtt);
            break;
          }
          case 'error':
            setWsError(msg.message);
            if (/anti-spam|mensajes|chat|repitas/i.test(msg.message)) {
              setChatNotice(msg.message);
              window.setTimeout(() => setChatNotice(''), 4000);
            }
            break;
        }
      },
      (info) => {
        setWsInfo(info);
        // If Cognito token expired, attempt silent refresh once before showing auth_failed modal
        if (info.phase === 'auth_failed' && config?.userPoolId) {
          void restoreSession(config).then((refreshed) => {
            if (refreshed && refreshed.idToken && refreshed.idToken !== session.idToken) {
              setSession(refreshed);
              wsRef.current?.retryNow(refreshed);
            }
          });
        }
      },
      () => (config?.userPoolId ? restoreSession(config) : Promise.resolve(null))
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
      (tel) => setReticle(tel),
      balanceConfig,
      (xPct, yPct, vis) => {
        const el = gunReticleRef.current;
        if (!el) return;
        el.style.opacity = vis ? '1' : '0';
        el.style.transform = `translate3d(${xPct}vw, ${yPct}vh, 0) translate(-50%, -50%)`;
      },
      (lost) => setWebglLost(lost)
    );
    const adminScene =
      isAdmin ||
      session?.email.trim().toLowerCase() === SUPER_ADMIN_EMAIL ||
      Boolean(session && balanceConfig.adminEmails.includes(session.email.trim().toLowerCase()));
    scene.setPreferences({
      ...playerPrefs,
      tankCamo: adminScene ? playerPrefs.tankCamo : 'standard',
    });
    sceneRef.current = scene;
    return () => {
      setWebglLost(false);
      scene.dispose();
      sceneRef.current = null;
    };
  }, [activeRoom?.roomId, activeRoom?.mapId, playerId]);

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
        const res = await signInEmail(config, email, password, callsign, rememberMe);
        if (res.needsTotp) {
          setAuthMsg('Ingresá el código de 6 dígitos de tu app 2FA.');
          setConfirmCode('');
          setAuthTab('totp');
        } else if (res.session) {
          setSession(res.session);
        }
      } else if (authTab === 'totp') {
        const logged = await completeTotpSignIn(confirmCode);
        setConfirmCode('');
        setSession(logged);
      } else if (authTab === 'forgot') {
        await startForgotPassword(config, email);
        setAuthMsg('Te enviamos un código de recuperación a tu correo. Ingresalo junto a tu nueva contraseña.');
        setConfirmCode('');
        setPassword('');
        setAuthTab('forgot_confirm');
      } else if (authTab === 'forgot_confirm') {
        await confirmForgotPassword(config, email, confirmCode, password);
        setAuthMsg('Contraseña restablecida con éxito. Ya podés iniciar sesión.');
        setConfirmCode('');
        setPassword('');
        setAuthTab('login');
      } else {
        const res = await signInEmail(config, email, password, callsign, rememberMe);
        if (res.needsTotp) {
          setAuthMsg('Tu cuenta tiene 2FA activo. Ingresá el código de 6 dígitos de tu Authenticator.');
          setConfirmCode('');
          setAuthTab('totp');
        } else if (res.session) {
          setSession(res.session);
        }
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
    setIsAdmin(false);
    setAdminOpen(false);
    setLobbyTab('garage');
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
                borderColor: isSelected ? '#f59e0b' : '#334155',
                background: isSelected ? 'rgba(245, 158, 11, 0.16)' : 'rgba(15, 23, 42, 0.92)',
              }}
            >
              <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center' }}>
                <span style={{ fontSize: 11, color: '#94a3b8', fontWeight: 700 }}>
                  [{idx + 1}] {spec.label.toUpperCase()}
                </span>
                {isSelected && (
                  <span style={{ fontSize: 10, color: '#facc15', fontWeight: 800 }}>✓ LISTO</span>
                )}
              </div>
              <div style={{ fontSize: 17, fontWeight: 800, color: '#f8fafc', margin: '4px 0 6px' }}>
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
                <span>Vel: <strong>{Math.round(spec.forwardSpeed * 4.2)} km/h</strong></span>
                <span>Rec: <strong>{spec.reloadSeconds}s</strong></span>
              </div>
            </button>
          );
        })}
      </div>
    </div>
  );

  if (!config) {
    return <div style={styles.center}>Inicializando ProtoBlitz...</div>;
  }

  const isCognito = Boolean(config.userPoolId && config.userPoolClientId);

  // =========================================================================
  // 1. AUTH SCREEN (ProtoBlitz Tactical Command Login)
  // =========================================================================
  if (!session) {
    return (
      <div style={styles.authPage}>
        <div style={styles.authCard}>
          <div style={styles.authHeroWrap}>
            <img
              src="/protoblitz-hero.jpg"
              alt="ProtoBlitz"
              style={{
                width: '100%',
                height: 186,
                objectFit: 'cover',
                objectPosition: 'center 42%',
                display: 'block',
              }}
            />
            <div style={styles.authHeroFade} />
            <div style={styles.authHeroBadges}>
              <span />
              <span style={styles.regionPill}>AWS US-EAST-2</span>
            </div>
          </div>

          <div style={{ padding: '18px 24px 24px' }}>
            <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', marginBottom: 14 }}>
              <div style={{ fontSize: 12, color: '#94a3b8' }}>
                Multijugador táctico en tiempo real ·{' '}
                <strong style={{ color: isCognito ? '#38bdf8' : '#34d399' }}>
                  {isCognito ? 'Amazon Cognito' : 'Modo Local Dev'}
                </strong>
              </div>
            </div>

            <div style={{ display: 'grid', gridTemplateColumns: '1fr 1fr', gap: 8, marginBottom: 16 }}>
              <button
                type="button"
                onClick={() => setAuthTab('login')}
                style={{ ...(authTab === 'login' ? styles.tabActive : styles.tab), textAlign: 'center' }}
              >
                Iniciar sesión
              </button>
              <button
                type="button"
                onClick={() => setAuthTab('signup')}
                style={{ ...(authTab === 'signup' ? styles.tabActive : styles.tab), textAlign: 'center' }}
              >
                Crear cuenta
              </button>
            </div>

            <form onSubmit={handleAuthSubmit} style={{ display: 'flex', flexDirection: 'column', gap: 10 }}>
              {authTab !== 'totp' && (
                <input
                  type="email"
                  required
                  placeholder="tu@correo.com"
                  value={email}
                  onChange={(e) => setEmail(e.target.value)}
                  style={styles.input}
                />
              )}
              {authTab === 'signup' && (
                <input
                  type="text"
                  placeholder="Nombre de Comandante (ej. Rommel07)"
                  value={callsign}
                  onChange={(e) => setCallsign(e.target.value)}
                  style={styles.input}
                />
              )}
              {(authTab === 'confirm' || authTab === 'totp' || authTab === 'forgot_confirm') && (
                <input
                  type="text"
                  required
                  maxLength={6}
                  placeholder={
                    authTab === 'totp'
                      ? 'Código 2FA de 6 dígitos (Authenticator)'
                      : 'Código de verificación de 6 dígitos'
                  }
                  value={confirmCode}
                  onChange={(e) => setConfirmCode(e.target.value)}
                  style={styles.input}
                />
              )}
              {(authTab === 'login' || authTab === 'signup' || authTab === 'forgot_confirm') && (
                <input
                  type="password"
                  required={isCognito || authTab === 'forgot_confirm'}
                  placeholder={
                    authTab === 'forgot_confirm'
                      ? 'Nueva contraseña (min 8, Mayús, mín, núm, símbolo)'
                      : isCognito
                        ? 'Contraseña (min 8, Mayús, mín, núm, símbolo)'
                        : 'Contraseña (opcional en dev)'
                  }
                  value={password}
                  onChange={(e) => setPassword(e.target.value)}
                  style={styles.input}
                />
              )}

              {authTab === 'login' && (
                <div
                  style={{
                    display: 'flex',
                    justifyContent: 'space-between',
                    alignItems: 'center',
                    gap: 8,
                    fontSize: 12,
                    color: '#cbd5e1',
                  }}
                >
                  <label style={{ display: 'inline-flex', alignItems: 'center', gap: 6, cursor: 'pointer' }}>
                    <input
                      type="checkbox"
                      checked={rememberMe}
                      onChange={(e) => setRememberMe(e.target.checked)}
                    />
                    Mantener abierta la sesión
                  </label>
                  <button
                    type="button"
                    onClick={() => {
                      setAuthError('');
                      setAuthMsg('');
                      setAuthTab('forgot');
                    }}
                    style={{
                      background: 'none',
                      border: 'none',
                      color: '#fbbf24',
                      fontSize: 12,
                      fontWeight: 600,
                      cursor: 'pointer',
                      padding: 0,
                    }}
                  >
                    Olvidé mi contraseña
                  </button>
                </div>
              )}

              {authMsg && <div style={{ color: '#34d399', fontSize: 13 }}>{authMsg}</div>}
              {authError && <div style={{ color: '#f87171', fontSize: 13 }}>{authError}</div>}
              <button type="submit" disabled={busy} style={{ ...styles.battleBtn, marginTop: 4 }}>
                {busy
                  ? 'CONECTANDO...'
                  : authTab === 'signup'
                    ? 'REGISTRAR COMANDANTE'
                    : authTab === 'confirm'
                      ? 'CONFIRMAR Y ENTRAR'
                      : authTab === 'totp'
                        ? 'VERIFICAR 2FA Y ENTRAR'
                        : authTab === 'forgot'
                          ? 'ENVIAR CÓDIGO DE RECUPERACIÓN'
                          : authTab === 'forgot_confirm'
                            ? 'RESTABLECER CONTRASEÑA'
                            : 'ENTRAR AL GARAJE'}
              </button>

              {(authTab === 'totp' || authTab === 'confirm' || authTab === 'forgot' || authTab === 'forgot_confirm') && (
                <button
                  type="button"
                  onClick={() => {
                    setAuthError('');
                    setAuthMsg('');
                    setConfirmCode('');
                    setAuthTab('login');
                  }}
                  style={{
                    background: 'none',
                    border: 'none',
                    color: '#94a3b8',
                    fontSize: 12,
                    cursor: 'pointer',
                    padding: '4px 0 0',
                  }}
                >
                  ← Volver al inicio de sesión
                </button>
              )}
            </form>

            {/* Quick Demo / Guest Access with Server-Side Slot Cap + Waiting Queue */}
            {(authTab === 'login' || authTab === 'signup') && (
              <div style={{ marginTop: 14, paddingTop: 12, borderTop: '1px solid #1e293b' }}>
                <button
                  type="button"
                  onClick={() => {
                    setGuestQueue(null);
                    setSession(createGuestSession());
                  }}
                  style={{
                    ...styles.tab,
                    width: '100%',
                    textAlign: 'center',
                    borderColor: '#38bdf8',
                    color: '#bae6fd',
                    fontWeight: 700,
                    padding: '9px 12px',
                  }}
                >
                  Probar como Invitado (Demo sin registro)
                </button>
                <div style={{ fontSize: 10, color: '#64748b', textAlign: 'center', marginTop: 5 }}>
                  Cupos simultáneos limitados · Creá cuenta para guardar ranking y 2FA
                </div>
              </div>
            )}

            {!isCognito && (
              <div style={{ display: 'flex', flexDirection: 'column', gap: 8, marginTop: 14 }}>
                <button
                  type="button"
                  onClick={() => handleQuickDevLogin(true)}
                  style={{ ...styles.secondaryBtn, width: '100%', display: 'flex', alignItems: 'center', justifyContent: 'center', gap: 6 }}
                >
                  <IconSettings size={14} /> Entrar Local como Admin ({SUPER_ADMIN_EMAIL})
                </button>
                <button
                  type="button"
                  onClick={() => handleQuickDevLogin(false)}
                  style={{ ...styles.tab, width: '100%', textAlign: 'center' }}
                >
                  Entrar Local como Jugador normal
                </button>
              </div>
            )}
          </div>
        </div>
      </div>
    );
  }

  // =========================================================================
  // 1B. GUEST DEMO WAITING QUEUE SCREEN (when all 12 Demo slots are occupied)
  // =========================================================================
  if (guestQueue) {
    return (
      <div style={styles.authPage}>
        <div style={{ ...styles.authCard, padding: 26, textAlign: 'center' }}>
          <img
            src="/protoblitz-icon.png"
            alt="ProtoBlitz"
            style={{ width: 64, height: 64, marginBottom: 10 }}
          />
          <h2 style={{ margin: '0 0 6px', fontSize: 22 }}>COLA DE ESPERA DEMO</h2>
          <p style={{ margin: '0 0 16px', fontSize: 13, color: '#94a3b8', lineHeight: 1.5 }}>
            Los {guestQueue.maxSlots} cupos simultáneos de cuentas Invitado están ocupados en este
            momento. Apenas se libere uno entrarás automáticamente.
          </p>
          <div
            style={{
              background: '#090f1c',
              border: '1px solid #f59e0b',
              borderRadius: 10,
              padding: 14,
              marginBottom: 16,
            }}
          >
            <div style={{ fontSize: 11, color: '#94a3b8', fontWeight: 700 }}>TU POSICIÓN EN FILA</div>
            <div style={{ fontSize: 34, fontWeight: 900, color: '#fbbf24', margin: '4px 0' }}>
              #{guestQueue.position}
            </div>
            <div style={{ fontSize: 11, color: '#cbd5e1' }}>
              de {guestQueue.totalWaiting} esperando
            </div>
          </div>
          <div style={{ display: 'flex', flexDirection: 'column', gap: 8 }}>
            <button
              type="button"
              onClick={() => {
                setGuestQueue(null);
                setSession(null);
                setAuthTab('signup');
              }}
              style={styles.battleBtn}
            >
              CREAR CUENTA Y ENTRAR AL INSTANTE
            </button>
            <button
              type="button"
              onClick={() => {
                setGuestQueue(null);
                setSession(null);
              }}
              style={{ ...styles.tab, textAlign: 'center' }}
            >
              Volver al inicio
            </button>
          </div>
        </div>
      </div>
    );
  }

  // =========================================================================
  // 2. ACTIVE 3D BATTLE VIEW (WoTB Tactical HUD & Optics)
  // =========================================================================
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
    const effectiveAdmin =
      isAdmin ||
      session.email.trim().toLowerCase() === SUPER_ADMIN_EMAIL ||
      balanceConfig.adminEmails.includes(session.email.trim().toLowerCase());
    const reticleColor = penColor(
      reticle.aimPenStatus,
      hud.reload <= 0,
      RETICLE_THEMES[playerPrefs.reticleTheme].color
    );
    const ringCircumference = 2 * Math.PI * 20;

    // Build high-visibility tactical alert for broken modules!
    const brokenAlerts: Array<{ text: string; urgent: boolean }> = [];
    if (hud.modules.tracks === 'broken') {
      brokenAlerts.push({
        text: `⛔ ¡ORUGAS DESTRUIDAS! INMOVILIZADO · ${hud.modules.tracksTimer.toFixed(1)}s · ${isTouchDevice ? '🔧 REP' : '[R]'}`,
        urgent: true,
      });
    }
    if (hud.modules.engine === 'broken') {
      brokenAlerts.push({
        text: `⛔ ¡MOTOR DESTRUIDO! INMOVILIZADO · ${hud.modules.engineTimer.toFixed(1)}s · ${isTouchDevice ? '🔧 REP' : '[R]'}`,
        urgent: true,
      });
    }
    if (hud.modules.gun === 'broken') {
      brokenAlerts.push({
        text: `⚠️ CAÑÓN DAÑADO (+85% RECARGA) · ${hud.modules.gunTimer.toFixed(1)}s`,
        urgent: false,
      });
    }
    if (hud.modules.turret === 'broken') {
      brokenAlerts.push({
        text: `⚙️ TORRETA ATASCADA (-68% GIRO) · ${hud.modules.turretTimer.toFixed(1)}s`,
        urgent: false,
      });
    }

    const mobileHud = isTouchDevice || isCompact;
    const showMobileControls = touchControlsOverride ?? (isTouchDevice || isCompact);
    const immobilized = hud.modules.tracks === 'broken' || hud.modules.engine === 'broken';

    return (
      <div
        style={{
          position: 'fixed',
          inset: 0,
          width: '100%',
          height: '100dvh',
          overflow: 'hidden',
          userSelect: 'none',
          touchAction: 'none',
        }}
      >
        <div ref={canvasHostRef} style={{ width: '100%', height: '100%', cursor: 'crosshair', touchAction: 'none' }} />

        {/* WoTB Sniper Gunner Optic Overlay */}
        {reticle.sniperMode && isPlaying && hud.alive && (
          <div style={styles.sniperOverlay}>
            <svg width="100%" height="100%" viewBox="0 0 1000 1000" preserveAspectRatio="xMidYMid slice">
              <circle cx="500" cy="500" r="340" fill="none" stroke="rgba(148,163,184,0.45)" strokeWidth="1.5" />
              <line x1="120" y1="500" x2="465" y2="500" stroke="rgba(226,232,240,0.65)" strokeWidth="1.2" />
              <line x1="535" y1="500" x2="880" y2="500" stroke="rgba(226,232,240,0.65)" strokeWidth="1.2" />
              <line x1="500" y1="180" x2="500" y2="465" stroke="rgba(226,232,240,0.65)" strokeWidth="1.2" />
              <line x1="500" y1="535" x2="500" y2="820" stroke="rgba(226,232,240,0.65)" strokeWidth="1.2" />
              {/* Mil-dot range ticks */}
              {[360, 410, 445, 555, 590, 640].map((x) => (
                <line key={x} x1={x} y1="492" x2={x} y2="508" stroke="rgba(226,232,240,0.7)" strokeWidth="1.4" />
              ))}
              {[545, 575, 610, 650].map((y) => (
                <line key={y} x1="490" y1={y} x2="510" y2={y} stroke="rgba(226,232,240,0.6)" strokeWidth="1.4" />
              ))}
            </svg>
            <div style={styles.sniperBadge}>ÓPTICA ARTILLERO 2.5x · [SHIFT] SALIR</div>
          </div>
        )}

        {/* WoTB Dual Reticle + Circular Reload Ring + Penetration Preview */}
        {isPlaying && hud.alive && (
          <>
            <div style={styles.cameraCrosshair}>
              <div style={{ ...styles.crosshairDot, background: reticleColor }} />
            </div>

            {/* Directional Incoming Damage Arc around Crosshair */}
            {damageIndicators.map((di) => {
              // Relative angle from camera forward direction -> CSS rotation degrees (0deg = top/front)
              const relRad = di.worldAngle - reticle.cameraYaw;
              const deg = (-relRad * 180) / Math.PI;
              return (
                <div
                  key={di.id}
                  style={{
                    position: 'fixed',
                    left: '50%',
                    top: '50%',
                    width: 170,
                    height: 170,
                    transform: `translate(-50%, -50%) rotate(${deg.toFixed(1)}deg)`,
                    pointerEvents: 'none',
                    zIndex: 28,
                  }}
                >
                  <svg width="170" height="170" viewBox="0 0 170 170">
                    <path
                      d="M 52 22 A 72 72 0 0 1 118 22"
                      fill="none"
                      stroke="#ef4444"
                      strokeWidth="7"
                      strokeLinecap="round"
                      opacity="0.9"
                    />
                  </svg>
                </div>
              );
            })}

            <div
              ref={gunReticleRef}
              style={{
                position: 'fixed',
                left: 0,
                top: 0,
                willChange: 'transform',
                pointerEvents: 'none',
                display: 'flex',
                flexDirection: 'column',
                alignItems: 'center',
              }}
            >
                <svg width="52" height="52" viewBox="0 0 52 52">
                  <circle
                    cx="26"
                    cy="26"
                    r="20"
                    fill="none"
                    stroke="rgba(15, 23, 42, 0.72)"
                    strokeWidth="3.5"
                  />
                  <circle
                    cx="26"
                    cy="26"
                    r="20"
                    fill="none"
                    stroke={reticleColor}
                    strokeWidth="3"
                    strokeDasharray={ringCircumference}
                    strokeDashoffset={ringCircumference * (1 - reloadProgress)}
                    transform="rotate(-90 26 26)"
                  />
                  <line x1="26" y1="2" x2="26" y2="10" stroke={reticleColor} strokeWidth="2" />
                  <line x1="26" y1="42" x2="26" y2="50" stroke={reticleColor} strokeWidth="2" />
                  <line x1="2" y1="26" x2="10" y2="26" stroke={reticleColor} strokeWidth="2" />
                  <line x1="42" y1="26" x2="50" y2="26" stroke={reticleColor} strokeWidth="2" />
                </svg>
                {reticle.aimTargetName && (
                  <div
                    style={{
                      marginTop: 2,
                      padding: '2px 7px',
                      borderRadius: 4,
                      background: 'rgba(2, 6, 23, 0.85)',
                      border: `1px solid ${reticleColor}`,
                      color: reticleColor,
                      fontSize: 11,
                      fontWeight: 800,
                      whiteSpace: 'nowrap',
                    }}
                  >
                    {reticle.aimTargetClass} · {reticle.aimDistanceM}m{' '}
                    {reticle.aimPenStatus === 'pen'
                      ? '· PENETRA'
                      : reticle.aimPenStatus === 'risk'
                        ? '· ANGULADO'
                        : '· BLINDAJE GRUESO'}
                  </div>
                )}
              </div>
          </>
        )}

        {isPlaying && hud.alive && !reticle.pointerLocked && !matchSummary && !mobileHud && !battleChatOpen && (
          <div style={styles.lockHint}>
            Hacé <strong>click en el campo</strong> para apuntar ·{' '}
            <strong>Shift</strong>: Sniper · <strong>R</strong>: Reparar · <strong>TAB</strong>: Stats ·{' '}
            <strong>Enter</strong>: Chat · <strong>ESC</strong>: liberar mouse
          </div>
        )}

        {/* Reconnecting Banner (never silently freeze if connection hiccups!) */}
        {!wsConnected && (
          <div style={{ ...styles.lockHint, top: mobileHud ? 46 : 64, borderColor: '#ef4444', color: '#fecaca', zIndex: 60 }}>
            🔄 <strong>Reconectando al servidor...</strong>
          </div>
        )}

        {/* 2-Second Spawn Protection Shield Indicator */}
        {isPlaying && hud.alive && hud.spawnProtection > 0 && (
          <div style={{ ...styles.lockHint, top: mobileHud ? 46 : 64, borderColor: '#38bdf8', color: '#bae6fd', display: 'flex', alignItems: 'center', gap: 6 }}>
            <IconShield size={14} color="#38bdf8" />
            <strong>PROTECCIÓN DE SPAWN</strong> · Invulnerable ({hud.spawnProtection.toFixed(1)}s)
          </div>
        )}

        {/* Top WoTB Scoreboard Bar (compact on mobile!) */}
        <div
          style={{
            ...styles.hudTop,
            top: mobileHud ? 6 : 10,
            left: mobileHud ? 6 : 12,
            right: mobileHud ? 6 : 12,
            padding: mobileHud ? '5px 8px' : '8px 14px',
          }}
        >
          <div style={{ display: 'flex', alignItems: 'center', gap: mobileHud ? 6 : 10 }}>
            {!mobileHud && (
              <span style={{ ...styles.modeTag, display: 'inline-flex', alignItems: 'center', gap: 5 }}>
                {activeRoom.gameType === 'capture' ? (
                  <IconFlag size={12} color="#fbbf24" />
                ) : (
                  <IconCrosshair size={12} color="#f87171" />
                )}
                {activeRoom.gameType === 'capture' ? 'BANDERAS' : 'ELIMINACIÓN'} · {activeRoom.mode.toUpperCase()} · {matchLengthLabel(activeRoom.matchLength)}
              </span>
            )}
            <span style={{ color: '#a3e635', fontWeight: 900, fontSize: mobileHud ? 13 : 17 }}>
              {mobileHud ? 'ALI' : 'ALIADOS'} {hud.alliesScore}
            </span>
            <span style={{ color: '#64748b', fontSize: 11 }}>/{hud.scoreToWin}</span>
            <span style={{ color: '#94a3b8', fontSize: 11 }}>VS</span>
            <span style={{ color: '#f87171', fontWeight: 900, fontSize: mobileHud ? 13 : 17 }}>
              EJE {hud.axisScore}
            </span>
            <span style={{ ...styles.badge, fontSize: mobileHud ? 11 : 13, padding: mobileHud ? '2px 6px' : '3px 8px' }}>
              {hud.status === 'waiting'
                ? 'PAUSADO'
                : hud.status === 'countdown'
                  ? `${hud.countdownRemaining}s`
                  : `${Math.floor(hud.timeRemaining / 60)}:${String(hud.timeRemaining % 60).padStart(2, '0')}`}
            </span>
          </div>

          {hud.flags.length > 0 && (
            <div style={{ display: 'flex', gap: 4 }}>
              {hud.flags.map((f) => {
                const bg = f.contested
                  ? '#ca8a04'
                  : f.owner === 'allies'
                    ? '#4d7c0f'
                    : f.owner === 'axis'
                      ? '#b91c1c'
                      : '#334155';
                return (
                  <div
                    key={f.id}
                    style={{
                      ...styles.flagPill,
                      background: bg,
                      padding: mobileHud ? '2px 6px' : '3px 9px',
                      fontSize: mobileHud ? 10 : 12,
                    }}
                  >
                    <span>{f.label}</span>
                    {!mobileHud && (
                      <span style={{ fontSize: 10, opacity: 0.92 }}>
                        {f.contested ? 'DISPUTA' : `${Math.round(Math.abs(f.captureProgress) * 100)}%`}
                      </span>
                    )}
                  </div>
                );
              })}
            </div>
          )}

          <div style={{ display: 'flex', alignItems: 'center', gap: mobileHud ? 5 : 8, fontSize: 12 }}>
            {!mobileHud && <span style={{ color: '#fb923c', fontWeight: 700 }}>DMG {hud.damageDealt}</span>}
            {!mobileHud && <span style={{ color: '#7dd3fc', fontWeight: 700 }}>BLQ {hud.damageBlocked}</span>}
            {!mobileHud && (
              <span style={{ color: '#cbd5e1', fontSize: 11 }} title="Jugadores conectados en la sala / total online">
                Sala: <strong>{hud.tanks.filter((t) => !t.isBot).length}</strong> · Online: <strong>{presence.onlineCount}</strong>
              </span>
            )}
            <span style={{ color: '#94a3b8', fontSize: mobileHud ? 10 : 12 }}>{pingMs}ms</span>
            <button
              type="button"
              onClick={() => setScoreboardOpen((v) => !v)}
              style={{
                ...styles.smallBtn,
                borderColor: scoreboardOpen ? '#f59e0b' : '#475569',
                color: scoreboardOpen ? '#fef08a' : '#e2e8f0',
                fontWeight: 700,
              }}
              title="Ver tabla de jugadores y estadísticas (mantener TAB)"
            >
              TAB
            </button>
            <button
              type="button"
              onClick={() => {
                setBattleChatOpen((v) => {
                  const next = !v;
                  if (next) window.setTimeout(() => battleChatInputRef.current?.focus(), 20);
                  return next;
                });
              }}
              style={{
                ...styles.smallBtn,
                borderColor: battleChatOpen ? '#38bdf8' : '#475569',
                color: battleChatOpen ? '#bae6fd' : '#e2e8f0',
              }}
              title="Abrir chat de partida (Enter)"
            >
              Chat
            </button>
            {mobileHud && (
              <button
                type="button"
                onClick={() => setTouchControlsOverride(!showMobileControls)}
                style={{
                  ...styles.smallBtn,
                  display: 'inline-flex',
                  alignItems: 'center',
                  borderColor: showMobileControls ? '#38bdf8' : '#475569',
                }}
                title="Activar/ocultar controles táctiles"
              >
                <IconPhone size={14} color={showMobileControls ? '#38bdf8' : '#cbd5e1'} />
              </button>
            )}
            <button
              type="button"
              onClick={toggleFullscreen}
              style={styles.smallBtn}
              title={mobileHud ? 'Pantalla completa + girar horizontal' : 'Pantalla completa'}
            >
              ⛶
            </button>
            {effectiveAdmin && (
              <button
                type="button"
                onClick={() => setAdminOpen(true)}
                style={{
                  ...styles.smallBtn,
                  borderColor: '#facc15',
                  color: '#fef08a',
                  display: 'inline-flex',
                  alignItems: 'center',
                  gap: 5,
                }}
              >
                <IconSettings size={14} color="#fef08a" />
                {!mobileHud && 'Admin'}
              </button>
            )}
            <button
              type="button"
              onClick={() => {
                const next = !soundRef.current!.isMuted();
                soundRef.current!.setMuted(next);
                setMuted(next);
              }}
              style={{ ...styles.smallBtn, display: 'inline-flex', alignItems: 'center' }}
              title={muted ? 'Activar sonido' : 'Silenciar'}
            >
              <IconSound size={15} muted={muted} color={muted ? '#f87171' : '#e2e8f0'} />
            </button>
            <button
              type="button"
              onClick={() => setBattleOptionsOpen((v) => !v)}
              style={{
                ...styles.smallBtn,
                borderColor: battleOptionsOpen ? '#f59e0b' : '#475569',
                color: battleOptionsOpen ? '#fef08a' : '#f8fafc',
                fontWeight: 700,
                display: 'inline-flex',
                alignItems: 'center',
                gap: 5,
              }}
              title="Opciones de partida, equipo, customización y salir"
            >
              <IconSettings size={14} />
              {!mobileHud && 'Opciones'}
            </button>
          </div>
        </div>

        {/* iOS / Mobile Portrait Orientation Gentle Hint */}
        {isTouchDevice && isPortrait && !portraitDismissed && (
          <div
            style={{
              position: 'fixed',
              top: 46,
              left: '50%',
              transform: 'translateX(-50%)',
              zIndex: 62,
              background: 'rgba(15, 23, 42, 0.94)',
              border: '1px solid #38bdf8',
              borderRadius: 8,
              padding: '6px 10px',
              fontSize: 11,
              color: '#bae6fd',
              display: 'flex',
              alignItems: 'center',
              gap: 8,
              whiteSpace: 'nowrap',
            }}
          >
            <span>Girá el teléfono en horizontal para mejor vista</span>
            <button
              type="button"
              onClick={() => setPortraitDismissed(true)}
              style={{ ...styles.smallBtn, padding: '2px 6px', fontSize: 10 }}
            >
              OK
            </button>
          </div>
        )}

        {/* Top-Right Live Kill Feed */}
        {killFeed.length > 0 && (
          <div
            style={{
              position: 'absolute',
              top: mobileHud ? 46 : 60,
              right: mobileHud ? 108 : 14,
              zIndex: 35,
              display: 'flex',
              flexDirection: 'column',
              alignItems: 'flex-end',
              gap: 4,
              pointerEvents: 'none',
            }}
          >
            {killFeed.map((kf) => (
              <div
                key={kf.id}
                style={{
                  background: 'rgba(9, 14, 24, 0.82)',
                  border: '1px solid #334155',
                  borderRadius: 6,
                  padding: '3px 9px',
                  fontSize: mobileHud ? 10 : 11,
                  color: '#e2e8f0',
                  whiteSpace: 'nowrap',
                }}
              >
                <strong style={{ color: teamColor(kf.attackerTeam) }}>{kf.attackerName}</strong>
                {kf.attackerUnit && <span style={{ color: '#94a3b8' }}> [{kf.attackerUnit}]</span>}
                <span style={{ color: '#ef4444', margin: '0 6px', fontWeight: 900 }}>✕</span>
                <strong style={{ color: teamColor(kf.targetTeam) }}>{kf.targetName}</strong>
                {kf.targetUnit && <span style={{ color: '#94a3b8' }}> [{kf.targetUnit}]</span>}
              </div>
            ))}
          </div>
        )}

        {inviteToast && (
          <div
            style={{
              position: 'fixed',
              bottom: 24,
              left: '50%',
              transform: 'translateX(-50%)',
              zIndex: 95,
              background: 'rgba(16, 185, 129, 0.94)',
              color: '#022c22',
              fontWeight: 800,
              fontSize: 12,
              padding: '8px 16px',
              borderRadius: 8,
              boxShadow: '0 10px 25px rgba(0,0,0,0.45)',
            }}
          >
            {inviteToast}
          </div>
        )}

        {/* Combat Event Feed (tucked cleanly under top bar, NEVER over crosshair!) */}
        <div
          style={{
            ...styles.combatFeed,
            top: mobileHud ? 44 : 60,
            maxWidth: mobileHud ? '52vw' : '70vw',
          }}
        >
          {combatFeed.map((item) => (
            <div
              key={item.id}
              style={{
                ...styles.feedPill,
                color: item.color,
                fontSize: mobileHud ? 10 : 12,
                padding: mobileHud ? '2px 8px' : '3px 11px',
                opacity: 0.92,
              }}
            >
              {item.text}
            </div>
          ))}
        </div>

        {/* Clean Tactical Broken-Module Alert Stack (anchored at bottom, NEVER flashing over center!) */}
        {isPlaying && hud.alive && brokenAlerts.length > 0 && (
          <div
            style={{
              ...styles.moduleAlertStack,
              bottom: mobileHud ? 12 : 112,
            }}
          >
            {brokenAlerts.slice(0, mobileHud ? 1 : 2).map((al, i) => (
              <div
                key={i}
                style={{
                  ...styles.moduleAlertBanner,
                  fontSize: mobileHud ? 10 : 12,
                  padding: mobileHud ? '4px 10px' : '6px 14px',
                  background: al.urgent ? 'rgba(185, 28, 28, 0.88)' : 'rgba(180, 83, 9, 0.86)',
                  borderColor: al.urgent ? '#fca5a5' : '#fde047',
                }}
              >
                {al.text}
              </div>
            ))}
          </div>
        )}

        {/* Tank Status Panel: Full Bottom-Left Blueprint on Desktop, Compact Top-Left Strip on Mobile! */}
        {mobileHud ? (
          <div
            style={{
              position: 'absolute',
              top: 44,
              left: 6,
              width: 195,
              background: 'rgba(9, 14, 24, 0.82)',
              border: '1px solid #334155',
              borderRadius: 8,
              padding: '6px 8px',
              color: '#f8fafc',
              fontFamily: 'system-ui, sans-serif',
              pointerEvents: 'none',
            }}
          >
            <div style={{ display: 'flex', justifyContent: 'space-between', fontSize: 11, marginBottom: 3 }}>
              <strong style={{ color: teamColor(activeRoom.team) }}>{unitName}</strong>
              <span style={{ color: immobilized ? '#ef4444' : '#cbd5e1', fontWeight: 800 }}>
                {immobilized ? '0 km/h ⛔' : `${reticle.speedKmh} km/h`}
              </span>
            </div>
            <div style={{ ...styles.barTrack, height: 8 }}>
              <div
                style={{
                  width: `${Math.max(0, (hud.hp / Math.max(1, hud.maxHp)) * 100)}%`,
                  height: '100%',
                  background: hud.hp / hud.maxHp > 0.55 ? '#22c55e' : hud.hp / hud.maxHp > 0.28 ? '#f59e0b' : '#ef4444',
                }}
              />
            </div>
            <div style={{ display: 'flex', justifyContent: 'space-between', fontSize: 10, color: '#cbd5e1', marginTop: 2 }}>
              <span>HP {hud.hp}/{hud.maxHp}</span>
              <span>DMG {hud.damageDealt}</span>
            </div>
            <div style={{ display: 'grid', gridTemplateColumns: 'repeat(4, 1fr)', gap: 3, marginTop: 4 }}>
              {(['tracks', 'engine', 'gun', 'turret'] as const).map((mod) => {
                const status = hud.modules[mod];
                return (
                  <div
                    key={mod}
                    className={status === 'broken' ? 'irongrid-pulse' : undefined}
                    style={{
                      ...styles.modulePill,
                      padding: '1px 1px',
                      borderColor: moduleColor(status),
                      color: moduleColor(status),
                      fontSize: 8,
                      fontWeight: 800,
                    }}
                  >
                    {MODULE_LABELS[mod].slice(0, 3).toUpperCase()}
                  </div>
                );
              })}
            </div>
          </div>
        ) : (
        <div style={styles.hudBottomLeft}>
          <div style={{ display: 'flex', gap: 12, alignItems: 'center' }}>
            <TankDamageDiagram modules={hud.modules} hasTurret={currentSpec.hasTurret} />

            <div style={{ flex: 1, minWidth: 0 }}>
              <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', marginBottom: 4 }}>
                <strong style={{ color: teamColor(activeRoom.team), fontSize: 15, letterSpacing: 0.4 }}>
                  {unitName}
                </strong>
                <span
                  style={{
                    fontSize: 13,
                    fontWeight: 900,
                    color: immobilized ? '#ef4444' : '#e2e8f0',
                    background: '#0f172a',
                    padding: '2px 7px',
                    borderRadius: 5,
                    border: '1px solid #334155',
                  }}
                >
                  {immobilized ? '0 km/h ⛔' : `${reticle.speedKmh} km/h`}
                </span>
              </div>

              <div style={{ display: 'flex', justifyContent: 'space-between', fontSize: 11, color: '#cbd5e1', marginBottom: 3 }}>
                <span>HP <strong>{hud.hp}</strong>/{hud.maxHp}</span>
                <span style={{ fontWeight: 800, color: hud.reload <= 0 ? '#4ade80' : '#f59e0b' }}>
                  {hud.reload <= 0 ? 'CAÑÓN LISTO' : `RECARGA ${hud.reload.toFixed(1)}s`}
                </span>
              </div>

              <div style={styles.barTrack}>
                <div
                  style={{
                    width: `${Math.max(0, (hud.hp / Math.max(1, hud.maxHp)) * 100)}%`,
                    height: '100%',
                    background:
                      hud.hp / hud.maxHp > 0.55
                        ? 'linear-gradient(90deg, #16a34a, #4ade80)'
                        : hud.hp / hud.maxHp > 0.28
                          ? 'linear-gradient(90deg, #d97706, #fbbf24)'
                          : 'linear-gradient(90deg, #b91c1c, #f87171)',
                    borderRadius: 4,
                    transition: 'width 110ms linear',
                  }}
                />
              </div>

              <div style={{ ...styles.barTrack, height: 6, marginTop: 5 }}>
                <div
                  style={{
                    width: `${reloadProgress * 100}%`,
                    height: '100%',
                    background: hud.reload <= 0 ? '#38bdf8' : '#f59e0b',
                    borderRadius: 4,
                  }}
                />
              </div>

              {/* Compact 4-module status badges */}
              <div style={{ display: 'grid', gridTemplateColumns: 'repeat(4, 1fr)', gap: 4, marginTop: 8 }}>
                {(['tracks', 'engine', 'gun', 'turret'] as const).map((mod) => {
                  const status = hud.modules[mod];
                  const timer = hud.modules[`${mod}Timer`];
                  return (
                    <div
                      key={mod}
                      className={status === 'broken' ? 'irongrid-pulse' : undefined}
                      style={{
                        ...styles.modulePill,
                        borderColor: moduleColor(status),
                        color: moduleColor(status),
                      }}
                    >
                      <div style={{ fontSize: 9, fontWeight: 800 }}>{MODULE_LABELS[mod].slice(0, 5).toUpperCase()}</div>
                      <div style={{ fontSize: 10, fontWeight: 700 }}>
                        {status === 'ok' ? 'OK' : `${timer.toFixed(0)}s`}
                      </div>
                    </div>
                  );
                })}
              </div>
            </div>
          </div>

          {/* Consumables & Ability Bar */}
          <div
            style={{
              display: 'flex',
              justifyContent: 'space-between',
              alignItems: 'center',
              marginTop: 8,
              paddingTop: 7,
              borderTop: '1px solid #1e293b',
              fontSize: 11,
            }}
          >
            <span
              style={{
                color: hud.repairCooldown > 0 ? '#64748b' : anyModuleDamaged ? '#facc15' : '#4ade80',
                fontWeight: 800,
                display: 'inline-flex',
                alignItems: 'center',
                gap: 5,
              }}
            >
              <IconWrench size={13} />
              [R] Kit Reparación: {hud.repairCooldown > 0 ? `${Math.ceil(hud.repairCooldown)}s` : 'LISTO'}
            </span>
            {currentSpec.hasRockets ? (
              <span
                style={{
                  color: hud.rocketCooldown > 0 ? '#64748b' : '#fb923c',
                  fontWeight: 800,
                  display: 'inline-flex',
                  alignItems: 'center',
                  gap: 5,
                }}
              >
                <IconRocket size={13} />
                [F] Cohetes: {hud.rocketCooldown > 0 ? `${Math.ceil(hud.rocketCooldown)}s` : 'LISTOS'}
              </span>
            ) : !currentSpec.hasTurret ? (
              <span style={{ color: '#38bdf8', fontWeight: 700, display: 'inline-flex', alignItems: 'center', gap: 5 }}>
                <IconCrosshair size={13} /> Sin torreta (girar chasis)
              </span>
            ) : (
              <span style={{ color: '#94a3b8' }}>[Shift] Óptica Sniper</span>
            )}
          </div>
        </div>
        )}

        {/* Tactical Minimap (Bottom-Right on Desktop, Compact Top-Right on Mobile!) */}
        <div
          style={
            mobileHud
              ? { ...styles.minimapBox, bottom: 'auto', top: 44, right: 6, pointerEvents: 'none' }
              : styles.minimapBox
          }
        >
          <svg
            width={mobileHud ? 96 : 164}
            height={mobileHud ? 96 : 164}
            viewBox={`${-mapDef.arenaHalf} ${-mapDef.arenaHalf} ${mapDef.arenaSize} ${mapDef.arenaSize}`}
          >
            <rect
              x={-mapDef.arenaHalf}
              y={-mapDef.arenaHalf}
              width={mapDef.arenaSize}
              height={mapDef.arenaSize}
              fill="#0b1320"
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
                <text x={f.x} y={f.z + 3} textAnchor="middle" fill="#ffffff" fontSize="9" fontWeight="bold">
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
                        strokeOpacity={0.85}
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

        {/* Multi-Touch WoTB Controls on Phones & Tablets */}
        {showMobileControls && isPlaying && hud.alive && !matchSummary && !adminOpen && (
          <MobileControls
            sniperMode={reticle.sniperMode}
            hasRockets={currentSpec.hasRockets}
            rocketCooldown={hud.rocketCooldown}
            repairCooldown={hud.repairCooldown}
            anyModuleDamaged={anyModuleDamaged}
            reloadRemaining={hud.reload}
            onDrive={(th, tu) => sceneRef.current?.setTouchDrive(th, tu)}
            onFireChange={(f) => sceneRef.current?.setTouchFire(f)}
            onToggleSniper={() => sceneRef.current?.toggleSniperMode()}
            onRockets={() => sceneRef.current?.triggerTouchRockets()}
            onRepair={() => sceneRef.current?.triggerTouchRepair()}
          />
        )}

        {/* In-Battle Tactical Chat (Press [Enter] to type, [Esc] to close) */}
        <div
          style={{
            position: 'absolute',
            left: mobileHud ? 6 : 14,
            bottom: mobileHud ? 'auto' : 196,
            top: mobileHud ? 136 : 'auto',
            width: mobileHud ? 225 : 340,
            zIndex: 55,
            pointerEvents: battleChatOpen ? 'auto' : 'none',
          }}
          onMouseDown={(e) => e.stopPropagation()}
          onClick={(e) => e.stopPropagation()}
        >
          {(roomChat.length > 0 || battleChatOpen) && (
            <div
              ref={roomChatListRef}
              style={{
                maxHeight: mobileHud ? 95 : 138,
                overflowY: battleChatOpen ? 'auto' : 'hidden',
                display: 'flex',
                flexDirection: 'column',
                gap: 3,
                padding: battleChatOpen ? '7px 9px' : '4px 7px',
                borderRadius: 8,
                background: battleChatOpen ? 'rgba(9, 14, 24, 0.88)' : 'rgba(9, 14, 24, 0.42)',
                border: battleChatOpen ? '1px solid #38bdf8' : '1px solid rgba(51, 65, 85, 0.4)',
                fontSize: 11,
                color: '#e2e8f0',
              }}
            >
              {(battleChatOpen ? roomChat.slice(-20) : roomChat.slice(-4)).map((m) => (
                <div key={m.id} style={{ lineHeight: 1.35, wordBreak: 'break-word' }}>
                  <strong style={{ color: m.team ? teamColor(m.team) : '#f8fafc' }}>
                    {m.senderName}:
                  </strong>{' '}
                  <span>{m.text}</span>
                </div>
              ))}
              {battleChatOpen && roomChat.length === 0 && (
                <div style={{ color: '#94a3b8', fontSize: 11 }}>
                  Chat de partida · Enter para enviar, Esc para cerrar
                </div>
              )}
            </div>
          )}
          {chatNotice && battleChatOpen && (
            <div style={{ fontSize: 10, color: '#fca5a5', marginTop: 3, background: 'rgba(127,29,29,0.85)', padding: '3px 7px', borderRadius: 5 }}>
              {chatNotice}
            </div>
          )}
          {battleChatOpen && (
            <form
              onSubmit={(e) => {
                e.preventDefault();
                sendChatMessage('room', battleChatInput);
                setBattleChatInput('');
                setBattleChatOpen(false);
                battleChatInputRef.current?.blur();
              }}
              style={{ display: 'flex', gap: 5, marginTop: 5 }}
            >
              <input
                ref={battleChatInputRef}
                type="text"
                maxLength={160}
                value={battleChatInput}
                onChange={(e) => setBattleChatInput(e.target.value)}
                placeholder="Escribí un mensaje (Enter)..."
                style={{ ...styles.input, flex: 1, padding: '6px 9px', fontSize: 12 }}
              />
              <button type="submit" style={{ ...styles.joinBtn, padding: '6px 10px' }}>
                Enviar
              </button>
            </form>
          )}
        </div>

        {/* Hold-TAB Live Match Scoreboard */}
        {scoreboardOpen && !matchSummary && (
          <div
            style={styles.scoreboardOverlay}
            onMouseDown={(e) => e.stopPropagation()}
            onClick={(e) => e.stopPropagation()}
          >
            <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', marginBottom: 12 }}>
              <div>
                <h2 style={{ margin: 0, fontSize: 20, letterSpacing: 0.8 }}>
                  TABLA DE BATALLA · {mapDef.name.toUpperCase()}
                </h2>
                <div style={{ fontSize: 12, color: '#94a3b8', marginTop: 2 }}>
                  Jugadores humanos en sala: <strong>{hud.tanks.filter((t) => !t.isBot).length}</strong> · En línea global: <strong>{presence.onlineCount}</strong> ({presence.inLobbyCount} lobby / {presence.inMatchCount} en partida)
                </div>
              </div>
              <button type="button" onClick={() => setScoreboardOpen(false)} style={styles.smallBtn}>
                Cerrar [TAB]
              </button>
            </div>

            <div style={{ display: 'grid', gridTemplateColumns: isCompact ? '1fr' : '1fr 1fr', gap: 12 }}>
              {(['allies', 'axis'] as const).map((side) => {
                const roster = hud.tanks
                  .filter((t) => t.team === side)
                  .slice()
                  .sort((a, b) => b.damageDealt - a.damageDealt || b.kills - a.kills);
                return (
                  <div
                    key={side}
                    style={{
                      background: 'rgba(15, 23, 42, 0.9)',
                      border: `1px solid ${side === 'allies' ? '#4d7c0f' : '#991b1b'}`,
                      borderRadius: 10,
                      padding: 10,
                    }}
                  >
                    <div
                      style={{
                        display: 'flex',
                        justifyContent: 'space-between',
                        alignItems: 'center',
                        paddingBottom: 6,
                        marginBottom: 6,
                        borderBottom: '1px solid #1e293b',
                      }}
                    >
                      <strong style={{ color: teamColor(side), fontSize: 14, letterSpacing: 0.8 }}>
                        {teamLabel(side)} ({roster.length})
                      </strong>
                      <span style={{ fontWeight: 800, color: '#f8fafc', fontSize: 13 }}>
                        {side === 'allies' ? hud.alliesScore : hud.axisScore} pts
                      </span>
                    </div>
                    <div style={{ display: 'flex', flexDirection: 'column', gap: 5 }}>
                      {roster.map((t) => {
                        const sp = TANK_CLASSES[t.tankClass];
                        const unit = t.team === 'axis' ? sp.axisName : sp.alliesName;
                        const isMe = t.id === playerId;
                        return (
                          <div
                            key={t.id}
                            style={{
                              display: 'grid',
                              gridTemplateColumns: 'minmax(0, 1.5fr) 0.9fr 0.65fr 0.7fr 0.65fr',
                              gap: 6,
                              alignItems: 'center',
                              fontSize: 11,
                              padding: '5px 7px',
                              borderRadius: 6,
                              background: isMe ? 'rgba(245, 158, 11, 0.16)' : 'rgba(2, 6, 23, 0.55)',
                              border: isMe ? '1px solid rgba(245, 158, 11, 0.5)' : '1px solid transparent',
                              opacity: t.alive ? 1 : 0.62,
                            }}
                          >
                            <div style={{ overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap' }}>
                              <strong style={{ color: isMe ? '#fde047' : '#f8fafc' }}>{t.name}</strong>
                              {!t.alive && <span style={{ color: '#f87171', marginLeft: 4 }}>✕</span>}
                            </div>
                            <span style={{ color: '#94a3b8' }}>{unit}</span>
                            <span style={{ textAlign: 'right', color: '#e2e8f0' }}>
                              {t.kills}/{t.deaths}
                            </span>
                            <span style={{ textAlign: 'right', color: '#fb923c', fontWeight: 700 }}>
                              {t.damageDealt}
                            </span>
                            <span style={{ textAlign: 'right', color: '#7dd3fc' }}>
                              {t.damageBlocked}
                            </span>
                          </div>
                        );
                      })}
                      <div
                        style={{
                          display: 'grid',
                          gridTemplateColumns: 'minmax(0, 1.5fr) 0.9fr 0.65fr 0.7fr 0.65fr',
                          gap: 6,
                          fontSize: 9,
                          color: '#64748b',
                          padding: '2px 7px 0',
                          textTransform: 'uppercase',
                        }}
                      >
                        <span>Comandante</span>
                        <span>Tanque</span>
                        <span style={{ textAlign: 'right' }}>K/D</span>
                        <span style={{ textAlign: 'right' }}>DMG</span>
                        <span style={{ textAlign: 'right' }}>BLQ</span>
                      </div>
                    </div>
                  </div>
                );
              })}
            </div>
          </div>
        )}

        {/* Pre-Game Staging Lobby (when room created with "Sala de Espera" — NO auto-balance!) */}
        {hud.status === 'staging' && !matchSummary && (
          <div
            style={{ ...styles.classOverlay, width: 'min(95vw, 900px)' }}
            onMouseDown={(e) => e.stopPropagation()}
            onClick={(e) => e.stopPropagation()}
          >
            <div
              style={{
                display: 'flex',
                justifyContent: 'space-between',
                alignItems: 'center',
                flexWrap: 'wrap',
                gap: 10,
                marginBottom: 12,
                textAlign: 'left',
              }}
            >
              <div>
                <span style={styles.brandBadge}>
                  SALA DE ESPERA · {mapDef.name.toUpperCase()} · {activeRoom.mode.toUpperCase()} ·{' '}
                  {matchLengthLabel(activeRoom.matchLength)}
                </span>
                <h2 style={{ margin: '6px 0 2px', fontSize: 22 }}>{activeRoom.roomName}</h2>
                <div style={{ fontSize: 12, color: '#94a3b8' }}>
                  Esperando jugadores · Cambiá de bando libremente sin auto-equilibrio antes de iniciar.
                </div>
              </div>
              <div style={{ display: 'flex', gap: 7, flexWrap: 'wrap' }}>
                <button
                  type="button"
                  onClick={() => copyInviteLink(activeRoom.roomId)}
                  style={styles.smallBtn}
                >
                  Copiar link de invitación
                </button>
                <button
                  type="button"
                  onClick={() => wsRef.current?.send({ type: 'switch_team' })}
                  style={{ ...styles.smallBtn, borderColor: '#f59e0b', color: '#fef08a', fontWeight: 700 }}
                >
                  Cambiar a {activeRoom.team === 'allies' ? 'EJE' : 'ALIADOS'}
                </button>
                {activeRoom.hostId === playerId ? (
                  <button
                    type="button"
                    onClick={() => wsRef.current?.send({ type: 'start_match' })}
                    style={{ ...styles.battleBtn, padding: '8px 16px', fontSize: 13 }}
                  >
                    ¡INICIAR BATALLA!
                  </button>
                ) : (
                  <span style={{ fontSize: 11, color: '#94a3b8', alignSelf: 'center' }}>
                    Esperando al anfitrión...
                  </span>
                )}
              </div>
            </div>

            {/* Teams Roster */}
            <div
              style={{
                display: 'grid',
                gridTemplateColumns: isCompact ? '1fr' : '1fr 1fr',
                gap: 10,
                marginBottom: 14,
                textAlign: 'left',
              }}
            >
              {(['allies', 'axis'] as const).map((side) => {
                const members = hud.tanks.filter((t) => t.team === side);
                return (
                  <div
                    key={side}
                    style={{
                      background: 'rgba(15, 23, 42, 0.9)',
                      border: `1px solid ${side === 'allies' ? '#4d7c0f' : '#991b1b'}`,
                      borderRadius: 9,
                      padding: 10,
                    }}
                  >
                    <div
                      style={{
                        fontSize: 12,
                        fontWeight: 900,
                        color: teamColor(side),
                        marginBottom: 6,
                      }}
                    >
                      {teamLabel(side)} ({members.length})
                    </div>
                    {members.length === 0 ? (
                      <div style={{ fontSize: 11, color: '#64748b' }}>Sin comandantes aún</div>
                    ) : (
                      <div style={{ display: 'flex', flexDirection: 'column', gap: 4 }}>
                        {members.map((m) => {
                          const sp = TANK_CLASSES[m.pendingClass];
                          const unit = m.team === 'axis' ? sp.axisName : sp.alliesName;
                          return (
                            <div
                              key={m.id}
                              style={{
                                display: 'flex',
                                justifyContent: 'space-between',
                                fontSize: 12,
                                padding: '4px 7px',
                                borderRadius: 5,
                                background: m.id === playerId ? 'rgba(245,158,11,0.16)' : '#090f1c',
                              }}
                            >
                              <strong>
                                {m.name} {m.id === activeRoom.hostId ? '(Anfitrión)' : ''}
                              </strong>
                              <span style={{ color: '#94a3b8' }}>{unit}</span>
                            </div>
                          );
                        })}
                      </div>
                    )}
                  </div>
                );
              })}
            </div>

            {/* Compact Class Picker inside Staging Lobby */}
            <div style={styles.classGrid}>
              {CLASS_ORDER.map((cid, idx) => {
                const spec = getEffectiveTankSpec(cid, balanceConfig);
                const unitName = activeRoom.team === 'axis' ? spec.axisName : spec.alliesName;
                const isSelected = hud.pendingClass === cid;
                return (
                  <button
                    key={cid}
                    type="button"
                    onClick={() => selectTankClass(cid)}
                    style={{
                      ...styles.classCard,
                      padding: 9,
                      borderColor: isSelected ? '#f59e0b' : '#334155',
                      background: isSelected ? 'rgba(245, 158, 11, 0.16)' : 'rgba(15, 23, 42, 0.92)',
                    }}
                  >
                    <div style={{ fontSize: 10, color: '#94a3b8', fontWeight: 700 }}>
                      [{idx + 1}] {spec.label.toUpperCase()}
                    </div>
                    <div style={{ fontSize: 15, fontWeight: 800, color: '#f8fafc', margin: '2px 0' }}>
                      {unitName}
                    </div>
                    <div style={{ fontSize: 10, color: '#cbd5e1' }}>{spec.role}</div>
                  </button>
                );
              })}
            </div>
          </div>
        )}

        {/* In-Battle Options Menu (Switch Team, Live Customization, Invite Link, Leave Match) */}
        {battleOptionsOpen && !matchSummary && (
          <div
            style={styles.overlayCenter}
            onMouseDown={(e) => e.stopPropagation()}
            onClick={(e) => e.stopPropagation()}
          >
            <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', marginBottom: 12 }}>
              <h2 style={{ margin: 0, fontSize: 20 }}>OPCIONES DE PARTIDA</h2>
              <button
                type="button"
                onClick={() => setBattleOptionsOpen(false)}
                style={styles.smallBtn}
              >
                Reanudar
              </button>
            </div>

            <div style={{ display: 'flex', flexDirection: 'column', gap: 12, textAlign: 'left' }}>
              <div style={{ display: 'flex', gap: 8 }}>
                <button
                  type="button"
                  onClick={() => {
                    wsRef.current?.send({ type: 'switch_team' });
                    setBattleOptionsOpen(false);
                  }}
                  style={{ ...styles.tabActive, flex: 1, textAlign: 'center' }}
                >
                  Cambiar a {activeRoom.team === 'allies' ? 'EJE' : 'ALIADOS'}
                </button>
                <button
                  type="button"
                  onClick={() => copyInviteLink(activeRoom.roomId)}
                  style={{ ...styles.smallBtn, flex: 1 }}
                >
                  Copiar link de sala
                </button>
              </div>

              <div style={{ borderTop: '1px solid #1e293b', paddingTop: 10 }}>
                <div style={{ fontSize: 11, fontWeight: 800, color: '#94a3b8', marginBottom: 6 }}>
                  COLOR DE RETÍCULA
                </div>
                <div style={{ display: 'flex', gap: 6, flexWrap: 'wrap' }}>
                  {(Object.keys(RETICLE_THEMES) as ReticleThemeId[]).map((rid) => {
                    const rt = RETICLE_THEMES[rid];
                    const active = playerPrefs.reticleTheme === rid;
                    return (
                      <button
                        key={rid}
                        type="button"
                        onClick={() => setPlayerPrefs({ ...playerPrefs, reticleTheme: rid })}
                        style={{
                          padding: '5px 8px',
                          borderRadius: 6,
                          border: `1.5px solid ${active ? rt.color : '#334155'}`,
                          background: '#0a101d',
                          color: '#f8fafc',
                          fontSize: 11,
                          cursor: 'pointer',
                          display: 'inline-flex',
                          alignItems: 'center',
                          gap: 5,
                        }}
                      >
                        <span style={{ width: 9, height: 9, borderRadius: '50%', background: rt.color }} />
                        {rt.label.split(' ')[0]}
                      </button>
                    );
                  })}
                </div>
              </div>

              <div>
                <div style={{ fontSize: 11, fontWeight: 800, color: '#94a3b8', marginBottom: 4 }}>
                  SENSIBILIDAD DE MIRA ({playerPrefs.aimSensitivity.toFixed(2)}x)
                </div>
                <input
                  type="range"
                  min={0.5}
                  max={2.0}
                  step={0.05}
                  value={playerPrefs.aimSensitivity}
                  onChange={(e) =>
                    setPlayerPrefs({ ...playerPrefs, aimSensitivity: Number(e.target.value) })
                  }
                  style={{ width: '100%', accentColor: '#f59e0b' }}
                />
              </div>

              {effectiveAdmin && (
                <div>
                  <div style={{ fontSize: 11, fontWeight: 800, color: '#facc15', marginBottom: 6 }}>
                    CAMUFLAJE (ADMIN)
                  </div>
                  <div style={{ display: 'flex', gap: 6, flexWrap: 'wrap' }}>
                    {(Object.keys(TANK_CAMOS) as TankCamoId[]).map((cid) => {
                      const camo = TANK_CAMOS[cid];
                      const active = playerPrefs.tankCamo === cid;
                      return (
                        <button
                          key={cid}
                          type="button"
                          onClick={() => setPlayerPrefs({ ...playerPrefs, tankCamo: cid })}
                          style={{
                            padding: '4px 8px',
                            borderRadius: 6,
                            border: `1.5px solid ${active ? '#f59e0b' : '#334155'}`,
                            background: '#0a101d',
                            color: '#f8fafc',
                            fontSize: 10,
                            cursor: 'pointer',
                            display: 'inline-flex',
                            alignItems: 'center',
                            gap: 5,
                          }}
                        >
                          <span style={{ width: 10, height: 10, borderRadius: 3, background: camo.swatch }} />
                          {camo.label.split(' ')[0]}
                        </button>
                      );
                    })}
                  </div>
                </div>
              )}

              <div style={{ borderTop: '1px solid #1e293b', paddingTop: 10, display: 'flex', gap: 8 }}>
                <button
                  type="button"
                  onClick={() => setBattleOptionsOpen(false)}
                  style={{ ...styles.smallBtn, flex: 1, padding: '9px 12px' }}
                >
                  Volver al combate
                </button>
                <button
                  type="button"
                  onClick={() => {
                    setBattleOptionsOpen(false);
                    wsRef.current?.send({ type: 'leave_room' });
                    setActiveRoom(null);
                  }}
                  style={{ ...styles.dangerBtn, flex: 1, padding: '9px 12px' }}
                >
                  Salir al Garaje
                </button>
              </div>
            </div>
          </div>
        )}

        {/* Waiting / Countdown / Respawn Class Selector */}
        {hud.status === 'waiting' &&
          !matchSummary &&
          renderClassPicker(
            activeRoom.team,
            hud.pendingClass,
            'Esperando jugadores mínimos...',
            'Sala sin bots pausada hasta reunir al menos 1 comandante por bando. Elegí tu blindado (1-4):'
          )}

        {hud.status === 'countdown' &&
          !matchSummary &&
          renderClassPicker(
            activeRoom.team,
            hud.pendingClass,
            `¡LA BATALLA INICIA EN ${hud.countdownRemaining}s!`,
            `Mapa: ${mapDef.name} · Elegí tu clase antes de desplegar (teclas 1-4):`
          )}

        {isPlaying &&
          !hud.alive &&
          !matchSummary &&
          renderClassPicker(
            activeRoom.team,
            hud.pendingClass,
            `Vehículo destruido · Reapareciendo en ${Math.ceil(hud.respawn)}s`,
            'Tu mouse está libre — elegí tu próximo tanque antes de volver a la batalla:'
          )}

        {/* Post-Match WoTB Battle Report */}
        {matchSummary && (
          <div
            style={styles.overlayCenter}
            onMouseDown={(e) => e.stopPropagation()}
            onClick={(e) => e.stopPropagation()}
          >
            <div style={styles.brandBadge}>REPORTE DE BATALLA</div>
            <h2
              style={{
                margin: '8px 0 4px',
                fontSize: 30,
                letterSpacing: 1.2,
                color:
                  matchSummary.winner === 'draw'
                    ? '#facc15'
                    : matchSummary.winner === activeRoom.team
                      ? '#4ade80'
                      : '#f87171',
              }}
            >
              {matchSummary.winner === 'draw'
                ? 'EMPATE'
                : matchSummary.winner === activeRoom.team
                  ? '¡VICTORIA!'
                  : 'DERROTA'}
            </h2>
            <div style={{ fontSize: 12, color: '#94a3b8', marginBottom: 4 }}>
              {matchSummary.winner === 'draw'
                ? 'Igualdad al cierre de la batalla'
                : matchSummary.winner === activeRoom.team
                  ? `Ganaste luchando para ${teamLabel(activeRoom.team)}`
                  : `Perdiste la batalla · Tu bando: ${teamLabel(activeRoom.team)}`}
            </div>
            <p style={{ fontSize: 18, fontWeight: 800, margin: '4px 0 14px' }}>
              <span style={{ color: '#a3e635' }}>Aliados {matchSummary.alliesScore}</span>
              {' — '}
              <span style={{ color: '#f87171' }}>Eje {matchSummary.axisScore}</span>
            </p>
            <div style={{ textAlign: 'left', fontSize: 12, marginBottom: 16, maxHeight: 260, overflowY: 'auto' }}>
              {matchSummary.players
                .slice()
                .sort((a, b) => b.damageDealt - a.damageDealt)
                .map((p) => {
                  const unit =
                    p.team === 'axis'
                      ? TANK_CLASSES[p.tankClass].axisName
                      : TANK_CLASSES[p.tankClass].alliesName;
                  return (
                    <div
                      key={p.id}
                      style={{
                        display: 'flex',
                        justifyContent: 'space-between',
                        gap: 16,
                        padding: '5px 8px',
                        borderBottom: '1px solid #1e293b',
                      }}
                    >
                      <span style={{ color: teamColor(p.team), fontWeight: 700 }}>
                        {p.name} · {unit}
                      </span>
                      <span style={{ color: '#cbd5e1' }}>
                        <strong style={{ color: '#fb923c' }}>{p.damageDealt} DMG</strong> · {p.kills}K/{p.deaths}D ·{' '}
                        {p.bounces} Reb. {p.flagsCaptured > 0 ? `· 🚩${p.flagsCaptured}` : ''}
                      </span>
                    </div>
                  );
                })}
            </div>
            <button
              type="button"
              onClick={() => {
                wsRef.current?.send({ type: 'leave_room' });
                setActiveRoom(null);
              }}
              style={styles.battleBtn}
            >
              VOLVER AL GARAJE
            </button>
          </div>
        )}

        {effectiveAdmin && adminOpen && (
          <AdminModal
            config={balanceConfig}
            notice={adminNotice}
            onSave={(cfg) => wsRef.current?.send({ type: 'admin_save_config', config: cfg })}
            onReset={() => wsRef.current?.send({ type: 'admin_reset_config' })}
            onClose={() => setAdminOpen(false)}
          />
        )}

        <ConnectionOverlay
          wsInfo={wsInfo}
          webglLost={webglLost}
          inMatch
          onRetry={() => wsRef.current?.retryNow()}
          onLeaveMatch={() => {
            wsRef.current?.send({ type: 'leave_room' });
            setActiveRoom(null);
          }}
          onRelogin={handleLogout}
        />
      </div>
    );
  }

  // =========================================================================
  // 3. WoTB-STYLE GARAGE LOBBY, LEADERBOARD & AWS TELEMETRY
  // =========================================================================
  const effectiveAdminLobby =
    isAdmin ||
    session.email.trim().toLowerCase() === SUPER_ADMIN_EMAIL ||
    balanceConfig.adminEmails.includes(session.email.trim().toLowerCase());

  const previewSpec = getEffectiveTankSpec(previewClass, balanceConfig);
  const previewUnitName = previewTeam === 'axis' ? previewSpec.axisName : previewSpec.alliesName;

  const statBars = [
    { label: 'Potencia de Fuego (Daño)', val: previewSpec.shellDamage, max: 120, unit: 'HP', color: '#fb923c' },
    { label: 'Penetración Blindaje', val: previewSpec.penetrationMm, max: 210, unit: 'mm', color: '#facc15' },
    { label: 'Blindaje Frontal', val: previewSpec.armorFrontMm, max: 180, unit: 'mm', color: '#38bdf8' },
    { label: 'Movilidad', val: Math.round(previewSpec.forwardSpeed * 4.2), max: 55, unit: 'km/h', color: '#4ade80' },
  ];

  return (
    <div style={styles.page}>
      <div style={styles.lobbyShell}>
        {/* Top Command Header & Navigation */}
        <div style={styles.lobbyHeader}>
          <div style={{ display: 'flex', alignItems: 'center', gap: 12 }}>
            <img
              src="/protoblitz-icon.png"
              alt="ProtoBlitz"
              style={{
                width: 44,
                height: 44,
                objectFit: 'contain',
                filter: 'drop-shadow(0 4px 10px rgba(0,0,0,0.6))',
              }}
            />
            <div>
              <div style={{ display: 'flex', alignItems: 'center', gap: 10 }}>
                <img
                  src="/protoblitz-wordmark.png"
                  alt="ProtoBlitz"
                  style={{ height: 28, width: 'auto', display: 'block' }}
                />
              </div>
              <div style={{ fontSize: 12, color: '#94a3b8', marginTop: 4, display: 'flex', alignItems: 'center', gap: 6, flexWrap: 'wrap' }}>
                <span>
                  Comandante: <strong style={{ color: '#f8fafc' }}>{session.callsign}</strong> ({session.email})
                </span>
                {effectiveAdminLobby && (
                  <span style={{ color: '#facc15', fontWeight: 800, display: 'inline-flex', alignItems: 'center', gap: 3 }}>
                    <IconShield size={12} color="#facc15" /> ADMIN
                  </span>
                )}
                <span>·</span>
                <span style={{ color: wsConnected ? '#4ade80' : '#f87171', fontWeight: 700 }}>
                  {wsConnected ? `● Online (${pingMs} ms)` : '○ Conectando...'}
                </span>
                {wsConnected && (
                  <>
                    <span>·</span>
                    <span style={{ color: '#cbd5e1' }}>
                      Conectados: <strong style={{ color: '#38bdf8' }}>{presence.onlineCount}</strong> ({presence.inLobbyCount} en lobby · {presence.inMatchCount} en partida)
                    </span>
                  </>
                )}
              </div>
            </div>
          </div>

          <div style={{ display: 'flex', gap: 7, flexWrap: 'wrap', alignItems: 'center' }}>
            <button
              type="button"
              onClick={() => setLobbyTab('garage')}
              style={{
                ...(lobbyTab === 'garage' ? styles.navActive : styles.navBtn),
                display: 'inline-flex',
                alignItems: 'center',
                gap: 6,
              }}
            >
              <IconTank size={15} /> Garaje y Batalla
            </button>
            <button
              type="button"
              onClick={() => {
                setLobbyTab('leaderboard');
                void fetchLeaderboard();
              }}
              style={{
                ...(lobbyTab === 'leaderboard' ? styles.navActive : styles.navBtn),
                display: 'inline-flex',
                alignItems: 'center',
                gap: 6,
              }}
            >
              <IconTrophy size={15} /> Tabla de Posiciones
            </button>
            {effectiveAdminLobby && (
              <button
                type="button"
                onClick={() => {
                  setLobbyTab('analytics');
                  void fetchAnalytics();
                  void fetchFeedbackList();
                }}
                style={{
                  ...(lobbyTab === 'analytics' ? styles.navActive : styles.navBtn),
                  display: 'inline-flex',
                  alignItems: 'center',
                  gap: 6,
                }}
              >
                <IconTelemetry size={15} /> Telemetría AWS
              </button>
            )}
            {effectiveAdminLobby && (
              <button
                type="button"
                onClick={() => setAdminOpen(true)}
                style={{
                  ...styles.navBtn,
                  borderColor: '#facc15',
                  color: '#fef08a',
                  display: 'inline-flex',
                  alignItems: 'center',
                  gap: 6,
                }}
              >
                <IconSettings size={15} /> Balance Admin
              </button>
            )}
            {session.mode !== 'guest' ? (
              <button
                type="button"
                onClick={() => {
                  setLobbyTab('profile');
                  void fetchPersonalStats();
                }}
                style={{
                  ...(lobbyTab === 'profile' ? styles.navActive : styles.navBtn),
                  display: 'inline-flex',
                  alignItems: 'center',
                  gap: 6,
                }}
              >
                <IconShield size={15} /> Mi Perfil
              </button>
            ) : (
              <button
                type="button"
                onClick={() => {
                  handleLogout();
                  setAuthTab('signup');
                }}
                style={{ ...styles.navBtn, borderColor: '#38bdf8', color: '#bae6fd' }}
              >
                Crear cuenta (Demo)
              </button>
            )}
            <button
              type="button"
              onClick={() => {
                setFbError('');
                setFbStatus('');
                setFeedbackOpen(true);
              }}
              style={{
                ...styles.navBtn,
                borderColor: '#475569',
                display: 'inline-flex',
                alignItems: 'center',
                gap: 5,
              }}
              title="Reportar un error o enviar una sugerencia"
            >
              Sugerencias / Bugs
            </button>
            <button
              type="button"
              onClick={toggleFullscreen}
              style={{
                ...styles.navBtn,
                display: 'inline-flex',
                alignItems: 'center',
                gap: 5,
              }}
              title={isTouchDevice ? 'Pantalla completa (horizontal automático)' : 'Pantalla completa'}
            >
              ⛶ {!isCompact && 'Pantalla Completa'}
            </button>
            <button type="button" onClick={handleLogout} style={styles.navBtn}>
              Salir
            </button>
          </div>
        </div>

        {wsError && <div style={{ color: '#f87171', marginBottom: 12, fontSize: 13 }}>{wsError}</div>}
        {apiError && (
          <div
            style={{
              display: 'flex',
              justifyContent: 'space-between',
              alignItems: 'center',
              gap: 10,
              marginBottom: 12,
              padding: '8px 12px',
              borderRadius: 8,
              background: 'rgba(185, 28, 28, 0.2)',
              border: '1px solid #ef4444',
              color: '#fecaca',
              fontSize: 12,
            }}
          >
            <span>⚠️ {apiError}</span>
            <button
              type="button"
              onClick={() => {
                void fetchLeaderboard();
                void fetchAnalytics();
              }}
              style={styles.smallBtn}
            >
              ↻ Reintentar
            </button>
          </div>
        )}

        {/* TAB 1: GARAGE & BATTLE */}
        {lobbyTab === 'garage' && (
          <div
            style={{
              ...styles.garageLayout,
              gridTemplateColumns: isCompact ? '1fr' : 'minmax(0, 1.45fr) minmax(300px, 1fr)',
            }}
          >
            {/* Left: Interactive 3D Hangar Showcase + Tank Carousel */}
            <div style={{ display: 'flex', flexDirection: 'column', gap: 12 }}>
              <div style={styles.section}>
                <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', marginBottom: 10 }}>
                  <div>
                    <div style={{ fontSize: 11, color: '#94a3b8', fontWeight: 800, letterSpacing: 1 }}>
                      HANGAR 3D INTERACTIVO · {previewSpec.label.toUpperCase()}
                    </div>
                    <div style={{ fontSize: 24, fontWeight: 900, color: '#f8fafc', letterSpacing: 0.5 }}>
                      {previewUnitName}
                    </div>
                  </div>
                  <div style={{ display: 'flex', gap: 6 }}>
                    <button
                      type="button"
                      onClick={() => setPreviewTeam('axis')}
                      style={previewTeam === 'axis' ? styles.axisBtnActive : styles.tab}
                    >
                      EJE
                    </button>
                    <button
                      type="button"
                      onClick={() => setPreviewTeam('allies')}
                      style={previewTeam === 'allies' ? styles.alliesBtnActive : styles.tab}
                    >
                      ALIADOS
                    </button>
                  </div>
                </div>

                <TankGaragePreview
                  tankClass={previewClass}
                  team={previewTeam}
                  camo={effectiveAdminLobby ? playerPrefs.tankCamo : 'standard'}
                />

                <div style={{ fontSize: 12, color: '#cbd5e1', marginTop: 10, marginBottom: 10 }}>
                  {previewSpec.role}
                </div>

                {/* WoTB Tactical Stat Bars */}
                <div style={{ display: 'grid', gridTemplateColumns: '1fr 1fr', gap: 10 }}>
                  {statBars.map((sb) => (
                    <div key={sb.label}>
                      <div style={{ display: 'flex', justifyContent: 'space-between', fontSize: 11, marginBottom: 3 }}>
                        <span style={{ color: '#94a3b8' }}>{sb.label}</span>
                        <strong style={{ color: sb.color }}>
                          {sb.val} {sb.unit}
                        </strong>
                      </div>
                      <div style={{ ...styles.barTrack, height: 7 }}>
                        <div
                          style={{
                            width: `${Math.min(100, (sb.val / sb.max) * 100)}%`,
                            height: '100%',
                            background: sb.color,
                            borderRadius: 4,
                          }}
                        />
                      </div>
                    </div>
                  ))}
                </div>
              </div>

              {/* WoTB Bottom Tank Carousel (All 4 Classes) */}
              <div style={{ display: 'grid', gridTemplateColumns: 'repeat(4, 1fr)', gap: 8 }}>
                {CLASS_ORDER.map((cid) => {
                  const sp = getEffectiveTankSpec(cid, balanceConfig);
                  const nm = previewTeam === 'axis' ? sp.axisName : sp.alliesName;
                  const active = previewClass === cid;
                  return (
                    <button
                      key={cid}
                      type="button"
                      onClick={() => setPreviewClass(cid)}
                      style={{
                        ...styles.carouselCard,
                        borderColor: active ? '#f59e0b' : '#334155',
                        background: active ? 'rgba(245, 158, 11, 0.16)' : 'rgba(15, 23, 42, 0.85)',
                      }}
                    >
                      <div style={{ fontSize: 10, color: '#94a3b8', fontWeight: 700 }}>
                        {sp.label.toUpperCase()}
                      </div>
                      <div style={{ fontSize: 14, fontWeight: 800, color: '#f8fafc', margin: '3px 0' }}>
                        {nm}
                      </div>
                      <div style={{ fontSize: 11, color: '#cbd5e1' }}>
                        HP {sp.maxHp} · {sp.reloadSeconds}s
                      </div>
                    </button>
                  );
                })}
              </div>
            </div>

            {/* Right: Operations Center (Quick Match, Custom Room, Active Rooms) */}
            <div style={{ display: 'flex', flexDirection: 'column', gap: 12 }}>
              {/* Separate Quick Match Card */}
              <div
                style={{
                  ...styles.section,
                  borderColor: 'rgba(56, 189, 248, 0.35)',
                  background: 'linear-gradient(180deg, rgba(14, 30, 56, 0.92), rgba(15, 23, 42, 0.9))',
                }}
              >
                <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', marginBottom: 6 }}>
                  <h3 style={{ margin: 0, fontSize: 15, letterSpacing: 0.6, color: '#e0f2fe' }}>
                    ⚡ BATALLA RÁPIDA
                  </h3>
                  <span style={{ fontSize: 10, color: '#7dd3fc', fontWeight: 700, letterSpacing: 0.7 }}>
                    EMPAREJAMIENTO INSTANTÁNEO
                  </span>
                </div>
                <div style={{ fontSize: 11, color: '#94a3b8', marginBottom: 10 }}>
                  Te une al instante a una partida abierta o crea un mapa aleatorio con bots.
                </div>
                <button
                  type="button"
                  disabled={!wsConnected}
                  onClick={() =>
                    wsRef.current?.send({
                      type: 'quick_match',
                      callsign: session.callsign,
                    })
                  }
                  style={{
                    ...styles.battleBtn,
                    width: '100%',
                    background: 'linear-gradient(135deg, #0284c7, #2563eb)',
                    borderColor: '#38bdf8',
                    boxShadow: '0 6px 20px rgba(37, 99, 235, 0.35)',
                  }}
                >
                  ⚡ JUGAR BATALLA RÁPIDA
                </button>
              </div>

              {/* Separate Create Custom Room Card */}
              <div style={styles.section}>
                <h3
                  style={{
                    margin: '0 0 10px',
                    fontSize: 15,
                    letterSpacing: 0.6,
                    display: 'flex',
                    alignItems: 'center',
                    gap: 7,
                  }}
                >
                  <IconCrosshair size={16} color="#f59e0b" /> CREAR SALA PERSONALIZADA
                </h3>

                {/* Game Mode Selector */}
                <div
                  style={{
                    fontSize: 10,
                    fontWeight: 800,
                    letterSpacing: 0.9,
                    color: '#94a3b8',
                    marginBottom: 5,
                  }}
                >
                  MODO DE JUEGO
                </div>
                <div style={{ display: 'grid', gridTemplateColumns: '1fr 1fr', gap: 8, marginBottom: 10 }}>
                  <button
                    type="button"
                    onClick={() => {
                      setNewGameType('capture');
                      const firstMap = MAPS_BY_GAME_TYPE.capture[0];
                      setNewMapId(firstMap);
                      setNewRoomName(`${MAPS[firstMap].name} ${newRoomMode}`);
                    }}
                    style={newGameType === 'capture' ? styles.tabActive : styles.tab}
                  >
                    <div style={{ display: 'flex', alignItems: 'center', gap: 6 }}>
                      <IconFlag size={13} color={newGameType === 'capture' ? '#fbbf24' : '#94a3b8'} />
                      <strong>Captura Banderas</strong>
                    </div>
                    <div style={{ fontSize: 11, opacity: 0.8, marginTop: 2 }}>3 mapas · Sectores A/B/C</div>
                  </button>
                  <button
                    type="button"
                    onClick={() => {
                      setNewGameType('elimination');
                      const firstMap = MAPS_BY_GAME_TYPE.elimination[0];
                      setNewMapId(firstMap);
                      setNewRoomName(`${MAPS[firstMap].name} ${newRoomMode}`);
                    }}
                    style={newGameType === 'elimination' ? styles.tabActive : styles.tab}
                  >
                    <div style={{ display: 'flex', alignItems: 'center', gap: 6 }}>
                      <IconCrosshair size={13} color={newGameType === 'elimination' ? '#f87171' : '#94a3b8'} />
                      <strong>Eliminación</strong>
                    </div>
                    <div style={{ fontSize: 11, opacity: 0.8, marginTop: 2 }}>3 mapas · Combate total</div>
                  </button>
                </div>

                {/* Map Selector */}
                <div style={{ marginBottom: 10 }}>
                  <div
                    style={{
                      fontSize: 10,
                      fontWeight: 800,
                      letterSpacing: 0.9,
                      color: '#94a3b8',
                      marginBottom: 5,
                    }}
                  >
                    CAMPO DE BATALLA
                  </div>
                  <div style={{ display: 'flex', flexDirection: 'column', gap: 5 }}>
                    {MAPS_BY_GAME_TYPE[newGameType].map((mid) => {
                      const md = MAPS[mid];
                      const selected = newMapId === mid;
                      return (
                        <button
                          key={mid}
                          type="button"
                          onClick={() => {
                            setNewMapId(mid);
                            setNewRoomName(`${md.name} ${newRoomMode}`);
                          }}
                          style={{
                            ...(selected ? styles.tabActive : styles.tab),
                            padding: '6px 10px',
                            display: 'flex',
                            justifyContent: 'space-between',
                            alignItems: 'center',
                            gap: 8,
                          }}
                        >
                          <div>
                            <div style={{ fontSize: 12, fontWeight: 800 }}>{md.name}</div>
                            <div style={{ fontSize: 10, opacity: 0.78 }}>{md.subtitle}</div>
                          </div>
                          {selected && (
                            <span style={{ fontSize: 10, fontWeight: 800, color: '#fbbf24', whiteSpace: 'nowrap' }}>
                              ACTIVO
                            </span>
                          )}
                        </button>
                      );
                    })}
                  </div>
                </div>

                {/* Team Size Selector */}
                <div
                  style={{
                    fontSize: 10,
                    fontWeight: 800,
                    letterSpacing: 0.9,
                    color: '#94a3b8',
                    marginBottom: 5,
                  }}
                >
                  CANTIDAD DE JUGADORES
                </div>
                <div style={{ display: 'grid', gridTemplateColumns: 'repeat(4, 1fr)', gap: 6, marginBottom: 10 }}>
                  {(['1v1', '2v2', '5v5', '7v7'] as const).map((m) => (
                    <button
                      key={m}
                      type="button"
                      onClick={() => {
                        setNewRoomMode(m);
                        setNewRoomName(`${MAPS[newMapId].name} ${m}`);
                      }}
                      style={{
                        ...(newRoomMode === m ? styles.tabActive : styles.tab),
                        textAlign: 'center',
                      }}
                    >
                      <strong>{m.toUpperCase()}</strong>
                    </button>
                  ))}
                </div>

                {/* Match Duration Selector: Blitz (Rápido) · Batalla (Normal) · Guerra (Largo) */}
                <div
                  style={{
                    fontSize: 10,
                    fontWeight: 800,
                    letterSpacing: 0.9,
                    color: '#94a3b8',
                    marginBottom: 5,
                  }}
                >
                  DURACIÓN
                </div>
                <div style={{ display: 'grid', gridTemplateColumns: 'repeat(3, 1fr)', gap: 6, marginBottom: 10 }}>
                  {(
                    [
                      { id: 'blitz', title: 'BLITZ', sub: 'Rápido' },
                      { id: 'battle', title: 'BATALLA', sub: 'Normal' },
                      { id: 'war', title: 'GUERRA', sub: 'Largo' },
                    ] as const
                  ).map((opt) => (
                    <button
                      key={opt.id}
                      type="button"
                      onClick={() => setNewMatchLength(opt.id)}
                      style={{
                        ...(newMatchLength === opt.id ? styles.tabActive : styles.tab),
                        textAlign: 'center',
                        padding: '6px 6px',
                      }}
                    >
                      <div style={{ fontSize: 12, fontWeight: 800 }}>{opt.title}</div>
                      <div style={{ fontSize: 10, opacity: 0.8 }}>{opt.sub}</div>
                    </button>
                  ))}
                </div>

                {/* Match Name */}
                <div
                  style={{
                    fontSize: 10,
                    fontWeight: 800,
                    letterSpacing: 0.9,
                    color: '#94a3b8',
                    marginBottom: 5,
                  }}
                >
                  NOMBRE DE LA PARTIDA
                </div>
                <input
                  type="text"
                  value={newRoomName}
                  onChange={(e) => setNewRoomName(e.target.value)}
                  placeholder="Nombre de la sala"
                  style={{ ...styles.input, width: '100%', marginBottom: 10 }}
                />

                {/* Extra Options */}
                <div
                  style={{
                    fontSize: 10,
                    fontWeight: 800,
                    letterSpacing: 0.9,
                    color: '#94a3b8',
                    marginBottom: 5,
                  }}
                >
                  OPCIONES EXTRAS
                </div>
                <label
                  style={{
                    display: 'flex',
                    alignItems: 'center',
                    gap: 8,
                    fontSize: 12,
                    color: '#cbd5e1',
                    marginBottom: 8,
                  }}
                >
                  <input
                    type="checkbox"
                    checked={fillBots}
                    onChange={(e) => setFillBots(e.target.checked)}
                  />
                  Completar con Bots IA (sin bots espera mínimo 1 jugador por bando)
                </label>

                <label
                  style={{
                    display: 'flex',
                    alignItems: 'center',
                    gap: 8,
                    fontSize: 12,
                    color: '#cbd5e1',
                    marginBottom: 12,
                  }}
                >
                  <input
                    type="checkbox"
                    checked={waitInLobby}
                    onChange={(e) => setWaitInLobby(e.target.checked)}
                  />
                  Abrir Sala de Espera previa (elegir equipos libremente y esperar amigos)
                </label>

                <div
                  style={{
                    display: 'flex',
                    alignItems: 'center',
                    justifyContent: 'space-between',
                    fontSize: 12,
                    color: '#cbd5e1',
                    marginBottom: 10,
                    padding: '6px 10px',
                    borderRadius: 8,
                    background: 'rgba(15, 23, 42, 0.75)',
                    border: `1px solid ${previewTeam === 'axis' ? '#b91c1c' : '#4d7c0f'}`,
                  }}
                >
                  <span>
                    Bando elegido:{' '}
                    <strong style={{ color: teamColor(previewTeam) }}>{teamLabel(previewTeam)}</strong>
                  </span>
                  <div style={{ display: 'flex', gap: 4 }}>
                    <button
                      type="button"
                      onClick={() => setPreviewTeam('axis')}
                      style={{
                        ...(previewTeam === 'axis' ? styles.axisBtnActive : styles.smallBtn),
                        padding: '3px 8px',
                        fontSize: 11,
                      }}
                    >
                      EJE
                    </button>
                    <button
                      type="button"
                      onClick={() => setPreviewTeam('allies')}
                      style={{
                        ...(previewTeam === 'allies' ? styles.alliesBtnActive : styles.smallBtn),
                        padding: '3px 8px',
                        fontSize: 11,
                      }}
                    >
                      ALIADOS
                    </button>
                  </div>
                </div>

                <button
                  type="button"
                  disabled={!wsConnected}
                  onClick={() =>
                    wsRef.current?.send({
                      type: 'create_room',
                      name: newRoomName,
                      mode: newRoomMode,
                      matchLength: newMatchLength,
                      gameType: newGameType,
                      mapId: newMapId,
                      fillBots,
                      waitInLobby,
                      preferredTeam: previewTeam,
                      callsign: session.callsign,
                    })
                  }
                  style={{ ...styles.battleBtn, width: '100%' }}
                >
                  ¡A LA BATALLA ({teamLabel(previewTeam)})!
                </button>
              </div>

              {/* Active Rooms List */}
              <div style={{ ...styles.section, flex: 1 }}>
                <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', marginBottom: 10 }}>
                  <h3 style={{ margin: 0, fontSize: 15, display: 'flex', alignItems: 'center', gap: 6 }}>
                    <IconRadar size={15} color="#38bdf8" /> SALAS ACTIVAS ({rooms.length})
                  </h3>
                  <button
                    type="button"
                    onClick={() => wsRef.current?.send({ type: 'list_rooms' })}
                    style={styles.smallBtn}
                  >
                    ↻
                  </button>
                </div>

                {rooms.length === 0 ? (
                  <p style={{ color: '#94a3b8', fontSize: 13, margin: 0 }}>
                    No hay batallas en curso. Creá una sala arriba para invitar a tus amigos.
                  </p>
                ) : (
                  <div style={{ display: 'flex', flexDirection: 'column', gap: 8, maxHeight: 230, overflowY: 'auto' }}>
                    {rooms.map((r) => (
                      <div key={r.roomId} style={styles.roomRow}>
                        <div>
                          <div style={{ display: 'flex', alignItems: 'center', gap: 6 }}>
                            <span style={{ ...styles.modeTag, display: 'inline-flex', alignItems: 'center', gap: 4 }}>
                              {r.gameType === 'capture' ? (
                                <IconFlag size={11} color="#fbbf24" />
                              ) : (
                                <IconCrosshair size={11} color="#f87171" />
                              )}
                              {r.mode.toUpperCase()} · {matchLengthLabel(r.matchLength)}
                            </span>
                            <strong style={{ fontSize: 13 }}>{r.name}</strong>
                          </div>
                          <div style={{ fontSize: 11, color: '#94a3b8', marginTop: 3 }}>
                            {MAPS[r.mapId]?.name ?? r.mapId} · Aliados {r.alliesCount}/{r.maxPerTeam} · Eje {r.axisCount}/{r.maxPerTeam} · Jugadores: {r.humanCount}
                          </div>
                        </div>
                        <div style={{ display: 'flex', gap: 5 }}>
                          <button
                            type="button"
                            onClick={() => copyInviteLink(r.roomId)}
                            style={styles.smallBtn}
                            title="Copiar link directo a esta sala"
                          >
                            Link
                          </button>
                          <button
                            type="button"
                            onClick={() =>
                              wsRef.current?.send({
                                type: 'join_room',
                                roomId: r.roomId,
                                preferredTeam: previewTeam,
                                callsign: session.callsign,
                              })
                            }
                            style={styles.joinBtn}
                          >
                            Unirse
                          </button>
                        </div>
                      </div>
                    ))}
                  </div>
                )}
              </div>

              {/* Lobby Chat Box (Anti-Spam Protected!) */}
              <div style={styles.section}>
                <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', marginBottom: 8 }}>
                  <h3 style={{ margin: 0, fontSize: 14, letterSpacing: 0.6 }}>CHAT DEL LOBBY</h3>
                  <span style={{ fontSize: 11, color: '#94a3b8' }}>
                    {presence.inLobbyCount} en lobby
                  </span>
                </div>
                <div
                  ref={lobbyChatListRef}
                  style={{
                    height: 125,
                    overflowY: 'auto',
                    background: '#090f1c',
                    border: '1px solid #1e293b',
                    borderRadius: 8,
                    padding: '8px 10px',
                    display: 'flex',
                    flexDirection: 'column',
                    gap: 4,
                    marginBottom: 8,
                    fontSize: 12,
                  }}
                >
                  {lobbyChat.length === 0 ? (
                    <div style={{ color: '#64748b', fontSize: 11 }}>
                      Saludá a los comandantes conectados o coordiná una sala...
                    </div>
                  ) : (
                    lobbyChat.map((m) => (
                      <div key={m.id} style={{ lineHeight: 1.35, wordBreak: 'break-word' }}>
                        <span style={{ color: '#64748b', fontSize: 10, marginRight: 5 }}>
                          {new Date(m.timestamp).toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' })}
                        </span>
                        <strong style={{ color: m.isAdmin ? '#facc15' : '#38bdf8' }}>
                          {m.senderName}:
                        </strong>{' '}
                        <span style={{ color: '#e2e8f0' }}>{m.text}</span>
                      </div>
                    ))
                  )}
                </div>
                {chatNotice && (
                  <div style={{ color: '#fca5a5', fontSize: 11, marginBottom: 6 }}>{chatNotice}</div>
                )}
                <form
                  onSubmit={(e) => {
                    e.preventDefault();
                    sendChatMessage('lobby', lobbyChatInput);
                    setLobbyChatInput('');
                  }}
                  style={{ display: 'flex', gap: 6 }}
                >
                  <input
                    type="text"
                    maxLength={160}
                    disabled={!wsConnected}
                    value={lobbyChatInput}
                    onChange={(e) => setLobbyChatInput(e.target.value)}
                    placeholder="Escribí un mensaje al lobby..."
                    style={{ ...styles.input, flex: 1, padding: '7px 10px', fontSize: 12 }}
                  />
                  <button type="submit" disabled={!wsConnected} style={styles.joinBtn}>
                    Enviar
                  </button>
                </form>
              </div>
            </div>
          </div>
        )}

        {/* TAB 2: FULL LEADERBOARD */}
        {lobbyTab === 'leaderboard' && (
          <LeaderboardPanel
            rows={leaderboard}
            loading={lbLoading}
            mode={lbMode}
            tankClass={lbClass}
            sortBy={lbSort}
            onModeChange={setLbMode}
            onClassChange={setLbClass}
            onSortChange={setLbSort}
            onRefresh={() => void fetchLeaderboard(lbMode, lbClass, lbSort)}
          />
        )}

        {/* TAB 3: EMBEDDED USER PROFILE (Stats decoupled from Leaderboard filters, Security, Admin Camo) */}
        {lobbyTab === 'profile' && config && (
          <ProfilePanel
            config={config}
            session={session}
            isAdmin={effectiveAdminLobby}
            stats={personalStats}
            prefs={playerPrefs}
            onSessionUpdate={(updated) => {
              setSession(updated);
              wsRef.current?.send({ type: 'update_callsign', callsign: updated.callsign });
            }}
            onPrefsChange={setPlayerPrefs}
          />
        )}

        {/* TAB 4: AWS TELEMETRY, FINOPS & PLAYER FEEDBACK INBOX (Admin-only visibility!) */}
        {lobbyTab === 'analytics' && effectiveAdminLobby && (
          <div style={{ display: 'flex', flexDirection: 'column', gap: 14 }}>
            <div style={styles.section}>
              <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', marginBottom: 14 }}>
                <div>
                  <h2 style={{ margin: 0, fontSize: 20, display: 'flex', alignItems: 'center', gap: 8 }}>
                    <IconTelemetry size={20} color="#38bdf8" /> Telemetría en Vivo & FinOps AWS
                  </h2>
                  <div style={{ fontSize: 12, color: '#94a3b8', marginTop: 2 }}>
                    Pipeline desacoplado: ECS Fargate ARM64 → EventBridge → Lambda ARM64 → DynamoDB + S3
                  </div>
                </div>
                <button
                  type="button"
                  onClick={() => {
                    void fetchAnalytics();
                    void fetchFeedbackList();
                  }}
                  style={styles.smallBtn}
                >
                  ↻ Actualizar
                </button>
              </div>
              <div style={{ display: 'grid', gridTemplateColumns: 'repeat(auto-fit, minmax(175px, 1fr))', gap: 12 }}>
                {[
                  { label: 'Región AWS', value: analytics?.region || 'us-east-2', color: '#38bdf8' },
                  { label: 'Partidas Totales', value: String(analytics?.totalMatches ?? 0), color: '#f8fafc' },
                  { label: 'Daño Acumulado', value: (analytics?.totalDamage ?? 0).toLocaleString(), color: '#fb923c' },
                  { label: 'Bajas Totales', value: String(analytics?.totalKills ?? 0), color: '#f87171' },
                  { label: 'Banderas Capturadas', value: String(analytics?.totalFlagsCaptured ?? 0), color: '#a3e635' },
                  { label: 'Disparos Rebotados', value: String(analytics?.totalBounces ?? 0), color: '#7dd3fc' },
                  {
                    label: 'Balance Aliados / Eje',
                    value: `${analytics?.alliesWins ?? 0}V / ${analytics?.axisWins ?? 0}V`,
                    color: '#facc15',
                  },
                  {
                    label: 'Costo Estimado Infra',
                    value: `USD ${analytics?.estimatedCostPerHourUsd ?? 0.0325}/h`,
                    color: '#4ade80',
                  },
                ].map((card) => (
                  <div key={card.label} style={styles.metricCard}>
                    <div style={{ fontSize: 11, color: '#94a3b8', fontWeight: 700 }}>{card.label}</div>
                    <div style={{ fontSize: 22, fontWeight: 900, color: card.color, marginTop: 4 }}>{card.value}</div>
                  </div>
                ))}
              </div>
            </div>

            {/* Admin Bug & Suggestion Inbox */}
            <div style={styles.section}>
              <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', marginBottom: 12 }}>
                <div>
                  <h3 style={{ margin: 0, fontSize: 16 }}>
                    Buzón de Bugs y Sugerencias ({feedbackList.length})
                  </h3>
                  <div style={{ fontSize: 11, color: '#94a3b8', marginTop: 2 }}>
                    Reportes enviados por jugadores desde el menú (guardados en DynamoDB)
                  </div>
                </div>
                <button type="button" onClick={() => void fetchFeedbackList()} style={styles.smallBtn}>
                  {feedbackLoading ? 'Cargando...' : '↻ Recargar buzón'}
                </button>
              </div>
              {feedbackList.length === 0 ? (
                <div style={{ fontSize: 12, color: '#64748b' }}>
                  No hay reportes ni sugerencias registradas todavía.
                </div>
              ) : (
                <div style={{ display: 'flex', flexDirection: 'column', gap: 8, maxHeight: 340, overflowY: 'auto' }}>
                  {feedbackList.map((item) => (
                    <div
                      key={item.reportId || item.createdAt}
                      style={{
                        background: '#090f1c',
                        border: `1px solid ${item.kind === 'bug' ? 'rgba(248, 113, 113, 0.35)' : 'rgba(56, 189, 248, 0.35)'}`,
                        borderRadius: 8,
                        padding: '10px 12px',
                      }}
                    >
                      <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', gap: 8, flexWrap: 'wrap' }}>
                        <div style={{ display: 'flex', alignItems: 'center', gap: 6 }}>
                          <span
                            style={{
                              fontSize: 10,
                              fontWeight: 800,
                              padding: '2px 7px',
                              borderRadius: 4,
                              background: item.kind === 'bug' ? 'rgba(239, 68, 68, 0.18)' : 'rgba(56, 189, 248, 0.18)',
                              color: item.kind === 'bug' ? '#fca5a5' : '#7dd3fc',
                            }}
                          >
                            {item.kind === 'bug' ? 'BUG' : 'SUGERENCIA'}
                          </span>
                          <span style={{ fontSize: 10, color: '#94a3b8', textTransform: 'uppercase' }}>
                            {item.category}
                          </span>
                          <strong style={{ fontSize: 13, color: '#f8fafc' }}>{item.title}</strong>
                        </div>
                        <span style={{ fontSize: 10, color: '#64748b' }}>
                          {item.createdAt ? new Date(item.createdAt).toLocaleString() : ''}
                        </span>
                      </div>
                      <div style={{ fontSize: 12, color: '#cbd5e1', marginTop: 6, whiteSpace: 'pre-wrap' }}>
                        {item.message}
                      </div>
                      <div style={{ fontSize: 10, color: '#64748b', marginTop: 6 }}>
                        Por <strong style={{ color: '#94a3b8' }}>{item.callsign}</strong>
                        {item.email ? ` (${item.email})` : ''}
                        {item.viewport ? ` · Pantalla ${item.viewport}` : ''}
                      </div>
                    </div>
                  ))}
                </div>
              )}
            </div>
          </div>
        )}
      </div>

      {effectiveAdminLobby && adminOpen && (
        <AdminModal
          config={balanceConfig}
          notice={adminNotice}
          onSave={(cfg) => wsRef.current?.send({ type: 'admin_save_config', config: cfg })}
          onReset={() => wsRef.current?.send({ type: 'admin_reset_config' })}
          onClose={() => setAdminOpen(false)}
        />
      )}

      {feedbackOpen && (
        <div
          style={{
            position: 'fixed',
            inset: 0,
            zIndex: 100,
            background: 'rgba(2, 6, 23, 0.78)',
            display: 'flex',
            alignItems: 'center',
            justifyContent: 'center',
            padding: 16,
          }}
          onClick={() => setFeedbackOpen(false)}
        >
          <div
            style={{
              width: 'min(94vw, 500px)',
              background: '#0f172a',
              border: '1px solid #475569',
              borderRadius: 14,
              padding: 20,
              boxShadow: '0 25px 70px rgba(0,0,0,0.75)',
            }}
            onClick={(e) => e.stopPropagation()}
          >
            <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', marginBottom: 12 }}>
              <div>
                <h2 style={{ margin: 0, fontSize: 18 }}>Reportar Bug o Enviar Sugerencia</h2>
                <div style={{ fontSize: 11, color: '#94a3b8', marginTop: 2 }}>
                  Ayudanos a mejorar ProtoBlitz — tu mensaje llega directo al equipo.
                </div>
              </div>
              <button type="button" onClick={() => setFeedbackOpen(false)} style={styles.smallBtn}>
                Cerrar
              </button>
            </div>

            <form onSubmit={handleSubmitFeedback} style={{ display: 'flex', flexDirection: 'column', gap: 10 }}>
              <div style={{ display: 'grid', gridTemplateColumns: '1fr 1fr', gap: 8 }}>
                <button
                  type="button"
                  onClick={() => setFbKind('bug')}
                  style={{
                    ...(fbKind === 'bug' ? styles.tabActive : styles.tab),
                    textAlign: 'center',
                    borderColor: fbKind === 'bug' ? '#f87171' : '#334155',
                  }}
                >
                  <strong>Reportar Bug</strong>
                </button>
                <button
                  type="button"
                  onClick={() => setFbKind('suggestion')}
                  style={{
                    ...(fbKind === 'suggestion' ? styles.tabActive : styles.tab),
                    textAlign: 'center',
                    borderColor: fbKind === 'suggestion' ? '#38bdf8' : '#334155',
                  }}
                >
                  <strong>Sugerencia</strong>
                </button>
              </div>

              <div>
                <div style={{ fontSize: 10, fontWeight: 800, letterSpacing: 0.8, color: '#94a3b8', marginBottom: 4 }}>
                  CATEGORÍA
                </div>
                <select
                  value={fbCategory}
                  onChange={(e) =>
                    setFbCategory(e.target.value as 'gameplay' | 'ui' | 'mobile' | 'balance' | 'other')
                  }
                  style={{ ...styles.input, width: '100%' }}
                >
                  <option value="gameplay">Jugabilidad / Físicas / Mapas</option>
                  <option value="ui">Interfaz / Menús</option>
                  <option value="mobile">Versión Celular / Controles Táctiles</option>
                  <option value="balance">Balance de Tanques y Puntos</option>
                  <option value="other">Otro</option>
                </select>
              </div>

              <div>
                <div style={{ fontSize: 10, fontWeight: 800, letterSpacing: 0.8, color: '#94a3b8', marginBottom: 4 }}>
                  TÍTULO BREVE
                </div>
                <input
                  type="text"
                  maxLength={80}
                  required
                  value={fbTitle}
                  onChange={(e) => setFbTitle(e.target.value)}
                  placeholder={fbKind === 'bug' ? 'Ej. Colisión rara en Paso del Río' : 'Ej. Nuevo mapa nocturno'}
                  style={{ ...styles.input, width: '100%' }}
                />
              </div>

              <div>
                <div style={{ fontSize: 10, fontWeight: 800, letterSpacing: 0.8, color: '#94a3b8', marginBottom: 4 }}>
                  DETALLE
                </div>
                <textarea
                  rows={4}
                  maxLength={600}
                  required
                  value={fbMessage}
                  onChange={(e) => setFbMessage(e.target.value)}
                  placeholder={
                    fbKind === 'bug'
                      ? 'Contanos qué pasó, en qué mapa/tanque estabas y si estabas en PC o celular...'
                      : 'Describí tu idea o mejora propuesta...'
                  }
                  style={{ ...styles.input, width: '100%', resize: 'vertical', fontFamily: 'inherit' }}
                />
              </div>

              {fbError && <div style={{ color: '#f87171', fontSize: 12 }}>{fbError}</div>}
              {fbStatus && <div style={{ color: '#34d399', fontSize: 12, fontWeight: 700 }}>{fbStatus}</div>}

              <div style={{ display: 'flex', justifyContent: 'flex-end', gap: 8, marginTop: 4 }}>
                <button type="button" onClick={() => setFeedbackOpen(false)} style={styles.smallBtn}>
                  Cancelar
                </button>
                <button type="submit" disabled={fbBusy} style={{ ...styles.battleBtn, padding: '8px 18px', fontSize: 13 }}>
                  {fbBusy ? 'Enviando...' : 'Enviar reporte'}
                </button>
              </div>
            </form>
          </div>
        </div>
      )}

      <ConnectionOverlay
        wsInfo={wsInfo}
        webglLost={false}
        inMatch={false}
        onRetry={() => wsRef.current?.retryNow()}
        onLeaveMatch={() => setActiveRoom(null)}
        onRelogin={handleLogout}
      />
      {inviteToast && (
        <div
          style={{
            position: 'fixed',
            bottom: 24,
            left: '50%',
            transform: 'translateX(-50%)',
            zIndex: 95,
            background: 'rgba(16, 185, 129, 0.94)',
            color: '#022c22',
            fontWeight: 800,
            fontSize: 12,
            padding: '8px 16px',
            borderRadius: 8,
            boxShadow: '0 10px 25px rgba(0,0,0,0.45)',
          }}
        >
          {inviteToast}
        </div>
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
    background: 'radial-gradient(circle at 50% 0%, #1c273b 0%, #0b111d 55%, #020617 100%)',
    color: '#f8fafc',
    fontFamily: "'Inter', system-ui, -apple-system, sans-serif",
    padding: 16,
  },
  authPage: {
    minHeight: '100vh',
    display: 'flex',
    alignItems: 'center',
    justifyContent: 'center',
    background:
      'radial-gradient(circle at 50% 15%, rgba(245, 158, 11, 0.16) 0%, rgba(27, 36, 52, 0.92) 38%, #020617 100%)',
    color: '#f8fafc',
    fontFamily: "'Inter', system-ui, -apple-system, sans-serif",
    padding: 16,
  },
  center: {
    minHeight: '100vh',
    display: 'flex',
    alignItems: 'center',
    justifyContent: 'center',
    background: '#020617',
    color: '#f8fafc',
    fontFamily: "'Chakra Petch', 'Inter', system-ui, sans-serif",
    letterSpacing: 1,
  },
  authCard: {
    background: 'rgba(13, 19, 32, 0.96)',
    border: '1px solid rgba(245, 158, 11, 0.35)',
    borderRadius: 16,
    overflow: 'hidden',
    width: '100%',
    maxWidth: 450,
    boxShadow: '0 28px 75px rgba(0,0,0,0.75), 0 0 0 1px rgba(148,163,184,0.12)',
  },
  authHeroWrap: {
    position: 'relative',
    width: '100%',
    background: '#0b1320',
    borderBottom: '1px solid rgba(245, 158, 11, 0.28)',
  },
  authHeroFade: {
    position: 'absolute',
    inset: 0,
    background: 'linear-gradient(180deg, rgba(11,17,29,0.28) 0%, rgba(11,17,29,0.05) 55%, rgba(13,19,32,0.96) 100%)',
    pointerEvents: 'none',
  },
  authHeroBadges: {
    position: 'absolute',
    top: 10,
    left: 12,
    right: 12,
    display: 'flex',
    justifyContent: 'space-between',
    alignItems: 'center',
  },
  regionPill: {
    fontSize: 10,
    fontWeight: 800,
    letterSpacing: 0.9,
    padding: '3px 7px',
    borderRadius: 4,
    background: 'rgba(2, 6, 23, 0.72)',
    border: '1px solid #334155',
    color: '#94a3b8',
    fontFamily: "'Chakra Petch', sans-serif",
  },
  lobbyShell: {
    background: 'rgba(12, 18, 30, 0.95)',
    border: '1px solid #334155',
    borderRadius: 15,
    padding: 20,
    width: '100%',
    maxWidth: 1180,
    boxShadow: '0 28px 70px rgba(0,0,0,0.68)',
  },
  lobbyHeader: {
    display: 'flex',
    justifyContent: 'space-between',
    alignItems: 'center',
    flexWrap: 'wrap',
    gap: 12,
    borderBottom: '1px solid #1e293b',
    paddingBottom: 14,
    marginBottom: 16,
  },
  garageLayout: {
    display: 'grid',
    gridTemplateColumns: 'minmax(0, 1.45fr) minmax(300px, 1fr)',
    gap: 14,
  },
  brandBadge: {
    display: 'inline-block',
    fontSize: 10,
    fontWeight: 700,
    letterSpacing: 1.2,
    padding: '3px 8px',
    borderRadius: 5,
    background: 'rgba(245, 158, 11, 0.14)',
    border: '1px solid rgba(245, 158, 11, 0.5)',
    color: '#fbbf24',
    fontFamily: "'Chakra Petch', sans-serif",
  },
  navBtn: {
    padding: '8px 13px',
    borderRadius: 8,
    border: '1px solid #334155',
    background: 'rgba(30, 41, 59, 0.55)',
    color: '#cbd5e1',
    fontWeight: 600,
    fontSize: 13,
    cursor: 'pointer',
  },
  navActive: {
    padding: '8px 13px',
    borderRadius: 8,
    border: '1px solid #f59e0b',
    background: 'rgba(245, 158, 11, 0.2)',
    color: '#fef08a',
    fontWeight: 800,
    fontSize: 13,
    cursor: 'pointer',
  },
  axisBtnActive: {
    padding: '6px 12px',
    borderRadius: 7,
    border: '1px solid #ef4444',
    background: 'rgba(239, 68, 68, 0.25)',
    color: '#fecaca',
    fontWeight: 800,
    fontSize: 12,
    cursor: 'pointer',
  },
  alliesBtnActive: {
    padding: '6px 12px',
    borderRadius: 7,
    border: '1px solid #84cc16',
    background: 'rgba(132, 204, 22, 0.25)',
    color: '#ecfccb',
    fontWeight: 800,
    fontSize: 12,
    cursor: 'pointer',
  },
  carouselCard: {
    border: '2px solid',
    borderRadius: 9,
    padding: '9px 10px',
    textAlign: 'left',
    cursor: 'pointer',
  },
  metricCard: {
    background: 'rgba(15, 23, 42, 0.88)',
    border: '1px solid #334155',
    borderRadius: 10,
    padding: 14,
  },
  modeTag: {
    fontSize: 10,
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
    border: '1px solid rgba(255,255,255,0.22)',
  },
  section: {
    background: 'rgba(24, 33, 48, 0.65)',
    border: '1px solid #334155',
    borderRadius: 11,
    padding: 15,
  },
  input: {
    padding: '10px 12px',
    borderRadius: 8,
    border: '1px solid #475569',
    background: '#0a101d',
    color: '#f8fafc',
    fontSize: 13,
  },
  battleBtn: {
    padding: '12px 20px',
    borderRadius: 9,
    border: '1px solid #fbbf24',
    background: 'linear-gradient(135deg, #d97706, #b45309)',
    color: '#ffffff',
    fontWeight: 900,
    fontSize: 14,
    letterSpacing: 0.9,
    cursor: 'pointer',
    boxShadow: '0 6px 20px rgba(217, 119, 6, 0.35)',
  },
  joinBtn: {
    padding: '7px 13px',
    borderRadius: 7,
    border: 'none',
    background: 'linear-gradient(135deg, #2563eb, #0284c7)',
    color: '#fff',
    fontWeight: 700,
    fontSize: 12,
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
    padding: '5px 10px',
    borderRadius: 6,
    border: '1px solid #475569',
    background: '#1e293b',
    color: '#f8fafc',
    cursor: 'pointer',
    fontSize: 12,
  },
  dangerBtn: {
    padding: '6px 12px',
    borderRadius: 6,
    border: 'none',
    background: '#dc2626',
    color: '#fff',
    fontWeight: 700,
    fontSize: 12,
    cursor: 'pointer',
  },
  tab: {
    padding: '8px 11px',
    borderRadius: 8,
    border: '1px solid #334155',
    background: 'rgba(15, 23, 42, 0.65)',
    color: '#cbd5e1',
    cursor: 'pointer',
    fontSize: 12,
    textAlign: 'left',
  },
  tabActive: {
    padding: '8px 11px',
    borderRadius: 8,
    border: '1px solid #f59e0b',
    background: 'rgba(245, 158, 11, 0.2)',
    color: '#fef08a',
    fontWeight: 700,
    cursor: 'pointer',
    fontSize: 12,
    textAlign: 'left',
  },
  roomRow: {
    display: 'flex',
    justifyContent: 'space-between',
    alignItems: 'center',
    padding: '9px 11px',
    background: '#0b1220',
    borderRadius: 8,
    border: '1px solid #334155',
  },
  hudTop: {
    position: 'absolute',
    zIndex: 45,
    top: 10,
    left: 12,
    right: 12,
    display: 'flex',
    justifyContent: 'space-between',
    alignItems: 'center',
    flexWrap: 'wrap',
    gap: 8,
    background: 'rgba(9, 14, 24, 0.86)',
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
    width: 380,
    background: 'rgba(9, 14, 24, 0.88)',
    border: '1px solid #334155',
    borderRadius: 11,
    padding: '11px 14px',
    color: '#f8fafc',
    fontFamily: 'system-ui, sans-serif',
    boxShadow: '0 10px 30px rgba(0,0,0,0.55)',
  },
  moduleAlertStack: {
    position: 'absolute',
    bottom: 145,
    left: '50%',
    transform: 'translateX(-50%)',
    display: 'flex',
    flexDirection: 'column',
    gap: 6,
    alignItems: 'center',
    pointerEvents: 'none',
    zIndex: 25,
    fontFamily: 'system-ui, sans-serif',
  },
  moduleAlertBanner: {
    border: '1.5px solid',
    borderRadius: 8,
    padding: '8px 18px',
    fontSize: 13,
    fontWeight: 900,
    letterSpacing: 0.5,
    color: '#ffffff',
    boxShadow: '0 10px 28px rgba(0,0,0,0.65)',
    whiteSpace: 'nowrap',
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
    borderRadius: 5,
    padding: '3px 2px',
    textAlign: 'center',
    background: 'rgba(15, 23, 42, 0.9)',
  },
  minimapBox: {
    position: 'absolute',
    bottom: 14,
    right: 14,
    border: '2px solid #475569',
    borderRadius: 10,
    overflow: 'hidden',
    boxShadow: '0 10px 28px rgba(0,0,0,0.55)',
    background: '#0b1320',
    lineHeight: 0,
  },
  badge: {
    background: '#1e293b',
    border: '1px solid #475569',
    borderRadius: 6,
    padding: '3px 8px',
    fontSize: 13,
    fontWeight: 800,
  },
  lockHint: {
    position: 'absolute',
    top: 64,
    left: '50%',
    transform: 'translateX(-50%)',
    background: 'rgba(9, 14, 24, 0.9)',
    border: '1px solid #f59e0b',
    borderRadius: 8,
    padding: '7px 14px',
    fontSize: 12,
    color: '#f8fafc',
    fontFamily: 'system-ui, sans-serif',
    pointerEvents: 'none',
  },
  combatFeed: {
    position: 'absolute',
    top: 106,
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
    background: 'rgba(9, 14, 24, 0.86)',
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
    width: 22,
    height: 22,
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
  },
  sniperOverlay: {
    position: 'absolute',
    inset: 0,
    background: 'radial-gradient(circle, transparent 40%, rgba(2, 6, 23, 0.84) 78%)',
    pointerEvents: 'none',
    display: 'flex',
    alignItems: 'center',
    justifyContent: 'center',
  },
  sniperBadge: {
    position: 'absolute',
    bottom: 24,
    left: '50%',
    transform: 'translateX(-50%)',
    background: 'rgba(9, 14, 24, 0.82)',
    border: '1px solid #38bdf8',
    color: '#bae6fd',
    fontSize: 11,
    fontWeight: 800,
    padding: '4px 12px',
    borderRadius: 6,
    letterSpacing: 1,
    fontFamily: 'system-ui, sans-serif',
  },
  classOverlay: {
    position: 'fixed',
    zIndex: 65,
    top: '50%',
    left: '50%',
    transform: 'translate(-50%, -50%)',
    background: 'rgba(9, 14, 24, 0.94)',
    border: '1px solid #475569',
    borderRadius: 14,
    padding: 16,
    textAlign: 'center',
    color: '#f8fafc',
    fontFamily: 'system-ui, sans-serif',
    width: 'min(94vw, 860px)',
    maxHeight: '86dvh',
    overflowY: 'auto',
    touchAction: 'pan-y',
    boxShadow: '0 25px 70px rgba(0,0,0,0.75)',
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
  scoreboardOverlay: {
    position: 'fixed',
    zIndex: 68,
    top: '50%',
    left: '50%',
    transform: 'translate(-50%, -50%)',
    background: 'rgba(9, 14, 24, 0.94)',
    border: '1px solid #475569',
    borderRadius: 14,
    padding: 18,
    color: '#f8fafc',
    fontFamily: "'Inter', system-ui, sans-serif",
    width: 'min(95vw, 880px)',
    maxHeight: '84dvh',
    overflowY: 'auto',
    boxShadow: '0 25px 70px rgba(0,0,0,0.8)',
  },
  overlayCenter: {
    position: 'fixed',
    zIndex: 70,
    top: '50%',
    left: '50%',
    transform: 'translate(-50%, -50%)',
    background: 'rgba(9, 14, 24, 0.95)',
    border: '1px solid #475569',
    borderRadius: 14,
    padding: 20,
    textAlign: 'center',
    color: '#f8fafc',
    fontFamily: 'system-ui, sans-serif',
    width: 'min(92vw, 480px)',
    maxHeight: '86dvh',
    overflowY: 'auto',
    touchAction: 'pan-y',
    boxShadow: '0 25px 70px rgba(0,0,0,0.75)',
  },
};
