import { DynamoDBClient } from '@aws-sdk/client-dynamodb';
import { DynamoDBDocumentClient, GetCommand, QueryCommand } from '@aws-sdk/lib-dynamodb';
import type { APIGatewayProxyEventV2, APIGatewayProxyResultV2 } from 'aws-lambda';

const REGION = process.env.AWS_REGION || 'us-east-2';
const TABLE_NAME = process.env.TABLE_NAME || '';

const ddb = DynamoDBDocumentClient.from(new DynamoDBClient({ region: REGION }));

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

export async function handler(event: APIGatewayProxyEventV2): Promise<APIGatewayProxyResultV2> {
  const path = event.rawPath || '/';
  const method = event.requestContext.http.method;

  if (method === 'GET' && path.endsWith('/health')) {
    return json(200, {
      ok: true,
      service: 'irongrid-api',
      region: REGION,
      time: new Date().toISOString(),
    });
  }

  if (method === 'GET' && path.endsWith('/leaderboard')) {
    const res = await ddb.send(
      new QueryCommand({
        TableName: TABLE_NAME,
        IndexName: 'GSI1',
        KeyConditionExpression: 'GSI1PK = :pk',
        ExpressionAttributeValues: { ':pk': 'LEADERBOARD' },
        Limit: 50,
      })
    );

    const items = (res.Items || [])
      .map((item) => ({
        callsign: String(item.callsign || 'Piloto'),
        wins: Number(item.wins || 0),
        kills: Number(item.kills || 0),
        deaths: Number(item.deaths || 0),
        matches: Number(item.matches || 0),
      }))
      .sort((a, b) => b.wins - a.wins || b.kills - a.kills)
      .slice(0, 20);

    return json(200, { items });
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

    return json(200, {
      playerId: sub,
      email: claims?.email || '',
      callsign: res.Item?.callsign || claims?.preferred_username || 'Piloto',
      wins: Number(res.Item?.wins || 0),
      kills: Number(res.Item?.kills || 0),
      deaths: Number(res.Item?.deaths || 0),
      matches: Number(res.Item?.matches || 0),
    });
  }

  return json(404, { error: 'Not found' });
}
