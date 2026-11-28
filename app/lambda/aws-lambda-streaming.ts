/**
 * Nitro aws-lambda streaming entry with Sentry handler wrapping (timeouts + uncaught errors).
 * Replaces the default preset entry so the deployed Lambda export is wrapped once.
 * Type-checked loosely: Nitro supplies `#nitro/virtual/*` only during the server bundle.
 */
// @ts-expect-error Nitro virtual polyfills are resolved at bundle time
import "#nitro/virtual/polyfills";
import { wrapHandler } from "@sentry/aws-serverless";
import type { Context } from "aws-lambda";
import { useNitroApp } from "nitro/app";
import type { AwsLambdaEvent, AWSLambdaResponseStream } from "srvx/aws-lambda";
import { handleLambdaEventWithStream } from "srvx/aws-lambda";
import "../src/instrument.server";

declare const awslambda: {
  streamifyResponse: (
    handler: (
      event: AwsLambdaEvent,
      responseStream: AWSLambdaResponseStream,
      context: Context,
    ) => Promise<void> | void,
  ) => import("aws-lambda").Handler;
};

const nitroApp = useNitroApp();

const streamingHandler = awslambda.streamifyResponse(
  (event, responseStream, context) =>
    handleLambdaEventWithStream(nitroApp.fetch, event, responseStream, context),
);

export const handler = wrapHandler(streamingHandler, { captureTimeoutWarning: true });
