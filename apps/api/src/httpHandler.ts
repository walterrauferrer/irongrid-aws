import crypto from 'node:crypto';
import { DynamoDBClient } from '@aws-sdk/client-dynamodb';
import { DynamoDBDocumentClient, GetCommand, PutCommand, QueryCommand } from '@aws-sdk/lib-dynamodb';
import type { APIGatewayProxyEventV2, APIGatewayProxyResultV2 } from 'aws-lambda';

const REGION = process.env.AWS_REGION || 'us-east-2';
const TABLE_NAME = process.env.TABLE_NAME || '';
const ENV_ADMIN_EMAILS = (process.env.ADMIN_EMAILS || '')
  .split(',')
  .map((e) => e.trim().toLowerCase())
  .filter((e) => e.includes('@'));

const ddb = DynamoDBDocumentClient.from(new DynamoDBClient({ region: REGION }));

const VALID_MODES = new Set(['all', 'elimination', 'capture']);
const VALID_CLASSES = new Set(['all', 'light', 'medium', 'heavy', 'td']);
const VALID_SORTS = new Set(['damage', 'kills', 'winRate', 'flags', 'bounces', 'matches']);
const VALID_FEEDBACK_KINDS = new Set(['bug', 'suggestion']);
const VALID_FEEDBACK_CATEGORIES = new Set(['gameplay', 'ui', 'mobile', 'balance', 'other']);
const VALID_CLIENT_ERROR_KINDS = new Set([
  'react_crash',
  'webgl_lost',
  'js_error',
  'unhandled_promise',
  'ws_disconnect',
  'api_error',
  'chaos_test',
]);

function json(statusCode: number, body: unknown): APIGatewayProxyResultV2 {
  return {
    statusCode,
    headers: {
      'Content-Type': 'application/json',
      'Cache-Control': 'no-store',
    },
    body: JSON.stringify(body),
  };
}

interface RawRow {
  playerId: string;
  callsign: string;
  wins: number;
  matches: number;
  winRate: number;
  kills: number;
  deaths: number;
  kdRatio: number;
  damageDealt: number;
  avgDamage: number;
  damageBlocked: number;
  bounces: number;
  flagsCaptured: number;
}

