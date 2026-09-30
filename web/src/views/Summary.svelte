<script lang="ts">
  import { onDestroy, onMount } from 'svelte';
  import { api, ApiError } from '../api';
  import { companyName, notify, view } from '../stores';
  import { monthLabel } from '../format';
  import '../print.css';
  import type { ClientSummary } from '../../../src/lib/summary';
  import { downloadClientPdf } from '../pdf/buildClientPdf';
  import SiteBlock from './SiteBlock.svelte';

  let {
    clientId,
    month,
    projectId = undefined,
    live = undefined,
  }: { clientId: string; month: string; projectId?: string; live?: Record<string, unknown> } = $props();

  let summary: ClientSummary | null = $state(null);
  let loading = $state(true);
  let currency = $state('EUR');
  let clientName = $state('');
  /** Site selection for this export: all ticked by default; untick to drop a site — tables re-flow to fill the page. */
  let selectedIds = $state<string[]>([]);
  /** §8.1: Work Days shown once in the document header — only when uniform. */
  let workDaysLabel = $derived.by(() => {
    const wds = [...new Set(chosenSites().map((s) => s.workDays))];
    return wds.length === 1 ? `${wds[0]} Work Days` : null;
  });

  /** The sites in this export — the selection filters the loaded set. */
  function chosenSites(): ClientSummary['sites'] {
    if (!summary) return [];
    if (selectedIds.length === 0 || selectedIds.length === summary.sites.length) return summary.sites;
    return summary.sites.filter((s) => selectedIds.includes(s.project.id));
  }

  /** An empty selection means "all sites", so a toggle works on the effective
   *  set and normalises back to [] whenever the result is everything again.
   *  Unticking the very last site is refused — the export always has ≥1 site. */
  function toggleSite(id: string) {
    const all = summary?.sites.map((s) => s.project.id) ?? [];
    const current = selectedIds.length === 0 ? all : selectedIds;
    const next = current.includes(id) ? current.filter((x) => x !== id) : [...current, id];
    if (next.length === 0) return;
    selectedIds = next.length === all.length ? [] : next;
  }

  let selectedSites = $derived(chosenSites());
  let selectedTotal = $derived(selectedSites.reduce((s, site) => s + site.siteTotal, 0));
  /** True only while the user has unticked at least one site. */
  let filtering = $derived.by(() => selectedSites.length !== (summary?.sites.length ?? 0));

  onMount(load);
  onDestroy(() => document.body.classList.remove('printing-summary'));

  async function load() {
    loading = true;
    try {
      if (live) {
        // Preview of unsaved dashboard edits — same render path as exports.
        summary = await api.summaryPreview({ client_id: clientId, month, project_id: projectId, ...live } as never);
      } else {
        summary = await api.summary(clientId, month, projectId);
      }
      currency = summary.sites[0]?.project.currency ?? 'EUR';
      clientName = summary.client.name;
      selectedIds = []; // all ticked by default on every fresh load
    } catch (e) {
      notify(e instanceof ApiError ? e.message : 'Failed to load summary', 'error');
    } finally {
      loading = false;
    }
  }

  let generating = $state(false);

  // §9: PDF is drawn by pdfmake in the browser — never the print engine —
  // so no page titles, URLs or app chrome can appear in the export.
  async function downloadPdf() {
    if (!summary || generating || selectedSites.length === 0) return;
    generating = true;
    try {
      // The PDF is built from the selected subset — same engine, fewer sites.
      const subset: ClientSummary = { ...summary, sites: selectedSites, grandTotal: selectedTotal };
      await downloadClientPdf(subset, $companyName, projectId ? ' - single site' : '');
    } catch (e) {
      console.error(e);
      notify('PDF generation failed', 'error');
    } finally {
      generating = false;
    }
  }

  function csvHref(): string {
    const ids = selectedIds.length > 0 && selectedIds.length < (summary?.sites.length ?? 0) ? selectedIds : undefined;
    return api.summaryCsvUrl(clientId, month, projectId, ids);
  }

  function back() {
    view.set({ name: 'dashboard' });
  }

  function editEntry(pid: string) {
    view.set({ name: 'dashboard' });
  }
</script>

