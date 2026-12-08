/**
 * Pure formatters for HAHC Certificate of Appropriateness (COA) & Landmark
 * Designation docket dates, coverage spans, outcome badges, PDF link labels,
 * and map overlay tooltip badges.
 */

export const MONTHS_LONG = Object.freeze([
  "January",
  "February",
  "March",
  "April",
  "May",
  "June",
  "July",
  "August",
  "September",
  "October",
  "November",
  "December",
]);

export const MONTHS_SHORT = Object.freeze([
  "Jan",
  "Feb",
  "Mar",
  "Apr",
  "May",
  "Jun",
  "Jul",
  "Aug",
  "Sep",
  "Oct",
  "Nov",
  "Dec",
]);

const DAYS_IN_MONTH = Object.freeze([31, 28, 31, 30, 31, 30, 31, 31, 30, 31, 30, 31]);

export const OUTCOME_BADGE_META = Object.freeze({
  approved_conditions: Object.freeze({
    cls: "approved_conditions",
    fallbackLabel: "Partial / Conditional Approval",
  }),
  approved_with_conditions: Object.freeze({
    cls: "approved_conditions",
    fallbackLabel: "Partial / Conditional Approval",
  }),
  denied_or_cor: Object.freeze({
    cls: "denied_or_cor",
    fallbackLabel: "Denied / COR",
  }),
  deferred: Object.freeze({
    cls: "deferred",
    fallbackLabel: "Deferred",
  }),
  approved: Object.freeze({
    cls: "approved",
    fallbackLabel: "Approved",
  }),
});

/**
 * Parse and calendar-validate an ISO YYYY-MM-DD date string.
 * Returns `{ year, monthIndex, day, iso }` or `null` when invalid.
 */
export function parseIsoYmd(isoDate) {
  const raw = String(isoDate || "").trim();
  const m = raw.match(/^(\d{4})-(\d{2})-(\d{2})$/);
  if (!m) return null;
  const year = Number(m[1]);
  const monthIndex = Number(m[2]) - 1;
  const day = Number(m[3]);
  if (monthIndex < 0 || monthIndex > 11) return null;
  const isLeap = (year % 4 === 0 && year % 100 !== 0) || year % 400 === 0;
  const maxDay = monthIndex === 1 && isLeap ? 29 : DAYS_IN_MONTH[monthIndex];
  if (day < 1 || day > maxDay) return null;
  return { year, monthIndex, day, iso: raw };
}

/**
 * Format an ISO meeting date into long ("December 10, 2026"),
 * short ("Dec 10, 2026"), or compact ("Dec '26") display text.
 */
export function formatHahcCycleDate(isoDate, { short = false, compact = false } = {}) {
  const raw = String(isoDate || "").trim();
  const parsed = parseIsoYmd(raw);
  if (!parsed) return raw;
  if (compact) {
    const yy = String(parsed.year).slice(-2);
    return `${MONTHS_SHORT[parsed.monthIndex]} '${yy}`;
  }
  const monthName = short ? MONTHS_SHORT[parsed.monthIndex] : MONTHS_LONG[parsed.monthIndex];
  return `${monthName} ${parsed.day}, ${parsed.year}`;
}

/**
 * Compute the dynamic "Month YYYY - Month YYYY" coverage span across parsed HAHC filings.
 */
export function formatHahcCoverageSpan(filings, currentCycleDate = "") {
  const validDates = [];
  for (const f of Array.isArray(filings) ? filings : []) {
    const parsed = parseIsoYmd(f?.meeting_date);
    if (parsed) validDates.push(parsed);
  }
  const cycleParsed = parseIsoYmd(currentCycleDate);
  if (cycleParsed) validDates.push(cycleParsed);
  if (!validDates.length) return "2024 - Present";

  validDates.sort((a, b) => a.iso.localeCompare(b.iso));
  const first = validDates[0];
  const last = validDates[validDates.length - 1];
  return `${MONTHS_LONG[first.monthIndex]} ${first.year} - ${MONTHS_LONG[last.monthIndex]} ${last.year}`;
}

/**
 * Normalize an HAHC filing outcome into its CSS badge class and display label.
 */
