import crypto from 'node:crypto';
import type { WebSocket } from 'ws';
import {
  MAPS,
  MAPS_BY_GAME_TYPE,
  type GameType,
  type MapId,
  type MatchLength,
  type PresenceStats,
  type RoomMode,
  type RoomSummary,
  type ServerMessage,
  type Team,
} from '@irongrid/shared';
import { GameRoom, type ConnectedPlayer } from './gameRoom.js';

const MAX_ROOMS_PER_NODE = 20;
const CREATE_ROOM_COOLDOWN_MS = 8_000;

export class RoomManager {
  private readonly rooms = new Map<string, GameRoom>();
  private readonly playerRoom = new Map<string, string>();
  private readonly lastRoomCreatedAt = new Map<string, number>();
  private readonly lobbyListeners = new Set<WebSocket>();
  private readonly cleanupHandle: ReturnType<typeof setInterval>;

  constructor() {
    this.cleanupHandle = setInterval(() => this.cleanupEmptyRooms(), 5_000);
  }

  public addLobbyListener(ws: WebSocket): void {
    this.lobbyListeners.add(ws);
    this.broadcastPresence();
  }

  public removeLobbyListener(ws: WebSocket): void {
    this.lobbyListeners.delete(ws);
    this.broadcastPresence();
  }

  public getPresence(): PresenceStats {
    let onlineCount = 0;
    for (const ws of this.lobbyListeners) {
      if (ws.readyState === ws.OPEN) onlineCount++;
    }
    const inMatchCount = this.playerRoom.size;
    const inLobbyCount = Math.max(0, onlineCount - inMatchCount);
    return { onlineCount, inLobbyCount, inMatchCount };
  }

  public broadcastPresence(): void {
    const msg: ServerMessage = { type: 'presence', presence: this.getPresence() };
    const payload = JSON.stringify(msg);
    for (const ws of this.lobbyListeners) {
      if (ws.readyState === ws.OPEN) {
        ws.send(payload);
      }
    }
  }

  public listRooms(): RoomSummary[] {
    return [...this.rooms.values()]
      .filter((r) => r.status !== 'finished')
      .map((r) => r.getSummary())
      .sort((a, b) => b.createdAt - a.createdAt);
  }

  public getStats(): { rooms: number; players: number } {
    let players = 0;
    for (const r of this.rooms.values()) {
      players += r.humanCount;
    }
    return { rooms: this.rooms.size, players };
  }

  public createRoom(
    name: string,
    creator: ConnectedPlayer,
    options?: {
      mode?: RoomMode;
      matchLength?: MatchLength;
      gameType?: GameType;
      mapId?: MapId;
      fillBots?: boolean;
      waitInLobby?: boolean;
      preferredTeam?: Team;
    }
  ): { room: GameRoom; team: Team; error?: undefined } | { error: string; room?: undefined } {
    const now = Date.now();
    const lastCreated = this.lastRoomCreatedAt.get(creator.id) ?? 0;
    if (now - lastCreated < CREATE_ROOM_COOLDOWN_MS) {
      const waitSec = Math.ceil((CREATE_ROOM_COOLDOWN_MS - (now - lastCreated)) / 1000);
      return { error: `Esperá ${waitSec}s antes de crear otra sala.` };
    }

    if (this.rooms.size >= MAX_ROOMS_PER_NODE) {
      return { error: 'Límite de salas activas alcanzado en este servidor. Unite a una sala existente.' };
    }

    this.leaveCurrentRoom(creator.id);

    const mode: RoomMode = options?.mode ?? '2v2';
    const matchLength: MatchLength =
      options?.matchLength === 'war'
        ? 'war'
        : options?.matchLength === 'battle'
          ? 'battle'
          : 'blitz';
    const gameType: GameType = options?.gameType ?? 'capture';
    const requestedMap = options?.mapId;
    const mapId: MapId =
      requestedMap && MAPS[requestedMap] && MAPS[requestedMap].gameType === gameType
        ? requestedMap
        : gameType === 'capture'
          ? 'flag_valley'
          : 'fortress';
    const fillBots = options?.fillBots ?? true;
    const waitInLobby = Boolean(options?.waitInLobby);
    const roomId = `room-${crypto.randomBytes(3).toString('hex')}`;
    const cleanName = (
      name || `${gameType === 'capture' ? 'Banderas' : 'Eliminación'} ${mode.toUpperCase()}`
    )
      .trim()
      .slice(0, 32);

    const room = new GameRoom(
      roomId,
      cleanName,
      mode,
      matchLength,
      gameType,
      mapId,
      fillBots,
      waitInLobby,
      creator.id,
      () => {
        this.broadcastRooms();
      }
    );
    this.rooms.set(roomId, room);

    const team = room.addPlayer(creator, options?.preferredTeam);
    if (!team) {
      room.dispose();
      this.rooms.delete(roomId);
      return { error: 'No se pudo crear la sala.' };
    }

    this.lastRoomCreatedAt.set(creator.id, now);
    this.playerRoom.set(creator.id, roomId);
    console.log(
      JSON.stringify({
        level: 'INFO',
        event: 'room_created',
        roomId,
        mode,
        gameType,
        fillBots,
        activeRooms: this.rooms.size,
      })
    );
    this.broadcastRooms();
    return { room, team };
  }

