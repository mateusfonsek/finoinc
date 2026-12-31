import { describe, it, expect, vi, beforeAll } from "vitest";

const commands = vi.hoisted(() => ({
  getActiveLocale: vi.fn(),
  setActiveLocale: vi.fn().mockResolvedValue({ status: "ok", data: null }),
  getAppSetting: vi.fn(),
}));
vi.mock("$lib/bindings", () => ({ commands }));

import { formatMoney } from "$lib/format/money";
import { locale } from "./locale.svelte";

describe.each(locale.list().map((l) => l.code))("with the interface in %s", (code) => {
  beforeAll(() => locale.set(code));

  it("shows money in reais", () => {
    expect(locale.code).toBe(code);
    expect(formatMoney("1234.56").replace(/\s/g, " ")).toBe("R$ 1.234,56");
  });

  it("never writes the month before the day", () => {
    const date = new Date(2026, 2, 25);
    const formats: Intl.DateTimeFormatOptions[] = [
      { dateStyle: "short" },
      { day: "2-digit", month: "2-digit" },
      { day: "numeric", month: "short", year: "numeric" },
      { weekday: "long", day: "numeric", month: "long" },
    ];
    for (const format of formats) {
      const order = new Intl.DateTimeFormat(locale.dateLocale, format)
        .formatToParts(date)
        .map((p) => p.type)
        .filter((type) => type === "day" || type === "month");
      expect(order, JSON.stringify(format)).toEqual(["day", "month"]);
    }
  });
});

it("offers English as a language, not as a country", () => {
  const offered = locale.list().map(({ code, name, flag }) => ({ code, name, flag }));
  expect(offered).toContainEqual({ code: "en-US", name: "English", flag: "" });
  expect(offered).toContainEqual({ code: "pt-BR", name: "Português (Brasil)", flag: "🇧🇷" });
});
