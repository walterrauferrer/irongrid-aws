import crypto from 'node:crypto';
import http from 'node:http';
import { URL } from 'node:url';
import { WebSocketServer, type WebSocket } from 'ws';
import { CognitoJwtVerifier } from 'aws-jwt-verify';
import type {
  ChatMessage,
  ClientMessage,
  LeaderboardClassFilter,
  LeaderboardModeFilter,
  LeaderboardSortBy,
  ServerMessage,
} from '@irongrid/shared';
import {
  loadLocalStats,
  queryLocalAnalytics,
  queryLocalLeaderboard,
} from './awsReporter.js';
import {
  getBalanceConfig,
  isAdminEmail,
  loadBalanceConfig,
  resetBalanceConfig,
  saveBalanceConfig,
} from './configStore.js';
import { RoomManager } from './roomManager.js';

const PORT = Number(process.env.PORT || 8080);
const ORIGIN_VERIFY_SECRET = process.env.ORIGIN_VERIFY_SECRET || '';
const COGNITO_USER_POOL_ID = process.env.COGNITO_USER_POOL_ID || '';
const COGNITO_CLIENT_ID = process.env.COGNITO_CLIENT_ID || '';
const MAX_CONNECTIONS_PER_NODE = 150;
const MAX_WS_MESSAGES_PER_SEC = 45;
const MAX_GUEST_SLOTS = Math.max(1, Number(process.env.MAX_GUEST_SLOTS || 12));

function logEvent(
  level: 'INFO' | 'WARN' | 'ERROR',
  event: string,
  details?: Record<string, unknown>
): void {
  const payload = JSON.stringify({
    ts: new Date().toISOString(),
    level,
    event,
    ...(details ?? {}),
  });
  if (level === 'ERROR') console.error(payload);
  else if (level === 'WARN') console.warn(payload);
  else console.log(payload);
}

const jwtVerifier =
  COGNITO_USER_POOL_ID && COGNITO_CLIENT_ID
    ? CognitoJwtVerifier.create({
        userPoolId: COGNITO_USER_POOL_ID,
        tokenUse: 'id',
        clientId: COGNITO_CLIENT_ID,
      })
    : null;

const roomManager = new RoomManager();

function send(ws: WebSocket, msg: ServerMessage): void {
  if (ws.readyState === ws.OPEN) {
    ws.send(JSON.stringify(msg));
  }
}

const server = http.createServer((req, res) => {
  const url = new URL(req.url || '/', `http://${req.headers.host || 'localhost'}`);

  if (url.pathname === '/health' || url.pathname === '/ws/health') {
    const stats = roomManager.getStats();
    res.writeHead(200, { 'Content-Type': 'application/json' });
    res.end(
      JSON.stringify({
        ok: true,
        service: 'irongrid-game-server',
        region: process.env.AWS_REGION || 'local',
        rooms: stats.rooms,
        players: stats.players,
        uptimeSeconds: Math.floor(process.uptime()),
      })
    );
    return;
  }

  if (url.pathname === '/rooms') {
    if (ORIGIN_VERIFY_SECRET && req.headers['x-origin-verify'] !== ORIGIN_VERIFY_SECRET) {
      res.writeHead(403, { 'Content-Type': 'application/json' });
      res.end(JSON.stringify({ error: 'Forbidden' }));
      return;
    }
    res.writeHead(200, { 'Content-Type': 'application/json' });
    res.end(JSON.stringify({ rooms: roomManager.listRooms() }));
    return;
  }

  if (url.pathname === '/leaderboard') {
    const mode = (url.searchParams.get('mode') || 'all') as LeaderboardModeFilter;
    const tankClass = (url.searchParams.get('tankClass') || 'all') as LeaderboardClassFilter;
    const sort = (url.searchParams.get('sort') || 'damage') as LeaderboardSortBy;
    res.writeHead(200, { 'Content-Type': 'application/json' });
    res.end(
      JSON.stringify({
        mode,
        tankClass,
        sort,
        items: queryLocalLeaderboard(mode, tankClass, sort),
      })
    );
    return;
  }

  if (url.pathname === '/analytics') {
    res.writeHead(200, { 'Content-Type': 'application/json' });
    res.end(JSON.stringify(queryLocalAnalytics()));
    return;
  }

  res.writeHead(404, { 'Content-Type': 'application/json' });
  res.end(JSON.stringify({ error: 'Not found' }));
});

