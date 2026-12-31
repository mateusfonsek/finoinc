<script lang="ts">
  import { formatMoney } from "$lib/format/money";
  import { locale } from "$lib/i18n/locale.svelte";
  import Icon from "$lib/components/ui/Icon.svelte";
  import { repeatedRows, rowKey } from "$lib/statement/key";
  import { selectableRows } from "$lib/ofx/selection";
  import type { ParsedTransaction } from "$lib/statement/types";
  import type { ReversalInfo, ReversalRole } from "$lib/ofx/reversals";

  const tr = locale.t;

  type Props = {
    transactions: ParsedTransaction[];
    /** Keys already present in the DB. Every set, map and callback here takes
     *  a `rowKey`, never a bare id: a statement may repeat one. */
    duplicateKeys: Set<string>;
    reversalMap?: Map<string, ReversalInfo>;
    /** Rows that probably repeat one stored under another id or on a close day. */
    probable?: Set<string>;
    selected: Set<string>;
    ontoggle: (key: string) => void;
    ontoggleAll: (checked: boolean) => void;
  };

  let {
    transactions,
    duplicateKeys,
    reversalMap = new Map(),
    probable = new Set(),
    selected,
    ontoggle,
    ontoggleAll,
  }: Props = $props();

  let repeated = $derived(repeatedRows(transactions));
  let selectable = $derived(selectableRows(transactions, duplicateKeys));
  let allChecked = $derived(selectable.size > 0 && [...selectable].every((key) => selected.has(key)));

  function reversalLabel(role: ReversalRole): string {
    return tr("import.role_" + role);
  }

  function reversalTooltip(role: ReversalRole): string {
    return tr("import.reversal_" + role);
  }

  function fmtDate(iso: string): string {
    const mo = Number(iso.slice(5, 7)) - 1;
    return `${iso.slice(8, 10)} ${(locale.monthsShort[mo] ?? "").toLowerCase()}`;
  }
</script>

<div class="card overflow-hidden">
  <table class="w-full">
    <thead>
      <tr class="border-b border-border-subtle">
        <th class="text-left pl-4 pr-2 py-2 w-9">
          <input
            type="checkbox"
            checked={allChecked}
            onchange={(e) => ontoggleAll((e.currentTarget as HTMLInputElement).checked)}
            aria-label={tr("import.toggle_all")}
            disabled={selectable.size === 0}
            class="accent-[var(--color-accent)]"
          />
        </th>
        <th class="col-head text-left px-3 py-2 w-[76px]">{tr("tx_table.date")}</th>
        <th class="col-head text-left px-3 py-2">{tr("tx_table.description")}</th>
        <th class="col-head text-right px-4 py-2 w-[124px]">{tr("tx_table.amount")}</th>
      </tr>
    </thead>
    <tbody>
      <!-- No key: rows identical in everything are still two rows to show. -->
      {#each transactions as t, i}
        {const key = $derived(rowKey(t))}
        <!-- A repeated row shares an earlier row's key, but not its state. -->
        {const isRepeat = $derived(repeated.has(i))}
        {const own = $derived(isRepeat ? null : key)}
        {const isDup = $derived(own !== null && duplicateKeys.has(own))}
        {const isSel = $derived(own !== null && selected.has(own))}
        {const rev = $derived(own !== null ? reversalMap.get(own) : undefined)}
        {const isProbable = $derived(own !== null && probable.has(own))}
        <!-- A reversal gets a yellow bar on the leading edge; a duplicate fades.
             Two distinct states, tellable apart without relying on colour
             alone. -->
        <tr
          class="row border-t border-border-subtle first:border-t-0 {isDup || isRepeat ? 'opacity-50' : ''}"
          style={rev
            ? "box-shadow: inset 3px 0 0 var(--color-cat-amarelo); background: color-mix(in oklch, var(--color-cat-amarelo) 6%, transparent);"
            : ""}
          title={rev ? reversalTooltip(rev.role) : undefined}
        >
          <td class="pl-4 pr-2 py-2">
            <input
              type="checkbox"
              checked={isSel}
              disabled={own === null || isDup}
              onchange={() => own !== null && ontoggle(own)}
              aria-label={t.description}
              class="accent-[var(--color-accent)]"
            />
          </td>
          <td class="px-3 py-2 text-sub text-fg-subtle tabular whitespace-nowrap">
            {fmtDate(t.date)}
          </td>
          <td class="px-3 py-2 text-callout text-fg">
            <span class="inline-flex items-center gap-2 flex-wrap">
              <span>{t.description}</span>
              {#if rev}
                <span
                  class="text-cap2 font-semibold px-1.5 py-px rounded-full whitespace-nowrap"
                  style="color: var(--color-cat-amarelo); background: color-mix(in oklch, var(--color-cat-amarelo) 16%, transparent);"
                >
                  {reversalLabel(rev.role)}
                </span>
              {/if}
              {#if isProbable}
                <span
                  class="text-cap2 font-semibold text-fg-muted px-1.5 py-px rounded-full bg-surface-2 border border-border whitespace-nowrap"
                  title={tr("import.probable_duplicate_title")}
                >
                  {tr("import.probable_duplicate")}
                </span>
              {/if}
              {#if isDup}
                <span class="text-cap2 font-semibold text-fg-subtle px-1.5 py-px rounded-full bg-surface-2">
                  {tr("import.duplicate")}
                </span>
              {/if}
              {#if isRepeat}
                <span
                  class="text-cap2 font-semibold text-fg-muted px-1.5 py-px rounded-full bg-surface-2 border border-border whitespace-nowrap"
                  title={tr("import.repeated_row_title")}
                >
                  {tr("import.repeated_row")}
                </span>
              {/if}
            </span>
          </td>
          <td
            class="px-4 py-2 text-right text-callout tabular font-medium whitespace-nowrap
                   {Number(t.amount) >= 0 ? 'text-pos' : 'text-fg'}"
          >
            {formatMoney(t.amount)}
          </td>
        </tr>
      {/each}
    </tbody>
  </table>

  {#if repeated.size > 0}
    <div
      class="px-4 py-2.5 border-t border-border-subtle flex items-start gap-2 text-foot text-fg-muted leading-relaxed"
    >
      <span class="mt-px shrink-0 text-fg-subtle">
        <Icon name="info" size={13} stroke={2} />
      </span>
      <span>
        {repeated.size === 1
          ? tr("import.repeated_legend_one", { n: repeated.size })
          : tr("import.repeated_legend_many", { n: repeated.size })}
      </span>
    </div>
  {/if}

  {#if probable.size > 0}
    <div
      class="px-4 py-2.5 border-t border-border-subtle flex items-start gap-2 text-foot text-fg-muted leading-relaxed"
    >
      <span class="mt-px shrink-0 text-fg-subtle">
        <Icon name="info" size={13} stroke={2} />
      </span>
      <span>
        {probable.size === 1
          ? tr("import.probable_legend_one", { n: probable.size })
          : tr("import.probable_legend_many", { n: probable.size })}
      </span>
    </div>
  {/if}

  {#if reversalMap.size > 0}
    <div
      class="px-4 py-2.5 border-t border-border-subtle flex items-start gap-2 text-foot text-fg-muted leading-relaxed"
    >
      <span class="mt-px shrink-0" style="color: var(--color-cat-amarelo)">
        <Icon name="info" size={13} stroke={2} />
      </span>
      <span>
        {reversalMap.size / 2 === 1
          ? tr("import.reversal_legend_one", { n: reversalMap.size / 2 })
          : tr("import.reversal_legend_many", { n: reversalMap.size / 2 })}
      </span>
    </div>
  {/if}
</div>
