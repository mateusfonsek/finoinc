import manifest from "../../countries/BR/manifest.json";
import rules from "../../countries/BR/rules.json";
import type { ReversalPhase } from "$lib/ofx/reversals";

export type NormRule = { key_prefix?: string; badge: string; tone: string };

/**
 * Where the user banks. It decides the currency, the calendar and how
 * statements are read, whatever the interface language is. Brazil is the only
 * country, so there is nothing to pick (docs/adr/0001).
 */
export const country = {
  currency: manifest.currency,
  /** Weekday the calendar grid starts on (`Date.getDay()` value). */
  firstDayOfWeek: manifest.firstDayOfWeek,
  /** Reversal-detection phases; empty disables it. */
  reversals: rules.reversals.phases as ReversalPhase[],
  /** Normalization rules (badge/tone per key_prefix). */
  normRules: rules.normalization.rules as NormRule[],
  /** Prefix of a tax-id grouping key — structural, not a rule. */
  cnpjKeyPrefix: rules.normalization.cnpj_key_prefix,
};
