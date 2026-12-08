import test from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";

import {
  buildHahcSummaryCounts,
  formatHahcActiveTabBadge,
  formatHahcCoverageSpan,
  formatHahcCycleDate,
  formatHahcDocumentLinkLabel,
  formatHahcOutcomeBadge,
  formatHahcOverlayTooltipBadge,
  parseIsoYmd,
} from "../../app/js/hahcHelpers.js";

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);
const REPO_ROOT = path.resolve(__dirname, "..", "..");

function extractSpanValue(html, id) {
  const m = html.match(new RegExp(`id="${id}"[^>]*>([^<]+)<`));
  assert.ok(m, `Expected element #${id} in app/index.html`);
  return m[1].trim();
}

test("parseIsoYmd and formatHahcCycleDate validate calendar dates and format long/short/compact styles", () => {
  assert.deepEqual(parseIsoYmd(" 2026-12-10 "), {
    year: 2026,
    monthIndex: 11,
    day: 10,
    iso: "2026-12-10",
  });
  assert.equal(parseIsoYmd("2026-02-30"), null);
  assert.equal(parseIsoYmd("2024-02-29")?.day, 29);
  assert.equal(parseIsoYmd("2026-13-01"), null);

  assert.equal(formatHahcCycleDate("2026-12-10", { short: false }), "December 10, 2026");
  assert.equal(formatHahcCycleDate("2026-12-10", { short: true }), "Dec 10, 2026");
  assert.equal(formatHahcCycleDate("2026-12-10", { compact: true }), "Dec '26");
  assert.equal(formatHahcCycleDate("2026-02-30", { short: true }), "2026-02-30");
  assert.equal(formatHahcCycleDate("", { short: true }), "");
});

test("formatHahcOutcomeBadge covers approved_conditions, COR, deferred, and active agendas", () => {
  assert.deepEqual(
    formatHahcOutcomeBadge("approved_conditions", "  Partial Approval  ", false, "2026-09-10"),
    { cls: "approved_conditions", label: "Partial Approval" }
  );
  assert.deepEqual(
    formatHahcOutcomeBadge("approved_conditions", "", false, "2026-09-10"),
    { cls: "approved_conditions", label: "Partial / Conditional Approval" }
  );
  assert.deepEqual(
    formatHahcOutcomeBadge("approved_with_conditions", "Approval w/conditions", false, "2026-09-10"),
    { cls: "approved_conditions", label: "Approval w/conditions" }
  );
  assert.deepEqual(
    formatHahcOutcomeBadge("denied_or_cor", "  Denial of COA, Issuance of COR  ", false, "2026-09-10"),
    { cls: "denied_or_cor", label: "Denial of COA, Issuance of COR" }
  );
  assert.deepEqual(
    formatHahcOutcomeBadge("denied_or_cor", "", false, "2026-09-10"),
    { cls: "denied_or_cor", label: "Denied / COR" }
  );
  assert.deepEqual(
    formatHahcOutcomeBadge("deferred", "", false, "2026-09-10"),
    { cls: "deferred", label: "Deferred" }
  );
  assert.deepEqual(
    formatHahcOutcomeBadge("approved", "Approval", false, "2026-09-10"),
    { cls: "approved", label: "Approval" }
  );
  assert.deepEqual(
    formatHahcOutcomeBadge("pending_agenda", "Scheduled for HAHC Public Hearing", true, "2026-12-10"),
    { cls: "pending_agenda", label: "Dec 10, 2026 Active Agenda" }
  );
  assert.deepEqual(
    formatHahcOutcomeBadge("pending_agenda", "", true, ""),
    { cls: "pending_agenda", label: "Active Agenda" }
  );
});

test("formatHahcCoverageSpan, formatHahcDocumentLinkLabel, formatHahcActiveTabBadge, and formatHahcOverlayTooltipBadge", () => {
  assert.equal(
    formatHahcCoverageSpan(
      [{ meeting_date: "2024-03-21" }, { meeting_date: "2026-11-05" }, { meeting_date: "2026-02-30" }],
      " 2026-12-10 "
    ),
    "March 2024 - December 2026"
  );
  assert.equal(formatHahcCoverageSpan([], ""), "2024 - Present");

  assert.equal(formatHahcDocumentLinkLabel(true, "2026-12-10"), "Dec 10, 2026 Agenda PDF");
  assert.equal(formatHahcDocumentLinkLabel(true, ""), "Agenda PDF");
  assert.equal(formatHahcDocumentLinkLabel(false, "2026-09-10"), "Action Minutes PDF");

  assert.equal(
    formatHahcActiveTabBadge([{ is_active_agenda: true, meeting_date: "2026-12-10" }], "2026-11-05"),
    "Dec '26 HAHC"
  );
  assert.equal(formatHahcActiveTabBadge([], "2026-12-10"), "Dec '26 HAHC");
  assert.equal(formatHahcActiveTabBadge([], ""), "Active HAHC");

  assert.equal(
    formatHahcOverlayTooltipBadge({ has_active_agenda: true, latest_meeting_date: "2026-12-10" }),
    "HAHC Active Agenda (Dec 10, 2026)"
  );
  assert.equal(
    formatHahcOverlayTooltipBadge({ has_active_agenda: true, latest_meeting_date: "" }),
    "HAHC Active Agenda"
  );
  assert.equal(
    formatHahcOverlayTooltipBadge({ has_active_agenda: false, filings_count: 1 }),
    "HAHC COA & Designations (1 filing)"
  );
  assert.equal(
    formatHahcOverlayTooltipBadge({ has_active_agenda: false, filings_count: 3 }),
    "HAHC COA & Designations (3 filings)"
  );
});

