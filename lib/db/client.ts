/**
 * DynamoDB client configuration
 */

import { DynamoDBClient } from "@aws-sdk/client-dynamodb";
import { DynamoDBDocumentClient } from "@aws-sdk/lib-dynamodb";

/** Shared marshalling options so undefined projection fields are stripped. */
export const dynamoDocumentClientOptions = {
  marshallOptions: {
    removeUndefinedValues: true,
    convertClassInstanceToMap: true,
  },
  unmarshallOptions: {
    wrapNumbers: false,
  },
} as const;

const dynamoDBClient = new DynamoDBClient({});

/** Document client for easier data marshalling */
export const docClient = DynamoDBDocumentClient.from(dynamoDBClient, dynamoDocumentClientOptions);

/** Export raw client for advanced use cases */
export { dynamoDBClient };