const wss = new WebSocketServer({ noServer: true, maxPayload: 16 * 1024 });

server.on('upgrade', async (req, socket, head) => {
  try {
    const url = new URL(req.url || '/', `http://${req.headers.host || 'localhost'}`);
    if (url.pathname !== '/ws') {
      socket.write('HTTP/1.1 404 Not Found\r\n\r\n');
      socket.destroy();
      return;
    }

    // Anti-DoS guard: cap total concurrent WebSocket sessions per Fargate task
    if (activeSessions.size >= MAX_CONNECTIONS_PER_NODE) {
      logEvent('WARN', 'ws_connection_limit_reached', { activeSockets: activeSessions.size });
      socket.write('HTTP/1.1 503 Service Unavailable\r\n\r\n');
      socket.destroy();
      return;
    }

    // Defense-in-depth: ensure traffic came via CloudFront when configured
    if (ORIGIN_VERIFY_SECRET && req.headers['x-origin-verify'] !== ORIGIN_VERIFY_SECRET) {
      logEvent('WARN', 'ws_origin_verify_rejected', { remote: req.socket.remoteAddress });
      socket.write('HTTP/1.1 403 Forbidden\r\n\r\n');
      socket.destroy();
      return;
    }

    const isGuestRequest = url.searchParams.get('guest') === '1';
    let playerId = isGuestRequest
      ? `guest-${crypto.randomBytes(4).toString('hex')}`
      : `dev-${crypto.randomBytes(4).toString('hex')}`;
    let email = isGuestRequest ? 'guest@protoblitz.demo' : url.searchParams.get('email') || 'dev@local.test';
    let callsign = (
      url.searchParams.get('callsign') ||
      (isGuestRequest ? `Invitado-${crypto.randomBytes(2).toString('hex').toUpperCase()}` : email.split('@')[0]) ||
      'Comandante'
    )
      .trim()
      .slice(0, 20);
    let isGuest = isGuestRequest;

    const token = url.searchParams.get('token');
    if (jwtVerifier && !isGuestRequest) {
      if (!token) {
        socket.write('HTTP/1.1 401 Unauthorized\r\n\r\n');
        socket.destroy();
        return;
      }
      const payload = await jwtVerifier.verify(token);
      playerId = payload.sub;
      const jwtEmail =
        typeof payload.email === 'string' && payload.email.trim()
          ? payload.email.trim().toLowerCase()
          : typeof payload['cognito:username'] === 'string' && payload['cognito:username'].includes('@')
            ? payload['cognito:username'].trim().toLowerCase()
            : '';
      email = jwtEmail || email;
      callsign = String(
        payload['preferred_username'] ||
          url.searchParams.get('callsign') ||
          email.split('@')[0] ||
          'Comandante'
      ).slice(0, 20);
      isGuest = false;
    }

    wss.handleUpgrade(req, socket, head, (ws) => {
      wss.emit('connection', ws, { playerId, email, callsign, isGuest });
    });
  } catch (err) {
    logEvent('WARN', 'ws_upgrade_rejected', { reason: (err as Error).message });
    socket.write('HTTP/1.1 401 Unauthorized\r\n\r\n');
    socket.destroy();
  }
});

interface SessionContext {
  playerId: string;
  email: string;
  callsign: string;
  isGuest: boolean;
  inGuestQueue: boolean;
  rateWindowStart: number;
  rateMsgCount: number;
  rateStrikes: number;
  chatLastSentAt: number;
  chatBurstTimestamps: number[];
  chatMutedUntil: number;
  chatLastText: string;
}

const activeSessions = new Map<WebSocket, SessionContext>();
const socketByPlayerId = new Map<string, WebSocket>();
const activeGuestSockets = new Set<WebSocket>();
const guestQueue: WebSocket[] = [];
const lobbyChatHistory: ChatMessage[] = [];

const CHAT_MAX_LEN = 160;
const CHAT_MIN_INTERVAL_MS = 1_500;
const CHAT_BURST_WINDOW_MS = 10_000;
const CHAT_BURST_MAX = 4;
const CHAT_MUTE_DURATION_MS = 8_000;

