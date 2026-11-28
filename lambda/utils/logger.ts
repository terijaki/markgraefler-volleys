type LogExtra = Record<string, unknown>;

function writeLog(
  level: "INFO" | "WARN" | "ERROR" | "DEBUG",
  serviceName: string,
  message: string,
  extra?: LogExtra,
): void {
  const payload: Record<string, unknown> = { level, service: serviceName, message };
  if (extra && Object.keys(extra).length > 0) {
    payload.extra = extra;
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
