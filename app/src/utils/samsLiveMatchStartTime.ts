import dayjs from "dayjs";
import customParseFormat from "dayjs/plugin/customParseFormat";
import timezone from "dayjs/plugin/timezone";
import utc from "dayjs/plugin/utc";

dayjs.extend(customParseFormat);
dayjs.extend(utc);
dayjs.extend(timezone);

const BERLIN_TZ = "Europe/Berlin";

function isValidKickoffTime(matchTime: string): boolean {
  const parts = /^(\d{1,2}):(\d{2})$/.exec(matchTime);
  if (!parts) return false;
  const hours = Number(parts[1]);
  const minutes = Number(parts[2]);
  return hours >= 0 && hours <= 23 && minutes >= 0 && minutes <= 59;
}

function normalizeSamsTickerMatchDate(matchDate: string | number): string | undefined {
  const parsed = dayjs(matchDate);
  if (!parsed.isValid()) return undefined;

  const dateOnly = parsed.format("YYYY-MM-DD");
  const inBerlin = dayjs.tz(dateOnly, "YYYY-MM-DD", BERLIN_TZ);
  if (!inBerlin.isValid()) return undefined;

  return dateOnly;
}

/** Match calendar day + optional kickoff time in Europe/Berlin; undefined when not parseable. */
export function resolveSamsLiveMatchStartTimeMs(args: {
  matchDate: string | number;
  matchTime?: string;
}): number | undefined {
  const dateOnly = normalizeSamsTickerMatchDate(args.matchDate);
  if (!dateOnly) return undefined;

  const matchTime = args.matchTime?.trim();
  if (!matchTime || !isValidKickoffTime(matchTime)) return undefined;

  const start = dayjs.tz(`${dateOnly} ${matchTime}`, "YYYY-MM-DD HH:mm", BERLIN_TZ);
  if (!start.isValid()) return undefined;

  const ms = start.valueOf();
  return Number.isFinite(ms) ? ms : undefined;
}