function sanitizeChatText(raw: unknown): string {
  if (typeof raw !== 'string') return '';
  return raw
    .replace(/[\u0000-\u001f\u007f]/g, ' ')
    .replace(/\s+/g, ' ')
    .trim()
    .slice(0, CHAT_MAX_LEN);
}

function broadcastLobbyChat(message: ChatMessage): void {
  lobbyChatHistory.push(message);
  if (lobbyChatHistory.length > 40) {
    lobbyChatHistory.shift();
  }
  const payload = JSON.stringify({ type: 'chat_message', message } satisfies ServerMessage);
  for (const [clientWs, clientCtx] of activeSessions.entries()) {
    // Only push lobby chat to users currently in the lobby (keeps battle chat focused!)
    if (!roomManager.getPlayerRoom(clientCtx.playerId) && clientWs.readyState === clientWs.OPEN) {
      clientWs.send(payload);
    }
  }
}

function broadcastBalanceUpdate(notice?: string): void {
  const cfg = getBalanceConfig();
  for (const [clientWs, clientCtx] of activeSessions.entries()) {
    send(clientWs, {
      type: 'balance_updated',
      balanceConfig: cfg,
      isAdmin: isAdminEmail(clientCtx.email),
      notice,
    });
  }
}

function admitSession(ws: WebSocket, ctx: SessionContext): void {
  ctx.inGuestQueue = false;
  if (ctx.isGuest) {
    activeGuestSockets.add(ws);
  }
  socketByPlayerId.set(ctx.playerId, ws);
  roomManager.addLobbyListener(ws);

  const adminFlag = !ctx.isGuest && isAdminEmail(ctx.email);
  logEvent('INFO', 'ws_connected', {
    playerId: ctx.playerId,
    email: ctx.email,
    callsign: ctx.callsign,
    isAdmin: adminFlag,
    isGuest: ctx.isGuest,
  });

  send(ws, {
    type: 'welcome',
    playerId: ctx.playerId,
    email: ctx.email,
    callsign: ctx.callsign,
    isAdmin: adminFlag,
    isGuest: ctx.isGuest,
    balanceConfig: getBalanceConfig(),
    rooms: roomManager.listRooms(),
    presence: roomManager.getPresence(),
    lobbyChat: [...lobbyChatHistory],
  });
}

function broadcastGuestQueuePositions(): void {
  const totalWaiting = guestQueue.length;
  for (let i = 0; i < guestQueue.length; i++) {
    const qWs = guestQueue[i];
    if (qWs.readyState === qWs.OPEN) {
      send(qWs, {
        type: 'guest_queue',
        position: i + 1,
        totalWaiting,
        maxSlots: MAX_GUEST_SLOTS,
      });
    }
  }
}

function promoteQueuedGuests(): void {
  while (activeGuestSockets.size < MAX_GUEST_SLOTS && guestQueue.length > 0) {
    const nextWs = guestQueue.shift();
    if (!nextWs || nextWs.readyState !== nextWs.OPEN) continue;
    const nextCtx = activeSessions.get(nextWs);
    if (!nextCtx) continue;
    admitSession(nextWs, nextCtx);
  }
  broadcastGuestQueuePositions();
}

