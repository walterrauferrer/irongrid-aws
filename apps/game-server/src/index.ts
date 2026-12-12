import crypto from 'node:crypto';
import http from 'node:http';
import { URL } from 'node:url';
import { WebSocketServer, type WebSocket } from 'ws';
import { CognitoJwtVerifier } from 'aws-jwt-verify';
import type {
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

    // Defense-in-depth: ensure traffic came via CloudFront when configured
    if (ORIGIN_VERIFY_SECRET && req.headers['x-origin-verify'] !== ORIGIN_VERIFY_SECRET) {
      socket.write('HTTP/1.1 403 Forbidden\r\n\r\n');
      socket.destroy();
      return;
    }

    let playerId = `dev-${crypto.randomBytes(4).toString('hex')}`;
    let email = url.searchParams.get('email') || 'dev@local.test';
    let callsign = (url.searchParams.get('callsign') || email.split('@')[0] || 'Comandante')
      .trim()
      .slice(0, 20);

    const token = url.searchParams.get('token');
    if (jwtVerifier) {
      if (!token) {
        socket.write('HTTP/1.1 401 Unauthorized\r\n\r\n');
        socket.destroy();
        return;
      }
      const payload = await jwtVerifier.verify(token);
      playerId = payload.sub;
      email = String(payload.email || email);
      callsign = String(
        payload['preferred_username'] ||
          url.searchParams.get('callsign') ||
          email.split('@')[0] ||
          'Comandante'
      ).slice(0, 20);
    }

    wss.handleUpgrade(req, socket, head, (ws) => {
      wss.emit('connection', ws, { playerId, email, callsign });
    });
  } catch (err) {
    console.warn('[ws] Upgrade rejected:', (err as Error).message);
    socket.write('HTTP/1.1 401 Unauthorized\r\n\r\n');
    socket.destroy();
  }
});

interface SessionContext {
  playerId: string;
  email: string;
  callsign: string;
}

const activeSessions = new Map<WebSocket, SessionContext>();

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

wss.on('connection', (ws: WebSocket, ctx: SessionContext) => {
  activeSessions.set(ws, ctx);
  roomManager.addLobbyListener(ws);

  send(ws, {
    type: 'welcome',
    playerId: ctx.playerId,
    email: ctx.email,
    callsign: ctx.callsign,
    isAdmin: isAdminEmail(ctx.email),
    balanceConfig: getBalanceConfig(),
    rooms: roomManager.listRooms(),
  });

  ws.on('message', (raw) => {
    let msg: ClientMessage;
    try {
      msg = JSON.parse(raw.toString()) as ClientMessage;
    } catch {
      send(ws, { type: 'error', message: 'Mensaje JSON inválido' });
      return;
    }

    switch (msg.type) {
      case 'ping':
        send(ws, { type: 'pong', clientTime: msg.clientTime, serverTime: Date.now() });
        break;

      case 'list_rooms':
        send(ws, { type: 'rooms_list', rooms: roomManager.listRooms() });
        break;

      case 'create_room': {
        const displayName = (msg.callsign || ctx.callsign).trim().slice(0, 20) || ctx.callsign;
        const created = roomManager.createRoom(
          msg.name,
          { id: ctx.playerId, name: displayName, ws },
          {
            mode: msg.mode ?? '2v2',
            gameType: msg.gameType ?? 'capture',
            mapId: msg.mapId,
            fillBots: msg.fillBots ?? true,
          }
        );
        if (!created) {
          send(ws, { type: 'error', message: 'No se pudo crear la sala' });
          return;
        }
        send(ws, {
          type: 'room_joined',
          roomId: created.room.roomId,
          team: created.team,
          roomName: created.room.name,
          mode: created.room.mode,
          gameType: created.room.gameType,
          mapId: created.room.mapId,
          maxPerTeam: created.room.maxPerTeam,
        });
        break;
      }

      case 'join_room': {
        const displayName = (msg.callsign || ctx.callsign).trim().slice(0, 20) || ctx.callsign;
        const joined = roomManager.joinRoom(msg.roomId, {
          id: ctx.playerId,
          name: displayName,
          ws,
        });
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
          gameType: joined.room.gameType,
          mapId: joined.room.mapId,
          maxPerTeam: joined.room.maxPerTeam,
        });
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

      case 'input': {
        const room = roomManager.getPlayerRoom(ctx.playerId);
        if (room) {
          room.setInput(ctx.playerId, msg.input);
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
    roomManager.leaveCurrentRoom(ctx.playerId);
  });
});

void Promise.all([loadBalanceConfig(), loadLocalStats()]).finally(() => {
  server.listen(PORT, '0.0.0.0', () => {
    console.log(
      JSON.stringify({
        event: 'server_started',
        port: PORT,
        auth: jwtVerifier ? 'cognito' : 'dev-local',
        region: process.env.AWS_REGION || 'local',
      })
    );
  });
});

function shutdown(signal: string): void {
  console.log(`[irongrid-game-server] Received ${signal}, shutting down...`);
  roomManager.disposeAll();
  wss.close();
  server.close(() => process.exit(0));
  setTimeout(() => process.exit(0), 5000).unref();
}

process.on('SIGTERM', () => shutdown('SIGTERM'));
process.on('SIGINT', () => shutdown('SIGINT'));
