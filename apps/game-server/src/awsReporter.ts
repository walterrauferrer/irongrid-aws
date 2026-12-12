import fs from 'node:fs/promises';
import path from 'node:path';
import { DynamoDBClient } from '@aws-sdk/client-dynamodb';
import { DynamoDBDocumentClient, PutCommand, UpdateCommand } from '@aws-sdk/lib-dynamodb';
import { EventBridgeClient, PutEventsCommand } from '@aws-sdk/client-eventbridge';
import type {
  LeaderboardClassFilter,
  LeaderboardModeFilter,
  LeaderboardRow,
  LeaderboardSortBy,
  MatchSummary,
  TankClass,
} from '@irongrid/shared';

const REGION = process.env.AWS_REGION || 'us-east-2';
const TABLE_NAME = process.env.TABLE_NAME || '';
const EVENT_BUS_NAME = process.env.EVENT_BUS_NAME || '';
const LOCAL_STATS_PATH = path.resolve(process.cwd(), 'data', 'local-stats.json');

const ddbDoc = TABLE_NAME
  ? DynamoDBDocumentClient.from(new DynamoDBClient({ region: REGION }))
  : null;

const ebClient = EVENT_BUS_NAME ? new EventBridgeClient({ region: REGION }) : null;

interface StoredStatBucket {
  playerId: string;
  callsign: string;
  wins: number;
  matches: number;
  kills: number;
  deaths: number;
  damageDealt: number;
  damageBlocked: number;
  bounces: number;
  flagsCaptured: number;
}

interface LocalStatsDb {
  scopes: Record<string, Record<string, StoredStatBucket>>;
  global: {
    totalMatches: number;
    totalKills: number;
    totalDamage: number;
    totalBounces: number;
    totalFlagsCaptured: number;
    totalDurationSeconds: number;
    alliesWins: number;
    axisWins: number;
  };
}

let localDb: LocalStatsDb = {
  scopes: {},
  global: {
    totalMatches: 0,
    totalKills: 0,
    totalDamage: 0,
    totalBounces: 0,
    totalFlagsCaptured: 0,
    totalDurationSeconds: 0,
    alliesWins: 0,
    axisWins: 0,
  },
};

export async function loadLocalStats(): Promise<void> {
  if (ddbDoc) return;
  try {
    const raw = await fs.readFile(LOCAL_STATS_PATH, 'utf8');
    const parsed = JSON.parse(raw) as Partial<LocalStatsDb>;
    if (parsed.scopes && parsed.global) {
      localDb = parsed as LocalStatsDb;
    }
  } catch {
    // First local run
  }
}

async function saveLocalStats(): Promise<void> {
  try {
    await fs.mkdir(path.dirname(LOCAL_STATS_PATH), { recursive: true });
    await fs.writeFile(LOCAL_STATS_PATH, JSON.stringify(localDb, null, 2), 'utf8');
  } catch (err) {
    console.warn('[awsReporter] Failed writing local stats:', err);
  }
}

function addLocalBucket(
  scopeKey: string,
  playerId: string,
  callsign: string,
  delta: {
    wins: number;
    matches: number;
    kills: number;
    deaths: number;
    damageDealt: number;
    damageBlocked: number;
    bounces: number;
    flagsCaptured: number;
  }
): void {
  if (!localDb.scopes[scopeKey]) localDb.scopes[scopeKey] = {};
  const existing = localDb.scopes[scopeKey][playerId] ?? {
    playerId,
    callsign,
    wins: 0,
    matches: 0,
    kills: 0,
    deaths: 0,
    damageDealt: 0,
    damageBlocked: 0,
    bounces: 0,
    flagsCaptured: 0,
  };
  existing.callsign = callsign;
  existing.wins += delta.wins;
  existing.matches += delta.matches;
  existing.kills += delta.kills;
  existing.deaths += delta.deaths;
  existing.damageDealt += delta.damageDealt;
  existing.damageBlocked += delta.damageBlocked;
  existing.bounces += delta.bounces;
  existing.flagsCaptured += delta.flagsCaptured;
  localDb.scopes[scopeKey][playerId] = existing;
}

function formatAndSortRows(
  buckets: readonly StoredStatBucket[],
  sortBy: LeaderboardSortBy
): LeaderboardRow[] {
  const rows: LeaderboardRow[] = buckets.map((b) => {
    const matches = Math.max(0, b.matches);
    const winRate = matches > 0 ? Math.round((b.wins / matches) * 1000) / 10 : 0;
    const avgDamage = matches > 0 ? Math.round(b.damageDealt / matches) : 0;
    const kdRatio = b.deaths > 0 ? Math.round((b.kills / b.deaths) * 100) / 100 : b.kills;
    return {
      playerId: b.playerId,
      callsign: b.callsign,
      wins: b.wins,
      matches,
      winRate,
      kills: b.kills,
      deaths: b.deaths,
      kdRatio,
      damageDealt: b.damageDealt,
      avgDamage,
      damageBlocked: b.damageBlocked,
      bounces: b.bounces,
      flagsCaptured: b.flagsCaptured,
    };
  });

  rows.sort((a, b) => {
    switch (sortBy) {
      case 'kills':
        return b.kills - a.kills || b.damageDealt - a.damageDealt;
      case 'winRate':
        return b.winRate - a.winRate || b.wins - a.wins || b.damageDealt - a.damageDealt;
      case 'flags':
        return b.flagsCaptured - a.flagsCaptured || b.wins - a.wins;
      case 'bounces':
        return b.bounces - a.bounces || b.damageBlocked - a.damageBlocked;
      case 'matches':
        return b.matches - a.matches || b.wins - a.wins;
      case 'damage':
      default:
        return b.damageDealt - a.damageDealt || b.kills - a.kills;
    }
  });
  return rows.slice(0, 30);
}

