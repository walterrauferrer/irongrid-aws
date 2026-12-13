import fs from 'node:fs';
import path from 'node:path';
import { DynamoDBClient } from '@aws-sdk/client-dynamodb';
import { DynamoDBDocumentClient, GetCommand, PutCommand } from '@aws-sdk/lib-dynamodb';
import {
  SUPER_ADMIN_EMAIL,
  clamp,
  createDefaultBalanceConfig,
  createDefaultMatchRules,
  type GameBalanceConfig,
  type MatchRulesBalance,
  type RocketBalance,
  type TankClass,
  type TankClassBalance,
} from '@irongrid/shared';

const REGION = process.env.AWS_REGION || 'us-east-2';
const TABLE_NAME = process.env.TABLE_NAME || '';
const LOCAL_CONFIG_PATH = path.resolve(process.cwd(), 'data', 'balance-config.json');

/**
 * Bootstrap admin emails can be overridden directly from AWS ECS Environment Variables (`ADMIN_EMAILS`)
 * or edited live in DynamoDB (`PK=CONFIG#GAME`, `SK=BALANCE`) without redeploying code!
 */
function getEnvAdminEmails(): string[] {
  const raw = process.env.ADMIN_EMAILS || SUPER_ADMIN_EMAIL;
  return raw
    .split(',')
    .map((e) => e.trim().toLowerCase())
    .filter((e) => e.includes('@') && e.length <= 120);
}

const ddbDoc = TABLE_NAME
  ? DynamoDBDocumentClient.from(new DynamoDBClient({ region: REGION }))
  : null;

let currentConfig: GameBalanceConfig = createDefaultBalanceConfig();

function sanitizeClassBalance(
  incoming: Partial<TankClassBalance> | undefined,
  fallback: TankClassBalance
): TankClassBalance {
  const num = (v: unknown, def: number, min: number, max: number): number => {
    const n = Number(v);
    return Number.isFinite(n) ? clamp(n, min, max) : def;
  };
  return {
    maxHp: Math.round(num(incoming?.maxHp, fallback.maxHp, 30, 1500)),
    forwardSpeed: Number(num(incoming?.forwardSpeed, fallback.forwardSpeed, 2, 35).toFixed(2)),
    reverseSpeed: Number(num(incoming?.reverseSpeed, fallback.reverseSpeed, 1, 25).toFixed(2)),
    turnSpeed: Number(num(incoming?.turnSpeed, fallback.turnSpeed, 0.3, 6).toFixed(2)),
    turretTurnSpeed: Number(num(incoming?.turretTurnSpeed, fallback.turretTurnSpeed, 0.3, 8).toFixed(2)),
    reloadSeconds: Number(num(incoming?.reloadSeconds, fallback.reloadSeconds, 0.2, 15).toFixed(2)),
    shellSpeed: Number(num(incoming?.shellSpeed, fallback.shellSpeed, 15, 160).toFixed(1)),
    shellGravity: Number(num(incoming?.shellGravity, fallback.shellGravity, 1, 30).toFixed(1)),
    shellDamage: Math.round(num(incoming?.shellDamage, fallback.shellDamage, 5, 300)),
    penetrationMm: Math.round(num(incoming?.penetrationMm, fallback.penetrationMm, 10, 400)),
    armorFrontMm: Math.round(num(incoming?.armorFrontMm, fallback.armorFrontMm, 5, 400)),
    armorSideMm: Math.round(num(incoming?.armorSideMm, fallback.armorSideMm, 5, 300)),
    armorRearMm: Math.round(num(incoming?.armorRearMm, fallback.armorRearMm, 5, 250)),
    ricochetAngleDeg: Math.round(num(incoming?.ricochetAngleDeg, fallback.ricochetAngleDeg, 35, 85)),
  };
}

function sanitizeRocketBalance(
  incoming: Partial<RocketBalance> | undefined,
  fallback: RocketBalance
): RocketBalance {
  const num = (v: unknown, def: number, min: number, max: number): number => {
    const n = Number(v);
    return Number.isFinite(n) ? clamp(n, min, max) : def;
  };
  return {
    count: Math.round(num(incoming?.count, fallback.count, 1, 12)),
    salvoInterval: Number(num(incoming?.salvoInterval, fallback.salvoInterval, 0.05, 0.6).toFixed(2)),
    cooldownSeconds: Number(num(incoming?.cooldownSeconds, fallback.cooldownSeconds, 3, 45).toFixed(1)),
    speed: Number(num(incoming?.speed, fallback.speed, 20, 130).toFixed(1)),
    gravity: Number(num(incoming?.gravity, fallback.gravity, 0.5, 20).toFixed(1)),
    damage: Math.round(num(incoming?.damage, fallback.damage, 5, 150)),
    penetrationMm: Math.round(num(incoming?.penetrationMm, fallback.penetrationMm, 20, 260)),
    spreadRad: Number(num(incoming?.spreadRad, fallback.spreadRad, 0.01, 0.25).toFixed(3)),
  };
}