test("buildHahcSummaryCounts preserves zero active cycles and deduplicates denied demolition filings", () => {
  const zeroCycle = buildHahcSummaryCounts({
    current_cycle: { active_items_count: 0 },
    summary: {
      unique_parcels: 10,
      total_filings: 12,
      active_agenda_parcels: 0,
      approved_filings: 8,
      approved_conditions_filings: 2,
      denied_or_cor_filings: 2,
      demolition_relocation_filings: 1,
      meetings_parsed: 5,
    },
    filings: [
      { outcome: "denied_or_cor", app_category: "demolition_relocation" },
      { outcome: "denied_or_cor", app_category: "addition_alteration" },
    ],
  });
  assert.equal(zeroCycle.activeAgendaParcels, 0);
  assert.equal(zeroCycle.activeItemsCount, 0);
  assert.equal(zeroCycle.approvedCombined, 10);
  // 1 filing is both denied_or_cor and demolition_relocation -> deduplicated union is 2, not 3
  assert.equal(zeroCycle.deniedAndDemo, 2);
});

test("HAHC helper imports, CSS badge classes, and zero hardcoded active-agenda dates hold across app/", () => {
  const manifest = JSON.parse(
    fs.readFileSync(path.join(REPO_ROOT, "app", "public", "data", "pmtiles_manifest.json"), "utf8")
  );
  const indexCss = fs.readFileSync(path.join(REPO_ROOT, "app", "styles", "index.css"), "utf8");
  const indexHtml = fs.readFileSync(path.join(REPO_ROOT, "app", "index.html"), "utf8");
  const appJs = fs.readFileSync(path.join(REPO_ROOT, "app", "js", "app.js"), "utf8");
  const mapControllerJs = fs.readFileSync(path.join(REPO_ROOT, "app", "js", "mapController.js"), "utf8");

  const ver = String(manifest.cache_bust || "").trim();
  assert.ok(ver, "pmtiles_manifest.json must declare cache_bust");

  assert.ok(appJs.includes(`from "./hahcHelpers.js?v=${ver}"`));
  assert.ok(mapControllerJs.includes(`from "./hahcHelpers.js?v=${ver}"`));
  assert.doesNotMatch(appJs, /\bthis\._formatHahc\w*/);
  assert.doesNotMatch(mapControllerJs, /\bthis\._formatHahc\w*/);

  assert.match(indexCss, /\.hahc-outcome-badge\.approved_conditions\b/);
  assert.match(indexCss, /\.hahc-outcome-badge\.approved_with_conditions\b/);

  const hardcodedAgendaDateRe =
    /(?:Jan|Feb|Mar|Apr|May|Jun|Jul|Aug|Sep|Oct|Nov|Dec)[a-z]*\s+(?:\d{1,2},\s*20\d{2}|'\d{2})\s+(?:Active\s+)?(?:Agenda|HAHC|Full\s+Agenda)/;
  assert.doesNotMatch(indexHtml, hardcodedAgendaDateRe);
  assert.doesNotMatch(appJs, hardcodedAgendaDateRe);
  assert.doesNotMatch(mapControllerJs, hardcodedAgendaDateRe);
});

test("app/index.html pre-hydration HAHC counts stay synchronized with hahc_coa_tracker.json", () => {
  const tracker = JSON.parse(
    fs.readFileSync(path.join(REPO_ROOT, "app", "public", "data", "hahc_coa_tracker.json"), "utf8")
  );
  const indexHtml = fs.readFileSync(path.join(REPO_ROOT, "app", "index.html"), "utf8");
  const counts = buildHahcSummaryCounts(tracker);

  assert.equal(extractSpanValue(indexHtml, "hahc-layer-count"), String(counts.uniqueParcels));
  assert.equal(extractSpanValue(indexHtml, "hahc-fpill-all"), String(counts.uniqueParcels));
  assert.equal(extractSpanValue(indexHtml, "hahc-fpill-active"), String(counts.activeAgendaParcels));
  assert.equal(extractSpanValue(indexHtml, "hahc-fpill-demo"), String(counts.demoParcels));
  assert.equal(extractSpanValue(indexHtml, "hahc-fpill-desig"), String(counts.designationParcels));
  assert.equal(extractSpanValue(indexHtml, "hahc-stat-active"), String(counts.activeAgendaParcels));
  assert.equal(extractSpanValue(indexHtml, "hahc-stat-total"), String(counts.totalFilings));
  assert.equal(extractSpanValue(indexHtml, "hahc-stat-approved"), String(counts.approvedCombined));
  assert.equal(extractSpanValue(indexHtml, "hahc-stat-denied"), String(counts.deniedAndDemo));
  assert.equal(extractSpanValue(indexHtml, "hahc-mpill-all"), String(counts.totalFilings));
  assert.equal(extractSpanValue(indexHtml, "hahc-mpill-active"), String(counts.activeItemsCount));
  assert.equal(extractSpanValue(indexHtml, "hahc-mpill-add"), String(counts.additionFilings));
  assert.equal(extractSpanValue(indexHtml, "hahc-mpill-new"), String(counts.newConstructionFilings));
  assert.equal(extractSpanValue(indexHtml, "hahc-mpill-demo"), String(counts.demoFilings));
  assert.equal(extractSpanValue(indexHtml, "hahc-mpill-desig"), String(counts.designationFilings));
  assert.equal(extractSpanValue(indexHtml, "hahc-mpill-denied"), String(counts.deniedOrCorFilings));
  assert.ok(
    indexHtml.includes(
      `HAHC Certificates of Appropriateness (${counts.totalFilings} filings / ${counts.uniqueParcels} parcels)`
    )
  );
});
