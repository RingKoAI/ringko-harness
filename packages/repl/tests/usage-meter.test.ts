import { describe, expect, it } from "bun:test";
import { contextMeter, formatMeterCount, outputMeter, usageMeter } from "../src/usage-meter.ts";

describe("usage meter", () => {
  it("formats compact token counts with uppercase K and M", () => {
    expect(formatMeterCount(999)).toBe("999");
    expect(formatMeterCount(999.6)).toBe("1K");
    expect(formatMeterCount(1_234)).toBe("1.2K");
    expect(formatMeterCount(123_456)).toBe("123K");
    expect(formatMeterCount(1_000_000)).toBe("1M");
    expect(formatMeterCount(1_234_567)).toBe("1.2M");
  });

  it("renders the requested context format with one decimal percent", () => {
    expect(contextMeter({ used: 123_456, limit: 1_000_000 })).toBe("~123K/1M 12.3%");
    expect(contextMeter({ used: 500, limit: 1_000_000 })).toBe("~500/1M <0.1%");
    expect(contextMeter({ used: 2_000_000, limit: 1_000_000 })).toBe("~2M/1M 100.0%");
    expect(contextMeter({ used: 100, limit: 0 })).toBeUndefined();
  });

  it("renders output speed and combines it after the context meter", () => {
    expect(outputMeter(12.4)).toBe("↑ 12 t/s");
    expect(outputMeter(0)).toBe("↑ 0 t/s");
    expect(usageMeter({ used: 123_456, limit: 1_000_000 }, 12.4)).toBe("~123K/1M 12.3% ↑ 12 t/s");
  });

  it("omits unknown parts instead of inventing values", () => {
    expect(usageMeter(null, null)).toBeUndefined();
    expect(usageMeter({ used: 10, limit: 100 }, null)).toBe("~10/100 10.0%");
    expect(usageMeter(null, 9.9)).toBe("↑ 10 t/s");
  });
});