function mapItemToRow(item: Record<string, unknown>): RawRow {
  const matches = Math.max(0, Number(item.matches || 0));
  const wins = Number(item.wins || 0);
  const kills = Number(item.kills || 0);
  const deaths = Number(item.deaths || 0);
  const damageDealt = Number(item.damageDealt || 0);
  const damageBlocked = Number(item.damageBlocked || 0);
  const bounces = Number(item.bounces || 0);
  const flagsCaptured = Number(item.flagsCaptured || 0);

  return {
    playerId: String(item.playerId || String(item.PK || '').replace(/^PLAYER#/, '')),
    callsign: String(item.callsign || 'Comandante'),
    wins,
    matches,
    winRate: matches > 0 ? Math.round((wins / matches) * 1000) / 10 : 0,
    kills,
    deaths,
    kdRatio: deaths > 0 ? Math.round((kills / deaths) * 100) / 100 : kills,
    damageDealt,
    avgDamage: matches > 0 ? Math.round(damageDealt / matches) : 0,
    damageBlocked,
    bounces,
    flagsCaptured,
  };
}

export async function handler(event: APIGatewayProxyEventV2): Promise<APIGatewayProxyResultV2> {
  const path = event.rawPath || '/';
  const method = event.requestContext.http.method;
  const qs = event.queryStringParameters || {};

  try {
    if (method === 'GET' && path.endsWith('/health')) {
      return json(200, {
        ok: true,
        service: 'irongrid-api',
        region: REGION,
        time: new Date().toISOString(),
      });
    }

    if (method === 'POST' && path.endsWith('/client-error')) {
      const rawBody = event.body || '';
      if (rawBody.length > 2048) {
        return json(413, { error: 'Payload too large' });
      }
      let parsed: Record<string, unknown> = {};
      try {
        parsed = JSON.parse(rawBody || '{}') as Record<string, unknown>;
      } catch {
        return json(400, { error: 'Invalid JSON' });
      }
      const kind = VALID_CLIENT_ERROR_KINDS.has(String(parsed.kind || ''))
        ? String(parsed.kind)
        : 'js_error';
      const message = String(parsed.message || 'Unknown client error').slice(0, 300);
      const clientPath = String(parsed.path || '/').slice(0, 80);
      const viewport = String(parsed.viewport || '').slice(0, 32);
      const userAgent = String(event.headers?.['user-agent'] || '').slice(0, 140);

      console.warn(
        JSON.stringify({
          ts: new Date().toISOString(),
          level: 'WARN',
          event: 'client_error',
          kind,
          message,
          path: clientPath,
          viewport,
          online: parsed.online !== false,
          userAgent,
          meta: typeof parsed.meta === 'object' && parsed.meta ? parsed.meta : {},
        })
      );
      return json(202, { accepted: true });
    }

    // Strict max-1 password recovery per email every 24h (protects daily Cognito email quota!)
    if (method === 'POST' && path.endsWith('/recovery-guard')) {
      let parsed: Record<string, unknown> = {};
      try {
        parsed = JSON.parse(event.body || '{}') as Record<string, unknown>;
      } catch {
        return json(400, { error: 'Invalid JSON' });
      }
      const cleanEmail = String(parsed.email || '').trim().toLowerCase().slice(0, 120);
      if (!cleanEmail || !cleanEmail.includes('@')) {
        return json(400, { error: 'Correo inválido' });
      }
      const now = Date.now();
      const cooldownMs = 24 * 60 * 60 * 1000;
      const pk = `RECOVERY#${cleanEmail}`;
      const existing = await ddb.send(
        new GetCommand({ TableName: TABLE_NAME, Key: { PK: pk, SK: 'DAILY' } })
      );
      const lastTs = Number(existing.Item?.lastRequestedAt || 0);
      if (lastTs > 0 && now - lastTs < cooldownMs) {
        const hoursLeft = Math.max(1, Math.ceil((cooldownMs - (now - lastTs)) / 3_600_000));
        return json(429, {
          allowed: false,
          message: `Límite diario alcanzado: solo se permite 1 recuperación de contraseña por día. Intentá de nuevo en ~${hoursLeft} h.`,
        });
      }
      await ddb.send(
        new PutCommand({
          TableName: TABLE_NAME,
          Item: {
            PK: pk,
            SK: 'DAILY',
            entityType: 'RECOVERY_GUARD',
            lastRequestedAt: now,
            updatedAt: new Date(now).toISOString(),
          },
        })
      );
      return json(200, { allowed: true });
    }

    // Player Bug / Suggestion Reports (stored in DynamoDB + structured CloudWatch log)
    if (method === 'POST' && path.endsWith('/feedback')) {
      const rawBody = event.body || '';
      if (rawBody.length > 2048) {
        return json(413, { error: 'El reporte supera el tamaño máximo permitido.' });
      }
      let parsed: Record<string, unknown> = {};
      try {
        parsed = JSON.parse(rawBody || '{}') as Record<string, unknown>;
      } catch {
        return json(400, { error: 'JSON inválido' });
      }

      const kind = VALID_FEEDBACK_KINDS.has(String(parsed.kind || ''))
        ? String(parsed.kind)
        : 'bug';
      const category = VALID_FEEDBACK_CATEGORIES.has(String(parsed.category || ''))
        ? String(parsed.category)
        : 'gameplay';
      const title = String(parsed.title || '')
        .replace(/[\u0000-\u001f\u007f]/g, ' ')
        .trim()
        .slice(0, 80);
      const message = String(parsed.message || '')
        .replace(/[\u0000-\u0008\u000b\u000c\u000e-\u001f\u007f]/g, ' ')
        .trim()
        .slice(0, 600);
      const callsign = String(parsed.callsign || 'Anónimo').trim().slice(0, 32) || 'Anónimo';
      const email = String(parsed.email || '').trim().toLowerCase().slice(0, 120);
      const viewport = String(parsed.viewport || '').trim().slice(0, 32);

      if (title.length < 3 || message.length < 5) {
        return json(400, {
          error: 'Completá un título (mín. 3 caracteres) y una descripción (mín. 5 caracteres).',
        });
      }

      const createdAt = new Date().toISOString();
      const reportId = crypto.randomBytes(4).toString('hex');
      const sk = `${createdAt}#${reportId}`;

      await ddb.send(
        new PutCommand({
          TableName: TABLE_NAME,
          Item: {
            PK: 'FEEDBACK#ALL',
            SK: sk,
            entityType: 'FEEDBACK',
            reportId,
            kind,
            category,
            title,
            message,
            callsign,
            email,
            viewport,
            userAgent: String(event.headers?.['user-agent'] || '').slice(0, 140),
            createdAt,
          },
        })
      );

      console.log(
        JSON.stringify({
          ts: createdAt,
          level: 'INFO',
          event: 'player_feedback',
          reportId,
          kind,
          category,
          callsign,
          title,
        })
      );

      return json(201, { ok: true, reportId, createdAt });
    }

    if (method === 'GET' && path.endsWith('/feedback')) {
      const claims = (
        event.requestContext as unknown as {
          authorizer?: { jwt?: { claims?: Record<string, string> } };
        }
      ).authorizer?.jwt?.claims;
      const callerEmail = String(claims?.email || claims?.['cognito:username'] || '')
        .trim()
        .toLowerCase();

      if (!callerEmail) {
        return json(401, { error: 'Unauthorized' });
      }

      let isAdmin = ENV_ADMIN_EMAILS.includes(callerEmail);
      if (!isAdmin) {
        const cfgRes = await ddb.send(
          new GetCommand({
            TableName: TABLE_NAME,
            Key: { PK: 'CONFIG#GAME', SK: 'BALANCE' },
          })
        );
        const cfgAdmins = (cfgRes.Item?.config as { adminEmails?: unknown } | undefined)?.adminEmails;
        if (Array.isArray(cfgAdmins)) {
          isAdmin = cfgAdmins.some((e) => String(e || '').trim().toLowerCase() === callerEmail);
        }
      }
      if (!isAdmin) {
        return json(403, { error: 'Solo administradores pueden ver los reportes.' });
      }

      const res = await ddb.send(
        new QueryCommand({
          TableName: TABLE_NAME,
          KeyConditionExpression: 'PK = :pk',
          ExpressionAttributeValues: { ':pk': 'FEEDBACK#ALL' },
          ScanIndexForward: false,
          Limit: 40,
        })
      );

      const items = (res.Items || []).map((item) => ({
        reportId: String(item.reportId || ''),
        kind: item.kind === 'suggestion' ? 'suggestion' : 'bug',
        category: String(item.category || 'gameplay'),
        title: String(item.title || ''),
        message: String(item.message || ''),
        callsign: String(item.callsign || 'Anónimo'),
        email: String(item.email || ''),
        viewport: String(item.viewport || ''),
        createdAt: String(item.createdAt || ''),
      }));

      return json(200, { items });
    }

  if (method === 'GET' && path.endsWith('/leaderboard')) {
    const mode = VALID_MODES.has(qs.mode || '') ? String(qs.mode) : 'all';
    const tankClass = VALID_CLASSES.has(qs.tankClass || '') ? String(qs.tankClass) : 'all';
    const sort = VALID_SORTS.has(qs.sort || '') ? String(qs.sort) : 'damage';

    const gsiPk = `LB#${mode}#${tankClass}`;
    const res = await ddb.send(
      new QueryCommand({
        TableName: TABLE_NAME,
        IndexName: 'GSI1',
        KeyConditionExpression: 'GSI1PK = :pk',
        ExpressionAttributeValues: { ':pk': gsiPk },
        Limit: 100,
      })
    );

    const byPlayer = new Map<string, RawRow>();
    for (const item of res.Items || []) {
      const row = mapItemToRow(item);
      byPlayer.set(row.playerId || row.callsign, row);
    }

    // Backwards-compatible merge for pre-v2 legacy players when querying overall all/all
    if (mode === 'all' && tankClass === 'all') {
      const legacy = await ddb.send(
        new QueryCommand({
          TableName: TABLE_NAME,
          IndexName: 'GSI1',
          KeyConditionExpression: 'GSI1PK = :pk',
          ExpressionAttributeValues: { ':pk': 'LEADERBOARD' },
          Limit: 50,
        })
      );
      for (const item of legacy.Items || []) {
        const row = mapItemToRow(item);
        const key = row.playerId || row.callsign;
        if (!byPlayer.has(key)) {
          byPlayer.set(key, row);
        }
      }
    }

    const items = [...byPlayer.values()].sort((a, b) => {
      switch (sort) {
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

    return json(200, {
      mode,
      tankClass,
      sort,
      items: items.slice(0, 30),
    });
  }

  if (method === 'GET' && path.endsWith('/analytics')) {
    const res = await ddb.send(
      new GetCommand({
        TableName: TABLE_NAME,
        Key: { PK: 'METRICS#GLOBAL', SK: 'SUMMARY' },
      })
    );
    const m = res.Item || {};
    const totalMatches = Number(m.totalMatches || 0);
    const totalDurationSeconds = Number(m.totalDurationSeconds || 0);
    return json(200, {
      region: REGION,
      totalMatches,
      totalKills: Number(m.totalKills || 0),
      totalDamage: Number(m.totalDamage || 0),
      totalBounces: Number(m.totalBounces || 0),
      totalFlagsCaptured: Number(m.totalFlagsCaptured || 0),
      alliesWins: Number(m.alliesWins || m.blueWins || 0),
      axisWins: Number(m.axisWins || m.orangeWins || 0),
      avgDurationSeconds: totalMatches > 0 ? Math.round(totalDurationSeconds / totalMatches) : 0,
      estimatedCostPerHourUsd: 0.0325,
    });
  }

  if (method === 'GET' && path.endsWith('/profile')) {
    const claims = (
      event.requestContext as unknown as {
        authorizer?: { jwt?: { claims?: Record<string, string> } };
      }
    ).authorizer?.jwt?.claims;

    const sub = claims?.sub;
    if (!sub) {
      return json(401, { error: 'Unauthorized' });
    }

    const res = await ddb.send(
      new GetCommand({
        TableName: TABLE_NAME,
        Key: { PK: `PLAYER#${sub}`, SK: 'PROFILE' },
      })
    );

    const item = res.Item || {};
    const matches = Number(item.matches || 0);
    const wins = Number(item.wins || 0);
    return json(200, {
      playerId: sub,
      email: claims?.email || '',
      callsign: item.callsign || claims?.preferred_username || 'Comandante',
      wins,
      matches,
      winRate: matches > 0 ? Math.round((wins / matches) * 1000) / 10 : 0,
      kills: Number(item.kills || 0),
      deaths: Number(item.deaths || 0),
      damageDealt: Number(item.damageDealt || 0),
      damageBlocked: Number(item.damageBlocked || 0),
      bounces: Number(item.bounces || 0),
      flagsCaptured: Number(item.flagsCaptured || 0),
    });
  }

    return json(404, { error: 'Not found' });
  } catch (err) {
    const error = err instanceof Error ? err : new Error(String(err));
    console.error(
      JSON.stringify({
        ts: new Date().toISOString(),
        level: 'ERROR',
        event: 'api_unhandled_error',
        method,
        path,
        message: error.message,
      })
    );
    return json(500, { error: 'Internal server error' });
  }
}