export function queryLocalLeaderboard(
  mode: LeaderboardModeFilter = 'all',
  tankClass: LeaderboardClassFilter = 'all',
  sortBy: LeaderboardSortBy = 'damage'
): LeaderboardRow[] {
  const scopeKey = `LB#${mode}#${tankClass}`;
  const map = localDb.scopes[scopeKey] || {};
  return formatAndSortRows(Object.values(map), sortBy);
}

export function queryLocalAnalytics(): Record<string, unknown> {
  const g = localDb.global;
  return {
    region: 'local-dev',
    totalMatches: g.totalMatches,
    totalKills: g.totalKills,
    totalDamage: g.totalDamage,
    totalBounces: g.totalBounces,
    totalFlagsCaptured: g.totalFlagsCaptured,
    alliesWins: g.alliesWins,
    axisWins: g.axisWins,
    avgDurationSeconds: g.totalMatches > 0 ? Math.round(g.totalDurationSeconds / g.totalMatches) : 0,
    estimatedCostPerHourUsd: 0.0325,
  };
}

async function upsertDdbScope(
  playerId: string,
  callsign: string,
  modeScope: string,
  classScope: string,
  nowIso: string,
  delta: {
    wins: number;
    matches: number;
    kills: number;
    deaths: number;
    damageDealt: number;
    damageBlocked: number;
    bounces: number;
    flagsCaptured: number;
  }
): Promise<void> {
  if (!ddbDoc || !TABLE_NAME) return;
  const gsiPk = `LB#${modeScope}#${classScope}`;
  await ddbDoc.send(
    new UpdateCommand({
      TableName: TABLE_NAME,
      Key: { PK: `PLAYER#${playerId}`, SK: `STATS#${modeScope}#${classScope}` },
      UpdateExpression:
        'SET callsign = :name, playerId = :pid, entityType = :et, modeScope = :ms, classScope = :cs, GSI1PK = :gpk, updatedAt = :now ' +
        'ADD kills :k, deaths :d, matches :m, wins :w, damageDealt :dmg, damageBlocked :blk, bounces :bnc, flagsCaptured :flg',
      ExpressionAttributeValues: {
        ':name': callsign,
        ':pid': playerId,
        ':et': 'PLAYER_STATS',
        ':ms': modeScope,
        ':cs': classScope,
        ':gpk': gsiPk,
        ':now': nowIso,
        ':k': delta.kills,
        ':d': delta.deaths,
        ':m': delta.matches,
        ':w': delta.wins,
        ':dmg': delta.damageDealt,
        ':blk': delta.damageBlocked,
        ':bnc': delta.bounces,
        ':flg': delta.flagsCaptured,
      },
    })
  );
}