{#if loading}
  <p class="empty">Loading summary…</p>
{:else if summary}
  <div class="no-print row spread">
    <div class="row">
      <button class="ghost" onclick={back}>← Dashboard</button>
      <h1>{clientName} — {monthLabel(month)}{projectId ? ' (single site)' : ''}{live ? ' · live preview (unsaved)' : ''}</h1>
    </div>
    <div class="row">
      {#if !live}
        <button onclick={downloadPdf} disabled={selectedSites.length === 0 || generating}>
          {generating ? 'Generating…' : 'Download PDF'}
        </button>
        {#if selectedSites.length === 0}
          <span class="empty">Download CSV</span>
        {:else}
          <a class="button-link" href={csvHref()} download>Download CSV</a>
        {/if}
      {:else}
        <span class="chip" title="Save from the dashboard, then export">Preview only — save to export</span>
      {/if}
    </div>
  </div>

  {#if summary.sites.length === 0}
    <div class="banner">No site has data for {monthLabel(month)} yet — nothing to export.</div>
  {:else}
    {#if summary.sites.length > 1 && !projectId}
      <div class="no-print card site-picker">
        <span class="picker-label">Export which sites:</span>
        {#each summary.sites as site (site.project.id)}
          <label class="picker-item">
            <input
              type="checkbox"
              checked={selectedIds.length === 0 || selectedIds.includes(site.project.id)}
              onchange={() => toggleSite(site.project.id)}
            />
            {site.project.name}
          </label>
        {/each}
      </div>
    {/if}
    <div class="card summary-doc" id="summary-doc">
      <!-- §8.1 header: company LEFT · client + full month CENTRED · work days RIGHT. -->
      <header class="doc-head">
        <span class="doc-company">{$companyName}</span>
        <span class="doc-client">{clientName} {monthLabel(month)}</span>
        <span class="doc-right">
          {#if workDaysLabel}
            <span class="doc-workdays">{workDaysLabel}</span>
          {/if}
          {#if filtering}
            <span class="doc-badge" title="Sites in this export">
              {selectedSites.length} site{selectedSites.length === 1 ? '' : 's'}
            </span>
          {/if}
        </span>
      </header>
      <div class="sites-grid">
        {#each selectedSites as site (site.project.id)}
          <SiteBlock site={site} />
        {/each}
      </div>
      <div class="grand-total">
        <span class="gt-client">{clientName}</span>
        <span class="gt-right">
          <span>Grand Total — {monthLabel(month)}</span>
          <b>{new Intl.NumberFormat('en-IE', { style: 'currency', currency }).format(selectedTotal / 100)}</b>
        </span>
      </div>
    </div>

    {#if !projectId && summary.sites.length > 1}
      <div class="no-print card" style="margin-top:0.9rem">
        <h2>Export a single site</h2>
        <div class="row">
          {#each summary.sites as site (site.project.id)}
            <button
              class="ghost"
              onclick={() => view.set({ name: 'summary', clientId, month, projectId: site.project.id })}
            >
              {site.project.name}
            </button>
          {/each}
        </div>
      </div>
    {/if}
  {/if}
{/if}

<style>
  /* Document chrome — mirrors the branded PDF (cream band, green totals).
     §8.1: the header is one row in three positions — company left, `ISG September
     2026` centred, `22 Work Days` right. Equal 1fr side columns are what keep the
     middle item on the true centre line, whatever the side widths are. */
  .doc-head {
    display: grid;
    grid-template-columns: 1fr auto 1fr;
    align-items: baseline;
    column-gap: 0.6rem;
    background: var(--cream-100);
    border: 1px solid var(--green-300);
    border-radius: var(--radius);
    padding: 0.55rem 0.9rem;
    margin-bottom: 0.8rem;
  }
  .doc-company {
    justify-self: start;
    font-weight: 700;
    font-size: 1.05rem;
    color: var(--green-900);
  }
  /* "ISG September 2026" — gray kept, but bold + slightly larger so it reads as
     the title. The full month name, unlike the short `SEP` code elsewhere. */
  .doc-client {
    justify-self: center;
    font-weight: 700;
    font-size: 1.02rem;
    color: var(--ink-soft);
    white-space: nowrap;
  }
  /* Right side: the work-days count, plus the sites badge while a subset is ticked. */
  .doc-right {
    justify-self: end;
    display: flex;
    align-items: baseline;
    gap: 0.6rem;
  }
  /* "22 Work Days" — regular weight, same gray. */
  .doc-workdays {
    color: var(--ink-soft);
    font-size: 0.9rem;
    white-space: nowrap;
  }
  /* Only shown while a site is unticked ("3 sites"). */
  .doc-badge {
    background: var(--green-900);
    color: #fff;
    border-radius: 999px;
    font-size: 0.78rem;
    padding: 0.15rem 0.7rem;
    white-space: nowrap;
  }
  /* Narrow screens: stack the three positions instead of squeezing them. */
  @media (max-width: 700px) {
    .doc-head {
      grid-template-columns: 1fr;
      row-gap: 0.2rem;
      justify-items: center;
    }
    .doc-company,
    .doc-client,
    .doc-right {
      justify-self: center;
    }
  }
  /* Site selection (no-print): tick which sites go into this export. */
  .site-picker {
    display: flex;
    align-items: center;
    gap: 1rem;
    flex-wrap: wrap;
    margin-bottom: 0.7rem;
    padding: 0.5rem 0.9rem;
  }
  .picker-label {
    font-size: 0.85rem;
    color: var(--ink-soft);
  }
  .picker-item {
    display: inline-flex;
    align-items: center;
    gap: 0.35rem;
    font-size: 0.88rem;
    white-space: nowrap;
    cursor: pointer;
  }
  .picker-item input {
    accent-color: var(--green-900);
  }
  /* The real export page is a 2-column landscape grid (§8.3) — the on-screen
     preview matches so "what you see is what exports". Collapses on narrow
     screens and in print the print stylesheet takes over. */
  .sites-grid {
    display: grid;
    grid-template-columns: repeat(2, minmax(0, 1fr));
    gap: 0.8rem;
    align-items: start;
  }
  @media (max-width: 1100px) {
    .sites-grid {
      grid-template-columns: 1fr;
    }
  }
  .grand-total {
    /* §8.3: client name on the LEFT, the label + amount group hard RIGHT.
       gt-right keeps its own inner gap so the label and its figure stay
       paired exactly as before this change. */
    display: flex;
    justify-content: space-between;
    align-items: baseline;
    gap: 0.8rem;
    background: var(--green-300);
    color: var(--green-900);
    border-radius: var(--radius);
    padding: 0.45rem 0.9rem;
    margin-top: 0.8rem;
    font-size: 1.02rem;
  }
  .gt-client {
    font-weight: 700;
    white-space: nowrap;
  }
  .gt-right {
    display: flex;
    align-items: baseline;
    gap: 0.8rem;
  }
  .grand-total b {
    font-size: 1.1rem;
  }
  a.button-link {
    display: inline-block;
    border: 1px solid var(--green-900);
    background: var(--green-900);
    color: #fff;
    border-radius: var(--radius);
    padding: 0.45rem 0.9rem;
    text-decoration: none;
  }
  a.button-link:hover {
    background: var(--green-600);
    border-color: var(--green-600);
  }
</style>