  public joinRoom(
    roomId: string,
    player: ConnectedPlayer,
    preferredTeam?: Team
  ): { room: GameRoom; team: Team } | null {
    const room = this.rooms.get(roomId);
    if (!room) return null;

    this.leaveCurrentRoom(player.id);
    const team = room.addPlayer(player, preferredTeam);
    if (!team) return null;

    this.playerRoom.set(player.id, roomId);
    this.broadcastRooms();
    return { room, team };
  }

  /**
   * Quick Match: joins a random active room with available human slots (always placing the player
   * on the team with FEWER real human players!), or auto-creates a random map/mode match with bots.
   */
  public quickMatch(
    player: ConnectedPlayer
  ): { room: GameRoom; team: Team; error?: undefined } | { error: string; room?: undefined } {
    this.leaveCurrentRoom(player.id);

    const candidates = [...this.rooms.values()].filter(
      (r) => r.status !== 'finished' && r.hasHumanSlot()
    );

    if (candidates.length > 0) {
      const picked = candidates[Math.floor(Math.random() * candidates.length)];
      const humans = picked.getHumanCounts();
      const targetTeam: Team =
        humans.allies < humans.axis
          ? 'allies'
          : humans.axis < humans.allies
            ? 'axis'
            : Math.random() < 0.5
              ? 'allies'
              : 'axis';
      const joined = this.joinRoom(picked.roomId, player, targetTeam);
      if (joined) return joined;
    }

    // No open room -> create a random Blitz match with bots immediately!
    const gameType: GameType = Math.random() < 0.55 ? 'capture' : 'elimination';
    const mapPool = MAPS_BY_GAME_TYPE[gameType];
    const mapId = mapPool[Math.floor(Math.random() * mapPool.length)];
    const mode: RoomMode = Math.random() < 0.5 ? '2v2' : '5v5';
    return this.createRoom(`${MAPS[mapId].name} Rápida`, player, {
      mode,
      matchLength: 'blitz',
      gameType,
      mapId,
      fillBots: true,
      waitInLobby: false,
    });
  }

  public getPlayerRoom(playerId: string): GameRoom | undefined {
    const roomId = this.playerRoom.get(playerId);
    return roomId ? this.rooms.get(roomId) : undefined;
  }

  public leaveCurrentRoom(playerId: string): void {
    const roomId = this.playerRoom.get(playerId);
    if (!roomId) return;
    const room = this.rooms.get(roomId);
    if (room) {
      room.removePlayer(playerId);
    }
    this.playerRoom.delete(playerId);
    this.broadcastRooms();
  }

  public disposeAll(): void {
    clearInterval(this.cleanupHandle);
    for (const room of this.rooms.values()) {
      room.dispose();
    }
    this.rooms.clear();
  }

  private cleanupEmptyRooms(): void {
    const now = Date.now();
    let changed = false;
    for (const [id, room] of this.rooms.entries()) {
      const graceMs = room.status === 'playing' ? 15_000 : 5_000;
      if (room.isEmptyForTooLong(now, graceMs) || (room.status === 'finished' && room.humanCount === 0)) {
        room.dispose();
        this.rooms.delete(id);
        changed = true;
        console.log(
          JSON.stringify({
            level: 'INFO',
            event: 'room_cleaned',
            roomId: id,
            activeRooms: this.rooms.size,
          })
        );
      }
    }
    if (changed) {
      this.broadcastRooms();
    }
  }

  private broadcastRooms(): void {
    const msg: ServerMessage = {
      type: 'rooms_list',
      rooms: this.listRooms(),
      presence: this.getPresence(),
    };
    const payload = JSON.stringify(msg);
    for (const ws of this.lobbyListeners) {
      if (ws.readyState === ws.OPEN) {
        ws.send(payload);
      }
    }
  }
}
