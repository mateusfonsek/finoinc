<script lang="ts">
  import { locale } from "$lib/i18n/locale.svelte";
  import { country } from "$lib/country";

  const t = locale.t;
  import { onMount } from "svelte";
  import { push } from "svelte-spa-router";
  import { confirm } from "@tauri-apps/plugin-dialog";
  import { Button } from "$lib/components/ui/button";
  import Page from "$lib/components/ui/Page.svelte";
  import Card from "$lib/components/ui/Card.svelte";
  import Icon from "$lib/components/ui/Icon.svelte";
  import EmptyState from "$lib/components/ui/EmptyState.svelte";
  import ErrorNote from "$lib/components/ui/ErrorNote.svelte";
  import Spinner from "$lib/components/ui/Spinner.svelte";
  import { rise } from "$lib/motion";
  import DropZone from "$lib/components/import/DropZone.svelte";
  import ImportPreview from "$lib/components/import/ImportPreview.svelte";
  import { formatMoney } from "$lib/format/money";
  import { bankName } from "$lib/banks";
  import { createOrGetAccount, fillAccountBank, fillAccountNumber, listAccounts } from "$lib/api/accounts";
  import { checkExistingTxKeys, insertTransactions, probableDuplicateKeys } from "$lib/api/transactions";
  import { listCategories } from "$lib/api/categories";
  import { changeRuleCategory, createRule, deleteRuleWithCleanup, updateRule } from "$lib/api/rules";
  import type { ParsedStatement } from "$lib/statement/types";
  import { takeStashed, STASHED_EVENT } from "$lib/ofx/open";
  import { activity } from "$lib/stores/activity.svelte";
  import { watch, type Discovery } from "$lib/stores/watch.svelte";
  import { loadStatement, loadStatementFromPath, type LoadResult } from "$lib/statement/load";
  import { getFormatAccount, listCsvFormats, saveCsvFormat, setFormatAccount } from "$lib/api/csvFormats";
  import { draftToFormat, type MappingDraft } from "$lib/csv/mapping";
  import type { CsvTable } from "$lib/csv/read";
  import type { CsvFormat } from "$lib/csv/formats";
  import CsvMapping from "$lib/components/import/CsvMapping.svelte";
  import {
    type AccountChoice,
    type AccountTarget,
    chosenTarget,
    ensureAccount,
    knownBank,
    NEW_ACCOUNT,
    recordsNumber,
    rememberAccount,
    resolveAccount,
    separateAccount,
    suggestedName,
    targetName,
  } from "$lib/import/account";
  import AccountPicker from "$lib/components/import/AccountPicker.svelte";
  import SameAccount from "$lib/components/import/SameAccount.svelte";
  import { describeSkipped, nothingReadable } from "$lib/statement/skipped";
  import type { ReversalInfo } from "$lib/ofx/reversals";
  import { planImport } from "$lib/ofx/selection";
  import type {
    Account,
    Category,
    InsertResult,
    NewTransaction,
    Rule,
  } from "$lib/bindings";

  type PendingImport = {
    file: File;
    parsed: ParsedStatement;
    /** The CSV format it was read with; absent for OFX. */
    formatId?: string;
  };

  let pending = $state<PendingImport | null>(null);
  /** The same file's other accounts, still to be reviewed. */
  let moreAccounts = $state<ParsedStatement[]>([]);
  /** An account of this file already went in, so skipping the last one still
   *  finishes the file. */
  let fileImported = $state(false);
  /** Where the statement goes. An account that doesn't exist yet is created
   *  only when the user imports, so cancelling leaves nothing behind. */
  let target = $state<AccountTarget | null>(null);
  /** Set of composite `fitid|date|amount` keys — not bare FITIDs. */
  let duplicateKeys = $state<Set<string>>(new Set());
  let selected = $state<Set<string>>(new Set());
  let reversalMap = $state<Map<string, ReversalInfo>>(new Map());
  /** FITIDs of rows that probably repeat one stored under another id. */
  let probable = $state<Set<string>>(new Set());
  /** Set while a CSV waits for the user to say which account it is for. */
  let askAccount = $state<{ initial: number | null } | null>(null);
  /** The accounts an OFX may be from. Empty when there was nothing to ask. */
  let maybeSame = $state<Account[]>([]);
  /** Set while an OFX waits for the user to say whether it is from one of them. */
  let askSame = $state(false);
  let accounts = $state<Account[]>([]);
  /** A CSV whose layout no format knows, waiting on the mapping screen. */
  let mapping = $state<{ file: File; table: CsvTable; seed?: CsvFormat } | null>(null);
  /** The account is not settled: nothing can be imported yet. */
  let asking = $derived(askSame || askAccount !== null);
  /** Only an account that was in doubt: any other OFX names its own. */
  let canChangeAccount = $derived(!asking && (!!pending?.formatId || maybeSame.length > 0));
  /** What importing no row at all is still worth doing for: keeping the answer
   *  about an OFX. Until it is saved, every file of that account asks again. */
  let keepAnswer = $derived.by(() => {
    if (!pending || !target || maybeSame.length === 0) return null;
    return recordsNumber(target, pending.parsed) ? t("import.same_save_number") : t("import.same_create_only");
  });
  let busy = $state(false);
  let busyMsg = $state("");
  let error = $state<string | null>(null);

  // Post-import state
  let importResult = $state<InsertResult | null>(null);
  /** The report belongs to the store, not to this screen: the enrichment keeps
   *  running after the user navigates elsewhere, and a local `$state` would be
   *  dropped on unmount — coming back here would show an empty screen in the
   *  middle of work in progress. */
  let autoReport = $derived(activity.enrich.report);
  let categories = $state<Category[]>([]);
  /** category chosen per unresolved CNPJ (keyed by cnpj) */
  let chosen = $state<Record<string, number | null>>({});
  let busyKey = $state<string | null>(null);
  /** Content hash when the import came from a watched folder — used to mark the
   *  file imported at the end so it leaves the badge for good. */
  let watchHash = $state<string | undefined>(undefined);

  // The toast never interrupts someone already reviewing a statement.
  $effect(() => {
    watch.suppressToast = pending !== null || mapping !== null;
    return () => (watch.suppressToast = false);
  });

  onMount(() => {
    void listCategories().then((c) => (categories = c));
    serveStashed();
    window.addEventListener(STASHED_EVENT, serveStashed);
    return () => window.removeEventListener(STASHED_EVENT, serveStashed);
  });

  /** Takes the next statement opened from Finder, unless one is still under
   *  review — that one is finished or cancelled first, then `reset` calls in.
   *  A finished import's result screen gives way right away. */
  function serveStashed() {
    if (busy || mapping || (pending && !importResult) || moreAccounts.length > 0) return;
    if (importResult) return reset();
    const stash = takeStashed();
    if (!stash) return;
    if ("error" in stash) {
      error = stash.error;
      return;
    }
    watchHash = stash.watchHash;
    void accept(stash);
  }

  // "Review" in the toast only asks; this screen opens. That covers both a
  // fresh mount (arriving from another route) and already being here — in the
  // second case `push("/import")` would remount nothing and `onMount` above
  // would never run again.
  $effect(() => {
    if (!watch.openRequest) return;
    const req = watch.takeOpenRequest();
    if (req) void openDiscovery(req);
  });

  async function prepareImport(parsed: ParsedStatement) {
    busy = true;
    busyMsg = t("import.preparing");
    try {
      const r = await resolveAccount(parsed, pending?.formatId, {
        getFormatAccount,
        listAccounts,
      });
      if ("ask" in r || "askSame" in r) {
        if ("ask" in r) {
          accounts = await listAccounts();
          askAccount = r.ask;
        } else {
          maybeSame = r.askSame;
          askSame = true;
        }
        // The rows show while the user picks; duplicates are only known once
        // there is an account to compare against.
        const plan = planImport(parsed.transactions, new Set(), country.reversals);
        reversalMap = plan.reversals;
        selected = plan.selected;
        return;
      }
      await useTarget(r, parsed);
    } catch (e) {
      error = e instanceof Error ? e.message : String(e);
    } finally {
      busy = false;
      busyMsg = "";
    }
  }

  async function useTarget(chosen: AccountTarget, parsed: ParsedStatement) {
    // An account still to be created holds nothing to repeat.
    const id = "account" in chosen ? chosen.account.id : null;
    const candidates = parsed.transactions
      .filter((t): t is typeof t & { fitid: string } => !!t.fitid)
      .map((t) => ({ ofx_fitid: t.fitid, date: t.date, amount: t.amount }));
    const existing = id === null ? new Set<string>() : await checkExistingTxKeys(id, candidates);
    const probableKeys = id === null ? new Set<string>() : await probableDuplicateKeys(id, candidates, !!pending?.formatId);
    // Only now, all at once: were a check to fail, an account whose duplicates
    // are unknown could be imported into.
    target = chosen;
    askAccount = null;
    askSame = false;
    duplicateKeys = existing;
    const plan = planImport(parsed.transactions, existing, country.reversals, probableKeys);
    reversalMap = plan.reversals;
    selected = plan.selected;
    probable = plan.probable;
  }

  async function chooseAccount(choice: AccountChoice) {
    if (!pending) return;
    const chosen = chosenTarget(choice, accounts, pending.parsed);
    if (chosen) await switchTo(chosen, pending.parsed);
  }

  /** The user's answer about an OFX: one of `maybeSame`, or none of them. */
  async function answerSame(account: Account | null) {
    if (!pending) return;
    await switchTo(account ? { account } : separateAccount(pending.parsed), pending.parsed);
  }

  async function switchTo(chosen: AccountTarget, parsed: ParsedStatement) {
    busy = true;
    busyMsg = t("import.preparing");
    error = null;
    try {
      await useTarget(chosen, parsed);
    } catch (e) {
      error = e instanceof Error ? e.message : String(e);
    } finally {
      busy = false;
      busyMsg = "";
    }
  }

  async function changeAccount() {
    if (!pending || !target || busy) return;
    if (maybeSame.length > 0) {
      askSame = true;
      return;
    }
    const initial = "account" in target ? target.account.id : NEW_ACCOUNT;
    busy = true;
    try {
      accounts = await listAccounts();
      askAccount = { initial };
    } catch (e) {
      error = e instanceof Error ? e.message : String(e);
    } finally {
      busy = false;
    }
  }

  /** A loaded statement enters the preview. */
  async function accept(result: LoadResult): Promise<void> {
    // An earlier file's error would read as this one's.
    error = null;
    if (result.kind === "needs_mapping") {
      mapping = { file: result.file, table: result.table, seed: result.seed };
      return;
    }
    pending = { file: result.file, parsed: result.parsed, formatId: result.formatId };
    moreAccounts = result.more ?? [];
    fileImported = false;
    await prepareImport(result.parsed);
  }

  /** On to the file's next account, after importing this one or skipping it.
   *  With none left, the file is done. */
  async function nextAccount() {
    if (!pending) return;
    const [next, ...rest] = moreAccounts;
    error = null;
    if (!next) {
      try {
        if (watchHash && fileImported) await watch.resolve(watchHash, "imported");
        reset();
      } catch (e) {
        error = e instanceof Error ? e.message : String(e);
      }
      return;
    }
    const file = pending.file;
    clearReview();
    pending = { file, parsed: next };
    moreAccounts = rest;
    await prepareImport(next);
  }

  /** The mapping becomes a saved format, and the file is read again with it —
   *  the same path any later CSV in this layout takes. */
  async function saveMapping(draft: MappingDraft) {
    if (!mapping) return;
    const { file, table, seed } = mapping;
    busy = true;
    error = null;
    try {
      const saved = await saveCsvFormat(draftToFormat(draft, table));
      // Replacing a format that stopped working keeps the account it imported into.
      if (seed && seed.id !== saved.id) {
        const remembered = await getFormatAccount(seed.id);
        if (remembered !== null) await setFormatAccount(saved.id, remembered);
      }
      const result = await loadStatement(file, await listCsvFormats());
      mapping = null;
      busy = false;
      await accept(result);
    } catch (e) {
      error = e instanceof Error ? e.message : String(e);
    } finally {
      busy = false;
    }
  }

  function onloaded(result: LoadResult) {
    void accept(result);
  }
  function onerror(msg: string) {
    error = msg;
  }

  function toggle(fitid: string) {
    if (selected.has(fitid)) selected.delete(fitid);
    else selected.add(fitid);
    selected = new Set(selected);
  }

  function toggleAll(checked: boolean) {
    if (!pending) return;
    selected = checked
      ? new Set(pending.parsed.transactions.map((t) => t.fitid).filter((f): f is string => !!f))
      : new Set();
  }

  async function confirmImport() {
    if (!pending || !target || busy) return;
    const { parsed, formatId } = pending;
    let account: Account | null = null;
    busy = true;
    error = null;
    try {
      const toInsert: NewTransaction[] = parsed.transactions
        .filter((t) => t.fitid && selected.has(t.fitid))
        .map((t) => ({
          date: t.date,
          amount: t.amount,
          description: t.description,
          ofx_fitid: t.fitid,
        }));
      busyMsg = t("import.importing");
      account = await ensureAccount(target, parsed, { createOrGetAccount, fillAccountNumber });
      // It exists from here on: if the insert fails, trying again reuses it.
      target = { account };
      // And it is settled: the answer can't be changed after a failed insert.
      maybeSame = [];
      importResult = await insertTransactions(account.id, toInsert, !!formatId);
      fileImported = true;
      if (formatId) {
        // The rows are in: failing to remember only means asking again.
        await rememberAccount(account, parsed, formatId, { fillAccountBank, setFormatAccount }).catch((e) => {
          console.error("could not remember the account", e);
        });
      }
      // The file leaves the queue only with its last account.
      if (watchHash && moreAccounts.length === 0) await watch.resolve(watchHash, "imported");
    } catch (e) {
      error = e instanceof Error ? e.message : String(e);
    } finally {
      busy = false;
      busyMsg = "";
    }

    // After the `finally`, and without `await`: the result screen can appear
    // already. The backend decides on its own whether there is anything to do —
    // with enrichment off the job finishes at once with an empty report, which
    // removes the backend round-trip this block used to make just to ask
    // whether the call was worth it.
    if (!error && account) {
      activity.clear();
      void activity.start(account.id);
    }
  }

  function replaceRule(updated: Rule) {
    if (!autoReport) return;
    activity.patchReport({
      ...autoReport,
      created_rules: autoReport.created_rules.map((r) =>
        r.id === updated.id ? updated : r,
      ),
    });
  }

  async function onChangeRuleCategory(rule: Rule, newCategoryId: number) {
    if (newCategoryId === rule.category_id) return;
    busyKey = `rule:${rule.id}`;
    try {
      const updated = await changeRuleCategory(rule.id, newCategoryId);
      replaceRule(updated);
    } catch (e) {
      error = e instanceof Error ? e.message : String(e);
    } finally {
      busyKey = null;
    }
  }

  async function onChangeRuleName(rule: Rule, newName: string) {
    const trimmed = newName.trim();
    const next = trimmed.length === 0 ? null : trimmed;
    if (next === (rule.display_name ?? null)) return;
    busyKey = `rule:${rule.id}`;
    try {
      const updated = await updateRule(rule.id, {
        patterns: rule.patterns,
        category_id: rule.category_id,
        priority: rule.priority,
        due_day: rule.due_day,
        display_name: next,
        pay_lead_months: rule.pay_lead_months,
      });
      replaceRule(updated);
    } catch (e) {
      error = e instanceof Error ? e.message : String(e);
    } finally {
      busyKey = null;
    }
  }

  async function onDeleteRule(rule: Rule) {
    if (!autoReport) return;
    const label = rule.display_name ?? rule.patterns[0] ?? "";
    const ok = await confirm(t("import.delete_rule_confirm", { pattern: label }), {
      title: t("import.delete"),
      kind: "warning",
      okLabel: t("common.delete"),
      cancelLabel: t("common.cancel"),
    });
    if (!ok) return;
    busyKey = `rule:${rule.id}`;
    try {
      await deleteRuleWithCleanup(rule.id);
      activity.patchReport({
        ...autoReport,
        created_rules: autoReport.created_rules.filter((r) => r.id !== rule.id),
      });
    } catch (e) {
      error = e instanceof Error ? e.message : String(e);
    } finally {
      busyKey = null;
    }
  }

  /** A rule created during import starts with one snippet (the tax id), but may
   *  have gained others since — the counter avoids showing half the truth. */
  function patternsLabel(r: Rule): string {
    const first = r.patterns[0] ?? "";
    return r.patterns.length > 1 ? `${first}  +${r.patterns.length - 1}` : first;
  }

  async function onCreateRuleForTaxId(taxId: string) {
    if (!autoReport) return;
    const categoryId = chosen[taxId];
    if (categoryId == null) {
      error = t("import.choose_category_first");
      return;
    }
    const u = autoReport.unresolved.find((x) => x.tax_id === taxId);
    busyKey = `taxId:${taxId}`;
    error = null;
    try {
      const rule = await createRule({
        patterns: [taxId],
        category_id: categoryId,
        priority: 10,
        due_day: null,
        display_name: u?.legal_name ?? u?.trade_name ?? null,
      });
      activity.patchReport({
        ...autoReport,
        created_rules: [...autoReport.created_rules, rule],
        unresolved: autoReport.unresolved.filter((x) => x.tax_id !== taxId),
      });
      delete chosen[taxId];
    } catch (e) {
      error = e instanceof Error ? e.message : String(e);
    } finally {
      busyKey = null;
    }
  }

  /** Everything about the statement under review, but not about its file. */
  function clearReview() {
    pending = null;
    target = null;
    askAccount = null;
    maybeSame = [];
    askSame = false;
    mapping = null;
    probable = new Set();
    selected = new Set();
    duplicateKeys = new Set();
    reversalMap = new Map();
    importResult = null;
    // A new import does not inherit the previous report.
    activity.clear();
    chosen = {};
  }

  function reset() {
    clearReview();
    moreAccounts = [];
    fileImported = false;
    // Without this, "import another" with a loose file (DropZone) would inherit
    // the previous statement's hash coming from the watched folder.
    watchHash = undefined;
    serveStashed();
  }

  /** Loads the next discovered statement straight into the preview, reusing the
   *  screen we are already on. */
  async function openNextFromQueue() {
    const next = watch.discoveries[0];
    if (next) await openDiscovery(next);
  }

  /** Loads a specific discovery into the preview without leaving the screen. */
  async function openDiscovery(next: Discovery) {
    error = null;
    busy = true;
    try {
      // `pending` and the rest of the import state are only touched after the
      // new file has been read and parsed successfully, same as `onparsed`.
      // Clearing `pending` first (as `reset()` used to do here) left the screen
      // with no statement during the whole read, and if the load failed (file
      // moved, deleted, or an iCloud placeholder evicted after the scan) the
      // error landed with `pending` already null — the screen fell back to an
      // empty dropzone with no explanation.
      const loaded = await loadStatementFromPath(next.path, await listCsvFormats());
      reset();
      watchHash = next.hash;
      await accept(loaded);
    } catch (e) {
      error = e instanceof Error ? e.message : String(e);
      // Takes the file out of the queue so it cannot block `discoveries[0]`;
      // otherwise every "next statement" click would hit it again and the ones
      // behind would never surface. *How* it leaves depends on the failure:
      // only non-OFX content becomes `invalid` (permanent); failing to read now
      // is transient and merely drops out of this round, returning on the next
      // scan.
      await watch.noteLoadFailure(next.hash, e);
    } finally {
      busy = false;
    }
  }