function sanitizeMatchRules(
  incoming: Partial<MatchRulesBalance> | undefined,
  fallback: MatchRulesBalance
): MatchRulesBalance {
  const num = (v: unknown, def: number, min: number, max: number): number => {
    const n = Number(v);
    return Number.isFinite(n) ? clamp(n, min, max) : def;
  };
  return {
    blitzDurationSec: Math.round(num(incoming?.blitzDurationSec, fallback.blitzDurationSec, 60, 900)),
    capturePointsBase: Math.round(num(incoming?.capturePointsBase, fallback.capturePointsBase, 100, 5000)),
    kills1v1: Math.round(num(incoming?.kills1v1, fallback.kills1v1, 1, 50)),
    kills2v2: Math.round(num(incoming?.kills2v2, fallback.kills2v2, 2, 100)),
    kills5v5: Math.round(num(incoming?.kills5v5, fallback.kills5v5, 5, 200)),
    kills7v7: Math.round(num(incoming?.kills7v7, fallback.kills7v7, 5, 300)),
  };
}

function sanitizeConfig(raw: Partial<GameBalanceConfig> | undefined): GameBalanceConfig {
  const defaults = createDefaultBalanceConfig();
  const classes = {} as Record<TankClass, TankClassBalance>;
  for (const cid of ['light', 'medium', 'heavy', 'td'] as const) {
    classes[cid] = sanitizeClassBalance(raw?.classes?.[cid], defaults.classes[cid]);
  }
  const rockets = sanitizeRocketBalance(raw?.rockets, defaults.rockets);
  const matchRules = sanitizeMatchRules(raw?.matchRules, defaults.matchRules ?? createDefaultMatchRules());

  const emailSet = new Set<string>(getEnvAdminEmails());
  if (Array.isArray(raw?.adminEmails)) {
    for (const e of raw.adminEmails) {
      const clean = String(e || '').trim().toLowerCase();
      if (clean && clean.includes('@') && clean.length <= 120) {
        emailSet.add(clean);
      }
    }
  }

  return {
    classes,
    rockets,
    matchRules,
    adminEmails: [...emailSet],
  };
}

export async function loadBalanceConfig(): Promise<GameBalanceConfig> {
  if (ddbDoc && TABLE_NAME) {
    try {
      const res = await ddbDoc.send(
        new GetCommand({
          TableName: TABLE_NAME,
          Key: { PK: 'CONFIG#GAME', SK: 'BALANCE' },
        })
      );
      if (res.Item?.config) {
        currentConfig = sanitizeConfig(res.Item.config as Partial<GameBalanceConfig>);
        console.log('[configStore] Loaded balance config from DynamoDB');
        return currentConfig;
      }
    } catch (err) {
      console.warn('[configStore] Failed to load from DynamoDB, using defaults:', err);
    }
  } else {
    try {
      if (fs.existsSync(LOCAL_CONFIG_PATH)) {
        const parsed = JSON.parse(fs.readFileSync(LOCAL_CONFIG_PATH, 'utf8')) as Partial<GameBalanceConfig>;
        currentConfig = sanitizeConfig(parsed);
        console.log('[configStore] Loaded balance config from local file');
        return currentConfig;
      }
    } catch (err) {
      console.warn('[configStore] Failed to read local config, using defaults:', err);
    }
  }
  currentConfig = createDefaultBalanceConfig();
  return currentConfig;
}

export function getBalanceConfig(): GameBalanceConfig {
  return currentConfig;
}

export function isAdminEmail(email: string): boolean {
  const clean = (email || '').trim().toLowerCase();
  if (!clean) return false;
  return getEnvAdminEmails().includes(clean) || currentConfig.adminEmails.includes(clean);
}

export async function saveBalanceConfig(
  incoming: Partial<GameBalanceConfig>,
  updatedBy: string
): Promise<GameBalanceConfig> {
  currentConfig = sanitizeConfig(incoming);

  if (ddbDoc && TABLE_NAME) {
    await ddbDoc.send(
      new PutCommand({
        TableName: TABLE_NAME,
        Item: {
          PK: 'CONFIG#GAME',
          SK: 'BALANCE',
          entityType: 'CONFIG',
          config: currentConfig,
          updatedBy,
          updatedAt: new Date().toISOString(),
        },
      })
    );
  } else {
    fs.mkdirSync(path.dirname(LOCAL_CONFIG_PATH), { recursive: true });
    fs.writeFileSync(LOCAL_CONFIG_PATH, JSON.stringify(currentConfig, null, 2), 'utf8');
  }

  return currentConfig;
}

export async function resetBalanceConfig(updatedBy: string): Promise<GameBalanceConfig> {
  const defaults = createDefaultBalanceConfig();
  // Preserve delegated & AWS-configured admin emails when resetting tank balance numbers!
  defaults.adminEmails = [...new Set([...getEnvAdminEmails(), ...currentConfig.adminEmails])];
  return saveBalanceConfig(defaults, updatedBy);
}
