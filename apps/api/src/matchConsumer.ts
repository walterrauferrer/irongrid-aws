import { DynamoDBClient } from '@aws-sdk/client-dynamodb';
import { DynamoDBDocumentClient, UpdateCommand } from '@aws-sdk/lib-dynamodb';
import { PutObjectCommand, S3Client } from '@aws-sdk/client-s3';
import type { EventBridgeEvent } from 'aws-lambda';

interface MatchCompletedDetail {
  roomId: string;
  winner: 'blue' | 'orange' | 'draw';
  blueScore: number;
  orangeScore: number;
  durationSeconds: number;
  completedAt: string;
  players: Array<{
    id: string;
    name: string;
    team: 'blue' | 'orange';
    kills: number;
    deaths: number;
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
  const totalKills = (detail.blueScore || 0) + (detail.orangeScore || 0);
  const blueWin = detail.winner === 'blue' ? 1 : 0;
  const orangeWin = detail.winner === 'orange' ? 1 : 0;

  await ddb.send(
    new UpdateCommand({
      TableName: TABLE_NAME,
      Key: { PK: 'METRICS#GLOBAL', SK: 'SUMMARY' },
      UpdateExpression:
        'SET updatedAt = :now ADD totalMatches :m, totalKills :k, totalDurationSeconds :d, blueWins :bw, orangeWins :ow',
      ExpressionAttributeValues: {
        ':now': new Date().toISOString(),
        ':m': 1,
        ':k': totalKills,
        ':d': Number(detail.durationSeconds || 0),
        ':bw': blueWin,
        ':ow': orangeWin,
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