export async function reportMatchEnded(summary: MatchSummary): Promise<void> {
  const nowIso = new Date().toISOString();

  // Structured JSON log for CloudWatch Logs Insights
  console.log(
    JSON.stringify({
      event: 'match_completed',
      roomId: summary.roomId,
      mode: summary.mode,
      gameType: summary.gameType,
      mapId: summary.mapId,
      winner: summary.winner,
      alliesScore: summary.alliesScore,
      axisScore: summary.axisScore,
      durationSeconds: summary.durationSeconds,
      humanPlayers: summary.players.filter((p) => !p.isBot).length,
      timestamp: nowIso,
    })
  );

  // Local dev stats persistence
  if (!ddbDoc && !ebClient) {
    localDb.global.totalMatches += 1;
    localDb.global.totalDurationSeconds += summary.durationSeconds;
    if (summary.winner === 'allies') localDb.global.alliesWins += 1;
    if (summary.winner === 'axis') localDb.global.axisWins += 1;

    for (const p of summary.players) {
      localDb.global.totalKills += p.kills;
      localDb.global.totalDamage += p.damageDealt;
      localDb.global.totalBounces += p.bounces;
      localDb.global.totalFlagsCaptured += p.flagsCaptured;
      if (p.isBot) continue;

      const won = summary.winner !== 'draw' && summary.winner === p.team ? 1 : 0;
      const totalDelta = {
        wins: won,
        matches: 1,
        kills: p.kills,
        deaths: p.deaths,
        damageDealt: p.damageDealt,
        damageBlocked: p.damageBlocked,
        bounces: p.bounces,
        flagsCaptured: p.flagsCaptured,
      };
      addLocalBucket('LB#all#all', p.id, p.name, totalDelta);
      addLocalBucket(`LB#${summary.gameType}#all`, p.id, p.name, totalDelta);

      const classesPlayed =
        p.classStats && Object.keys(p.classStats).length > 0
          ? (Object.entries(p.classStats) as Array<[TankClass, NonNullable<typeof p.classStats>[TankClass]]>)
          : ([[p.tankClass, totalDelta]] as const);

      for (const [cls, st] of classesPlayed) {
        if (!st) continue;
        const clsDelta = {
          wins: won,
          matches: 1,
          kills: st.kills,
          deaths: st.deaths,
          damageDealt: st.damageDealt,
          damageBlocked: st.damageBlocked,
          bounces: st.bounces,
          flagsCaptured: st.flagsCaptured,
        };
        addLocalBucket(`LB#all#${cls}`, p.id, p.name, clsDelta);
        addLocalBucket(`LB#${summary.gameType}#${cls}`, p.id, p.name, clsDelta);
      }
    }

    await saveLocalStats();
    return;
  }

  try {
    if (ddbDoc && TABLE_NAME) {
      // 1. Save full match audit record
      await ddbDoc.send(
        new PutCommand({
          TableName: TABLE_NAME,
          Item: {
            PK: `MATCH#${summary.roomId}`,
            SK: `RESULT#${nowIso}`,
            entityType: 'MATCH',
            roomId: summary.roomId,
            mode: summary.mode,
            gameType: summary.gameType,
            mapId: summary.mapId,
            winner: summary.winner,
            alliesScore: summary.alliesScore,
            axisScore: summary.axisScore,
            durationSeconds: summary.durationSeconds,
            players: summary.players,
            createdAt: nowIso,
          },
        })
      );

      // 2. Server-authoritative per-player stats across mode & tankClass Single-Table scopes
      for (const p of summary.players) {
        if (p.isBot) continue;
        const won = summary.winner !== 'draw' && summary.winner === p.team ? 1 : 0;
        const totalDelta = {
          wins: won,
          matches: 1,
          kills: p.kills,
          deaths: p.deaths,
          damageDealt: p.damageDealt,
          damageBlocked: p.damageBlocked,
          bounces: p.bounces,
          flagsCaptured: p.flagsCaptured,
        };

        // Keep PROFILE updated for /api/profile
        await ddbDoc.send(
          new UpdateCommand({
            TableName: TABLE_NAME,
            Key: { PK: `PLAYER#${p.id}`, SK: 'PROFILE' },
            UpdateExpression:
              'SET callsign = :name, entityType = :et, GSI1PK = :gpk, updatedAt = :now ' +
              'ADD kills :k, deaths :d, matches :m, wins :w, damageDealt :dmg, damageBlocked :blk, bounces :bnc, flagsCaptured :flg',
            ExpressionAttributeValues: {
              ':name': p.name,
              ':et': 'PLAYER',
              ':gpk': 'LEADERBOARD',
              ':now': nowIso,
              ':k': totalDelta.kills,
              ':d': totalDelta.deaths,
              ':m': 1,
              ':w': won,
              ':dmg': totalDelta.damageDealt,
              ':blk': totalDelta.damageBlocked,
              ':bnc': totalDelta.bounces,
              ':flg': totalDelta.flagsCaptured,
            },
          })
        );

        // Overall & Mode scopes
        await upsertDdbScope(p.id, p.name, 'all', 'all', nowIso, totalDelta);
        await upsertDdbScope(p.id, p.name, summary.gameType, 'all', nowIso, totalDelta);

        // Per-class scopes (supports mid-match class switching!)
        const classEntries =
          p.classStats && Object.keys(p.classStats).length > 0
            ? (Object.entries(p.classStats) as Array<
                [TankClass, NonNullable<typeof p.classStats>[TankClass]]
              >)
            : ([[p.tankClass, totalDelta]] as const);

        for (const [cls, st] of classEntries) {
          if (!st) continue;
          const clsDelta = {
            wins: won,
            matches: 1,
            kills: st.kills,
            deaths: st.deaths,
            damageDealt: st.damageDealt,
            damageBlocked: st.damageBlocked,
            bounces: st.bounces,
            flagsCaptured: st.flagsCaptured,
          };
          await upsertDdbScope(p.id, p.name, 'all', cls, nowIso, clsDelta);
          await upsertDdbScope(p.id, p.name, summary.gameType, cls, nowIso, clsDelta);
        }
      }
    }

    if (ebClient && EVENT_BUS_NAME) {
      await ebClient.send(
        new PutEventsCommand({
          Entries: [
            {
              Source: 'irongrid.game-server',
              DetailType: 'MatchCompleted',
              EventBusName: EVENT_BUS_NAME,
              Detail: JSON.stringify({ ...summary, completedAt: nowIso }),
            },
          ],
        })
      );
    }
  } catch (err) {
    console.error(
      JSON.stringify({
        event: 'match_persist_error',
        roomId: summary.roomId,
        error: (err as Error).message,
      })
    );
  }
}
