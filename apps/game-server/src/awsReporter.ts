import { DynamoDBClient } from '@aws-sdk/client-dynamodb';
import { DynamoDBDocumentClient, PutCommand, UpdateCommand } from '@aws-sdk/lib-dynamodb';
import { EventBridgeClient, PutEventsCommand } from '@aws-sdk/client-eventbridge';
import type { MatchSummary } from '@irongrid/shared';

const REGION = process.env.AWS_REGION || 'us-east-2';
const TABLE_NAME = process.env.TABLE_NAME || '';
const EVENT_BUS_NAME = process.env.EVENT_BUS_NAME || '';

const ddbDoc = TABLE_NAME
  ? DynamoDBDocumentClient.from(new DynamoDBClient({ region: REGION }))
  : null;

const ebClient = EVENT_BUS_NAME ? new EventBridgeClient({ region: REGION }) : null;

export async function reportMatchEnded(summary: MatchSummary): Promise<void> {
  const nowIso = new Date().toISOString();

  if (!ddbDoc && !ebClient) {
    console.log('[awsReporter] Local dev mode — match ended:', JSON.stringify(summary));
    return;
  }

  try {
    if (ddbDoc && TABLE_NAME) {
      // Save match record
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

      // Update per-player career stats (server-authoritative anti-cheat)
      for (const p of summary.players) {
        if (p.isBot) continue;
        const won = summary.winner !== 'draw' && summary.winner === p.team ? 1 : 0;
        await ddbDoc.send(
          new UpdateCommand({
            TableName: TABLE_NAME,
            Key: { PK: `PLAYER#${p.id}`, SK: 'PROFILE' },
            UpdateExpression:
              'SET callsign = :name, entityType = :et, GSI1PK = :gpk, updatedAt = :now ' +
              'ADD kills :k, deaths :d, matches :m, wins :w',
            ExpressionAttributeValues: {
              ':name': p.name,
              ':et': 'PLAYER',
              ':gpk': 'LEADERBOARD',
              ':now': nowIso,
              ':k': p.kills,
              ':d': p.deaths,
              ':m': 1,
              ':w': won,
            },
          })
        );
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
    console.error('[awsReporter] Failed to persist match result:', err);
  }
}