wss.on(
  'connection',
  (ws: WebSocket, rawCtx: { playerId: string; email: string; callsign: string; isGuest: boolean }) => {
    // Enforce max 1 active WebSocket session per authenticated Cognito sub (anti-bot flooding!)
    if (!rawCtx.isGuest) {
      const previousWs = socketByPlayerId.get(rawCtx.playerId);
      if (previousWs && previousWs !== ws && previousWs.readyState === previousWs.OPEN) {
        logEvent('INFO', 'ws_duplicate_session_replaced', { playerId: rawCtx.playerId });
        send(previousWs, { type: 'error', message: 'Sesión abierta en otra pestaña o dispositivo.' });
        previousWs.close(4001, 'Replaced by newer session');
      }
    }

    const ctx: SessionContext = {
      ...rawCtx,
      inGuestQueue: false,
      rateWindowStart: Date.now(),
      rateMsgCount: 0,
      rateStrikes: 0,
      chatLastSentAt: 0,
      chatBurstTimestamps: [],
      chatMutedUntil: 0,
      chatLastText: '',
    };
    activeSessions.set(ws, ctx);

    // Demo Guest slot cap + live FIFO Waiting Queue!
    if (ctx.isGuest && activeGuestSockets.size >= MAX_GUEST_SLOTS) {
      ctx.inGuestQueue = true;
      guestQueue.push(ws);
      logEvent('INFO', 'guest_queued', {
        playerId: ctx.playerId,
        position: guestQueue.length,
        activeGuests: activeGuestSockets.size,
      });
      broadcastGuestQueuePositions();
    } else {
      admitSession(ws, ctx);
    }

  ws.on('message', (raw) => {
    // Per-socket WebSocket rate limiter (45 msg/sec max; normal client sends ~20.5 msg/sec)
    const now = Date.now();
    if (now - ctx.rateWindowStart >= 1000) {
      ctx.rateWindowStart = now;
      ctx.rateMsgCount = 0;
      if (ctx.rateStrikes > 0) ctx.rateStrikes--;
    }
    ctx.rateMsgCount++;
    if (ctx.rateMsgCount > MAX_WS_MESSAGES_PER_SEC) {
      if (ctx.rateMsgCount === MAX_WS_MESSAGES_PER_SEC + 1) {
        ctx.rateStrikes++;
        logEvent('WARN', 'ws_rate_limited', {
          playerId: ctx.playerId,
          msgCount: ctx.rateMsgCount,
          strikes: ctx.rateStrikes,
        });
      }
      if (ctx.rateStrikes >= 3) {
        ws.close(4008, 'Rate limit exceeded');
      }
      return;
    }

    let msg: ClientMessage;
    try {
      msg = JSON.parse(raw.toString()) as ClientMessage;
    } catch {
      send(ws, { type: 'error', message: 'Mensaje JSON inválido' });
      return;
    }

    if (ctx.inGuestQueue && msg.type !== 'ping') {
      return; // Queued guests wait until promoted before issuing gameplay/chat actions
    }

    switch (msg.type) {
      case 'ping':
        send(ws, { type: 'pong', clientTime: msg.clientTime, serverTime: Date.now() });
        break;

      case 'list_rooms':
        send(ws, {
          type: 'rooms_list',
          rooms: roomManager.listRooms(),
          presence: roomManager.getPresence(),
        });
        break;

      case 'create_room': {
        const displayName = (msg.callsign || ctx.callsign).trim().slice(0, 20) || ctx.callsign;
        const created = roomManager.createRoom(
          msg.name,
          { id: ctx.playerId, name: displayName, ws },
          {
            mode: msg.mode ?? '2v2',
            matchLength: msg.matchLength ?? 'blitz',
            gameType: msg.gameType ?? 'capture',
            mapId: msg.mapId,
            fillBots: msg.fillBots ?? true,
            waitInLobby: Boolean(msg.waitInLobby),
            preferredTeam: msg.preferredTeam,
          }
        );
        if (!created.room) {
          logEvent('WARN', 'room_create_blocked', { playerId: ctx.playerId, reason: created.error });
          send(ws, { type: 'error', message: created.error || 'No se pudo crear la sala' });
          return;
        }
        send(ws, {
          type: 'room_joined',
          roomId: created.room.roomId,
          team: created.team,
          roomName: created.room.name,
          mode: created.room.mode,
          matchLength: created.room.matchLength,
          gameType: created.room.gameType,
          mapId: created.room.mapId,
          maxPerTeam: created.room.maxPerTeam,
          waitInLobby: created.room.waitInLobby,
          hostId: created.room.hostId,
          roomChat: created.room.getChatHistory(),
        });
        break;
      }

      case 'join_room': {
        const displayName = (msg.callsign || ctx.callsign).trim().slice(0, 20) || ctx.callsign;
        const joined = roomManager.joinRoom(
          msg.roomId,
          {
            id: ctx.playerId,
            name: displayName,
            ws,
          },
          msg.preferredTeam
        );
        if (!joined) {
          send(ws, { type: 'error', message: 'Sala llena o inexistente' });
          return;
        }
        send(ws, {
          type: 'room_joined',
          roomId: joined.room.roomId,
          team: joined.team,
          roomName: joined.room.name,
          mode: joined.room.mode,
          matchLength: joined.room.matchLength,
          gameType: joined.room.gameType,
          mapId: joined.room.mapId,
          maxPerTeam: joined.room.maxPerTeam,
          waitInLobby: joined.room.waitInLobby,
          hostId: joined.room.hostId,
          roomChat: joined.room.getChatHistory(),
        });
        break;
      }

      case 'quick_match': {
        const displayName = (msg.callsign || ctx.callsign).trim().slice(0, 20) || ctx.callsign;
        const matched = roomManager.quickMatch({ id: ctx.playerId, name: displayName, ws });
        if (!matched.room) {
          send(ws, { type: 'error', message: matched.error || 'No se pudo iniciar partida rápida' });
          return;
        }
        send(ws, {
          type: 'room_joined',
          roomId: matched.room.roomId,
          team: matched.team,
          roomName: matched.room.name,
          mode: matched.room.mode,
          matchLength: matched.room.matchLength,
          gameType: matched.room.gameType,
          mapId: matched.room.mapId,
          maxPerTeam: matched.room.maxPerTeam,
          waitInLobby: matched.room.waitInLobby,
          hostId: matched.room.hostId,
          roomChat: matched.room.getChatHistory(),
        });
        break;
      }

      case 'switch_team': {
        const room = roomManager.getPlayerRoom(ctx.playerId);
        if (!room) break;
        const nextTeam = room.switchTeam(ctx.playerId);
        if (!nextTeam) {
          send(ws, { type: 'error', message: 'El otro bando está completo.' });
        }
        break;
      }

      case 'start_match': {
        const room = roomManager.getPlayerRoom(ctx.playerId);
        if (!room) break;
        if (!room.startMatch(ctx.playerId)) {
          send(ws, { type: 'error', message: 'Solo el creador de la sala puede iniciar la partida.' });
        }
        break;
      }

      case 'select_class': {
        const room = roomManager.getPlayerRoom(ctx.playerId);
        if (room) {
          room.selectClass(ctx.playerId, msg.tankClass);
        }
        break;
      }

      case 'leave_room':
        roomManager.leaveCurrentRoom(ctx.playerId);
        break;

      case 'update_callsign': {
        const cleanName = String(msg.callsign || '')
          .replace(/[\u0000-\u001f\u007f]/g, '')
          .trim()
          .slice(0, 20);
        if (cleanName.length >= 2) {
          ctx.callsign = cleanName;
        }
        break;
      }

      case 'input': {
        const room = roomManager.getPlayerRoom(ctx.playerId);
        if (room) {
          room.setInput(ctx.playerId, msg.input);
        }
        break;
      }

      case 'chat_send': {
        const cleanText = sanitizeChatText(msg.text);
        if (!cleanText) return;

        // Server-side anti-spam guard (mute, min cooldown, sliding 10s burst cap, duplicate filter)
        if (now < ctx.chatMutedUntil) {
          const waitSec = Math.ceil((ctx.chatMutedUntil - now) / 1000);
          send(ws, { type: 'error', message: `Anti-spam activo: esperá ${waitSec}s antes de escribir.` });
          return;
        }
        if (now - ctx.chatLastSentAt < CHAT_MIN_INTERVAL_MS) {
          send(ws, { type: 'error', message: 'Esperá un instante entre mensajes (anti-spam).' });
          return;
        }
        if (
          cleanText.toLowerCase() === ctx.chatLastText &&
          now - ctx.chatLastSentAt < CHAT_BURST_WINDOW_MS
        ) {
          send(ws, { type: 'error', message: 'No repitas el mismo mensaje tan seguido.' });
          return;
        }
        ctx.chatBurstTimestamps = ctx.chatBurstTimestamps.filter(
          (ts) => now - ts < CHAT_BURST_WINDOW_MS
        );
        if (ctx.chatBurstTimestamps.length >= CHAT_BURST_MAX) {
          ctx.chatMutedUntil = now + CHAT_MUTE_DURATION_MS;
          logEvent('WARN', 'chat_spam_muted', { playerId: ctx.playerId, callsign: ctx.callsign });
          send(ws, {
            type: 'error',
            message: `Demasiados mensajes seguidos: chat silenciado ${CHAT_MUTE_DURATION_MS / 1000}s.`,
          });
          return;
        }

        ctx.chatLastSentAt = now;
        ctx.chatLastText = cleanText.toLowerCase();
        ctx.chatBurstTimestamps.push(now);

        const activeRoom = roomManager.getPlayerRoom(ctx.playerId);
        const channel = msg.channel === 'room' && activeRoom ? 'room' : 'lobby';
        const chatMsg: ChatMessage = {
          id: `c-${now}-${crypto.randomBytes(2).toString('hex')}`,
          channel,
          senderId: ctx.playerId,
          senderName: ctx.callsign,
          team: channel === 'room' && activeRoom ? activeRoom.getPlayerTeam(ctx.playerId) : undefined,
          isAdmin: isAdminEmail(ctx.email) || undefined,
          text: cleanText,
          timestamp: now,
        };

        if (channel === 'room' && activeRoom) {
          activeRoom.broadcastChat(chatMsg);
        } else {
          broadcastLobbyChat(chatMsg);
        }
        break;
      }

      case 'admin_save_config': {
        if (!isAdminEmail(ctx.email)) {
          send(ws, { type: 'error', message: 'No autorizado: se requieren permisos de administrador.' });
          return;
        }
        void saveBalanceConfig(msg.config, ctx.email)
          .then(() => broadcastBalanceUpdate('Configuración de balanceo guardada y aplicada en vivo.'))
          .catch((err) => {
            console.error('[admin] Failed to save config:', err);
            send(ws, { type: 'error', message: 'Error al guardar la configuración.' });
          });
        break;
      }

      case 'admin_reset_config': {
        if (!isAdminEmail(ctx.email)) {
          send(ws, { type: 'error', message: 'No autorizado: se requieren permisos de administrador.' });
          return;
        }
        void resetBalanceConfig(ctx.email)
          .then(() => broadcastBalanceUpdate('Parámetros de tanques restablecidos a valores por defecto.'))
          .catch((err) => {
            console.error('[admin] Failed to reset config:', err);
            send(ws, { type: 'error', message: 'Error al restablecer la configuración.' });
          });
        break;
      }
    }
  });

  ws.on('close', () => {
    activeSessions.delete(ws);
    roomManager.removeLobbyListener(ws);
    if (socketByPlayerId.get(ctx.playerId) === ws) {
      socketByPlayerId.delete(ctx.playerId);
      roomManager.leaveCurrentRoom(ctx.playerId);
    }
    if (ctx.isGuest) {
      const qIdx = guestQueue.indexOf(ws);
      if (qIdx >= 0) {
        guestQueue.splice(qIdx, 1);
        broadcastGuestQueuePositions();
      }
      if (activeGuestSockets.delete(ws)) {
        promoteQueuedGuests();
      }
    }
  });
});

