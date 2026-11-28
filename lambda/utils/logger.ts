type LogExtra = Record<string, unknown>;

type SerializedError = {
  name: string;
  message: string;
  stack?: string;
  cause?: SerializedError;
};

function serializeError(error: Error): SerializedError {
  const serialized: SerializedError = {
    name: error.name,
    message: error.message,
  };
  if (error.stack) {
    serialized.stack = error.stack;
  }
  const { cause } = error;
  if (cause instanceof Error) {
    serialized.cause = serializeError(cause);
  }
  return serialized;
}

function serializeExtraValue(value: unknown): unknown {
  if (value instanceof Error) {
    return serializeError(value);
  }
  return value;
}

function serializeExtra(extra: LogExtra): LogExtra {
  const serialized: LogExtra = {};
  for (const [key, value] of Object.entries(extra)) {
    serialized[key] = serializeExtraValue(value);
  }
  return serialized;
}

function writeLog(
  level: "INFO" | "WARN" | "ERROR" | "DEBUG",
  serviceName: string,
  message: string,
  extra?: LogExtra,
): void {
  const payload: Record<string, unknown> = { level, service: serviceName, message };
  if (extra && Object.keys(extra).length > 0) {
    payload.extra = serializeExtra(extra);
  }
  const line = JSON.stringify(payload);
  switch (level) {
    case "INFO":
      console.info(line);
      break;
    case "WARN":
      console.warn(line);
      break;
    case "ERROR":
      console.error(line);
      break;
    case "DEBUG":
      console.debug(line);
      break;
  }
}

export interface LambdaLogger {
  info(message: string, extra?: LogExtra): void;
  warn(message: string, extra?: LogExtra): void;
  error(message: string, extra?: LogExtra): void;
  debug(message: string, extra?: LogExtra): void;
}

export function createLogger(serviceName: string): LambdaLogger {
  return {
    info: (message, extra) => writeLog("INFO", serviceName, message, extra),
    warn: (message, extra) => writeLog("WARN", serviceName, message, extra),
    error: (message, extra) => writeLog("ERROR", serviceName, message, extra),
    debug: (message, extra) => writeLog("DEBUG", serviceName, message, extra),
  };
}
