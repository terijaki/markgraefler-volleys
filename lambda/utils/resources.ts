import { DynamoDBClient } from "@aws-sdk/client-dynamodb";
import { DynamoDBDocumentClient } from "@aws-sdk/lib-dynamodb";
import { dynamoDocumentClientOptions } from "@/lib/db/client";
import { createLogger, type LambdaLogger } from "./logger";

export function createLambdaResources(serviceName: string): { logger: LambdaLogger } {
  return { logger: createLogger(serviceName) };
}

export function createDynamoDocClient(): DynamoDBDocumentClient {
  const baseClient = new DynamoDBClient({});
  return DynamoDBDocumentClient.from(baseClient, dynamoDocumentClientOptions);
}
