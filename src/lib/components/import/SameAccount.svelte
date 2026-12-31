<script lang="ts">
  import { bankName } from "$lib/banks";
  import { Button } from "$lib/components/ui/button";
  import Icon from "$lib/components/ui/Icon.svelte";
  import { locale } from "$lib/i18n/locale.svelte";
  import type { Account } from "$lib/bindings";
  import type { AccountTarget } from "$lib/import/account";
  import type { ParsedAccount } from "$lib/statement/types";

  const t = locale.t;

  type Props = {
    /** The accounts it may be. None of them has a number. */
    accounts: Account[];
    /** The account the file names. */
    statement: ParsedAccount;
    /** The answer being changed; `null` the first time. */
    initial: AccountTarget | null;
    busy?: boolean;
    /** The account it is, or `null` when it is none of them. */
    onconfirm: (account: Account | null) => void;
    oncancel?: () => void;
  };

  let { accounts, statement, initial, busy = false, onconfirm, oncancel }: Props = $props();

  const NONE = -1;
  // Nothing to start with: joining two accounts can't be undone, and neither
  // answer is safe to suggest.
  // svelte-ignore state_referenced_locally — the prop seeds the first pick only.
  let picked = $state<number | null>(initial && ("account" in initial ? initial.account.id : NONE));

  function confirm() {
    if (picked === null || busy) return;
    onconfirm(accounts.find((a) => a.id === picked) ?? null);
  }
</script>

{#snippet option(value: number, label: string, note: string | null)}
  <label
    class="flex items-center gap-2.5 px-2.5 py-2 rounded-[var(--radius-md)] cursor-pointer
           transition-colors duration-[var(--dur)] {picked === value ? 'bg-accent-soft' : 'hover:bg-surface-2'}"
  >
    <input type="radio" name="same-account" {value} bind:group={picked} class="accent-[var(--color-accent)]" />
    {#if value === NONE}
      <Icon name="plus" size={14} />
    {:else}
      <Icon name={statement.type === "credit_card" ? "creditCard" : "landmark"} size={14} />
    {/if}
    <span class="text-callout text-fg min-w-0 break-words">{label}</span>
    {#if note}
      <span class="text-cap text-fg-subtle ml-auto shrink-0">{note}</span>
    {/if}
  </label>
{/snippet}

<div class="card p-4 flex flex-col gap-3">
  <div class="flex flex-col gap-0.5">
    <h3 class="text-title3 font-semibold text-fg">{t("import.same_title")}</h3>
    <p class="text-sub text-fg-muted leading-relaxed break-words">
      {t("import.same_hint", { number: statement.ofxAcctid ?? "" })}
    </p>
  </div>

  <div role="radiogroup" aria-label={t("import.same_title")} class="flex flex-col gap-1">
    {#each accounts as a (a.id)}
      {@render option(
        a.id,
        t("import.same_yes", { account: a.name }),
        (a.bank && bankName(a.bank)) || t("import.bank_unknown"),
      )}
    {/each}
    {@render option(NONE, t("import.same_no", { account: statement.displayName }), null)}
  </div>

  <div class="flex justify-end gap-2">
    {#if oncancel}
      <Button variant="ghost" onclick={oncancel} disabled={busy}>{t("common.cancel")}</Button>
    {/if}
    <Button onclick={confirm} disabled={picked === null || busy}>{t("import.same_confirm")}</Button>
  </div>
</div>
