<script lang="ts">
  import { openUrl } from "@tauri-apps/plugin-opener";
  import { Button } from "$lib/components/ui/button";
  import Icon from "$lib/components/ui/Icon.svelte";
  import { healthCheck } from "$lib/api/health";
  import { bankName } from "$lib/banks";
  import { locale } from "$lib/i18n/locale.svelte";
  import type { RefusedCsv } from "$lib/statement/load";
  import { bankRequest } from "$lib/statement/request";

  const t = locale.t;

  type Props = { refused: RefusedCsv };
  let { refused }: Props = $props();

  const request = $derived(
    healthCheck().then(
      (h) => bankRequest(refused, h.version),
      () => bankRequest(refused, "(unknown version)"),
    ),
  );
</script>

<div class="card p-4 flex flex-col gap-3">
  <div class="flex flex-col gap-1" role="alert">
    <h2 class="text-title3 font-semibold text-fg text-balance">
      {refused.layout
        ? t("import.refused_changed_title", { bank: bankName(refused.layout.bank) ?? "" })
        : t("import.refused_unknown_title")}
    </h2>
    <p class="text-callout text-fg-muted leading-relaxed">
      {refused.layout ? t("import.refused_changed_hint") : t("import.refused_unknown_hint")}
    </p>
  </div>

  <!-- Closed at first: OFX is the way forward. Its button is inside, so nobody
       opens the request before seeing what it says. -->
  {#await request then { text, url }}
    <details class="group border-t border-border-subtle pt-3">
      <summary
        class="flex items-center gap-1.5 w-fit cursor-pointer select-none list-none [&::-webkit-details-marker]:hidden
               text-sub text-fg-muted hover:text-fg transition-colors duration-[var(--dur-fast)]"
      >
        <Icon
          name="chevronRight"
          size={12}
          stroke={2}
          class="shrink-0 transition-transform duration-[var(--dur-fast)] group-open:rotate-90"
        />
        {t("import.request_summary")}
      </summary>
      <div class="flex flex-col gap-3 pt-3">
        <p class="text-sub text-fg-muted leading-relaxed">{t("import.request_hint")}</p>
        <pre
          class="card-inset p-2.5 font-mono text-foot text-fg whitespace-pre-wrap break-words selectable
                 max-h-60 overflow-y-auto">{text}</pre>
        <Button variant="outline" class="self-end" onclick={() => void openUrl(url)}>
          {t("import.request_open")}
          <Icon name="arrowUpRight" size={12} />
        </Button>
      </div>
    </details>
  {/await}
</div>