// Structured 60s operational heartbeat for CloudWatch Logs Insights
const statsInterval = setInterval(() => {
  const stats = roomManager.getStats();
  if (stats.rooms > 0 || activeSessions.size > 0) {
    const mem = process.memoryUsage();
    logEvent('INFO', 'server_heartbeat', {
      rooms: stats.rooms,
      players: stats.players,
      sockets: activeSessions.size,
      rssMb: Math.round(mem.rss / 1_048_576),
      heapUsedMb: Math.round(mem.heapUsed / 1_048_576),
      uptimeSec: Math.floor(process.uptime()),
    });
  }
}, 60_000);
statsInterval.unref();

process.on('uncaughtException', (err) => {
  logEvent('ERROR', 'uncaught_exception', { message: err.message, stack: err.stack });
});

process.on('unhandledRejection', (reason) => {
  const err = reason instanceof Error ? reason : new Error(String(reason));
  logEvent('ERROR', 'unhandled_rejection', { message: err.message, stack: err.stack });
});

void Promise.all([loadBalanceConfig(), loadLocalStats()]).finally(() => {
  server.listen(PORT, '0.0.0.0', () => {
    logEvent('INFO', 'server_started', {
      port: PORT,
      auth: jwtVerifier ? 'cognito' : 'dev-local',
      region: process.env.AWS_REGION || 'local',
      maxConnections: MAX_CONNECTIONS_PER_NODE,
    });
  });
});

function shutdown(signal: string): void {
  logEvent('INFO', 'server_shutdown', { signal });
  clearInterval(statsInterval);
  roomManager.disposeAll();
  wss.close();
  server.close(() => process.exit(0));
  setTimeout(() => process.exit(0), 5000).unref();
}

process.on('SIGTERM', () => shutdown('SIGTERM'));
process.on('SIGINT', () => shutdown('SIGINT'));
