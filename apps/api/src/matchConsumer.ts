import { DynamoDBClient } from '@aws-sdk/client-dynamodb';
import { DynamoDBDocumentClient, UpdateCommand } from '@aws-sdk/lib-dynamodb';
import { PutObjectCommand, S3Client } from '@aws-sdk/client-s3';
import type { EventBridgeEvent } from 'aws-lambda';

interface MatchCompletedDetail {
  roomId: string;
  mode: string;
  gameType: string;
  mapId: string;
  winner: 'allies' | 'axis' | 'draw';
  alliesScore: number;
  axisScore: number;
  durationSeconds: number;
  completedAt: string;
  players: Array<{
    id: string;
    name: string;
    team: 'allies' | 'axis';
    tankClass: string;
    kills: number;
    deaths: number;
    damageDealt: number;
    bounces: number;
    isBot: boolean;
  }>;
}

const REGION = process.env.AWS_REGION || 'us-east-2';
const TABLE_NAME = process.env.TABLE_NAME || '';
const TELEMETRY_BUCKET = process.env.TELEMETRY_BUCKET || '';

const ddb = DynamoDBDocumentClient.from(new DynamoDBClient({ region: REGION }));
const s3 = new S3Client({ region: REGION });

export async function handler(
  event: EventBridgeEvent<'MatchCompleted', MatchCompletedDetail>
): Promise<void> {
  const detail = event.detail;
  const totalKills = (detail.players || []).reduce((acc, p) => acc + (p.kills || 0), 0);
  const alliesWin = detail.winner === 'allies' ? 1 : 0;
  const axisWin = detail.winner === 'axis' ? 1 : 0;

  await ddb.send(
    new UpdateCommand({
      TableName: TABLE_NAME,
      Key: { PK: 'METRICS#GLOBAL', SK: 'SUMMARY' },
      UpdateExpression:
        'SET updatedAt = :now ADD totalMatches :m, totalKills :k, totalDurationSeconds :d, alliesWins :aw, axisWins :xw',
      ExpressionAttributeValues: {
        ':now': new Date().toISOString(),
        ':m': 1,
        ':k': totalKills,
        ':d': Number(detail.durationSeconds || 0),
        ':aw': alliesWin,
        ':xw': axisWin,
      },
    })
  );

  if (TELEMETRY_BUCKET) {
    const datePrefix = (detail.completedAt || new Date().toISOString()).slice(0, 10);
    await s3.send(
      new PutObjectCommand({
        Bucket: TELEMETRY_BUCKET,
        Key: `matches/${datePrefix}/${detail.roomId}-${Date.now()}.json`,
        ContentType: 'application/json',
        Body: JSON.stringify(detail),
      })
    );
  }
}
