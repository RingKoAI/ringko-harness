const MIN_PERCENT = 0.1;
const THOUSAND = 1_000;
const TEN_THOUSAND = 10_000;
const MILLION = 1_000_000;
const TEN_MILLION = 10_000_000;

export interface ContextMeterValue {
  used: number;
  limit: number;
}

const finiteNonNegative = (value: unknown): value is number =>
  typeof value === "number" && Number.isFinite(value) && value >= 0;

/** Compact token counts for the footer: 999, 12.3K, 123K, 1.2M. */
export function formatMeterCount(value: number): string {
  if (!finiteNonNegative(value)) return "0";
  if (Math.round(value) < THOUSAND) return String(Math.round(value));
  if (value < TEN_THOUSAND) return `${trimZero(value / THOUSAND)}K`;
  if (value < MILLION) {
    const thousands = Math.round(value / THOUSAND);
    return thousands >= THOUSAND ? "1M" : `${thousands}K`;
  }
  if (value < TEN_MILLION) return `${trimZero(value / MILLION)}M`;
  return `${Math.round(value / MILLION)}M`;
}

function trimZero(value: number): string {
  return value.toFixed(1).replace(/\.0$/, "");
}

/** Context usage in the form `~123K/1M 12.3%`. */
export function contextMeter(context: ContextMeterValue | null | undefined): string | undefined {
  if (!context || !finiteNonNegative(context.used) || !finiteNonNegative(context.limit) || context.limit <= 0) return undefined;
  const percent = Math.min(100, context.used / context.limit * 100);
  const shown = percent > 0 && percent < MIN_PERCENT ? `<${MIN_PERCENT}` : percent.toFixed(1);
  return `~${formatMeterCount(context.used)}/${formatMeterCount(context.limit)} ${shown}%`;
}

/** Recent output speed in the form `↑ 12 t/s`. */
export function outputMeter(tokensPerSecond: number | null | undefined): string | undefined {
  if (!finiteNonNegative(tokensPerSecond)) return undefined;
  return `↑ ${formatMeterCount(tokensPerSecond)} t/s`;
}

/** The combined footer meter; unavailable parts are omitted rather than guessed. */
export function usageMeter(context: ContextMeterValue | null | undefined, tokensPerSecond: number | null | undefined): string | undefined {
  return [contextMeter(context), outputMeter(tokensPerSecond)].filter(Boolean).join(" ") || undefined;
}