export function formatHahcOutcomeBadge(outcome, outcomeDetail, isActiveAgenda, meetingDate = "") {
  if (isActiveAgenda || outcome === "pending_agenda") {
    const dLabel = formatHahcCycleDate(meetingDate, { short: true });
    return {
      cls: "pending_agenda",
      label: dLabel ? `${dLabel} Active Agenda` : "Active Agenda",
    };
  }
  const meta = OUTCOME_BADGE_META[String(outcome || "").trim()] || OUTCOME_BADGE_META.approved;
  const det = String(outcomeDetail || "").trim();
  return {
    cls: meta.cls,
    label: det || meta.fallbackLabel,
  };
}

/**
 * Format the Agenda vs. Action Minutes PDF link label for a single HAHC filing.
 */
export function formatHahcDocumentLinkLabel(isActiveAgenda, meetingDate = "") {
  if (!isActiveAgenda) return "Action Minutes PDF";
  const shortDt = formatHahcCycleDate(meetingDate, { short: true });
  return `${shortDt ? `${shortDt} ` : ""}Agenda PDF`;
}

/**
 * Format the compact Permits tab badge label for a parcel on the active HAHC agenda.
 */
export function formatHahcActiveTabBadge(filings, currentCycleDate = "") {
  const activeFiling = Array.isArray(filings)
    ? filings.find((f) => f && f.is_active_agenda)
    : null;
  const compactDt = formatHahcCycleDate(activeFiling?.meeting_date || currentCycleDate, {
    compact: true,
  });
  return compactDt ? `${compactDt} HAHC` : "Active HAHC";
}

/**
 * Compute deduplicated summary counts for the HAHC sidebar and modal UI from a tracker payload.
 */
export function buildHahcSummaryCounts(payload, featureCount = 0) {
  const summary = payload?.summary || {};
  const cycle = payload?.current_cycle || {};
  const filings = Array.isArray(payload?.filings) ? payload.filings : [];
  const deniedOrDemoCount =
    summary.denied_or_demo_filings !== undefined
      ? Number(summary.denied_or_demo_filings)
      : filings.length > 0
      ? filings.filter(
          (f) => f && (f.outcome === "denied_or_cor" || f.app_category === "demolition_relocation")
        ).length
      : Number(summary.denied_or_cor_filings ?? 0) + Number(summary.demolition_relocation_filings ?? 0);

  return {
    uniqueParcels: Number(summary.unique_parcels ?? featureCount ?? 0),
    totalFilings: Number(summary.total_filings ?? filings.length ?? 0),
    activeAgendaParcels: Number(summary.active_agenda_parcels ?? 0),
    activeItemsCount: Number(cycle.active_items_count ?? 0),
    approvedCombined:
      Number(summary.approved_filings ?? 0) + Number(summary.approved_conditions_filings ?? 0),
    deniedAndDemo: deniedOrDemoCount,
    demoParcels: Number(summary.demolition_relocation_parcels ?? summary.demolition_relocation_filings ?? 0),
    designationParcels: Number(summary.designation_parcels ?? summary.designation_filings ?? 0),
    additionFilings: Number(summary.addition_alteration_filings ?? 0),
    newConstructionFilings: Number(summary.new_construction_filings ?? 0),
    demoFilings: Number(summary.demolition_relocation_filings ?? 0),
    designationFilings: Number(summary.designation_filings ?? 0),
    deniedOrCorFilings: Number(summary.denied_or_cor_filings ?? 0),
    meetingsParsed: Number(summary.meetings_parsed ?? 0),
  };
}

/**
 * Format the hover tooltip badge text for an `hahc_coa_filings` map overlay feature.
 */
export function formatHahcOverlayTooltipBadge(props) {
  const p = props && typeof props === "object" ? props : {};
  if (p.has_active_agenda) {
    const shortDt = formatHahcCycleDate(p.latest_meeting_date, { short: true });
    return `HAHC Active Agenda${shortDt ? ` (${shortDt})` : ""}`;
  }
  const count = Number(p.filings_count) || 1;
  return `HAHC COA & Designations (${count} filing${count === 1 ? "" : "s"})`;
}