</script>

<Page title={t("nav.import")}>
  {#snippet toolbar()}
    {#if pending}
      <span class="chip text-fg-muted max-w-[280px]">
        <Icon name="fileText" size={12} />
        <span class="truncate">{pending.file.name}</span>
      </span>
    {/if}
  {/snippet}

  {#if mapping}
    <div class="flex flex-col gap-3 pt-2">
      {#if error}
        <ErrorNote message={error} />
      {/if}
      <CsvMapping
        table={mapping.table}
        fileName={mapping.file.name}
        seed={mapping.seed}
        {busy}
        onsave={saveMapping}
        oncancel={() => {
          // A full reset: a later drop must not inherit this file's watched-folder
          // hash, and anything queued meanwhile is served now.
          error = null;
          reset();
        }}
      />
    </div>
  {:else if !pending}
    <!-- A target has the size of a target: stretched across the full page it
         stops looking like an object and becomes an empty band. -->
    <div class="w-full max-w-xl mx-auto flex flex-col gap-4 pt-4">
      {#if error}
        <ErrorNote message={error} />
      {/if}
      <DropZone {onloaded} {onerror} />
    </div>
  {:else if importResult}
    <!-- ============ After the import ============ -->
    <!-- Explicit conclusion: what went in, what was skipped, what the app
         categorized on its own. Confirming the result is part of the job. -->
    <div
      class="card p-4 flex items-start gap-3"
      style="border-color: color-mix(in oklch, var(--color-pos) 30%, var(--color-border-subtle))"
      in:rise
    >
      <span
        class="w-8 h-8 shrink-0 grid place-items-center rounded-full"
        style="color: var(--color-pos); background: color-mix(in oklch, var(--color-pos) 15%, transparent);"
      >
        <Icon name="check" size={16} stroke={2.6} />
      </span>
      <div class="flex flex-col gap-1 min-w-0">
        <div class="text-title3 font-semibold text-fg">
          {importResult.inserted}
          {importResult.inserted === 1 ? t("import.imported_one") : t("import.imported_many")}
        </div>
        <div class="text-sub text-fg-muted">
          <!-- The report arrives after the import: until it exists, this line
               shows only what is already true. And with enrichment off it
               arrives zeroed — announcing "0 categorized" would be noise about
               a step that never ran. -->
          {#if autoReport && autoReport.txs_classified > 0}
            <span class="text-fg font-medium">{autoReport.txs_classified}</span>
            {autoReport.txs_classified === 1
              ? t("import.classified_one")
              : t("import.classified_many")}
          {/if}
          {#if importResult.skipped_duplicates > 0}
            <span class="text-fg-subtle">
              · {t("import.skipped_dups", { n: importResult.skipped_duplicates })}
            </span>
          {/if}
        </div>
      </div>
    </div>

    {#if autoReport && autoReport.created_rules.length > 0}
      <Card
        title={t("import.rules_created_title", { n: autoReport.created_rules.length })}
        note={t("import.rules_created_hint")}
      >
        <div class="flex flex-col">
          {#each autoReport.created_rules as r (r.id)}
            <div
              class="grid grid-cols-[1fr_178px_auto] gap-2.5 items-center py-2
                     border-b border-border-subtle last:border-b-0"
            >
              <div class="flex flex-col gap-0.5 min-w-0">
                <!-- A field that only looks like one when touched: the list
                      stays calm, but everything remains editable in place. -->
                <input
                  type="text"
                  value={r.display_name ?? ""}
                  placeholder={r.patterns[0] ?? ""}
                  onblur={(e) => {
                    void onChangeRuleName(r, (e.currentTarget as HTMLInputElement).value);
                  }}
                  onkeydown={(e) => {
                    if (e.key === "Enter") (e.currentTarget as HTMLInputElement).blur();
                  }}
                  class="field !bg-transparent !border-transparent hover:!border-border
                         focus:!bg-surface-2 focus:!border-accent font-medium w-full"
                  title={t("import.rule_name_title")}
                />
                <div class="text-cap text-fg-subtle font-mono px-2 truncate">{patternsLabel(r)}</div>
              </div>
              <select
                value={String(r.category_id)}
                onchange={(e) => {
                  const v = Number((e.currentTarget as HTMLSelectElement).value);
                  void onChangeRuleCategory(r, v);
                }}
                disabled={busyKey === `rule:${r.id}`}
                class="field"
                title={t("import.rule_category_title")}
              >
                {#each categories as c}
                  <option value={String(c.id)}>{c.name}</option>
                {/each}
              </select>
              <Button
                variant="ghost"
                size="icon"
                onclick={() => onDeleteRule(r)}
                disabled={busyKey === `rule:${r.id}`}
                title={t("import.delete")}
                aria-label={`${t("import.delete")} ${r.display_name ?? r.patterns[0] ?? ""}`}
                class="hover:text-neg"
              >
                {#if busyKey === `rule:${r.id}`}
                  <Spinner size={12} />
                {:else}
                  <Icon name="trash2" size={13} />
                {/if}
              </Button>
            </div>
          {/each}
        </div>
      </Card>
    {/if}

    {#if autoReport && autoReport.unresolved.length > 0}
      <Card
        title={t("import.unresolved_title", { n: autoReport.unresolved.length })}
        note={t("import.unresolved_hint")}
      >
        <div class="flex flex-col">
          {#each autoReport.unresolved as u}
            <div
              class="grid grid-cols-[1fr_178px_auto] gap-2.5 items-center py-2
                     border-b border-border-subtle last:border-b-0"
            >
              <div class="flex flex-col min-w-0">
                <div class="text-callout text-fg font-medium truncate">
                  {u.legal_name ?? u.trade_name ?? u.tax_id}
                </div>
                <div class="text-cap text-fg-subtle tabular truncate">
                  {u.tax_id}
                  {#if u.activity_label}
                    {t("import.cnae_label", { code: u.activity_code ?? "—", desc: u.activity_label })}
                  {/if}
                </div>
              </div>
              <select
                value={chosen[u.tax_id] == null ? "" : String(chosen[u.tax_id])}
                onchange={(e) => {
                  const v = (e.currentTarget as HTMLSelectElement).value;
                  chosen[u.tax_id] = v === "" ? null : Number(v);
                }}
                aria-label={t("import.category_placeholder")}
                class="field"
              >
                <option value="">{t("import.category_placeholder")}</option>
                {#each categories as c}
                  <option value={String(c.id)}>{c.name}</option>
                {/each}
              </select>
              <Button
                onclick={() => onCreateRuleForTaxId(u.tax_id)}
                disabled={busyKey !== null || chosen[u.tax_id] == null}
              >
                {busyKey === `taxId:${u.tax_id}` ? t("import.creating") : t("import.create_rule")}
              </Button>
            </div>
          {/each}
        </div>
      </Card>
    {/if}

    {#if error}
      <ErrorNote message={error} />
    {/if}

    <!-- Fixed action bar: translucent material, content passes underneath. -->
    <div
      class="material-chrome sticky bottom-0 -mx-8 px-8 py-3 mt-1 flex justify-end gap-2
             border-t border-border-subtle"
    >
      {#if moreAccounts.length > 0}
        <!-- Leaving now would drop the file's other accounts, so the way
             forward is the next one. It waits for the company lookup: only
             one runs at a time. -->
        <Button variant="ghost" onclick={reset}>{t("common.cancel")}</Button>
        <Button onclick={nextAccount} disabled={busy || activity.busy}>
          {t("import.next_account", { n: moreAccounts.length })}
        </Button>
      {:else}
        <Button variant="ghost" onclick={reset}>{t("import.import_another")}</Button>
        {#if watch.pendingCount > 0}
          <Button variant="outline" onclick={openNextFromQueue} disabled={busy}>
            {busy ? t("import.reading") : t("watch.queue_next", { n: watch.pendingCount })}
          </Button>
        {/if}
        <Button onclick={() => push("/transactions")}>{t("import.view_transactions")}</Button>
      {/if}
    </div>
  {:else}
    <!-- ============ Review before importing ============ -->
    {const p = $derived(pending.parsed)}
    <div class="grid grid-cols-[1fr_280px] gap-4 items-start">
      <div class="flex flex-col gap-3">
        {#if askAccount}
          <AccountPicker
            {accounts}
            kind={p.account.type}
            bank={knownBank(p)}
            initial={askAccount.initial}
            suggestedName={target && "create" in target ? targetName(target) : suggestedName(p, accounts)}
            {busy}
            onconfirm={chooseAccount}
            oncancel={target ? () => (askAccount = null) : undefined}
          />
        {/if}
        {#if askSame}
          <SameAccount
            accounts={maybeSame}
            named={p.account}
            initial={target}
            {busy}
            onconfirm={answerSame}
            oncancel={target ? () => (askSame = false) : undefined}
          />
        {/if}
        <div class="card p-3.5 flex items-center gap-2.5 flex-wrap">
          <span
            class="w-8 h-8 shrink-0 grid place-items-center rounded-[var(--radius-md)] bg-accent-soft text-accent"
          >
            <Icon name={p.account.type === "credit_card" ? "creditCard" : "landmark"} size={15} />
          </span>
          <div class="flex flex-col min-w-0">
            <span class="text-callout font-medium text-fg truncate">
              {target ? targetName(target) : p.account.displayName}
            </span>
            <span class="text-cap text-fg-subtle truncate">
              {bankName(p.account.bank) ?? t("import.bank_unknown")}
              ·
              <span
                title={p.account.type === "credit_card"
                  ? t("import.credit_card_title")
                  : t("import.checking_title")}
              >
                {p.account.type === "credit_card" ? t("import.credit_card") : t("import.checking")}
              </span>
            </span>
          </div>
          {#if target && canChangeAccount}
            {#if "create" in target}
              <span class="text-cap2 font-semibold text-fg-muted px-1.5 py-px rounded-full bg-surface-2 border border-border whitespace-nowrap">
                {t("import.account_new_tag")}
              </span>
            {/if}
            <Button variant="ghost" size="sm" onclick={changeAccount} disabled={busy}>{t("import.account_change")}</Button>
          {/if}
          <div class="ml-auto text-sub text-fg-subtle tabular text-right">
            {t("import.tx_count", { n: p.transactions.length })}
            <div class="text-cap text-fg-subtle">
              {p.summary.earliest ?? "?"} → {p.summary.latest ?? "?"}
            </div>
          </div>
        </div>

        {#if p.skipped.length > 0}
          <details class="card px-3.5 py-2.5 text-sub text-fg-muted">
            <summary class="cursor-pointer select-none">
              {p.skipped.length === 1
                ? t("import.rows_ignored_one", { n: p.skipped.length })
                : t("import.rows_ignored_many", { n: p.skipped.length })}
            </summary>
            <ul class="mt-2 flex flex-col gap-0.5 tabular">
              {#each p.skipped as row}
                <li>{describeSkipped(row)}</li>
              {/each}
            </ul>
          </details>
        {/if}

        {#if p.transactions.length > 0}
          <ImportPreview
            transactions={p.transactions}
            {duplicateKeys}
            {probable}
            {reversalMap}
            {selected}
            ontoggle={toggle}
            ontoggleAll={toggleAll}
          />
        {:else if nothingReadable([p])}
          <!-- Only one account of several: a whole file like this never gets here. -->
          <ErrorNote message={t("import.none_readable")} />
        {:else}
          <div class="card">
            <EmptyState icon="inbox" title={t("import.no_transactions")} compact />
          </div>
        {/if}
      </div>

      <aside class="card p-4 flex flex-col gap-2 text-sub sticky top-[calc(var(--titlebar-h)+64px)]">
        <div class="section-title mb-1">{t("import.summary")}</div>
        <div class="flex justify-between">
          <span class="text-fg-muted">{t("import.sum_inflows")}</span>
          <span class="tabular text-pos">{formatMoney(p.summary.totalIn)}</span>
        </div>
        <div class="flex justify-between">
          <span class="text-fg-muted">{t("import.sum_outflows")}</span>
          <span class="tabular text-fg">{formatMoney(p.summary.totalOut)}</span>
        </div>
        <div class="flex justify-between border-t border-border-subtle pt-2 mt-1">
          <span class="text-fg-muted">{t("import.sum_net")}</span>
          <span class="tabular font-semibold text-fg">{formatMoney(p.summary.net)}</span>
        </div>
        <div class="flex justify-between mt-2">
          <span class="text-fg-muted">{t("import.sum_selected")}</span>
          <span class="tabular font-medium text-accent">{selected.size}</span>
        </div>
        <div class="flex justify-between">
          <span class="text-fg-muted">{t("import.sum_duplicates")}</span>
          <span class="tabular text-fg-subtle">{duplicateKeys.size}</span>
        </div>
        {#if probable.size > 0}
          <div class="flex justify-between" title={t("import.probable_duplicate_title")}>
            <span class="text-fg-muted">{t("import.sum_probable")}</span>
            <span class="tabular text-fg-subtle">{probable.size}</span>
          </div>
        {/if}
        {#if reversalMap.size > 0}
          <div class="flex justify-between" title={t("import.neutralized_pairs_title")}>
            <span class="text-fg-muted">{t("import.neutralized_pairs")}</span>
            <span class="tabular text-fg-subtle">{reversalMap.size / 2}</span>
          </div>
        {/if}
      </aside>
    </div>

    {#if error}
      <ErrorNote message={error} />
    {/if}

    <div
      class="material-chrome sticky bottom-0 -mx-8 px-8 py-3 mt-1 flex justify-end gap-2
             border-t border-border-subtle"
    >
      <Button variant="ghost" onclick={reset} disabled={busy}>{t("common.cancel")}</Button>
      {#if moreAccounts.length > 0 || fileImported}
        <Button variant="outline" onclick={nextAccount} disabled={busy}>{t("import.skip_account")}</Button>
      {/if}
      <Button onclick={confirmImport} disabled={busy || (selected.size === 0 && !keepAnswer) || !target || asking}>
        {#if !target || asking}
          {t("import.account_pick_first")}
        {:else if busy}
          <Spinner size={12} />
          {busyMsg || t("import.importing")}
        {:else if selected.size === 0 && keepAnswer}
          {keepAnswer}
        {:else}
          {selected.size === 1
            ? t("import.import_n_one", { n: selected.size })
            : t("import.import_n_many", { n: selected.size })}
        {/if}
      </Button>
    </div>
  {/if}
</Page>
