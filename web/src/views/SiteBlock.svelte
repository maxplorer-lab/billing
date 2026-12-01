<script lang="ts">
  import { fmtMoney, monthShort } from '../format';
  import { dailyEquivalent } from '../../../src/lib/calc';
  import type { SummarySite } from '../../../src/lib/summary';

  let { site }: { site: SummarySite } = $props();

  let currency = $derived(site.project.currency);
  /** City, or the address when no city is set — the grey location after the name. */
  let location = $derived(site.project.city || site.project.address);
  /** §2.5: the Multiplier column appears only when a line actually uses one. */
  let hasSupportMult = $derived(site.extraSupport.some((l) => l.multiplier !== 1));
  /** The rate an Extra Support line bills at when its own rate is left untouched. */
  let siteDailyEq = $derived(dailyEquivalent(site.entry.billing_type, site.rateMinor, site.workDays));
  /** §2.5: show each line's own day rate when it differs from the daily equivalent. */
  let hasSupportRate = $derived(site.extraSupport.some((l) => l.rateMinor !== siteDailyEq));
</script>

<section class="site-block">
  <header class="site-head">
    <h3>{site.project.name}{#if location}<span class="addr"> — {location}</span>{/if}</h3>
    <span class="rate">{site.billingType} · {fmtMoney(site.rateMinor, currency)}</span>
  </header>

  <div class="site-body">
    {#if site.dispatchLines.length > 0}
      <table>
        <thead>
          <tr><th>Worker</th><th class="num">Days</th><th>Notes</th><th class="num">Amount</th></tr>
        </thead>
        <tbody>
          {#each site.dispatchLines as l}
            <tr>
              <td>{l.workerName}</td>
              <td class="num">{l.days}</td>
              <td class="dispatch-notes">{l.notes ?? ''}</td>
              <td class="num">{fmtMoney(l.amount, currency)}</td>
            </tr>
          {/each}
        </tbody>
      </table>
    {:else if site.billingType !== 'Dispatch'}
    <table>
      <thead>
        <tr>
          <th>Worker</th><th>Role</th><th class="num">Days Worked</th>
          <th class="num">Leave</th><th class="num">PH</th><th class="num">Billable</th>
        </tr>
      </thead>
      <tbody>
        {#each site.workers as w (w.name + w.role)}
          <tr>
            <td>{w.name}</td>
            <td><span class="role" class:ft={w.role === 'FT'}>{w.role}</span></td>
            <td class="num">{w.daysWorked}</td>
            <td class="num">{w.leave ?? ''}</td>
            <td class="num">{w.ph ?? ''}</td>
            <td class="num">{fmtMoney(w.billable, currency)}</td>
          </tr>
        {/each}
        {#if site.workers.length === 0}
          <tr><td colspan="6" class="muted">No worker recorded</td></tr>
        {/if}
      </tbody>
    </table>
    {/if}

    {#if site.missedCoverage !== null}
      <p class="line-item mc">Missed Coverage: <b>{site.missedCoverage}</b></p>
    {/if}

    {#if site.extraSupport.length > 0}
      <table>
        <thead><tr><th>Extra Support</th><th class="num">Days</th>{#if hasSupportMult}<th class="num">Multiplier</th>{/if}{#if hasSupportRate}<th class="num">Day Rate</th>{/if}<th class="num">Amount</th></tr></thead>
        <tbody>
          {#each site.extraSupport as l}
            <tr><td>{l.workerName}</td><td class="num">{l.days}</td>{#if hasSupportMult}<td class="num">×{l.multiplier}</td>{/if}{#if hasSupportRate}<td class="num">{fmtMoney(l.rateMinor, currency)}</td>{/if}<td class="num">{fmtMoney(l.amount, currency)}</td></tr>
          {/each}
        </tbody>
      </table>
    {/if}

    {#if site.ktLines.length > 0}
      <table>
        <thead><tr><th>KT session</th><th class="num">Days</th><th class="num">Amount</th></tr></thead>
        <tbody>
          {#each site.ktLines as l}
            <tr><td>{l.workerName}</td><td class="num">{l.days}</td><td class="num">{fmtMoney(l.amount, currency)}</td></tr>
          {/each}
        </tbody>
      </table>
    {/if}

    {#if site.otLines.length > 0}
      <table>
        <thead><tr><th>Overtime</th><th>Type</th><th class="num">Rate</th><th class="num">Qty</th><th class="num">Multiplier</th><th class="num">Amount</th></tr></thead>
        <tbody>
          {#each site.otLines as l}
            <tr>
              <td>{l.workerName}</td><td>{l.type}</td>
              <td class="num">{fmtMoney(l.rateMinor, currency)}</td>
              <td class="num">{l.quantity}</td><td class="num">×{l.multiplier}</td>
              <td class="num">{fmtMoney(l.amount, currency)}</td>
            </tr>
          {/each}
        </tbody>
      </table>
    {/if}

    {#if site.additionalCosts.length > 0}
      <table class="costs-table">
        <thead><tr><th>Additional Costs</th><th class="num">Unit</th><th class="num">Qty</th><th class="num">Amount</th></tr></thead>
        <tbody>
          {#each site.additionalCosts as l}
            <tr><td>{l.label || 'Additional cost'}</td><td class="num">{fmtMoney(l.unit, currency)}</td><td class="num">{l.qty}</td><td class="num">{fmtMoney(l.amount, currency)}</td></tr>
          {/each}
        </tbody>
      </table>
    {/if}

    {#if site.notes !== null}
      <p class="line-item notes">Notes: {site.notes}</p>
    {/if}
  </div>

  <p class="site-total">
    <span>{site.project.city || site.project.name} total:</span>
    <b>{fmtMoney(site.siteTotal, currency)}</b>
  </p>
</section>

<style>
  /* Mirrors the branded PDF block: cream band, brand outline, green total bar. */
  .site-block {
    background: #fff;
    border: 1px solid var(--green-300);
    border-radius: var(--radius);
    overflow: hidden;
    box-shadow: var(--shadow);
    break-inside: avoid;
    page-break-inside: avoid;
    display: flex;
    flex-direction: column;
  }
  .site-head {
    display: flex;
    justify-content: space-between;
    align-items: baseline;
    gap: 0.5rem;
    background: var(--cream-100);
    border-bottom: 1px solid var(--green-300);
    padding: 0.45rem 0.7rem;
  }
  .site-head h3 {
    margin: 0;
    font-size: 0.95rem;
    color: var(--green-900);
  }
  /* Address/city reads as secondary info: grey and never bold. */
  .addr {
    color: var(--ink-soft);
    font-weight: normal;
  }
  .rate {
    color: var(--ink-soft);
    font-size: 0.8rem;
    white-space: nowrap;
  }
  .site-body {
    padding: 0.35rem 0.7rem 0.55rem;
    flex: 1;
  }
  table {
    width: 100%;
    border-collapse: collapse;
    font-size: 0.85rem;
    margin: 0.2rem 0 0.35rem;
  }
  th {
    text-align: left;
    background: var(--cream-100);
    color: var(--green-900);
    font-size: 0.74rem;
    border-bottom: 1.5px solid var(--green-300);
    padding: 0.18rem 0.45rem;
  }
  td {
    border-bottom: 1px solid var(--border);
    padding: 0.16rem 0.45rem;
  }
  tbody tr:last-child td { border-bottom: none; }
  th.num, td.num { text-align: right; }
  .role {
    display: inline-block;
    font-size: 0.7rem;
    font-weight: 600;
    color: var(--green-900);
    background: var(--green-300);
    border-radius: 999px;
    padding: 0 0.45rem;
    line-height: 1.5;
  }
  .role.ft {
    background: var(--green-900);
    color: #fff;
  }
  .line-item {
    margin: 0.2rem 0;
    font-size: 0.86rem;
  }
  .mc {
    color: var(--danger);
  }
  .dispatch-notes {
    color: var(--ink-soft);
    font-style: italic;
  }
  .costs-table th,
  .costs-table td.num {
    color: var(--danger);
  }
  .notes {
    color: var(--ink-soft);
    font-style: italic;
  }
  .site-total {
    display: flex;
    justify-content: space-between;
    align-items: baseline;
    background: var(--green-300);
    color: var(--green-900);
    padding: 0.3rem 0.7rem;
    margin: 0;
    font-size: 0.9rem;
  }
  .site-total b { font-size: 0.95rem; }
  .muted { color: var(--ink-soft); font-style: italic; }

  @media print {
    .site-block { box-shadow: none; }
  }
</style>
