import test from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";

import {
  CARRY_FORWARD_REVIEW_FIELDS,
  HCAD_PUBLIC_QUERY_OUT_FIELDS,
  HCAD_RESIDENTIAL_GRADE_OUT_FIELDS,
  excelSerialToIso,
  formatShortUsDate,
  formatLongUsDate,
  parseHcadAccountList,
  resolveMultiParcelBuildingTier,
  computeGeoJsonCentroid,
  resolveParcelsMetadataFromSources,
  classifyPlatItem,
  isPlatItemInQueueGroup,
  extractCanonicalNeighborhoods,
  buildOccurrenceKey,
  parseOccurrenceKey,
  normalizeContinuityPlatName,
  getCanonicalPlatAppIds,
  buildContinuityKeys,
  areContinuitySnapshotsCompatible,
  mergePlatReviewOverlay,
  linkCrossCycleHistory,
  propagatePlatReviewFieldsAcrossCycles,
  normalizeDeveloperEntityKey,
  buildWatchedDeveloperMap,
  extractHearingDateIso,
  hasHumanDossierContributions,
  stripCorporateSuffixCommas,
  cleanEntityListString,
  canonicalPropertyAddressKey,
  describeCycleMeetingAction,
  parsePcMinutesText,
  mergePlatItemsAcrossCycles,
  isBoilerplatePlatWhy,
  detectMaterialPlatChanges,
} from "../../app/js/platMonitorHelpers.js";

import {
  HISTORICAL_AUTO_SWEEP_MAX_AGE_DAYS,
  computeWatermarkState,
  filterActivityEvents,
  groupActivityEventsByProperty,
  synthesizeLiveMonitorEvents,
} from "../../app/js/activityLogHelpers.js";
import { buildPlatPolygonGeometry } from "../../app/js/mapController.js";

import {
  REMOVED_TIER3_TOMBSTONE,
  REMOVED_TIER4_TOMBSTONE,
  REMOVED_WATCHLIST_TOMBSTONE,
  ARCHIVED_TRACKER_STATUSES,
  isArchivedWatchlistStatus,
  isRemovedWatchlistTombstone,
  createWatchlistTombstone,
  isLegacyUnconfirmedPlatSeed,
  simplifySearchAddress,
  extractClerkLegalCopyTerms,
  escapeHtmlText,
  escapeXmlText,
  sanitizeExternalUrl,
  sanitizeExternalLink,
  sanitizeExternalLinksList,
  buildDefaultChecklist,
  findChecklistRow,
  buildAssistedPortalPillsModel,
  applyWatchlistDirectNeighborhoodEdit,
  normalizeWatchProperty,
  serializeWatchPropertyForSync,
  stringifyWatchPropertyForSheetCell,
  reconcileWatchlistProperty,
  mergeHydratedCloudWatchlistEntry,
  resolveLatestWatchlistSweepTimestamp,
  syncWatchlistTierToPlatReviews,
  syncPlatTierToWatchlist,
  sortWatchedProperties,
  parseCsvRfc4180,
  normalizeDondbHcadId,
  pointInGeoJsonGeometry,
  parseAndMatchDangerousBuildingsCsv,
  buildDangerousBuildingsNotificationText,
  evaluateWatchlistLikelyDemolished,
  graduateWatchlistPropertyToLost,
  normalizeEmbeddablePhotoUrl,
  sanitizePhotoUrl,
  buildCheckDeletionKey,
  updateChecklistEntryInProperty,
  rebuildFindingsLog,
  isCheckEntryDeleted,
  mergeDuplicateWatchlistPair,
  dedupeWatchlistProperties,
} from "../../app/js/watchlistSyncHelpers.js";

import {
  HcadViewportParcelClient,
  normalizeHcad13,
  quantizeViewportBbox,
  collectMinBuildingYearsByHcad,
  enrichParcelFeature,
  buildUnifiedParcelCollection,
  buildHcadAddressPrefixWhere,
  matchHcadParcelFeaturesByAddressQuery,
} from "../../app/js/hcadViewportParcels.js";

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);
const REPO_ROOT = path.resolve(__dirname, "..", "..");

test("UT-1: excelSerialToIso floors fractional 2:30 PM meeting serials without +1 day drift", () => {
  assert.equal(excelSerialToIso(46296.60417), "2026-10-01");
  assert.equal(excelSerialToIso(46310.60417), "2026-10-15");
  assert.equal(excelSerialToIso("46310.6041666667"), "2026-10-15");
  assert.equal(excelSerialToIso(46324.60417), "2026-10-29");
  assert.equal(excelSerialToIso(46310.0), "2026-10-15");
  assert.equal(excelSerialToIso(46310.99999), "2026-10-15");
  assert.equal(excelSerialToIso("10/15/2026"), "2026-10-15");
  assert.equal(excelSerialToIso("2026-10-29"), "2026-10-29");
  assert.equal(excelSerialToIso("TBD"), "");
  assert.equal(excelSerialToIso(""), "");
  assert.equal(excelSerialToIso(null), "");
  assert.equal(excelSerialToIso(NaN), "");
  assert.equal(formatShortUsDate("2026-10-15"), "10/15/2026");
  assert.equal(formatLongUsDate("2026-11-12", true), "Nov 12, 2026");
});

test("UT-2: Multi-building and multi-HCAD construction year aggregation picks min(year_built >= 1836)", () => {
  const parsed = parseHcadAccountList("152300000001; 0660450130001, 0660450130016");
  assert.deepEqual(parsed.hcadIds, [
    "0152300000001",
    "0660450130001",
    "0660450130016",
  ]);

  // Multi-building single parcel with 0/unknown + 1928 historic + 2005 garage -> 1928 (Tier 1)
  const res1928 = resolveMultiParcelBuildingTier([
    { hcad: "0410170020150", year_built: 0, all_years: [0, 1928, 2005] },
  ]);
  assert.equal(res1928.oldestYearBuilt, 1928);
  assert.equal(res1928.suggestedTier, "1");

  // Multi-building 1938 parcel: Tier 2 unflagged, Tier 1 when paired with variance/hearing flag
  const res1938Unflagged = resolveMultiParcelBuildingTier([
    { hcad: "0410170020151", year_built: 0, all_years: [0, 1938, 2005] },
  ]);
  assert.equal(res1938Unflagged.oldestYearBuilt, 1938);
  assert.equal(res1938Unflagged.suggestedTier, "2");

  const res1938Variance = resolveMultiParcelBuildingTier(
    [{ hcad: "0410170020151", year_built: 0, all_years: [0, 1938, 2005] }],
    { flags: ["variance"] }
  );
  assert.equal(res1938Variance.oldestYearBuilt, 1938);
  assert.equal(res1938Variance.suggestedTier, "1");

  // Pre-1836 bogus year ignored; 1968 retained -> Tier 2
  const res1968 = resolveMultiParcelBuildingTier([
    { hcad: "0660450130001", year_built: 1800, all_years: [1800, 1968] },
  ]);
  assert.equal(res1968.oldestYearBuilt, 1968);
  assert.equal(res1968.suggestedTier, "2");

  // Vacant [0, 0] -> oldestYearBuilt null/0 (no bogus 0 minimum)
  const resVacant = resolveMultiParcelBuildingTier([
    { hcad: "0999990000001", year_built: 0, all_years: [0, 0] },
  ]);
  assert.ok(!resVacant.oldestYearBuilt, "Vacant parcel must not report 0 or pre-1836 year");

  // Post-1976 modern parcel [1985, 2012] -> 1985 (empty suggestedTier when unflagged)
  const resModern = resolveMultiParcelBuildingTier([
    { hcad: "0888880000001", year_built: 2012, all_years: [1985, 2012] },
  ]);
  assert.equal(resModern.oldestYearBuilt, 1985);
  assert.equal(resModern.suggestedTier, "");

  // Amerimex Motors multi-HCAD (1966 + 1964 across 2 accounts) -> 1964 (Tier 2)
  const amerimex = resolveMultiParcelBuildingTier([
    { hcad: "0660450130001", year_built: 1966, all_years: [1966] },
    { hcad: "0660450130016", year_built: 1964, all_years: [1964, 1978] },
  ]);
  assert.equal(amerimex.oldestYearBuilt, 1964);
  assert.equal(amerimex.suggestedTier, "2");

  // Curated overrides take precedence over raw HCAD year
  const withOverride = resolveMultiParcelBuildingTier(
    [{ hcad: "0152300000001", year_built: 1955, all_years: [1955] }],
    {
      curatedOverrides: {
        "0152300000001": { year_built: 1894, landmark_name: "John Henry Kirby Mansion" },
      },
    }
  );
  assert.equal(withOverride.oldestYearBuilt, 1894);
  assert.equal(withOverride.suggestedTier, "1");
});

test("UT-3: classifyPlatItem screens in blank-prevSub items with variances, hearings, DPVs, institutions, pre-1976 structures, permits, or designations", () => {
  const baseBlankPrevSub = {
    name: "Greenfield Reserve Sec 1",
    app: "2026-9900",
    type: "Class 2 subdivision plat (C2)",
    special: "",
    section: "A. Consent",
    city: "City",
    prevSub: "",
    superN: "ELDORADO / OATES PRAIRIE",
    hd: "",
    landUse: "Commercial",
    lots: "1",
    atlas: { earliestYearBuilt: 0, designations: [], hasActivePermit: false },
  };

  // Pure greenfield blank-prevSub Consent item with no triggers -> screened out with explicit reason
  const pureOut = classifyPlatItem(baseBlankPrevSub);
  assert.equal(pureOut.group, "out");
  assert.ok(
    typeof pureOut.reason === "string" && pureOut.reason.length > 0,
    "Screened-out items must expose human-readable screen-out reason"
  );
  assert.match(pureOut.reason, /no previous subdivision/i);

  // ETJ item -> group 'etj'
  const etjOut = classifyPlatItem({ ...baseBlankPrevSub, city: "ETJ" });
  assert.equal(etjOut.group, "etj");

  // Manual overrideScreenOut forces screened-out item back into 'check'
  const overridden = classifyPlatItem(baseBlankPrevSub, { overrideScreenOut: true });
  assert.equal(overridden.group, "check");

  // Each of these blank-prevSub exemptions MUST screen IN ('check' or 'designated'), never 'out':
  const mustScreenInCases = [
    {
      label: "Section D Variance with blank prevSub (Amerimex Motors pattern)",
      patch: { section: "D. Variances", special: "Variance" },
    },
    {
      label: "Section IV Establish Public Hearing / C3N with blank prevSub",
      patch: {
        section: "IV. Establish Public Hearing Date (Nov 12, 2026)",
        type: "Class 3 Replat with Public Hearing Notice (C3N)",
      },
    },
    {
      label: "Section K Development Plat Variance (DPV) with blank prevSub",
      patch: {
        app: "DPV-26073533",
        section: "K. Development Plat Variances",
        type: "Development Plat Variance (DPV)",
      },
    },
    {
      label: "Reconsideration of Requirement with blank prevSub",
      patch: { section: "F. Reconsideration of Requirements" },
    },
    {
      label: "Institutional church/chapel replat with blank prevSub",
      patch: { name: "First Baptist Chapel Reserve" },
    },
    {
      label: "Pre-1976 structure (1964) with blank prevSub",
      patch: { atlas: { earliestYearBuilt: 1964, designations: [], hasActivePermit: false } },
    },
    {
      label: "Active demolition/building permit alert with blank prevSub",
      patch: { atlas: { earliestYearBuilt: 0, designations: [], hasActivePermit: true } },
    },
    {
      label: "Landmark / Good Brick designation with blank prevSub",
      patch: {
        atlas: {
          earliestYearBuilt: 0,
          designations: ["Good Brick Award"],
          hasActivePermit: false,
        },
      },
    },
    {
      label: "City Historic District item",
      patch: { hd: "Houston Heights Historic District East" },
      expectedGroup: "designated",
    },
  ];

  for (const tc of mustScreenInCases) {
    const res = classifyPlatItem({ ...baseBlankPrevSub, ...tc.patch });
    const expected = tc.expectedGroup || "check";
    assert.equal(res.group, expected, `${tc.label} expected group '${expected}', got '${res.group}'`);
  }
});

test("UT-4: Hearing date extraction, noticePdf separation, and strict cross-cycle continuity keys", () => {
  assert.equal(
    extractHearingDateIso("Establish a public hearing date of Thursday, November 12, 2026"),
    "2026-11-12"
  );
  assert.equal(extractHearingDateIso("Public Hearing: October 29, 2026"), "2026-10-29");

  const occ = buildOccurrenceKey("2026-10-29", "2026-1659");
  assert.equal(occ, "2026-10-29::2026-1659");
  assert.deepEqual(parseOccurrenceKey(occ), { cycleKey: "2026-10-29", appNo: "2026-1659" });

  // Section numbers must be preserved so Sec 1 and Sec 2 never collide
  const sec1Name = normalizeContinuityPlatName("Oak Estates Sec 1 partial replat no 1");
  const sec2Name = normalizeContinuityPlatName("Oak Estates Sec 2 partial replat no 1");
  assert.notEqual(sec1Name, sec2Name);

  // Generic standalone names must NOT emit a name-based continuity key
  const genericKeys = buildContinuityKeys({ name: "Reserve A", app: "2026-9001", hcad: "" });
  assert.equal(
    genericKeys.some((k) => k.startsWith("name:")),
    false,
    "Generic standalone plat names must not produce false-merge name continuity keys"
  );

  // Link deferred Amerimex Motors across 10/15 -> 10/29 while keeping Sec 1 vs Sec 2 separate
  const cyclesMap = {
    "2026-10-15": {
      items: [
        {
          app: "2026-1610",
          name: "Amerimex Motors",
          hcad: "0660450130001; 0660450130016",
          section: "D. Variances",
        },
        { app: "2026-1611", name: "Oak Estates Sec 1", hcad: "", section: "A. Consent" },
      ],
      reviews: {
        "2026-1610": { tier: "2", why: "Deferred from Oct 15 variance review" },
      },
    },
    "2026-10-29": {
      items: [
        {
          app: "2026-1659",
          name: "Amerimex Motors partial replat no 1",
          hcad: "0660450130001; 0660450130016",
          section: "D. Variances",
        },
        { app: "2026-1660", name: "Oak Estates Sec 2", hcad: "", section: "A. Consent" },
      ],
      reviews: {},
    },
  };
  linkCrossCycleHistory(cyclesMap, ["2026-10-15", "2026-10-29"]);

  const amerimexOct29 = cyclesMap["2026-10-29"].items[0];
  assert.ok(
    Array.isArray(amerimexOct29.priorCycles) && amerimexOct29.priorCycles.length === 1,
    "Amerimex Motors on 10/29 must link back to its 10/15 prior appearance"
  );
  assert.equal(amerimexOct29.priorCycles[0].cycleKey, "2026-10-15");
  assert.equal(amerimexOct29.priorCycles[0].app, "2026-1610");

  const oakSec2Oct29 = cyclesMap["2026-10-29"].items[1];
  assert.equal(
    (oakSec2Oct29.priorCycles || []).length,
    0,
    "Oak Estates Sec 2 must not false-match Oak Estates Sec 1"
  );

  // Verify live plat_agenda_monitor.json Montrose Residences contract
  const platJson = JSON.parse(
    fs.readFileSync(path.join(REPO_ROOT, "app", "public", "data", "plat_agenda_monitor.json"), "utf8")
  );
  const oct29Items = platJson.cycles?.["2026-10-29"]?.items || [];
  const montroseRes = oct29Items.find((i) =>
    String(i.name || "").toLowerCase().includes("montrose residences")
  );
  assert.ok(montroseRes, "Montrose Residences must exist on the 2026-10-29 cycle");
  assert.equal(
    montroseRes.app,
    "2026-1585",
    "Montrose Residences must be C3N Subdivision Plat 2026-1585, not misclassified as DPV-2026-1585"
  );
  assert.equal(montroseRes.pdf, "", "Notice-only item Montrose Residences must have empty plat pdf");
  assert.match(montroseRes.noticePdf || "", /2026-1585_Montrose-Residences_PH\.pdf$/);
  assert.equal(montroseRes.hearingDateIso, "2026-11-12");
});

test("UT-5: simplifySearchAddress handles Houston street suffixes, units, bare condo numbers, and Saint/Avenue names", () => {
  const cases = [
    ["3827 Broadway St", "3827 Broadway"],
    ["2000 Smith St.", "2000 Smith"],
    ["530 Pierce St.", "530 Pierce"],
    ["910 Louisiana St Ste 400", "910 Louisiana"],
    ["909 TEXAS AVE 308", "909 TEXAS"],
    ["1 MAIN ST 562", "1 MAIN"],
    ["2100 St Emanuel St", "2100 St Emanuel"],
    ["1400 St Joseph Pkwy", "1400 St Joseph"],
    ["1200 Ave A", "1200 Ave A"],
    ["6500 Avenue J", "6500 Avenue J"],
    ["400 Park Way", "400 Park"],
  ];
  for (const [input, expected] of cases) {
    assert.equal(
      simplifySearchAddress(input),
      expected,
      `simplifySearchAddress(${JSON.stringify(input)}) mismatch`
    );
  }
});

test("UT-6 & MOD-2: extractClerkLegalCopyTerms delegates to clerkSearchHelpers.js across Lot/Block/Tract/Reserve/Abstract formats", () => {
  const hadley = extractClerkLegalCopyTerms("LT 12 BLK 34 HADLEY ADDITION");
  assert.equal(hadley.block, "34");
  assert.equal(hadley.subdivisionKeyword, "HADLEY");

  const kirby = extractClerkLegalCopyTerms("TRS 1-16 BLK 417 SSBB");
  assert.equal(kirby.block, "417");
  assert.equal(kirby.subdivisionKeyword, "SSBB");

  const norhill = extractClerkLegalCopyTerms("RES A BLK 1 NORTH NORHILL");
  assert.equal(norhill.block, "1");
  assert.equal(norhill.subdivisionFull, "NORTH NORHILL");
  assert.equal(norhill.subdivisionKeyword, "NORHILL");

  const abst1 = extractClerkLegalCopyTerms("ABST 696 O SMITH");
  assert.equal(abst1.block, "");
  assert.equal(abst1.subdivisionKeyword, "");
  assert.equal(abst1.abstract, "696");

  const abst2 = extractClerkLegalCopyTerms("TR 2A ABST 123 J AUSTIN");
  assert.equal(abst2.block, "");
  assert.equal(abst2.subdivisionKeyword, "");
  assert.equal(abst2.abstract, "123");

  const abst3 = extractClerkLegalCopyTerms("5.432 AC ABST 291 H & T C R R CO");
  assert.equal(abst3.block, "");
  assert.equal(abst3.subdivisionKeyword, "");
  assert.equal(abst3.abstract, "291");

  // MOD-2: Verify watchlistSyncHelpers.js imports directly from ./clerkSearchHelpers.js
  const wlSrc = fs.readFileSync(
    path.join(REPO_ROOT, "app", "js", "watchlistSyncHelpers.js"),
    "utf8"
  );
  assert.match(wlSrc, /from\s+["']\.\/clerkSearchHelpers\.js(?:\?v=[^"']+)?["']/);
});

test("UT-7 (F2-11 & DF-10): buildAssistedPortalPillsModel omits Watchlist copy clutter while preserving direct links on #5 (chk-05) and modal actions on #8/#13", () => {
  const kirbyProp = normalizeWatchProperty({
    id: "prop-kirby-mansion",
    propertyName: "John Henry Kirby Mansion",
    platProjectName: "Smith Street Plaza",
    address: "2000 Smith St.",
    secondaryAddresses: ["530 Pierce St."],
    hcadAccount: "0152300000001; 0152300000002",
    legalDescription: "TRS 1-16 BLK 417 SSBB",
    ownerOfRecord: "OB Texas Properties LLC",
    buyerRelatedEntities: "Smith St C Store LLC",
    designFirm: "Heights Engineering",
    lng: -95.374833,
    lat: 29.751432,
    searchTerms: {
      entities: [
        "Smith St C Store LLC",
        "OB Texas Properties LLC",
        "BTCM National Retail Operations LLC",
        "Kirby Block Holdings LLC",
      ],
      dbas: ["Brake Time"],
      officers: ["Omair Bashir"],
      legalKeywords: ["417", "SSBB"],
      altAddresses: ["530 Pierce St."],
      projectNumbers: ["26052089", "TABS2026022839"],
    },
  });

  // Zero kind === "copy" search-term buttons on ANY Watchlist checklist row (F2-11)
  for (const row of kirbyProp.checklist) {
    const pills = buildAssistedPortalPillsModel(kirbyProp, row);
    assert.equal(
      pills.some((p) => p.kind === "copy"),
      false,
      `${row.id} must not render copy-clutter pills on Property Watchlist`
    );
  }

  const p4 = buildAssistedPortalPillsModel(kirbyProp, findChecklistRow(kirbyProp.checklist, "chk-04"));
  assert.ok(p4.some((p) => p.kind === "link" && p.label.includes("Bizapedia") && p.href.includes("bizapedia.com")));

  // chk-05 must retain direct HCAD GIS Parcel Viewer links (never left blank when copy pills are removed)
  const p5 = buildAssistedPortalPillsModel(kirbyProp, findChecklistRow(kirbyProp.checklist, "chk-05"));
  assert.ok(
    p5.some((p) => p.kind === "link" && p.href === "https://arcweb.hcad.org/parcel-viewer-v2.0/?hcad_num=0152300000001"),
    "chk-05 must expose direct HCAD GIS Map link for 0152300000001"
  );
  assert.ok(
    p5.some((p) => p.kind === "link" && p.href === "https://arcweb.hcad.org/parcel-viewer-v2.0/?hcad_num=0152300000002"),
    "chk-05 must expose direct HCAD GIS Map link for 0152300000002"
  );

  // Workflow modal action triggers remain intact on chk-08 and chk-13
  const p8 = buildAssistedPortalPillsModel(kirbyProp, findChecklistRow(kirbyProp.checklist, "chk-08"));
  assert.ok(p8.some((p) => p.kind === "action" && p.action === "open-govqa-modal"));

  const p13 = buildAssistedPortalPillsModel(kirbyProp, findChecklistRow(kirbyProp.checklist, "chk-13"));
  assert.ok(p13.some((p) => p.kind === "action" && p.action === "open-dondb-modal"));
});

test("UT-8: Dangerous Buildings DONDB*.csv RFC-4180 parser, 13-digit HCAD zero-padding, scientific-notation warning, address_shards, and overlays PIP", async () => {
  assert.equal(normalizeDondbHcadId("152300000001").hcad, "0152300000001");
  const sci = normalizeDondbHcadId("1.523E+11");
  assert.equal(sci.hcad, "");
  assert.match(sci.warning, /Scientific notation/i);

  const poly = {
    type: "Polygon",
    coordinates: [
      [
        [-95.40, 29.74],
        [-95.36, 29.74],
        [-95.36, 29.77],
        [-95.40, 29.77],
        [-95.40, 29.74],
      ],
    ],
  };
  assert.equal(pointInGeoJsonGeometry(-95.38, 29.75, poly), true);
  assert.equal(pointInGeoJsonGeometry(-95.50, 29.75, poly), false);

  const sampleCsv = [
    "CaseNumber,Parcel.ParcelID,Parcel.ParcelName,Parcel.Section,Parcel.Area.Code,ProcessState.Code",
    'DB-2026-0001,152300000001,"2000   SMITH ST, HOUSTON",SEC-1,CENTRAL,OPEN_HEARING',
    'DB-2026-0002,1.523E+11,"1234   HADLEY   ST",SEC-2,CENTRAL,INSPECTION',
    'DB-2026-0003,,"4567   MODERN   PKWY",SEC-3,OUTER,CLOSED',
    'DB-2026-0004,0555550010001,"789   MIDCENTURY   AVE",SEC-4,INNER,NOTICE_SENT',
  ].join("\r\n");

  const grid = parseCsvRfc4180(sampleCsv);
  assert.equal(grid.length, 5);
  assert.equal(grid[1][2], "2000   SMITH ST, HOUSTON");

  const result = await parseAndMatchDangerousBuildingsCsv(sampleCsv, {
    watchedProperties: [
      {
        id: "prop-kirby-mansion",
        propertyName: "John Henry Kirby Mansion",
        address: "2000 Smith St.",
        hcadAccount: "0152300000001",
      },
    ],
    curatedOverrides: {
      "0555550010001": { year_built: 1954, address: "789 MIDCENTURY AVE" },
    },
    loadAddressShard: async (prefix2) => {
      if (prefix2 === "12") {
        return {
          "HADLEY ST": [["1234", -95.38, 29.75, 1922, "0222220010005", ""]],
        };
      }
      if (prefix2 === "45") {
        return {
          "MODERN PKWY": [["4567", -95.55, 29.85, 2008, "0999990010009", ""]],
        };
      }
      return {};
    },
    overlays: {
      historic_districts: {
        type: "FeatureCollection",
        features: [
          {
            type: "Feature",
            properties: { name: "Synthetic Midtown Historic District" },
            geometry: poly,
          },
        ],
      },
    },
  });

  assert.equal(result.totalRows, 4);
  assert.equal(result.warnings.length, 1);
  assert.match(result.warnings[0].warning, /Scientific notation/);
  assert.equal(result.tier1.length, 2, "Kirby Mansion (12-digit padded) and 1234 Hadley (1922 + HD PIP) must match Tier 1");
  assert.equal(result.tier2.length, 1, "1954 midcentury property must match Tier 2");
  assert.equal(result.nonHistoric.length, 1, "2008 outer-loop property must classify as nonHistoric");

  const summary = buildDangerousBuildingsNotificationText([...result.tier1, ...result.tier2]);
  assert.match(summary, /DB-2026-0001/);
  assert.match(summary, /0152300000001/);
  assert.match(summary, /DB-2026-0004/);
});

test("UT-9: URL scheme sanitization and HTML/XML escaping block XSS and XML corruption", () => {
  assert.equal(sanitizeExternalUrl("javascript:alert(1)"), "");
  assert.equal(sanitizeExternalUrl(" JAVASCRIPT:alert(document.cookie) "), "");
  assert.equal(sanitizeExternalUrl("data:text/html,<script>alert(1)</script>"), "");
  assert.equal(sanitizeExternalUrl("vbscript:msgbox(1)"), "");
  assert.equal(sanitizeExternalUrl("file:///etc/passwd"), "");
  assert.equal(
    sanitizeExternalUrl(
      "https://vo.ras.dshs.state.tx.us/datamart/notificationPrintAction.do?licId=2451374&mode=print"
    ),
    "https://vo.ras.dshs.state.tx.us/datamart/notificationPrintAction.do?licId=2451374&mode=print"
  );

  const cleanedList = sanitizeExternalLinksList([
    { label: "Attack", url: "javascript:evil()" },
    {
      label: 'DSHS & Co. <Report>',
      url: "https://vo.ras.dshs.state.tx.us/datamart/notificationPrintAction.do?licId=2451374&x=1",
    },
  ]);
  assert.equal(cleanedList.length, 1);
  assert.equal(
    escapeHtmlText(cleanedList[0].label),
    "DSHS &amp; Co. &lt;Report&gt;"
  );
  assert.equal(
    escapeXmlText(cleanedList[0].url),
    "https://vo.ras.dshs.state.tx.us/datamart/notificationPrintAction.do?licId=2451374&amp;x=1"
  );
  assert.equal(sanitizeExternalLink({ label: "Bad", url: "data:text/plain,hi" }), null);
});

test("UT-11 & SCH-2: 3-way Watchlist reconciliation preserves [AUTO-SWEEP], protects seeded searchTerms from legacy cloud rows, respects explicit deletions, and guards Tier 3 downgrades", async () => {
  // 1. Legacy cloud row WITHOUT searchTerms or driveLinks keys must NOT wipe staticProp's seeded searchTerms or driveLinks
  const staticKirby = {
    id: "prop-kirby-mansion",
    propertyName: "John Henry Kirby Mansion",
    address: "2000 Smith St.",
    hcadAccount: "0152300000001",
    tier: "1",
    tierConfirmed: true,
    lastAutoSweepAt: "2026-10-27T12:00:00Z",
    searchTerms: {
      entities: ["Smith St C Store LLC", "OB Texas Properties LLC"],
      dbas: ["Brake Time"],
      officers: ["Omair Bashir"],
      legalKeywords: ["417", "SSBB"],
      altAddresses: ["530 Pierce St."],
      projectNumbers: ["26052089", "26090093"],
    },
    driveLinks: [{ label: "Deed PDF", url: "https://drive.google.com/file/d/example1" }],
    checklist: buildDefaultChecklist("2000 Smith St.").map((r) =>
      r.id === "chk-14"
        ? {
            ...r,
            status: "Flagged",
            lastChecked: "2026-10-27",
            checks: [
              {
                date: "2026-10-27",
                source: "auto-sweep",
                result: "[AUTO-SWEEP] COH Permit #26090093 BLD DEMO/SEWER DISC at 2000 Smith St",
              },
            ],
          }
        : r
    ),
  };

  const legacyCloudSnapshot = {
    id: "prop-kirby-mansion",
    propertyName: "John Henry Kirby Mansion",
    address: "2000 Smith St.",
    hcadAccount: "0152300000001",
    architectEngineer: "Heights Engineering (Munir Ishaq, P.E.)",
    notes: "Staff phone call logged Oct 23.",
    updatedAt: "2026-10-23T18:00:00Z",
    // Intentionally omits searchTerms and driveLinks/documents (legacy Oct 23 schema)
    checklist: buildDefaultChecklist("2000 Smith St.").map((r) =>
      r.id === "chk-02"
        ? {
            ...r,
            status: "Complete",
            lastChecked: "2026-10-23",
            checks: [{ date: "2026-10-23", result: "Called broker; left voicemail" }],
          }
        : r
    ),
  };

  const mergedLegacy = reconcileWatchlistProperty(staticKirby, legacyCloudSnapshot, null);
  assert.equal(mergedLegacy.designFirm, "Heights Engineering (Munir Ishaq, P.E.)");
  assert.equal(mergedLegacy.architectEngineer, "Heights Engineering (Munir Ishaq, P.E.)");
  assert.ok(
    mergedLegacy.searchTerms.entities.includes("Smith St C Store LLC"),
    "Legacy cloud row without searchTerms key must NOT wipe static seeded snowball entities"
  );
  assert.ok(
    mergedLegacy.searchTerms.dbas.includes("Brake Time"),
    "Legacy cloud row without searchTerms key must NOT wipe static seeded snowball DBAs"
  );
  assert.equal(
    mergedLegacy.driveLinks.length,
    1,
    "Legacy cloud row without driveLinks/documents key must NOT wipe static Drive links"
  );
  assert.equal(
    findChecklistRow(mergedLegacy.checklist, "chk-02").status,
    "Complete",
    "Manual Complete status on chk-02 from cloud snapshot must survive"
  );
  const mergedChk14 = findChecklistRow(mergedLegacy.checklist, "chk-14");
  assert.equal(mergedChk14.status, "Flagged");
  assert.ok(
    mergedChk14.checks.some((c) => c.result.includes("26090093")),
    "Fresh [AUTO-SWEEP] finding on chk-14 must survive older cloud checklist snapshot"
  );

  // 2. Explicit human deletion of a snowball term & Drive link with newer timestamp MUST NOT resurrect
  const localExplicitDelete = {
    ...serializeWatchPropertyForSync(mergedLegacy, "Preservation Advocate", "2026-10-27T13:30:00Z"),
    searchTerms: {
      entities: ["OB Texas Properties LLC"],
      dbas: [],
      officers: ["Omair Bashir"],
      legalKeywords: ["417", "SSBB"],
      altAddresses: ["530 Pierce St."],
      projectNumbers: ["26052089", "26090093"],
    },
    searchTermsUpdatedAt: "2026-10-27T13:30:00Z",
    driveLinks: [],
    documents: [],
    driveLinksUpdatedAt: "2026-10-27T13:30:00Z",
  };
  const mergedAfterDelete = reconcileWatchlistProperty(
    staticKirby,
    legacyCloudSnapshot,
    localExplicitDelete
  );
  assert.deepEqual(mergedAfterDelete.searchTerms.entities, ["OB Texas Properties LLC"]);
  assert.deepEqual(mergedAfterDelete.searchTerms.dbas, []);
  assert.deepEqual(mergedAfterDelete.driveLinks, []);

  // 3. Tier 3 downgrade soft-archives when human contributions exist, and hard-removes when untouched
  // Include real pipeline-seeded legalDescription, chk-09 plat-seed with PDF links, and [AUTO-SWEEP] links
  const untouchedPlat = normalizeWatchProperty({
    id: "plat-2026-1700",
    sourcePlatApp: "2026-1700",
    address: "100 Blank Ave",
    legalDescription: "LT 1 BLK 2 MONTROSE",
    tier: "2",
    tierConfirmed: true,
    notes: "Auto-seeded plat review note",
    checklist: buildDefaultChecklist("100 Blank Ave").map((r) => {
      if (r.id === "chk-09") {
        return {
          ...r,
          status: "Flagged",
          lastChecked: "2026-10-29",
          checks: [
            {
              date: "2026-10-29",
              result: "Confirmed from 2026-10-29 Planning Commission Agenda (2026-1700 - C3N): Variance",
              source: "plat-seed",
              links: [{ label: "Public Hearing Notice PDF", url: "https://www.houstontx.gov/notice.pdf" }],
            },
          ],
        };
      }
      if (r.id === "chk-10") {
        return {
          ...r,
          status: "Flagged",
          lastAutoSweepAt: "2026-10-27T12:00:00Z",
          checks: [
            {
              date: "2026-08-21",
              discoveredAt: "2026-10-27",
              source: "auto-sweep",
              adverse: true,
              agencyRecordId: "tabs:TABS2026028478",
              result: "[AUTO-SWEEP] TDLR TABS #TABS2026028478: $1,000,000 New Construction",
              links: [{ label: "TDLR TABS2026028478", url: "https://www.tdlr.texas.gov/TABS/Search/Project/TABS2026028478" }],
            },
          ],
        };
      }
      return r;
    }),
  });
  assert.equal(untouchedPlat.appNo, "2026-1700", "sourcePlatApp must hydrate appNo");
  assert.equal(hasHumanDossierContributions(untouchedPlat), false);
  const removedRes = syncPlatTierToWatchlist([untouchedPlat], {
    appNo: "2026-1700",
    newTier: "3",
    nowIso: "2026-10-27T14:00:00Z",
  });
  assert.equal(removedRes.action, "removed");
  assert.equal(removedRes.watchedProperties.length, 0);

  // Tombstone blocks cloud/static resurrection until re-promoted
  const tombstoneProp = normalizeWatchProperty({
    ...untouchedPlat,
    tier: "3",
    tierConfirmed: false,
    trackerStatus: REMOVED_TIER3_TOMBSTONE,
    updatedAt: "2026-10-27T14:05:00Z",
  });
  assert.equal(
    reconcileWatchlistProperty(untouchedPlat, untouchedPlat, tombstoneProp),
    null,
    "Newer Removed (Tier 3) tombstone must prevent stale cloud/static snapshots from resurrecting"
  );

  // 4. Backdated adverse [AUTO-SWEEP] hit escalates To Do -> Flagged; manual Complete persists; newer sweep re-escalates
  const staticBackdatedAdverse = normalizeWatchProperty({
    id: "plat-DPV-26073533",
    sourcePlatApp: "DPV-26073533",
    address: "801 McGowen St",
    tier: "1",
    lastAutoSweepAt: "2026-10-27T12:00:00Z",
    checklist: buildDefaultChecklist("801 McGowen St").map((r) =>
      r.id === "chk-10"
        ? {
            ...r,
            status: "To Do",
            lastChecked: "",
            lastAutoSweepAt: "2026-10-27T12:00:00Z",
            checks: [
              {
                date: "2026-08-21",
                discoveredAt: "2026-10-27",
                source: "auto-sweep",
                adverse: true,
                agencyRecordId: "tabs:TABS2026028478",
                result: "[AUTO-SWEEP] TDLR TABS #TABS2026028478: $1,000,000 C Store With Gas Station",
              },
            ],
          }
        : r
    ),
  });
  const recInitial = reconcileWatchlistProperty(staticBackdatedAdverse, null, null);
  assert.equal(
    findChecklistRow(recInitial.checklist, "chk-10").status,
    "Flagged",
    "Backdated adverse TDLR TABS filing (2026-08-21 discovered 2026-10-27) must escalate To Do -> Flagged"
  );

  // Staff marks chk-10 Complete on 2026-10-27 -> persists across reconciliation
  const localResolved = normalizeWatchProperty({
    ...recInitial,
    updatedAt: "2026-10-27T15:00:00Z",
    humanEdited: true,
    checklist: recInitial.checklist.map((r) =>
      r.id === "chk-10"
        ? {
            ...r,
            status: "Complete",
            lastChecked: "2026-10-27",
            updatedAt: "2026-10-27T15:00:00Z",
            humanStatusEdited: true,
          }
        : r
    ),
  });
  assert.equal(
    findChecklistRow(localResolved.checklist, "chk-10").humanStatusEdited,
    true,
    "normalizeWatchProperty must preserve row.humanStatusEdited"
  );
  const recAfterComplete = reconcileWatchlistProperty(staticBackdatedAdverse, null, localResolved);
  assert.equal(
    findChecklistRow(recAfterComplete.checklist, "chk-10").status,
    "Complete",
    "Manual Complete status must NOT revert to Flagged on same-day reconciliation"
  );

  // Next-day 2026-10-28 sweep discovers a brand-new adverse filing -> re-escalates Complete -> Flagged
  const staticNextDayAdverse = normalizeWatchProperty({
    ...staticBackdatedAdverse,
    lastAutoSweepAt: "2026-10-28T12:00:00Z",
    checklist: staticBackdatedAdverse.checklist.map((r) =>
      r.id === "chk-10"
        ? {
            ...r,
            lastAutoSweepAt: "2026-10-28T12:00:00Z",
            checks: [
              ...r.checks,
              {
                date: "2026-10-28",
                discoveredAt: "2026-10-28",
                source: "auto-sweep",
                adverse: true,
                agencyRecordId: "tabs:TABS2026099999",
                result: "[AUTO-SWEEP] TDLR TABS #TABS2026099999: $500,000 Canopy Addition",
              },
            ],
          }
        : r
    ),
  });
  const recNextDay = reconcileWatchlistProperty(staticNextDayAdverse, null, localResolved);
  assert.equal(
    findChecklistRow(recNextDay.checklist, "chk-10").status,
    "Flagged",
    "Genuinely new adverse hit discovered after humanAckDate must re-escalate Complete -> Flagged"
  );

  // 5. HCAD normalizer consistency (#2 sub-building suffix & all-zero sentinel rejection) + colliding app:2026-1585 guard + Cloud CSV sync symmetry
  assert.equal(normalizeHcad13("0000000000000"), "");
  assert.equal(normalizeHcad13("0152300000001#2"), "0152300000001");
  assert.deepEqual(parseHcadAccountList("0000000000000, 0152300000001#2").hcadIds, ["0152300000001"]);
  assert.equal(normalizeDondbHcadId("0000000000000").hcad, "");
  assert.equal(normalizeDondbHcadId("0152300000001#2").hcad, "0152300000001");

  const collidingCycles = linkCrossCycleHistory({
    "2026-10-01": {
      items: [{ app: "2026-1585", name: "Montrose Vista Replat No 1", hcad: "0451110000009" }],
      reviews: {},
    },
    "2026-10-29": {
      items: [{ app: "2026-1585", name: "Montrose Residences", hcad: "0231440000010" }],
      reviews: {},
    },
  });
  assert.deepEqual(
    collidingCycles["2026-10-29"].items[0].priorCycles,
    [],
    "Colliding COH reference number 2026-1585 for distinct projects/HCADs must not merge priorCycles"
  );

  // Phase 1 Mode A: runtime parseCloudSheetSyncRows retired from watchlistSyncHelpers.js;
  // normalizeWatchProperty enriches normalized parcel fields and tombstone outcomes deterministically
  const watchlistSyncMod = await import("../../app/js/watchlistSyncHelpers.js");
  assert.equal(
    "parseCloudSheetSyncRows" in watchlistSyncMod,
    false,
    "Runtime parseCloudSheetSyncRows must remain retired from watchlistSyncHelpers.js in Phase 1"
  );
  const tombWatch = normalizeWatchProperty({
    id: "plat-2026-1700",
    tier: "3",
    trackerStatus: REMOVED_TIER3_TOMBSTONE,
    updatedAt: "2026-10-27T14:00:00Z",
  });
  assert.equal(isRemovedWatchlistTombstone(tombWatch), true);
  assert.equal(tombWatch.advocacyStatus, "closed");
  assert.equal(tombWatch.outcome, "not_relevant");
  assert.equal(tombWatch.attentionLevel, "record");

  const researchedPlat = normalizeWatchProperty({
    id: "plat-2026-1659",
    appNo: "2026-1659",
    address: "7115 Harrisburg Blvd",
    tier: "2",
    tierConfirmed: true,
    phPastActions: "Site visit logged; verified 1964 structure on corner parcel.",
    searchTerms: { entities: ["Amerimex Motors LLC"] },
  });
  assert.equal(hasHumanDossierContributions(researchedPlat), true);
  const archivedRes = syncPlatTierToWatchlist([researchedPlat], {
    appNo: "2026-1659",
    newTier: "3",
    nowIso: "2026-10-27T14:00:00Z",
  });
  assert.equal(archivedRes.action, "archived");
  assert.equal(archivedRes.watchedProperties[0].trackerStatus, "Archived (Tier 3)");

  // Sorting places active Tier 1 -> Tier 2 -> Archived (Tier 3)
  const sorted = sortWatchedProperties([
    archivedRes.watchedProperties[0],
    normalizeWatchProperty({ id: "p2", address: "500 Tier Two St", tier: "2" }),
    normalizeWatchProperty({ id: "p1", address: "900 Tier One St", tier: "1" }),
  ]);
  assert.deepEqual(
    sorted.map((p) => p.id),
    ["p1", "p2", "plat-2026-1659"]
  );
});

test("UT-12 & MOD-3: HcadViewportParcelClient bbox caching, AbortSignal cancellation, maxRecordCount quadtree splitting, Pilot Core deduplication, and age/override enrichment", async () => {
  const q1 = quantizeViewportBbox({ west: -95.401, south: 29.741, east: -95.381, north: 29.759 }, 0.004);
  const q2 = quantizeViewportBbox({ west: -95.4005, south: 29.7412, east: -95.3812, north: 29.7588 }, 0.004);
  assert.equal(q1.key, q2.key, "Minor viewport jitter within quantized grid must share cache key");

  let fetchCalls = 0;
  let abortedCount = 0;
  const polyGeom = {
    type: "Polygon",
    coordinates: [
      [
        [-95.39, 29.75],
        [-95.389, 29.75],
        [-95.389, 29.751],
        [-95.39, 29.751],
        [-95.39, 29.75],
      ],
    ],
  };

  // Stub fetch: first test cancellation + caching, then test maxRecordCount quadtree splitting
  const slowThenFastFetch = (url, { signal } = {}) =>
    new Promise((resolve, reject) => {
      fetchCalls += 1;
      const callNo = fetchCalls;
      if (signal) {
        signal.addEventListener("abort", () => {
          abortedCount += 1;
          const err = new Error("The operation was aborted");
          err.name = "AbortError";
          reject(err);
        });
      }
      setTimeout(() => {
        resolve({
          ok: true,
          status: 200,
          json: async () => ({
            type: "FeatureCollection",
            features: [
              {
                type: "Feature",
                properties: {
                  HCAD_NUM: `041017002000${callNo}`,
                  address: "100 OUTER CORE ST",
                  state_class: "A1",
                },
                geometry: polyGeom,
              },
            ],
          }),
        });
      }, callNo === 1 ? 40 : 5);
    });

  const client = new HcadViewportParcelClient({
    fetchImpl: slowThenFastFetch,
    minFetchZoom: 15.0,
    maxRecordCount: 10,
  });

  // Below minFetchZoom -> zero network calls
  const lowZoom = await client.fetchForViewport({
    west: -95.4,
    south: 29.74,
    east: -95.38,
    north: 29.76,
    zoom: 13.5,
  });
  assert.equal(lowZoom.updated, false);
  assert.equal(fetchCalls, 0);

  // Start slow request A, immediately supersede with request B -> A aborted, B succeeds
  const pA = client.fetchForViewport({
    west: -95.40,
    south: 29.74,
    east: -95.38,
    north: 29.76,
    zoom: 15.5,
  });
  const pB = client.fetchForViewport({
    west: -95.50,
    south: 29.74,
    east: -95.48,
    north: 29.76,
    zoom: 15.5,
  });
  const [resA, resB] = await Promise.all([pA, pB]);
  assert.equal(resA.aborted, true);
  assert.equal(abortedCount, 1);
  assert.equal(resB.updated, true);

  // Repeat identical quantized viewport -> served from LRU cache without network call
  const callsBeforeCache = fetchCalls;
  const resCached = await client.fetchForViewport({
    west: -95.50,
    south: 29.74,
    east: -95.48,
    north: 29.76,
    zoom: 15.6,
  });
  assert.equal(resCached.fromCache, true);
  assert.equal(fetchCalls, callsBeforeCache);

  // Verify maxRecordCount truncation triggers 4-quadrant recursive split and deduplicates boundary parcels
  let splitCalls = 0;
  const splittingClient = new HcadViewportParcelClient({
    maxRecordCount: 2,
    maxSplitDepth: 1,
    fetchImpl: async () => {
      splitCalls += 1;
      const thisCall = splitCalls;
      if (thisCall === 1) {
        return {
          ok: true,
          json: async () => ({
            exceededTransferLimit: true,
            features: [
              { type: "Feature", properties: { HCAD_NUM: "0410170020101" }, geometry: polyGeom },
              { type: "Feature", properties: { HCAD_NUM: "0410170020102" }, geometry: polyGeom },
            ],
          }),
        };
      }
      return {
        ok: true,
        json: async () => ({
          exceededTransferLimit: false,
          features: [
            {
              type: "Feature",
              properties: { HCAD_NUM: `041017002010${thisCall}` },
              geometry: polyGeom,
            },
            // Shared boundary parcel returned by multiple quadrants -> must be deduplicated
            {
              type: "Feature",
              properties: { HCAD_NUM: "0410170020999" },
              geometry: polyGeom,
            },
          ],
        }),
      };
    },
  });
  const splitRes = await splittingClient.fetchForViewport({
    west: -95.44,
    south: 29.74,
    east: -95.40,
    north: 29.78,
    zoom: 15.5,
  });
  assert.equal(splitCalls, 5, "Parent truncated envelope + 4 child quadrants = 5 calls");
  assert.equal(splitRes.features.length, 5, "4 unique quadrant parcels + 1 deduplicated boundary parcel");

  // Verify Pilot Core deduplication, multi-building min(year_built >= 1836), wrapped overrides, 1840 decade normalization, and vacant year_built == 0
  const buildingYears = collectMinBuildingYearsByHcad([
    { properties: { hcad_num: "0410170020200", year_built: 0 } },
    { properties: { hcad_num: "0410170020200", year_built: 1926 } },
    { properties: { hcad_num: "0410170020200", year_built: 1998 } },
  ]);
  assert.equal(buildingYears.get("0410170020200").year_built, 1926);

  const unified = buildUnifiedParcelCollection({
    pilotFeatures: [
      {
        type: "Feature",
        properties: { hcad_num: "0152300000001", address: "2000 SMITH ST", year_built: 1894 },
        geometry: polyGeom,
      },
    ],
    dynamicRawFeatures: [
      // Duplicate of Pilot Core parcel -> must be excluded from dynamic additions
      {
        type: "Feature",
        properties: { HCAD_NUM: "152300000001", address: "2000 SMITH ST" },
        geometry: polyGeom,
      },
      // Multi-building outer-core parcel -> 1926
      {
        type: "Feature",
        properties: { HCAD_NUM: "0410170020200", address: "2200 OUTER ST", state_class: "A1" },
        geometry: polyGeom,
      },
      // Early Republic-era parcel via wrapped curatedOverrides -> 1847 -> decade 1840
      {
        type: "Feature",
        properties: { HCAD_NUM: "0410170020201", address: "300 REPUBLIC AVE", state_class: "F1" },
        geometry: polyGeom,
      },
      // Vacant outer-core lot -> year_built 0, decade 0, Vacant / Unimproved
      {
        type: "Feature",
        properties: { HCAD_NUM: "0410170020202", address: "0 VACANT LOT", state_class: "C1" },
        geometry: polyGeom,
      },
    ],
    buildingYearsByHcad: buildingYears,
    curatedOverrides: {
      overrides: {
        "0410170020201": { year_built: 1847, landmark_name: "Early Republic Structure" },
      },
    },
  });

  assert.equal(unified.features.length, 4, "Pilot Core parcel must appear once alongside 3 outer-core parcels");
  const byHcad = new Map(unified.features.map((f) => [normalizeHcad13(f.properties.hcad_num), f.properties]));
  assert.equal(byHcad.get("0410170020200").year_built, 1926);
  assert.equal(byHcad.get("0410170020200").decade, 1920);
  assert.equal(byHcad.get("0410170020201").year_built, 1847);
  assert.equal(byHcad.get("0410170020201").decade, 1840);
  assert.equal(byHcad.get("0410170020201").landmark_name, "Early Republic Structure");
  assert.equal(byHcad.get("0410170020202").year_built, 0);
  assert.equal(byHcad.get("0410170020202").use_category, "Vacant / Unimproved");
});

test("MOD-1, SCH-1, SCH-3, SCH-4, SCH-5: Modularity, multi-cycle schema, zero magic checklist indices, and confirmed-only Watchlist invariants", () => {
  // MOD-1: plat-monitor.html imports pure ES modules via <script type="module">
  const htmlSrc = fs.readFileSync(path.join(REPO_ROOT, "app", "plat-monitor.html"), "utf8");
  assert.match(htmlSrc, /<script\s+type=["']module["']>/);
  assert.match(htmlSrc, /from\s+["']\.\/js\/platMonitorHelpers\.js\?v=/);
  assert.match(htmlSrc, /from\s+["']\.\/js\/watchlistSyncHelpers\.js\?v=/);

  // SCH-3: Zero positional checklist[0..14] magic array indexing in plat-monitor.html or fetch_plat_and_watchlist.py
  const pySrc = fs.readFileSync(
    path.join(REPO_ROOT, "pipeline", "atlas_pipeline", "fetch_plat_and_watchlist.py"),
    "utf8"
  );
  assert.equal(/checklist\[\s*\d+\s*\]/.test(htmlSrc), false, "plat-monitor.html must use row.id, not checklist[N]");
  assert.equal(/checklist\[\s*\d+\s*\]/.test(pySrc), false, "fetch_plat_and_watchlist.py must use row['id'], not checklist[N]");

  // SCH-1: Multi-cycle plat_agenda_monitor.json preserves backward-compatible top-level keys + rolling cycles map
  const platData = JSON.parse(
    fs.readFileSync(path.join(REPO_ROOT, "app", "public", "data", "plat_agenda_monitor.json"), "utf8")
  );
  assert.ok(Array.isArray(platData.items) && platData.items.length > 0);
  assert.equal(typeof platData.meetingDate, "string");
  assert.equal(typeof platData.reviews, "object");
  assert.ok(platData.cycles && typeof platData.cycles === "object");
  assert.ok(
    Array.isArray(platData.cycleOrder) && platData.cycleOrder.length >= 3,
    `Expected at least 3 cycles in plat_agenda_monitor.json cycleOrder, got ${JSON.stringify(platData.cycleOrder)}`
  );
  assert.match(
    String(platData.cycleKey || ""),
    /^\d{4}-\d{2}-\d{2}$/,
    `Expected ISO cycleKey in plat_agenda_monitor.json, got ${platData.cycleKey}`
  );
  assert.ok(
    platData.cycles[platData.cycleKey] && Array.isArray(platData.cycles[platData.cycleKey].items) && platData.cycles[platData.cycleKey].items.length > 0,
    `Expected active cycle ${platData.cycleKey} with non-empty items in plat_agenda_monitor.json`
  );
  for (const cycleKey of platData.cycleOrder) {
    assert.match(cycleKey, /^\d{4}-\d{2}-\d{2}$/, `Invalid cycleKey ${cycleKey} in cycleOrder`);
    assert.ok(
      platData.cycles[cycleKey] && Array.isArray(platData.cycles[cycleKey].items),
      `Expected cycle ${cycleKey} with items array in plat_agenda_monitor.json`
    );
  }

  // SCH-4 & SCH-5: Phase 1 public property_watchlist.json ships strictly the sanitized 2.0-public-stub telemetry envelope
  const wlData = JSON.parse(
    fs.readFileSync(path.join(REPO_ROOT, "app", "public", "data", "property_watchlist.json"), "utf8")
  );
  assert.equal(wlData.schemaVersion, "2.0-public-stub");
  assert.equal(wlData.requiresAuth, true);
  assert.equal(wlData.primaryProperty, null);
  assert.deepEqual(wlData.watchedProperties, []);
  assert.ok(wlData.lastAutoSweepAt, "property_watchlist.json must record top-level lastAutoSweepAt");

  // Authenticated dossier normalization preserves Kirby Mansion snowball terms & perimeter altAddresses
  const kirby = normalizeWatchProperty({
    id: "prop-kirby-mansion",
    hcadAccount: "0152300000001",
    address: "2000 Smith St.",
    propertyName: "John Henry Kirby Mansion",
    tier: "1",
    tierConfirmed: true,
    searchTerms: {
      entities: ["Smith St C Store LLC", "OB Texas Properties LLC"],
      dbas: ["Brake Time"],
      altAddresses: ["530 Pierce St."],
    },
  });
  assert.equal(Array.isArray(kirby.checklist) && kirby.checklist.length, 15);
  assert.ok(
    kirby.searchTerms?.entities?.includes("Smith St C Store LLC") &&
      kirby.searchTerms?.entities?.includes("OB Texas Properties LLC"),
    "Kirby Mansion normalization must retain seeded snowball entities"
  );
  assert.ok(
    kirby.searchTerms?.dbas?.includes("Brake Time"),
    "Kirby Mansion normalization must retain seeded snowball DBAs"
  );
  assert.ok(
    kirby.searchTerms?.altAddresses?.includes("530 Pierce St."),
    "Kirby Mansion normalization must retain perimeter altAddresses"
  );
});

test("Pass #2 F2-03 & DF-2..DF-4: HCAD outFields sanity, tax-exempt church parcels (impr_val 0 + X class), confirmed vacant parcels vs unfound IDs, '0 BELLFORT AVE' skip, double-space cleanup, and polygon centroid", () => {
  assert.equal(/\byr_impr\b/.test(HCAD_PUBLIC_QUERY_OUT_FIELDS), false, "public_query outFields must NEVER request non-existent yr_impr");
  assert.match(HCAD_PUBLIC_QUERY_OUT_FIELDS, /\bstate_class\b/);
  assert.match(HCAD_PUBLIC_QUERY_OUT_FIELDS, /\bimpr_val\b/);
  assert.match(HCAD_RESIDENTIAL_GRADE_OUT_FIELDS, /\byear_impr\b/);

  // Irregular L-shaped polygon centroid differs from bbox midpoint and falls cleanly over polygon area
  const lPoly = {
    type: "Polygon",
    coordinates: [[
      [-95.40, 29.75],
      [-95.38, 29.75],
      [-95.38, 29.752],
      [-95.398, 29.752],
      [-95.398, 29.77],
      [-95.40, 29.77],
      [-95.40, 29.75],
    ]],
  };
  const cent = computeGeoJsonCentroid(lPoly);
  assert.ok(cent && Number.isFinite(cent[0]) && Number.isFinite(cent[1]));
  assert.ok(cent[0] < -95.39 && cent[1] < 29.76);

  // 1. Houston Chinese Church (0451910000150 [1981] & 0451910000296 [1983]) with impr_val: 0, state_class: "X3"
  // 2. Vacant parcel 0832860000011 (612 Peden St) with impr_val: 0, state_class: "C1" -> found: true, isVacant: true (NOT unfound!)
  // 3. West Bellfort Court (0972530000005 "0 BELLFORT AVE" vacant reserve + 0972530000010 "2915 W  BELLFORT AVE" 1992)
  // 4. Genuine bogus HCAD 9999999999999 -> unfoundHcads
  const arcgisMap = new Map([
    [
      "0451910000150",
      {
        address: "10305 S  MAIN ST",
        imprVal: 0,
        landVal: 1850000,
        stateClass: "X3",
        yearBuilt: 0,
        allYears: [],
        owner: "HOUSTON CHINESE CHURCH",
        legalDescription: "TR 2B ABST 212",
        lng: -95.419,
        lat: 29.671,
      },
    ],
    [
      "0451910000296",
      {
        address: "10315 S MAIN ST",
        imprVal: 0,
        landVal: 950000,
        stateClass: "X3",
        yearBuilt: 0,
        allYears: [],
        owner: "HOUSTON CHINESE CHURCH",
        lng: -95.418,
        lat: 29.670,
      },
    ],
    [
      "0832860000011",
      {
        address: "612 PEDEN ST",
        imprVal: 0,
        landVal: 420000,
        stateClass: "C1",
        yearBuilt: 0,
        allYears: [],
        owner: "PEDEN TRACT LLC",
        lng: -95.388,
        lat: 29.749,
      },
    ],
    [
      "0972530000005",
      {
        address: "0 BELLFORT AVE",
        imprVal: 0,
        landVal: 80000,
        stateClass: "C1",
        yearBuilt: 0,
        allYears: [],
      },
    ],
    [
      "0972530000010",
      {
        address: "2915 W  BELLFORT AVE",
        imprVal: 325000,
        landVal: 210000,
        stateClass: "F1",
        yearBuilt: 1992,
        allYears: [1992],
      },
    ],
  ]);

  const localHcadMap = new Map([
    [
      "0451910000150",
      { address: "10305 S MAIN ST", yearBuilt: 1981, allYears: [1981], lng: -95.419, lat: 29.671 },
    ],
    [
      "0451910000296",
      { address: "10315 S MAIN ST", yearBuilt: 1983, allYears: [1983], lng: -95.418, lat: 29.670 },
    ],
  ]);

  // Tax-exempt church check
  const churchRes = resolveParcelsMetadataFromSources(["0451910000150", "0451910000296"], {
    arcgisMap,
    localHcadMap,
  });
  assert.equal(churchRes.unfoundHcads.length, 0);
  assert.equal(churchRes.parcels.length, 2);
  assert.equal(churchRes.parcels[0].isTaxExempt, true);
  assert.equal(churchRes.parcels[0].isVacant, false, "Tax-exempt parcel with local footprint year must NEVER be forced vacant");
  const churchTier = resolveMultiParcelBuildingTier(churchRes.parcels, { flags: ["replat"] });
  assert.equal(churchTier.earliestYearBuilt, 1981);
  assert.deepEqual(churchTier.allParcelYears, [1981, 1983]);
  assert.equal(churchTier.primaryAddress, "10305 S MAIN ST");

  // Vacant Peden + bogus HCAD distinction
  const pedenRes = resolveParcelsMetadataFromSources(["0832860000011", "9999999999999"], {
    arcgisMap,
    localHcadMap,
  });
  assert.deepEqual(pedenRes.unfoundHcads, ["9999999999999"]);
  assert.equal(pedenRes.parcels.length, 1);
  assert.equal(pedenRes.parcels[0].hcad, "0832860000011");
  assert.equal(pedenRes.parcels[0].found, true);
  assert.equal(pedenRes.parcels[0].isVacant, true);
  const pedenTier = resolveMultiParcelBuildingTier(pedenRes.parcels, { flags: ["replat"] });
  assert.equal(pedenTier.earliestYearBuilt, 0);
  assert.equal(pedenTier.primaryAddress, "612 PEDEN ST");
  assert.equal(pedenTier.suggestedTier, "3");

  // West Bellfort Court: "0 BELLFORT AVE" ignored + "2915 W  BELLFORT AVE" double space collapsed
  const bellfortRes = resolveParcelsMetadataFromSources(["0972530000005", "0972530000010"], {
    arcgisMap,
    localHcadMap: new Map(),
  });
  const bellfortTier = resolveMultiParcelBuildingTier(bellfortRes.parcels, { flags: ["replat"] });
  assert.equal(bellfortTier.primaryAddress, "2915 W BELLFORT AVE");
  assert.equal(bellfortTier.earliestYearBuilt, 1992);
});

test("Pass #2 F2-01, F2-02, DF-1 & DF-6: unconfirmed seed purge, Watchlist removal tombstone persistence vs re-promotion, and cross-cycle tier sync", () => {
  // DF-1: Pre-normalized legacy raw seed with no tierConfirmed must be flagged; explicit tierConfirmed or human edits kept
  assert.equal(
    isLegacyUnconfirmedPlatSeed({ id: "plat-DPV-26073533", appNo: "DPV-26073533", tier: "2" }),
    true
  );
  assert.equal(
    isLegacyUnconfirmedPlatSeed({ id: "plat-2026-1585", appNo: "2026-1585", tier: "1", source: "plat_seed" }),
    true
  );
  assert.equal(
    isLegacyUnconfirmedPlatSeed({ id: "plat-2026-9001", appNo: "2026-9001", tier: "1", tierConfirmed: true }),
    false
  );
  assert.equal(
    isLegacyUnconfirmedPlatSeed({ id: "prop-kirby-mansion", propertyName: "Kirby Mansion", tier: "1" }),
    false
  );

  // isLegacyUnconfirmedPlatSeed purges unconfirmed plat seeds while preserving confirmed staff rows
  assert.equal(
    isLegacyUnconfirmedPlatSeed({ id: "plat-DPV-26073533", appNo: "DPV-26073533", tier: "2" }),
    true,
    "isLegacyUnconfirmedPlatSeed must drop legacy unconfirmed plat seeds automatically"
  );
  const confirmedStaffRow = normalizeWatchProperty({
    id: "plat-2026-9001",
    appNo: "2026-9001",
    tier: "1",
    tierConfirmed: true,
    humanEdited: true,
  });
  assert.equal(isLegacyUnconfirmedPlatSeed(confirmedStaffRow), false);
  assert.equal(confirmedStaffRow.tierConfirmed, true);

  // mergePlatReviewOverlay blocks stale address/HCAD resurrection on retracted baseline seeds unless humanEditedFields proves staff edit
  const mergedStale = mergePlatReviewOverlay(
    { tier: "3", tierConfirmed: false },
    { tier: "2", address: "2603 Milam St", hcad: "0332370000005", yearBuilt: "1940" },
    { appNo: "DPV-26073533" }
  );
  assert.equal(mergedStale.address || "", "");
  assert.equal(mergedStale.hcad || "", "");

  const mergedHuman = mergePlatReviewOverlay(
    { tier: "3", tierConfirmed: false },
    { tier: "1", tierConfirmed: true, address: "801 McGowen St", humanEditedFields: ["address", "tier"] },
    { appNo: "DPV-26073533" }
  );
  assert.equal(mergedHuman.address, "801 McGowen St");
  assert.equal(mergedHuman.tier, "1");

  // Permanent removal tombstone (F2-02) stays hidden against static sweeps unless explicitly re-promoted later (T2 > T1)
  const dossier = normalizeWatchProperty({
    id: "plat-2026-4444",
    appNo: "2026-4444",
    propertyName: "Test Bungalow",
    address: "1100 Heights Blvd",
    hcadAccount: "0200010000009",
    tier: "1",
    tierConfirmed: true,
    broker: "Jane Broker (CBRE)",
    updatedAt: "2026-10-28T10:00:00Z",
  });
  assert.equal(dossier.broker, "Jane Broker (CBRE)");
  assert.equal(hasHumanDossierContributions(dossier), true);

  const tombstone = createWatchlistTombstone(dossier, {
    status: REMOVED_WATCHLIST_TOMBSTONE,
    tier: "3",
    updatedBy: "advocate@preservationhouston.org",
    nowIso: "2026-10-29T15:00:00Z",
  });
  assert.equal(isRemovedWatchlistTombstone(tombstone), true);
  assert.equal(
    reconcileWatchlistProperty(
      { ...dossier, lastAutoSweepAt: "2026-10-30T12:00:00Z", updatedAt: "2026-10-28T10:00:00Z" },
      tombstone,
      null
    ),
    null,
    "Removed from Watchlist tombstone must suppress static sweep resurrection"
  );

  const repromoted = normalizeWatchProperty({
    ...dossier,
    tier: "2",
    trackerStatus: "Monitoring",
    removedFromWatchlist: false,
    tierConfirmed: true,
    updatedAt: "2026-10-31T09:00:00Z",
  });
  const revived = reconcileWatchlistProperty(null, tombstone, repromoted);
  assert.ok(revived, "Explicit later re-promotion (T2 > T1) must revive dossier cleanly");
  assert.equal(revived.tier, "2");
  assert.equal(isRemovedWatchlistTombstone(revived), false);

  // Two-way Watchlist -> Biweekly Monitor sync across cycles (F2-01)
  const cycles = {
    "2026-10-15": {
      items: [{ app: "2026-1718", name: "Heights Annex", hcad: "0201650000011; 0201650000024", address: "" }],
      reviews: { "2026-1718": { tier: "1", tierConfirmed: true } },
    },
    "2026-10-29": {
      items: [{ app: "PH-131", linkedAppNo: "2026-1718", name: "Heights Annex partial replat no 1", hcad: "0201650000011; 0201650000024", address: "" }],
      reviews: { "PH-131": { tier: "1", tierConfirmed: true } },
    },
  };
  const { touched } = syncWatchlistTierToPlatReviews({
    cycles,
    prop: { appNo: "2026-1718", hcadAccount: "0201650000011; 0201650000024", address: "440 Heights Blvd" },
    newTier: "3",
    nowIso: "2026-10-29T18:00:00Z",
  });
  assert.equal(touched.length, 2, "Tier change on Watchlist must propagate to ALL matching cycle occurrences including linked PH notices");
  assert.equal(cycles["2026-10-15"].reviews["2026-1718"].tier, "3");
  assert.equal(cycles["2026-10-29"].reviews["PH-131"].tier, "3");
});

test("Pass #2 F2-08, F2-10, DF-7 & DF-8: full 10-field non-destructive carry-forward (including waitingState), placeholder/recycled app ID guards, and confirmed-only Watched Developer provenance", () => {
  assert.deepEqual(CARRY_FORWARD_REVIEW_FIELDS, [
    "hcad",
    "address",
    "yearBuilt",
    "designation",
    "tier",
    "threatCategory",
    "why",
    "sources",
    "followup",
    "waitingState",
  ]);

  // Placeholder agenda slots like PH-131 and DPV-1 must NOT produce generic canonical IDs unless linkedAppNo is authentic
  assert.deepEqual(getCanonicalPlatAppIds({ app: "DPV-1" }), []);
  assert.deepEqual(getCanonicalPlatAppIds({ app: "PH-132" }), []);
  assert.deepEqual(getCanonicalPlatAppIds({ app: "PH-131", linkedAppNo: "2026-1718" }), ["2026-1718"]);
  assert.equal(
    areContinuitySnapshotsCompatible(["0231440000010"], "montrose vista", ["0231440000006"], "montrose residences"),
    false,
    "Disjoint HCAD parcels with unrelated plat names must reject recycled reference collisions"
  );

  // Full 9-field carry-forward with humanEditedFields protection
  const cycles = {
    "2026-10-15": {
      items: [{ app: "2026-1718", name: "Heights Annex", hcad: "0201650000011", developer: "Riverway Homes, LLC" }],
      reviews: {
        "2026-1718": {
          tier: "1",
          tierConfirmed: true,
          address: "440 Heights Blvd",
          yearBuilt: "1920",
          hcad: "0201650000011; 0201650000024",
          designation: "Contributing to district",
          threatCategory: "Development Pressure",
          why: "1920 craftsman bungalow at risk",
          sources: "HCAD card + Sanborn V4",
          followup: "Attend Nov 12 public hearing",
        },
      },
    },
    "2026-10-29": {
      items: [
        {
          app: "PH-131",
          linkedAppNo: "2026-1718",
          name: "Heights Annex partial replat no 1",
          hcad: "",
          developer: "Riverway Homes LLC",
        },
      ],
      reviews: {
        "PH-131": {
          followup: "Hearing speech already drafted by Preservation Advocate",
          humanEditedFields: ["followup"],
        },
      },
    },
  };
  linkCrossCycleHistory(cycles, ["2026-10-29", "2026-10-15"]);
  const phRev = cycles["2026-10-29"].reviews["PH-131"];
  assert.equal(phRev.tier, "1");
  assert.equal(phRev.address, "440 Heights Blvd");
  assert.equal(phRev.yearBuilt, "1920");
  assert.equal(phRev.hcad, "0201650000011; 0201650000024");
  assert.equal(phRev.designation, "Contributing to district");
  assert.equal(phRev.threatCategory, "Development Pressure");
  assert.equal(phRev.why, "1920 craftsman bungalow at risk");
  assert.equal(phRev.sources, "HCAD card + Sanborn V4");
  assert.equal(phRev.followup, "Hearing speech already drafted by Preservation Advocate", "humanEditedFields must protect newer manual notes");

  // Watched Developer matching: normalizes entity suffixes, blocks 1-word generic leftovers, ignores unconfirmed drafts & tombstones
  assert.equal(normalizeDeveloperEntityKey("Development LLC"), "");
  assert.equal(normalizeDeveloperEntityKey("Holdings, L.P."), "");
  assert.equal(normalizeDeveloperEntityKey("Riverway Homes, L.L.C."), "RIVERWAY HOMES");

  cycles["2026-10-15"].items.push({
    app: "2026-7777",
    name: "Draft Only Plat",
    developer: "Unconfirmed Builders Group LLC",
  });
  cycles["2026-10-15"].reviews["2026-7777"] = { tier: "2", tierConfirmed: false };

  const devMap = buildWatchedDeveloperMap({
    cycles,
    cycleOrder: ["2026-10-29", "2026-10-15"],
    watchedProperties: [
      {
        id: "prop-kirby-mansion",
        propertyName: "John Henry Kirby Mansion",
        address: "2000 Smith St.",
        tier: "1",
        tierConfirmed: true,
        trackerStatus: "Active / High Priority",
        ownerOfRecord: "OB Texas Properties LLC",
        buyerRelatedEntities: "Smith St C Store LLC",
      },
      {
        id: "plat-removed",
        propertyName: "Removed Property",
        tier: "3",
        tierConfirmed: true,
        trackerStatus: REMOVED_WATCHLIST_TOMBSTONE,
        removedFromWatchlist: true,
        developer: "Ghost Corp Ventures LLC",
      },
    ],
    isTombstoneFn: isRemovedWatchlistTombstone,
  });

  assert.equal(devMap.has("RIVERWAY HOMES"), true, "Confirmed Tier 1 cycle developer must be indexed");
  assert.equal(devMap.has("OB TEXAS PROPERTIES"), true, "Active Watchlist owner entity must be indexed");
  assert.equal(devMap.has("SMITH ST C STORE"), false, "buyerRelatedEntities alone must NOT pollute developer map unless owner/developer matches");
  assert.equal(devMap.has("UNCONFIRMED BUILDERS GROUP"), false, "Unconfirmed draft tier must NOT trigger Watched Developer flags");
  assert.equal(devMap.has("GHOST CORP VENTURES"), false, "Removed from Watchlist tombstone must NOT trigger Watched Developer flags");

  // F2-10 & DF-4: Vacant parcel address prefix SQL builder & client-side feature matcher (double-spaced directionals + normalizeHcad13)
  const whereScott = buildHcadAddressPrefixWhere("3346 Scott");
  assert.ok(whereScott && whereScott.where.includes("address LIKE '3346 SCOTT%'"));
  const whereBellfort = buildHcadAddressPrefixWhere("3050 W Bellfort");
  assert.ok(
    whereBellfort &&
      whereBellfort.where.includes("address LIKE '3050 W BELLFORT%'") &&
      whereBellfort.where.includes("address LIKE '3050 W  BELLFORT%'")
  );

  const scottMatches = matchHcadParcelFeaturesByAddressQuery(
    [
      {
        attributes: {
          HCAD_NUM: "1330170010001",
          owner: "SCOTT LAND LLC",
          address: "3346 SCOTT ST",
          state_class: "C2",
          impr_val: 0,
        },
        geometry: {
          rings: [
            [
              [-95.3518, 29.7213],
              [-95.3515, 29.7213],
              [-95.3515, 29.7216],
              [-95.3518, 29.7216],
              [-95.3518, 29.7213],
            ],
          ],
        },
      },
      {
        properties: {
          HCAD_NUM: "0972530000010",
          owner: "BELLFORT LLC",
          address: "3050 W  BELLFORT AVE",
          state_class: "C1",
          impr_val: 0,
        },
        geometry: {
          type: "Polygon",
          coordinates: [
            [
              [-95.442, 29.674],
              [-95.441, 29.674],
              [-95.441, 29.675],
              [-95.442, 29.675],
              [-95.442, 29.674],
            ],
          ],
        },
      },
    ],
    "3346 Scott"
  );
  assert.equal(scottMatches.length, 1);
  assert.equal(scottMatches[0].hcadNum, "1330170010001");
  assert.equal(scottMatches[0].feature.properties.hcad_num, "1330170010001");
  assert.equal(scottMatches[0].feature.properties.use_category, "Vacant / Unimproved");
});

test("Watchlist Likely-Demolished Detector, graduateWatchlistPropertyToLost, and John Henry Kirby Mansion (1894-2026) Lost Houston graduation", () => {
  // 1. Active property with elapsed TX DSHS asbestos abatement end date (chk-15) + chk-14 demolition permit triggers likelyDemolished
  const activeThreatProp = normalizeWatchProperty({
    id: "prop-demo-test",
    propertyName: "Historic Test House",
    address: "2000 Smith St.",
    hcadAccount: "0152300000001",
    tier: "1",
    tierConfirmed: true,
    trackerStatus: "Active / High Priority",
    keyDates: {
      asbestosAbatementWindow: "2026-10-27 to 2026-11-06",
    },
    checklist: buildDefaultChecklist("2000 Smith St.").map((r) => {
      if (r.id === "chk-14") {
        return {
          ...r,
          status: "Flagged",
          checks: [
            {
              date: "2026-09-22",
              source: "manual",
              result: "no demo permit",
            },
            {
              date: "2026-10-30",
              source: "auto-sweep",
              adverse: true,
              result:
                "[AUTO-SWEEP] COH Permit #26090093 (SD Demolition): Stage 2 Demolition Permit issued 2026-10-30.",
            },
          ],
        };
      }
      if (r.id === "chk-15") {
        return {
          ...r,
          status: "Flagged",
          checks: [
            {
              date: "2026-10-13",
              source: "auto-sweep",
              adverse: true,
              result:
                "[AUTO-SWEEP] TX DSHS Asbestos Abatement Notification #2026005825: 5,010 sq ft RACM scheduled 2026-10-27 to 2026-11-06.",
            },
          ],
        };
      }
      return r;
    }),
  });

  // Baseline "no demo permit" alone must never trigger likelyDemolished even after abatement end date
  const baselineOnlyProp = normalizeWatchProperty({
    ...activeThreatProp,
    checklist: buildDefaultChecklist("2000 Smith St.").map((r) =>
      r.id === "chk-14"
        ? { ...r, checks: [{ date: "2026-10-05", result: "no demo permit" }] }
        : r
    ),
  });
  assert.equal(evaluateWatchlistLikelyDemolished(baselineOnlyProp, "2026-11-10").likelyDemolished, false);

  const evalBeforeEnd = evaluateWatchlistLikelyDemolished(activeThreatProp, "2026-10-28");
  assert.equal(
    evalBeforeEnd.likelyDemolished,
    false,
    "Before abatement end date and without concurrent 311 Dangerous Buildings demolition complaint, detector must wait"
  );

  const evalAfterEnd = evaluateWatchlistLikelyDemolished(activeThreatProp, "2026-11-07");
  assert.equal(evalAfterEnd.likelyDemolished, true, "After TX DSHS abatement window elapses, detector must flag for review");
  assert.match(evalAfterEnd.reason, /2026-11-06/);
  assert.match(evalAfterEnd.reason, /Demolition permit activity/);

  // 2. Graduating property to Lost sets trackerStatus='Lost', demolishedDate, lostHoustonId, and resolves chk-13, chk-14, and chk-15
  const graduated = graduateWatchlistPropertyToLost(activeThreatProp, {
    demolishedDate: "2026-11-02",
    lostHoustonId: "lost_kirby_mansion_1894",
    summaryNote: "Structure completely demolished by November 2, 2026.",
    reviewer: "Preservation Advocate",
    nowIso: "2026-11-10T15:00:00Z",
  });
  assert.equal(graduated.trackerStatus, "Lost");
  assert.equal(graduated.demolishedDate, "2026-11-02");
  assert.equal(graduated.lostHoustonId, "lost_kirby_mansion_1894");
  assert.equal(graduated.likelyDemolishedReviewNeeded, false);
  assert.equal(findChecklistRow(graduated.checklist, "chk-13").status, "Complete");
  assert.equal(findChecklistRow(graduated.checklist, "chk-14").status, "Complete");
  assert.equal(findChecklistRow(graduated.checklist, "chk-15").status, "Complete");

  // Once trackerStatus === "Lost", detector returns likelyDemolished: false
  assert.equal(evaluateWatchlistLikelyDemolished(graduated, "2026-11-10").likelyDemolished, false);

  // reconcileWatchlistProperty clears likelyDemolishedReviewNeeded for Archived (Tier 3) or Saved properties
  const reconciledArchived = reconcileWatchlistProperty(
    { ...activeThreatProp, likelyDemolishedReviewNeeded: true, likelyDemolishedReason: "test" },
    null,
    { ...activeThreatProp, trackerStatus: "Archived (Tier 3)", updatedAt: "2026-11-10T16:00:00Z", humanEdited: true }
  );
  assert.equal(reconciledArchived.likelyDemolishedReviewNeeded, false);
  assert.equal(reconciledArchived.likelyDemolishedReason, "");

  // 3. sortWatchedProperties places active Tier 1 -> active Tier 2 -> Lost -> Archived (Tier 3)
  const sortedWithLost = sortWatchedProperties([
    normalizeWatchProperty({
      id: "p-archived",
      address: "100 Archived St",
      tier: "3",
      trackerStatus: "Archived (Tier 3)",
    }),
    graduated,
    normalizeWatchProperty({ id: "p-active-2", address: "200 Active St", tier: "2" }),
    normalizeWatchProperty({ id: "p-active-1", address: "300 Active St", tier: "1" }),
  ]);
  assert.deepEqual(
    sortedWithLost.map((p) => p.id),
    ["p-active-1", "p-active-2", "prop-demo-test", "p-archived"]
  );

  // 4. Verify John Henry Kirby Mansion is graduated across overlays.json and active_permit_alerts.json while public property_watchlist.json stays sanitized
  const wlData = JSON.parse(
    fs.readFileSync(path.join(REPO_ROOT, "app", "public", "data", "property_watchlist.json"), "utf8")
  );
  assert.equal(wlData.requiresAuth, true);
  assert.deepEqual(wlData.watchedProperties, []);
  assert.equal(wlData.primaryProperty, null);

  const overlays = JSON.parse(
    fs.readFileSync(path.join(REPO_ROOT, "app", "public", "data", "overlays.json"), "utf8")
  );
  const kirbyLost = overlays.lost_houston.features.find(
    (f) => f.properties.id === "lost_kirby_mansion_1894"
  );
  assert.ok(kirbyLost, "lost_kirby_mansion_1894 must exist in overlays.json['lost_houston']");
  assert.equal(kirbyLost.properties.year_built, 1894);
  assert.equal(kirbyLost.properties.year_demolished, 2026);
  assert.equal(kirbyLost.properties.demolished_date, "2026-11-02");
  assert.match(kirbyLost.properties.architect, /^James Ruskin Bailey/);

  const alertsData = JSON.parse(
    fs.readFileSync(path.join(REPO_ROOT, "app", "public", "data", "active_permit_alerts.json"), "utf8")
  );
  const kirbyAlert = alertsData.alerts.find((a) => String(a.hcad_num).startsWith("0152300000001"));
  assert.ok(kirbyAlert, "0152300000001 must remain tracked in active_permit_alerts.json with demolished status");
  assert.equal(kirbyAlert.demolition_status, "demolished");
  assert.equal(kirbyAlert.is_demolished, true);
  assert.equal(kirbyAlert.demolished_date, "2026-11-02");
  assert.equal(kirbyAlert.lost_houston_id, "lost_kirby_mansion_1894");

  // 5. Verify reconcileWatchlistProperty preserves terminal Lost status and 0 Flagged rows even when merged with a stale Active cloud snapshot
  const kirbyWatch = graduateWatchlistPropertyToLost(
    normalizeWatchProperty({
      id: "prop-kirby-mansion",
      propertyName: "John Henry Kirby Mansion",
      address: "2000 Smith St.",
      hcadAccount: "0152300000001",
      tier: "1",
      trackerStatus: "Active / High Priority",
      checklist: buildDefaultChecklist("2000 Smith St.").map((r) =>
        ["chk-09", "chk-13", "chk-14", "chk-15"].includes(r.id)
          ? { ...r, status: "Flagged", updatedAt: "2026-10-30T00:16:59.853Z" }
          : r
      ),
    }),
    {
      demolishedDate: "2026-11-02",
      lostHoustonId: "lost_kirby_mansion_1894",
      nowIso: "2026-11-02T15:00:00Z",
    }
  );
  const staleActiveCloud = normalizeWatchProperty({
    ...kirbyWatch,
    trackerStatus: "Active / High Priority",
    demolishedDate: "",
    lostHoustonId: "",
    updatedAt: "2026-10-30T00:16:59.853Z",
    checklist: kirbyWatch.checklist.map((r) =>
      ["chk-09", "chk-13", "chk-14", "chk-15"].includes(r.id)
        ? { ...r, status: "Flagged", updatedAt: "2026-10-30T00:16:59.853Z" }
        : r
    ),
  });
  const reconciledKirby = reconcileWatchlistProperty(kirbyWatch, staleActiveCloud, null);
  assert.equal(reconciledKirby.trackerStatus, "Lost");
  assert.equal(reconciledKirby.demolishedDate, "2026-11-02");
  assert.equal(reconciledKirby.lostHoustonId, "lost_kirby_mansion_1894");
  assert.equal(reconciledKirby.likelyDemolishedReviewNeeded, false);
  assert.equal(
    reconciledKirby.checklist.filter((r) => r.status === "Flagged").length,
    0,
    "Graduated Lost property must have 0 Flagged checklist rows after reconciliation"
  );

  // 6. Verify app.js Lost Houston inspector uses _buildInspectorPermitAlertCardHtml (never nonexistent _buildInspectorPermitAlertHtml) and preserves wide-mode
  const appJsSrc = fs.readFileSync(path.join(REPO_ROOT, "app", "js", "app.js"), "utf8");
  assert.equal(
    appJsSrc.includes("_buildInspectorPermitAlertHtml("),
    false,
    "app.js must never call nonexistent _buildInspectorPermitAlertHtml"
  );
  assert.match(
    appJsSrc,
    /this\._buildInspectorPermitAlertCardHtml\(\s*lostAlert\b/,
    "app.js Lost Houston inspector must render permit alert card via _buildInspectorPermitAlertCardHtml"
  );
  assert.equal(
    appJsSrc.includes('!drawer.classList.contains("boundary-mode")'),
    false,
    "_syncInspectorLayoutControls must not strip wide-mode when boundary-mode is active"
  );
});

test("Pass #3 Feedback (F3-01..F3-12): LLC comma stripping, HCAD ownerOfRecord priority, duplicate Watchlist prevention & merge, All-Cycles cross-cycle agenda merge, PC minutes actions, check entry deletion tombstones, chk-04/chk-14 ordering, and photo/history fields", () => {
  // F3-08: Auto-delete commas preceding corporate suffixes so 'Cas Consultants, LLC' never splits into 'Cas Consultants' and 'LLC'
  assert.equal(stripCorporateSuffixCommas("Cas Consultants, LLC"), "Cas Consultants LLC");
  assert.equal(stripCorporateSuffixCommas("Heights Engineering, L.L.C."), "Heights Engineering L.L.C.");
  assert.equal(stripCorporateSuffixCommas("Pittsford Samuels, PLLC"), "Pittsford Samuels PLLC");
  assert.equal(
    cleanEntityListString("Refokas Holdings, LLC, Cas Consultants, LLC, LLC, Juan Castillo"),
    "Refokas Holdings LLC, Cas Consultants LLC, Juan Castillo"
  );

  // F3-07: Owner of record resolves from HCAD rather than copying civil engineer / developer from Plat Tracker
  assert.equal(
    normalizeWatchProperty({
      id: "plat-2026-1587",
      ownerOfRecord: "CAS Consultants, LLC",
      hcadOwner: "REFOKAS HOLDINGS LLC",
      developer: "CAS Consultants, LLC",
    }).ownerOfRecord,
    "REFOKAS HOLDINGS LLC"
  );
  assert.equal(
    normalizeWatchProperty({
      id: "prop-1792765948557",
      ownerOfRecord: "See HCAD Property Search",
      hcadOwner: "PARK PLACE METHODIST CHURCH",
      developer: "Heights Engineering LLC",
    }).ownerOfRecord,
    "PARK PLACE METHODIST CHURCH"
  );

  // F3-09 & F3-11: chk-04 top link is Comptroller Taxpayer Search with Franchise Tax second; chk-14 is in 'Plans & Use' right above chk-08
  const defaultChk = buildDefaultChecklist("2501 Canal St", "0231000000006");
  const chk04 = findChecklistRow(defaultChk, "chk-04");
  assert.equal(chk04.resourceUrl, "https://comptroller.texas.gov/taxes/sales/taxpayer-search.php");
  assert.equal(chk04.resourceLabel, "Comptroller Taxpayer Search");
  assert.equal(chk04.additionalResourceUrl, "https://comptroller.texas.gov/taxes/franchise/account-status/search");
  assert.equal(chk04.additionalResourceLabel, "Comptroller Franchise Tax Search");

  const idx14 = defaultChk.findIndex((r) => r.id === "chk-14");
  const idx08 = defaultChk.findIndex((r) => r.id === "chk-08");
  assert.ok(idx14 >= 0 && idx08 >= 0, "Both chk-14 and chk-08 must exist in default checklist");
  assert.equal(defaultChk[idx14].stage, "Plans & Use", "chk-14 must be in 'Plans & Use' stage");
  assert.equal(idx14 + 1, idx08, "chk-14 must appear immediately above chk-08 (ILMS)");

  // F3-05: Deleting a logged check entry removes it and records a deletedCheckKeys tombstone that blocks resurrection
  const propWithMistake = normalizeWatchProperty({
    id: "plat-2026-1587",
    address: "2501 CANAL ST",
    hcadAccount: "0231000000006, 0231000000007",
    hcadOwner: "REFOKAS HOLDINGS LLC",
    ownerOfRecord: "CAS Consultants, LLC",
    developer: "CAS Consultants, LLC",
    buyerRelatedEntities: "Refokas Holdings, LLC, CAS Consultants, LLC",
    tier: "1",
    tierConfirmed: true,
    checklist: defaultChk.map((r) =>
      r.id === "chk-14"
        ? {
            ...r,
            status: "In Progress",
            checks: [
              { date: "2026-11-13", result: "9/15/2026: Water/wastewater", loggedAt: "2026-11-13T01:50:18.562Z" },
              { date: "2026-09-15", result: "Water/wastewater permit issued", loggedAt: "2026-11-13T02:00:00.000Z" },
            ],
          }
        : r
    ),
  });
  assert.equal(propWithMistake.ownerOfRecord, "REFOKAS HOLDINGS LLC");
  assert.equal(propWithMistake.developer, "CAS Consultants LLC");
  assert.equal(propWithMistake.buyerRelatedEntities, "Refokas Holdings LLC, CAS Consultants LLC");

  const mistakeKey = buildCheckDeletionKey("chk-14", {
    date: "2026-11-13",
    result: "9/15/2026: Water/wastewater",
  });
  assert.equal(isCheckEntryDeleted("chk-14", { date: "2026-11-13", result: "9/15/2026: Water/wastewater" }, [mistakeKey]), true);
  const afterDelete = normalizeWatchProperty({
    ...propWithMistake,
    updatedAt: "2026-11-13T04:00:00.000Z",
    humanEdited: true,
    deletedCheckKeys: [mistakeKey],
    checklist: propWithMistake.checklist.map((r) =>
      r.id === "chk-14"
        ? { ...r, checks: r.checks.filter((c) => c.date !== "2026-11-13") }
        : r
    ),
  });
  const afterChk14 = findChecklistRow(afterDelete.checklist, "chk-14");
  assert.equal(afterChk14.checks.length, 1);
  assert.equal(afterChk14.checks[0].date, "2026-09-15");
  assert.ok(afterDelete.deletedCheckKeys.includes(mistakeKey));

  // Reconciling with a stale cloud snapshot that still has the deleted check must NOT resurrect it
  const reconciledNoResurrect = reconcileWatchlistProperty(propWithMistake, propWithMistake, afterDelete);
  const recChk14 = findChecklistRow(reconciledNoResurrect.checklist, "chk-14");
  assert.equal(recChk14.checks.length, 1);
  assert.equal(recChk14.checks[0].date, "2026-09-15");

  // F3-02: Prevent & merge duplicate Watchlist entries (manual prop-* + PC plat-* for 3827 Broadway, or multi-plat 1131 Vera Lou)
  const manualBroadway = normalizeWatchProperty({
    id: "prop-1792765948557",
    propertyName: "Park Place Methodist Church",
    address: "3827 Broadway St",
    hcadAccount: "0283120000009",
    ownerOfRecord: "Park Place Methodist Church",
    tier: "1",
    tierConfirmed: true,
    notes: "Manual research notes on 1949 church.",
    updatedAt: "2026-10-30T01:59:30.712Z",
  });
  const syncBroadwayRes = syncPlatTierToWatchlist([manualBroadway], {
    appNo: "2026-1302",
    newTier: "1",
    tierConfirmed: true,
    cycleKey: "2026-10-01",
    platItem: {
      app: "2026-1302",
      name: "Reserves at Park Place",
      developer: "Heights Engineering, LLC",
      hcad: "0283120000009",
      atlas: {
        primaryAddress: "3827 BROADWAY ST",
        owner: "PARK PLACE METHODIST CHURCH",
        earliestYearBuilt: 1949,
      },
    },
    review: { tier: "1", tierConfirmed: true, notes: "PC cycle note" },
    nowIso: "2026-11-13T05:00:00.000Z",
  });
  assert.equal(syncBroadwayRes.watchedProperties.length, 1, "Promoting 3827 Broadway from PC review must update existing prop-* entry instead of creating a duplicate");
  assert.equal(syncBroadwayRes.watchedProperties[0].id, "prop-1792765948557");
  assert.equal(syncBroadwayRes.watchedProperties[0].developer, "Heights Engineering LLC");
  assert.equal(syncBroadwayRes.watchedProperties[0].ownerOfRecord, "Park Place Methodist Church");

  const dupPlatBroadway = normalizeWatchProperty({
    id: "plat-2026-1302",
    appNo: "2026-1302",
    propertyName: "Reserves at Park Place",
    address: "3827 BROADWAY ST",
    hcadAccount: "0283120000009",
    ownerOfRecord: "Heights Engineering, LLC",
    developer: "Heights Engineering, LLC",
    tier: "1",
    tierConfirmed: true,
    updatedAt: "2026-10-30T01:00:00.000Z",
  });
  const dedupedList = dedupeWatchlistProperties([manualBroadway, dupPlatBroadway]);
  assert.equal(dedupedList.length, 1);
  assert.equal(dedupedList[0].id, "prop-1792765948557");
  assert.ok(dedupedList[0].mergedDuplicateIds.includes("plat-2026-1302"));

  // F3-03 & F3-04: Cross-cycle agenda auto-merge ('All Recent Cycles') and PC meeting minutes / agenda presence action
  const minutesParsed = parsePcMinutesText(`
    102 RESERVES AT PARK PLACE
    Staff recommendation: Defer the application for two weeks.
    Commission action: Deferred the application for two weeks.
    Speaker(s): None
    115 LIBERTY GREEN
    Staff recommendation: Approve the plat subject to conditions listed.
    Commission action: Approved the plat subject to conditions listed.
    Speaker(s): None
  `);
  assert.match(minutesParsed.byItemNo["102"]?.action || "", /Defer/i);
  assert.match(minutesParsed.byItemNo["115"]?.action || "", /Approv/i);

  const notOnAgendaAction = describeCycleMeetingAction({
    app: "2026-1524",
    name: "Liberty Green",
    onMeetingAgenda: false,
    section: "C. Public Hearing",
  });
  assert.match(notOnAgendaAction, /Not on meeting agenda/i);

  const cyclesForMerge = linkCrossCycleHistory({
    "2026-10-01": {
      items: [
        {
          app: "2026-1524",
          name: "Liberty Green",
          type: "C3N",
          section: "C. Public Hearing",
          onMeetingAgenda: false,
          hcad: "0040570000008",
          why: "Boilerplate auto why",
          atlas: { primaryAddress: "4705 LIBERTY RD", earliestYearBuilt: 1925 },
        },
      ],
      reviews: { "2026-1524": { status: "to_check", tier: "2" } },
    },
    "2026-11-12": {
      items: [
        {
          app: "2026-1524",
          name: "Liberty Green",
          type: "C3N",
          section: "C. Public Hearing Notice Posted",
          onMeetingAgenda: true,
          hcad: "0040570000008",
          why: "Boilerplate auto why",
          atlas: { primaryAddress: "4705 LIBERTY RD", earliestYearBuilt: 1925 },
        },
      ],
      reviews: {
        "2026-1524": {
          status: "reviewed",
          tier: "2",
          tierConfirmed: true,
          notes: "Dangerous building demo permit issued in Feb 2026.",
          updated: "2026-11-13T01:07:46.595Z",
        },
      },
    },
  });
  const mergedAllCycles = mergePlatItemsAcrossCycles(cyclesForMerge, ["2026-10-01", "2026-11-12"]);
  assert.equal(mergedAllCycles.length, 1, "All-Cycles mode must merge recurring instances of 4705 Liberty into 1 row");
  assert.equal(mergedAllCycles[0]._firstCycleKey, "2026-10-01");
  assert.equal(mergedAllCycles[0]._latestCycleKey, "2026-11-12");
  assert.equal(mergedAllCycles[0]._mergedCycles.length, 2);

  // F3-10 & F3-12: Photo preview/upload fields and Building History & Archival Folder fields survive normalization and 3-way reconciliation
  const propWithPhotoAndHistory = normalizeWatchProperty({
    id: "prop-1792765948557",
    address: "3827 Broadway St",
    photoUrl: "https://example.org/3827-broadway.jpg",
    photoCaption: "1949 Sanctuary facade",
    photoUpdatedAt: "2026-11-13T06:00:00.000Z",
    buildingHistory: "Constructed in 1949 for Park Place Methodist congregation.",
    historyFolderUrl: "https://drive.google.com/drive/folders/example-folder",
    historyLinks: [{ label: "1950 Sanborn Map Sheet", url: "https://example.org/sanborn-1950.pdf" }],
    historyUpdatedAt: "2026-11-13T06:00:00.000Z",
    updatedAt: "2026-11-13T06:00:00.000Z",
  });
  const recPhotoHistory = reconcileWatchlistProperty(manualBroadway, manualBroadway, propWithPhotoAndHistory);
  assert.equal(recPhotoHistory.photoUrl, "https://example.org/3827-broadway.jpg");
  assert.equal(recPhotoHistory.photoCaption, "1949 Sanctuary facade");
  assert.equal(recPhotoHistory.buildingHistory, "Constructed in 1949 for Park Place Methodist congregation.");
  assert.equal(recPhotoHistory.historyFolderUrl, "https://drive.google.com/drive/folders/example-folder");
  assert.equal(recPhotoHistory.historyLinks.length, 1);

  // F3-01 & F3-06: Verify on-disk property_watchlist.json public stub + authenticated dossier normalization & plat-monitor.html invariants
  const wlDisk = JSON.parse(
    fs.readFileSync(path.join(REPO_ROOT, "app", "public", "data", "property_watchlist.json"), "utf8")
  );
  assert.equal(wlDisk.requiresAuth, true);
  assert.deepEqual(wlDisk.watchedProperties, []);

  const dreyfus = normalizeWatchProperty({
    id: "plat-DPV-26080390",
    address: "3747 Dreyfus St",
    trackerStatus: "Lost",
    lostHoustonId: "",
  });
  assert.equal(dreyfus.trackerStatus, "Lost");
  assert.equal(dreyfus.outcome, "lost");
  assert.equal(dreyfus.lostHoustonId, "");

  const canal = normalizeWatchProperty({
    id: "plat-2026-1587",
    address: "2501 Canal St",
    ownerOfRecord: "REFOKAS HOLDINGS LLC",
    developer: "CAS Consultants LLC",
    lat: 29.7571,
    lng: -95.3432,
    checklist: buildDefaultChecklist("2501 Canal St", "0410120000001", "").map((r) =>
      r.id === "chk-05"
        ? {
            ...r,
            checks: [{ date: "2026-07-21", result: "HCAD owner acquisition date 2026-07-21", source: "manual" }],
          }
        : r
    ),
  });
  assert.equal(canal.ownerOfRecord, "REFOKAS HOLDINGS LLC");
  assert.equal(canal.developer, "CAS Consultants LLC");
  const canalChk05 = findChecklistRow(canal.checklist, "chk-05");
  assert.ok(
    canalChk05.checks.some((c) => c.date === "2026-07-21"),
    "2501 Canal chk-05 check date must use the HCAD owner acquisition date (2026-07-21)"
  );

  const platMonitorHtml = fs.readFileSync(path.join(REPO_ROOT, "app", "plat-monitor.html"), "utf8");
  assert.match(platMonitorHtml, /function captureWatchlistDraftInputs\(/);
  assert.match(platMonitorHtml, /function restoreWatchlistDraftInputs\(/);
  assert.match(platMonitorHtml, /data-del-chk-row=/);
  assert.match(platMonitorHtml, /data-edit-chk-row=/);
  assert.match(platMonitorHtml, /id="wlHeaderPhotoBtn"/);
  assert.match(platMonitorHtml, /id="watchlistPhotoCard"/);
  assert.match(platMonitorHtml, /id="cycleViewModeSelect"/);
  assert.match(platMonitorHtml, /id="wlHistoryInput"/);
  assert.match(platMonitorHtml, /id="wlHistoryFolderInput"/);
  assert.match(platMonitorHtml, /id="wlPhotoUrlInput"/);
  assert.match(platMonitorHtml, /Marked Lost on Watchlist \(Demolition Permit \/ Loss Logged · Not Yet in Lost Houston Catalog\)/);

  // F3-13: Google Drive share URL auto-conversion to embeddable thumbnail, 100% coordinate coverage on Watchlist, inline check entry edit, and Data Ecosystem catalog
  assert.equal(
    normalizeEmbeddablePhotoUrl("https://drive.google.com/file/d/1AbCdEfGhIjKlMnOpQrStUvWxYz123456/view?usp=sharing"),
    "https://drive.google.com/thumbnail?id=1AbCdEfGhIjKlMnOpQrStUvWxYz123456&sz=w1200"
  );
  assert.equal(
    sanitizePhotoUrl("https://drive.google.com/open?id=1AbCdEfGhIjKlMnOpQrStUvWxYz123456"),
    "https://drive.google.com/thumbnail?id=1AbCdEfGhIjKlMnOpQrStUvWxYz123456&sz=w1200"
  );

  for (const wp of wlDisk.watchedProperties) {
    assert.ok(
      typeof wp.lat === "number" && Number.isFinite(wp.lat) && typeof wp.lng === "number" && Number.isFinite(wp.lng),
      `Watchlist property ${wp.id} (${wp.address}) must have finite lat/lng coordinates for Street View & Esri aerial preview`
    );
  }

  // Test inline check editing & findingsLog rowId/checkIndex
  const canalEditClone = normalizeWatchProperty(JSON.parse(JSON.stringify(canal)));
  const initialFindings = rebuildFindingsLog(canalEditClone);
  assert.ok(initialFindings.length > 0);
  for (const fl of initialFindings) {
    assert.ok(fl.rowId, "rebuildFindingsLog entry must populate rowId");
    assert.equal(typeof fl.checkIndex, "number", "rebuildFindingsLog entry must populate numeric checkIndex");
  }

  const row15 = findChecklistRow(canalEditClone.checklist, "chk-15");
  row15.checks.push({
    date: "2026-11-13",
    result: "Water/wastewater permit issued 9/15 (wrong calendar date selected)",
    source: "manual",
  });
  const oldKey = buildCheckDeletionKey("chk-15", row15.checks[row15.checks.length - 1]);
  const editRes = updateChecklistEntryInProperty(
    canalEditClone,
    "chk-15",
    row15.checks.length - 1,
    {
      date: "2026-09-15",
      result: "Water/wastewater disconnect permit issued",
      linkLabel: "Permit PDF",
      linkUrl: "https://example.org/permit-915.pdf",
      nowIso: "2026-11-13T17:00:00.000Z",
    }
  );
  assert.equal(editRes.ok, true);
  const editedEntry = row15.checks[row15.checks.length - 1];
  assert.equal(editedEntry.date, "2026-09-15");
  assert.equal(editedEntry.result, "Water/wastewater disconnect permit issued");
  assert.equal(editedEntry.links[0].label, "Permit PDF");
  assert.ok(
    canalEditClone.deletedCheckKeys.includes(oldKey),
    "Editing a check entry's date/text must record the old entry key in deletedCheckKeys so 3-way sync does not resurrect the unedited version"
  );

  // Verify Data Sources Catalog & Data Ecosystem page
  const catalogRaw = fs.readFileSync(path.join(REPO_ROOT, "app", "public", "data", "data_sources_catalog.json"), "utf8");
  assert.equal(/[\u2013\u2014]/.test(catalogRaw), false, "data_sources_catalog.json must not contain en-dashes or em-dashes");
  const catalogJson = JSON.parse(catalogRaw);
  assert.equal(catalogJson.organizations.length, 29, "data_sources_catalog.json must document all 29 institutions");
  assert.equal(catalogJson.sectors.length, 6, "data_sources_catalog.json must have 6 sectors");
  assert.equal(catalogJson.synthesisEngines.length, 6, "data_sources_catalog.json must have 6 cross-check synthesis engines");
  const validSectors = new Set(catalogJson.sectors.map((s) => s.id));
  const validStatuses = new Set(catalogJson.statusDefinitions.map((s) => s.id));
  const validFreqs = new Set(catalogJson.frequencyBuckets.map((f) => f.id));
  const validEngines = new Set(catalogJson.synthesisEngines.map((e) => e.id));
  const seenOrgIds = new Set();
  const seenFeedIds = new Set();
  const seenImagePaths = new Set();
  const seenVisualTitles = new Set();
  let totalFeeds = 0;
  for (const org of catalogJson.organizations) {
    assert.equal(seenOrgIds.has(org.id), false, `Duplicate organization id ${org.id}`);
    seenOrgIds.add(org.id);
    assert.ok(validSectors.has(org.sectorId), `Unknown sectorId ${org.sectorId} on ${org.id}`);
    assert.ok(Array.isArray(org.feeds) && org.feeds.length > 0, `Org ${org.id} must have at least 1 feed`);
    for (const f of org.feeds) {
      assert.equal(seenFeedIds.has(f.id), false, `Duplicate feed id ${f.id}`);
      seenFeedIds.add(f.id);
      totalFeeds += 1;
      assert.ok(validStatuses.has(f.status), `Invalid status ${f.status} on feed ${f.id}`);
      assert.ok(validFreqs.has(f.frequencyId), `Invalid frequencyId ${f.frequencyId} on feed ${f.id}`);
      assert.ok(Array.isArray(f.engineIds) && f.engineIds.length > 0, `Feed ${f.id} must link to at least 1 synthesis engine`);
      for (const eid of f.engineIds) {
        assert.ok(validEngines.has(eid), `Invalid engineId ${eid} on feed ${f.id}`);
      }
      if (f.status === "planned_roadmap" || f.status === "in_flight_request") {
        assert.ok(
          f.howAndWhenPlanned && f.howAndWhenPlanned.length >= 20,
          `Planned/In-flight feed ${f.id} must explain how and when we plan to start using it`
        );
      }
      assert.ok(f.docVisual && f.docVisual.imagePath && f.docVisual.title, `Feed ${f.id} must have docVisual metadata`);
      assert.equal(seenImagePaths.has(f.docVisual.imagePath), false, `Duplicate docVisual.imagePath ${f.docVisual.imagePath} on feed ${f.id}`);
      seenImagePaths.add(f.docVisual.imagePath);
      assert.equal(seenVisualTitles.has(f.docVisual.title), false, `Duplicate docVisual.title ${f.docVisual.title} on feed ${f.id}`);
      seenVisualTitles.add(f.docVisual.title);
      const svgDiskPath = path.join(REPO_ROOT, "app", f.docVisual.imagePath);
      assert.equal(fs.existsSync(svgDiskPath), true, `Missing document SVG at ${svgDiskPath}`);
      const svgRaw = fs.readFileSync(svgDiskPath, "utf8");
      assert.equal(/[\u2013\u2014]/.test(svgRaw), false, `SVG ${f.docVisual.imagePath} must not contain en/em-dashes`);
    }
    if (org.id === "google_workspace_cloud_hub") {
      assert.equal(org.websiteUrl, "", "google_workspace_cloud_hub must not link to admin.html or restricted Google Sheet");
    }
    assert.equal(String(org.websiteUrl || "").includes("admin.html"), false, `Org ${org.id} must not link to admin.html`);
  }
  assert.equal(totalFeeds, 47, "Expected 47 data feeds in catalog");
  assert.equal(seenImagePaths.size, 47, "Every one of the 47 feeds must have its own unique SVG visual");
  assert.equal(seenVisualTitles.size, 47, "Every one of the 47 feeds must have its own unique docVisual.title");
  assert.ok(Array.isArray(catalogJson.documentArchetypes) && catalogJson.documentArchetypes.length === 47);
  const ecosystemHtml = fs.readFileSync(path.join(REPO_ROOT, "app", "data-ecosystem.html"), "utf8");
  assert.equal(/[\u2013\u2014]/.test(ecosystemHtml), false, "data-ecosystem.html must not contain en-dashes or em-dashes");
  assert.match(ecosystemHtml, /data_sources_catalog\.json/);
  assert.equal(/downloadSvgPosterBtn|posterModeBtn|printPosterBtn/.test(ecosystemHtml), false, "Poster buttons must be removed");
  assert.match(ecosystemHtml, /compactModeToggleBtn/);
  assert.match(ecosystemHtml, /detailModeToggleBtn/);
  assert.match(ecosystemHtml, /toggleAllCardsBtn/);
  assert.match(ecosystemHtml, /statusFilterSelect/);
  assert.match(ecosystemHtml, /fidelityFilterSelect/);
  assert.match(ecosystemHtml, /engineFilterSelect/);
  assert.match(ecosystemHtml, /data-view-mode="visuals"/);
  assert.match(ecosystemHtml, /justify-content:\s*flex-start/);
});

test("UT-22: 4-tier model supports active Tier 3 Low Priority monitoring and Tier 4 Irrelevant/Demolished archiving", () => {
  assert.deepEqual(ARCHIVED_TRACKER_STATUSES, ["Archived (Tier 3)", "Archived (Tier 4)"]);
  assert.equal(isArchivedWatchlistStatus("Archived (Tier 3)"), true);
  assert.equal(isArchivedWatchlistStatus("Archived (Tier 4)"), true);
  assert.equal(isArchivedWatchlistStatus("Monitoring"), false);
  assert.equal(isRemovedWatchlistTombstone(REMOVED_TIER4_TOMBSTONE), true);

  const tomb4 = createWatchlistTombstone(
    {
      id: "plat-2026-9999",
      appNo: "2026-9999",
      address: "9999 Empty Lot Rd",
    },
    {
      status: REMOVED_TIER4_TOMBSTONE,
      nowIso: "2026-11-13T18:00:00.000Z",
    }
  );
  assert.equal(tomb4.tier, "4");
  assert.equal(tomb4.trackerStatus, REMOVED_TIER4_TOMBSTONE);
  assert.equal(isRemovedWatchlistTombstone(tomb4), true);

  // Active Tier 3 property stays on Monitoring with tierConfirmed = true
  const activeTier3 = normalizeWatchProperty({
    id: "prop-active-t3",
    propertyName: "Low Priority Bungalow",
    address: "1234 Quiet St",
    hcadAccount: "0111222333444",
    tier: "3",
    tierConfirmed: true,
    trackerStatus: "Monitoring",
  });
  assert.equal(activeTier3.tier, "3");
  assert.equal(activeTier3.trackerStatus, "Monitoring");
  assert.equal(isArchivedWatchlistStatus(activeTier3), false);

  // Legacy archived Tier 3 property stays Archived (Tier 3)
  const archivedTier3 = normalizeWatchProperty({
    id: "prop-archived-t3",
    propertyName: "Legacy Archived Property",
    address: "5678 Old Archive St",
    tier: "3",
    trackerStatus: "Archived (Tier 3)",
    archivedAt: "2026-10-15T12:00:00.000Z",
  });
  assert.equal(archivedTier3.tier, "3");
  assert.equal(archivedTier3.trackerStatus, "Archived (Tier 3)");
  assert.equal(isArchivedWatchlistStatus(archivedTier3), true);

  // Tier 4 property defaults/transitions to Archived (Tier 4), including from Archived (Tier 3)
  const tier4Prop = normalizeWatchProperty({
    id: "prop-archived-t4",
    propertyName: "Already Demolished Warehouse",
    address: "9000 Gone Rd",
    tier: "4",
    trackerStatus: "Monitoring",
  });
  assert.equal(tier4Prop.tier, "4");
  assert.equal(tier4Prop.trackerStatus, "Archived (Tier 4)");
  assert.equal(isArchivedWatchlistStatus(tier4Prop), true);

  const tier4FromArchived3 = normalizeWatchProperty({
    id: "prop-t4-from-t3",
    tier: "4",
    trackerStatus: "Archived (Tier 3)",
  });
  assert.equal(tier4FromArchived3.trackerStatus, "Archived (Tier 4)");

  // Tier 3 with Active / High Priority coerces to Monitoring (or Archived (Tier 3) when archivedAt is set)
  const tier3FromActive = normalizeWatchProperty({
    id: "prop-t3-from-active",
    tier: "3",
    tierConfirmed: true,
    trackerStatus: "Active / High Priority",
  });
  assert.equal(tier3FromActive.trackerStatus, "Monitoring");

  // stringifyWatchPropertyForSheetCell strips photoDataUrl when JSON exceeds 48,000 chars
  const bigPhotoProp = serializeWatchPropertyForSync(
    {
      id: "prop-big-photo",
      propertyName: "1658-1660 Westheimer",
      address: "1658 Westheimer Rd",
      tier: "2",
      tierConfirmed: true,
      trackerStatus: "Monitoring",
      photoDataUrl: "data:image/jpeg;base64," + "A".repeat(49000),
    },
    "reviewer@example.org",
    "2026-11-13T19:00:00.000Z"
  );
  const compactCellJson = stringifyWatchPropertyForSheetCell(bigPhotoProp);
  assert.ok(compactCellJson.length < 48000);
  const parsedCompact = JSON.parse(compactCellJson);
  assert.equal(parsedCompact.photoDataUrl, "");
  assert.equal(parsedCompact.propertyName, "1658-1660 Westheimer");

  // syncPlatTierToWatchlist with newTier = "3" and keepOnWatchlist = true keeps property active on Watchlist
  const initialWatchList = [
    normalizeWatchProperty({
      id: "plat-2026-3333",
      appNo: "2026-3333",
      propertyName: "Modest Commercial Replat",
      address: "3333 Telephone Rd",
      hcadAccount: "0333333333333",
      developer: "Bayou Builders LLC",
      tier: "2",
      tierConfirmed: true,
      trackerStatus: "Monitoring",
      buildingHistory: "1948 neighborhood storefront.",
    }),
  ];
  const syncT3Active = syncPlatTierToWatchlist(initialWatchList, {
    appNo: "2026-3333",
    hcadAccount: "0333333333333",
    address: "3333 Telephone Rd",
    platItem: {
      app: "2026-3333",
      name: "Modest Commercial Replat",
      developer: "Bayou Builders LLC",
    },
    newTier: "3",
    keepOnWatchlist: true,
    nowIso: "2026-11-13T18:30:00.000Z",
  });
  assert.equal(syncT3Active.action, "updated");
  assert.equal(syncT3Active.targetProp.tier, "3");
  assert.equal(syncT3Active.targetProp.tierConfirmed, true);
  assert.equal(syncT3Active.targetProp.trackerStatus, "Monitoring");

  // Developer repeat-applicant map includes confirmed active Tier 3 properties, excludes Tier 4
  const devMapWithT3 = buildWatchedDeveloperMap({
    cycles: {},
    cycleOrder: [],
    watchedProperties: [
      syncT3Active.targetProp,
      {
        id: "prop-t4-dev",
        propertyName: "Irrelevant Tract",
        address: "4444 Nowhere Ln",
        developer: "Irrelevant Land Co",
        tier: "4",
        tierConfirmed: true,
        trackerStatus: "Archived (Tier 4)",
      },
    ],
    isTombstoneFn: isRemovedWatchlistTombstone,
  });
  assert.equal(devMapWithT3.has(normalizeDeveloperEntityKey("Bayou Builders LLC")), true);
  assert.equal(devMapWithT3.has(normalizeDeveloperEntityKey("Irrelevant Land Co")), false);

  // Reclassifying a researched dossier to Tier 4 soft-archives as Archived (Tier 4)
  const syncToT4 = syncPlatTierToWatchlist(syncT3Active.watchedProperties, {
    appNo: "2026-3333",
    hcadAccount: "0333333333333",
    address: "3333 Telephone Rd",
    newTier: "4",
    nowIso: "2026-11-13T19:00:00.000Z",
  });
  assert.equal(syncToT4.action, "archived");
  assert.equal(syncToT4.targetProp.tier, "4");
  assert.equal(syncToT4.targetProp.trackerStatus, "Archived (Tier 4)");

  // Sorting places active Tier 1 -> Tier 2 -> Tier 3 -> Saved/Lost -> Archived (Tier 3) -> Archived (Tier 4)
  const sorted = sortWatchedProperties([
    tier4Prop,
    archivedTier3,
    activeTier3,
    normalizeWatchProperty({ id: "prop-t2", propertyName: "B Property", tier: "2", tierConfirmed: true, trackerStatus: "Monitoring" }),
    normalizeWatchProperty({ id: "prop-t1", propertyName: "A Property", tier: "1", tierConfirmed: true, trackerStatus: "Active / High Priority" }),
  ]);
  assert.deepEqual(
    sorted.map((p) => p.id),
    ["prop-t1", "prop-t2", "prop-active-t3", "prop-archived-t3", "prop-archived-t4"]
  );

  // syncWatchlistTierToPlatReviews stamps tierConfirmed = true when a newer Plat Review matches a confirmed Watchlist property
  const cyclesByIso = {
    "2026-11-12": {
      items: [{ app: "DPV-26091362", name: "1303-1305 Sawyer St", hcad: "0012345000001" }],
      reviews: {
        "DPV-26091362": {
          tier: "2",
          tierConfirmed: false,
          updated: "2026-11-13T16:12:41.298Z",
        },
      },
    },
  };
  syncWatchlistTierToPlatReviews({
    prop: {
      id: "plat-DPV-26091362",
      appNo: "DPV-26091362",
      hcadAccount: "0012345000001",
      tier: "1",
      tierConfirmed: true,
      trackerStatus: "Monitoring",
      updatedAt: "2026-11-13T16:12:35.091Z",
    },
    newTier: "1",
    cycles: cyclesByIso,
    respectNewerReviews: true,
    nowIso: "2026-11-13T16:13:00.000Z",
  });
  assert.equal(cyclesByIso["2026-11-12"].reviews["DPV-26091362"].tier, "2");
  assert.equal(cyclesByIso["2026-11-12"].reviews["DPV-26091362"].tierConfirmed, true);
});

test("isBoilerplatePlatWhy preserves multi-line human notes appended after machine boilerplate", () => {
  assert.equal(
    isBoilerplatePlatWhy("Atlas matched HCAD parcel at 1200 Example St (earliest built 1924)."),
    true
  );
  assert.equal(
    isBoilerplatePlatWhy(
      "City PlatTracker GIS polygon matched HCAD parcel 0231000000001 at 1200 Example St in Montrose with zero standing structures (vacant parcel)."
    ),
    true
  );
  assert.equal(
    isBoilerplatePlatWhy(
      "Atlas matched HCAD parcel at 1200 Example St (earliest built 1924).\nHouse is older on 1924 Sanborn sheet; verify rear garage apartment."
    ),
    false
  );
});

test("linkCrossCycleHistory retains Pass-2 tier on material change, revokes carried confirmation on Run 2, and clears reReviewReason on human confirm", () => {
  assert.deepEqual(
    detectMaterialPlatChanges(
      { app: "2026-4100", type: "C2R", section: "B. Replats", developer: "Heights Dev LLC", lots: "2" },
      { app: "2026-4100", type: "C2R", section: "B. Replats", developer: "Heights Dev, LLC", lots: "2" }
    ),
    []
  );
  assert.equal(
    detectMaterialPlatChanges(
      {
        app: "2026-4101",
        type: "C3N",
        section: "D. Variances",
        special: "Variance Request",
        hearingDateIso: "2026-12-03",
        developer: "New Townhome Group LLC",
        lots: "6",
      },
      {
        app: "2026-4101",
        type: "C2R",
        section: "B. Replats",
        special: "",
        hearingDateIso: "",
        developer: "Original Owner LLC",
        lots: "2",
      }
    ).length,
    4
  );

  const continuityCycles = linkCrossCycleHistory(
    {
      "2026-10-29": {
        items: [
          { app: "2026-4100", name: "Oak Lawn Walk Replat", type: "C2R", section: "B. Replats", hcad: "0410000000001", lots: "2", developer: "Heights Dev LLC" },
          { app: "2026-4101", name: "Bayland Corner Replat", type: "C2R", section: "B. Replats", hcad: "0410000000002", lots: "2", developer: "Original Owner LLC" },
        ],
        reviews: {
          "2026-4100": { tier: "3", tierConfirmed: true, why: "Reviewed 1998 townhomes, no historic impact." },
          "2026-4101": { tier: "3", tierConfirmed: true, why: "Routine 2-lot split." },
        },
      },
      "2026-11-12": {
        items: [
          { app: "2026-4100", name: "Oak Lawn Walk Replat", type: "C2R", section: "B. Replats", hcad: "0410000000001", lots: "2", developer: "Heights Dev LLC" },
          { app: "2026-4101", name: "Bayland Corner Replat", type: "C3N", section: "D. Variances", special: "Variance", hearingDateIso: "2026-12-03", hcad: "0410000000002", lots: "6", developer: "New Townhome Group LLC" },
        ],
        reviews: {
          "2026-4100": { tier: "2", tierConfirmed: false, autoEnriched: true, why: "Atlas matched HCAD parcel at 100 Oak Lawn (earliest built 1950)." },
          "2026-4101": { tier: "2", tierConfirmed: false, autoEnriched: true, why: "Atlas matched HCAD parcel at 200 Bayland (earliest built 1950)." },
        },
      },
    },
    ["2026-10-29", "2026-11-12"]
  );
  const revUnchanged = continuityCycles["2026-11-12"].reviews["2026-4100"];
  assert.equal(revUnchanged.tier, "3");
  assert.equal(revUnchanged.tierConfirmed, true);
  assert.equal(revUnchanged.carriedConfirmedFromCycle, "2026-10-29");
  assert.equal(revUnchanged.reReviewReason, undefined);

  const revMaterial = continuityCycles["2026-11-12"].reviews["2026-4101"];
  assert.equal(revMaterial.tier, "2", "Materially changed item must retain its escalated Pass-2 tier");
  assert.equal(revMaterial.tierConfirmed, false);
  assert.match(String(revMaterial.reReviewReason || ""), /variance/i);

  // Run 2: unchanged item gains a variance -> machine-carried confirmation and Tier 3 are revoked
  continuityCycles["2026-11-12"].items[0].section = "D. Variances";
  continuityCycles["2026-11-12"].items[0].special = "Variance";
  continuityCycles["2026-11-12"].items[0].lots = "4";
  linkCrossCycleHistory(continuityCycles, ["2026-10-29", "2026-11-12"]);
  assert.equal(revUnchanged.tierConfirmed, false);
  assert.equal(revUnchanged.carriedConfirmedFromCycle, undefined);
  assert.equal(revUnchanged.tier, "2");
  assert.match(String(revUnchanged.reReviewReason || ""), /variance/i);

  // Explicit human confirmation on the new cycle clears reReviewReason
  revUnchanged.tier = "3";
  revUnchanged.tierConfirmed = true;
  revUnchanged.humanEditedFields = ["tier"];
  linkCrossCycleHistory(continuityCycles, ["2026-10-29", "2026-11-12"]);
  assert.equal(revUnchanged.reReviewReason, undefined);

  // mergePlatReviewOverlay preserves carriedConfirmedFromCycle Tier 3 on boilerplate why and refreshes autoSuggestedTier
  const mergedBoilerplateCarry = mergePlatReviewOverlay(
    { tier: "2", tierConfirmed: false, autoEnriched: true, why: "Atlas matched HCAD parcel at 100 Oak Lawn (earliest built 1950)." },
    { tier: "3", tierConfirmed: true, carriedConfirmedFromCycle: "2026-09-14", carriedFields: ["tier", "tierConfirmed"], autoEnriched: true, why: "Atlas matched HCAD parcel at 100 Oak Lawn (earliest built 1950)." },
    { app: "2026-4100" }
  );
  assert.equal(mergedBoilerplateCarry.tier, "3");
  assert.equal(mergedBoilerplateCarry.tierConfirmed, true);
  assert.equal(mergedBoilerplateCarry.autoSuggestedTier, "2");

  const mergedHumanWhyCarry = mergePlatReviewOverlay(
    { tier: "1", tierConfirmed: false, autoEnriched: true },
    { tier: "3", autoSuggestedTier: "3", tierConfirmed: true, carriedConfirmedFromCycle: "2026-10-29", carriedFields: ["tier", "why", "tierConfirmed"], why: "Reviewed 1985 townhomes." },
    { app: "2026-4100" }
  );
  assert.equal(mergedHumanWhyCarry.autoSuggestedTier, "1");
  assert.equal(mergedHumanWhyCarry.tier, "3");

  // Comma-formatted lot counts (>= 1,000) detect lot-count increases in 1:1 parity with Python
  assert.deepEqual(
    detectMaterialPlatChanges(
      { app: "2026-4200", lots: "1,050" },
      { app: "2026-4200", lots: "800" }
    ),
    ["Proposed lot count increased (800 -> 1050 lots)"]
  );

  // propagatePlatReviewFieldsAcrossCycles protects per-cycle human tier confirmations and skips materially changed newer cycles
  const propCycles = {
    "2026-10-29": {
      items: [{ app: "2026-4300", name: "Test Walk", type: "C2R", section: "B. Replats", hcad: "0410000000055", lots: "2" }],
      reviews: { "2026-4300": { tier: "3", tierConfirmed: true, humanEditedFields: ["tier"], updated: "2026-10-29T18:00:00Z" } },
    },
    "2026-11-12": {
      items: [{ app: "2026-4300", name: "Test Walk", type: "C3N", section: "D. Variances", special: "Variance", hcad: "0410000000055", lots: "6" }],
      reviews: { "2026-4300": { tier: "1", tierConfirmed: true, humanEditedFields: ["tier"], updated: "2026-11-12T18:00:00Z" } },
    },
  };
  propagatePlatReviewFieldsAcrossCycles(
    propCycles,
    ["2026-10-29", "2026-11-12"],
    "2026-10-29",
    propCycles["2026-10-29"].items[0],
    ["tier"]
  );
  assert.equal(propCycles["2026-11-12"].reviews["2026-4300"].tier, "1");

  // syncWatchlistTierToPlatReviews and linkCrossCycleHistory preserve re-review across 3+ cycles after Archived Tier 3/4
  const syncCycles = {
    "2026-10-15": {
      items: [{ app: "2026-4301", name: "Corner Walk", type: "C2R", section: "B. Replats", hcad: "0410000000056", lots: "2" }],
      reviews: { "2026-4301": { tier: "3", tierConfirmed: true } },
    },
    "2026-10-29": {
      items: [{ app: "2026-4301", name: "Corner Walk", type: "C3N", section: "D. Variances", special: "Variance", hcad: "0410000000056", lots: "5" }],
      reviews: { "2026-4301": { tier: "2", tierConfirmed: false, autoEnriched: true } },
    },
    "2026-11-12": {
      items: [{ app: "2026-4301", name: "Corner Walk", type: "C3N", section: "D. Variances", special: "Variance", hcad: "0410000000056", lots: "5" }],
      reviews: { "2026-4301": { tier: "2", tierConfirmed: false, autoEnriched: true } },
    },
  };
  syncWatchlistTierToPlatReviews({
    cycles: syncCycles,
    cycleOrder: ["2026-11-12", "2026-10-29", "2026-10-15"],
    prop: {
      id: "plat-2026-4301",
      appNo: "2026-4301",
      sourceCycleKey: "2026-10-15",
      hcadAccount: "0410000000056",
      tier: "3",
      tierConfirmed: false,
      trackerStatus: "Archived (Tier 3)",
      archivedAt: "2026-10-15T18:00:00Z",
      updatedAt: "2026-10-15T18:00:00Z",
    },
    newTier: "3",
    respectNewerReviews: true,
  });
  linkCrossCycleHistory(syncCycles, ["2026-10-15", "2026-10-29", "2026-11-12"]);
  for (const ck of ["2026-10-29", "2026-11-12"]) {
    assert.equal(syncCycles[ck].reviews["2026-4301"].tier, "2");
    assert.equal(syncCycles[ck].reviews["2026-4301"].tierConfirmed, false);
    assert.match(String(syncCycles[ck].reviews["2026-4301"].reReviewReason || ""), /variance/i);
  }

  // Integrated Watchlist reconciliation + cross-cycle linking for active Tier 2 Watchlist dossiers
  // preserves Pass-2 Tier 1 escalations, keeps tierConfirmed=false, and populates reReviewReason across 3+ cycles
  const activeT2Cycles = {
    "2026-10-15": {
      items: [{ app: "2026-4302", name: "Landmark Context Replat", type: "C2R", section: "B. Replats", hcad: "0410000000059", lots: "2" }],
      reviews: { "2026-4302": { tier: "2", tierConfirmed: true, why: "1938 bungalow." } },
    },
    "2026-10-29": {
      items: [{ app: "2026-4302", name: "Landmark Context Replat", type: "C3N", section: "D. Variances", special: "Variance", hcad: "0410000000059", lots: "6" }],
      reviews: { "2026-4302": { tier: "1", tierConfirmed: false, autoEnriched: true } },
    },
    "2026-11-12": {
      items: [{ app: "2026-4302", name: "Landmark Context Replat", type: "C3N", section: "D. Variances", special: "Variance", hcad: "0410000000059", lots: "6" }],
      reviews: { "2026-4302": { tier: "1", tierConfirmed: false, autoEnriched: true } },
    },
  };
  syncWatchlistTierToPlatReviews({
    cycles: activeT2Cycles,
    cycleOrder: ["2026-11-12", "2026-10-29", "2026-10-15"],
    prop: {
      id: "plat-2026-4302",
      appNo: "2026-4302",
      sourceCycleKey: "2026-10-15",
      hcadAccount: "0410000000059",
      tier: "2",
      tierConfirmed: true,
      trackerStatus: "Active / High Priority",
      updatedAt: "2026-10-15T18:00:00Z",
    },
    newTier: "2",
    respectNewerReviews: true,
  });
  linkCrossCycleHistory(activeT2Cycles, ["2026-10-15", "2026-10-29", "2026-11-12"]);
  for (const ck of ["2026-10-29", "2026-11-12"]) {
    assert.equal(activeT2Cycles[ck].reviews["2026-4302"].tier, "1");
    assert.equal(activeT2Cycles[ck].reviews["2026-4302"].tierConfirmed, false);
    assert.match(String(activeT2Cycles[ck].reviews["2026-4302"].reReviewReason || ""), /variance/i);
  }

  // linkCrossCycleHistory + syncWatchlistTierToPlatReviews preserve human Tier 1 escalation across material changes while requiring re-confirmation
  const tier1EscalatedCycles = {
    "2026-10-29": {
      items: [{ app: "2026-4303", name: "Blockface Context Replat", type: "C2R", section: "B. Replats", hcad: "0410000000061", lots: "2" }],
      reviews: { "2026-4303": { tier: "1", tierConfirmed: true, why: "Threatens adjacent 1912 landmark blockface." } },
    },
    "2026-11-12": {
      items: [{ app: "2026-4303", name: "Blockface Context Replat", type: "C2R", section: "B. Replats", hcad: "0410000000061", lots: "6" }],
      reviews: { "2026-4303": { tier: "2", tierConfirmed: false, autoEnriched: true } },
    },
  };
  syncWatchlistTierToPlatReviews({
    cycles: tier1EscalatedCycles,
    cycleOrder: ["2026-11-12", "2026-10-29"],
    prop: {
      id: "plat-2026-4303",
      appNo: "2026-4303",
      sourceCycleKey: "2026-10-29",
      hcadAccount: "0410000000061",
      tier: "1",
      tierConfirmed: true,
      trackerStatus: "Active / High Priority",
      updatedAt: "2026-10-29T18:00:00Z",
    },
    newTier: "1",
    respectNewerReviews: true,
  });
  linkCrossCycleHistory(tier1EscalatedCycles, ["2026-10-29", "2026-11-12"]);
  assert.equal(tier1EscalatedCycles["2026-11-12"].reviews["2026-4303"].tier, "1");
  assert.equal(tier1EscalatedCycles["2026-11-12"].reviews["2026-4303"].tierConfirmed, false);
  assert.match(String(tier1EscalatedCycles["2026-11-12"].reviews["2026-4303"].reReviewReason || ""), /2 -> 6 lots/);
});

test("syncWatchlistTierToPlatReviews skips unbaselined post-anchor plats, completed Lost/Saved dossiers, and only defers to human reviews", () => {
  const manualWlCycles = {
    "2026-11-12": {
      items: [
        { app: "2026-1950", name: "500 Main Variance", type: "C3N", section: "D. Variances", special: "Variance", hcad: "0010990000001", lots: "4" },
        { app: "2026-1980", name: "Post-Demo Replat", type: "C2R", section: "B. Replats", hcad: "0410000000059", lots: "2" },
      ],
      reviews: {
        "2026-1950": { tier: "1", tierConfirmed: false, autoEnriched: true },
        "2026-1980": { tier: "3", tierConfirmed: false, autoEnriched: true, updated: "2026-11-12T19:00:00Z" },
      },
    },
  };
  syncWatchlistTierToPlatReviews({
    cycles: manualWlCycles,
    cycleOrder: ["2026-11-12"],
    prop: {
      id: "prop-500-main",
      appNo: "",
      sourceCycleKey: "",
      hcadAccount: "0010990000001",
      tier: "2",
      tierConfirmed: true,
      trackerStatus: "Active / High Priority",
      updatedAt: "2026-10-15T18:00:00Z",
    },
    newTier: "2",
    respectNewerReviews: true,
  });
  syncWatchlistTierToPlatReviews({
    cycles: manualWlCycles,
    cycleOrder: ["2026-11-12"],
    prop: {
      id: "prop-lost-demo",
      appNo: "",
      sourceCycleKey: "",
      hcadAccount: "0410000000059",
      tier: "1",
      tierConfirmed: true,
      trackerStatus: "Lost",
      updatedAt: "2026-11-20T18:00:00Z",
    },
    newTier: "1",
    respectNewerReviews: false,
  });
  assert.equal(manualWlCycles["2026-11-12"].reviews["2026-1950"].tier, "1");
  assert.equal(manualWlCycles["2026-11-12"].reviews["2026-1950"].tierConfirmed, false);
  assert.equal(manualWlCycles["2026-11-12"].reviews["2026-1980"].tier, "3");
  assert.equal(manualWlCycles["2026-11-12"].reviews["2026-1980"].tierConfirmed, false);

  const autoTimestampCycles = {
    "2026-10-29": {
      items: [{ app: "2026-1587", name: "Pierce Walk", type: "C2R", section: "B. Replats", hcad: "1490700010001", lots: "2" }],
      reviews: { "2026-1587": { tier: "2", tierConfirmed: false, autoEnriched: true, updated: "2026-10-21T12:00:00Z" } },
    },
  };
  syncWatchlistTierToPlatReviews({
    cycles: autoTimestampCycles,
    cycleOrder: ["2026-10-29"],
    prop: {
      id: "plat-2026-1587",
      appNo: "2026-1587",
      sourceCycleKey: "2026-10-29",
      hcadAccount: "1490700010001",
      tier: "3",
      tierConfirmed: false,
      trackerStatus: "Archived (Tier 3)",
      updatedAt: "2026-10-20T15:00:00Z",
    },
    newTier: "3",
    respectNewerReviews: true,
  });
  assert.equal(autoTimestampCycles["2026-10-29"].reviews["2026-1587"].tier, "3");
});

test("reconcileWatchlistProperty prunes stale chk-10 TDLR hits, demotes >180d Flagged rows, and aligns canonicalPropertyAddressKey", () => {
  assert.equal(canonicalPropertyAddressKey("1303-1305 Sawyer St"), "1303|SAWYER");
  assert.equal(canonicalPropertyAddressKey("1226 West Pierce St"), "1226|W PIERCE");
  assert.equal(canonicalPropertyAddressKey("500 North St"), "500|NORTH ST");
  assert.equal(canonicalPropertyAddressKey("909 TEXAS AVE 308"), "909|TEXAS");

  const reconciledTdlrAndHist = reconcileWatchlistProperty(
    {
      id: "prop-800-bell-sync",
      propertyName: "800 Bell Building",
      address: "800 Bell St",
      hcadAccount: "0010550000001",
      tier: "1",
      tierConfirmed: true,
      trackerStatus: "Active / High Priority",
      updatedAt: "2026-11-05T12:00:00Z",
      checklist: [
        {
          id: "chk-04",
          status: "In Progress",
          lastAutoSweepAt: "2026-11-20T12:00:00Z",
          checks: [
            {
              date: "2020-03-01",
              discoveredAt: "2026-11-20",
              source: "auto-sweep",
              automated: true,
              historicalBaseline: true,
              adverse: false,
              agencyRecordId: "comptroller:old-2020",
              result: "[AUTO-SWEEP] Historical permit",
            },
          ],
        },
        {
          id: "chk-10",
          status: "To Do",
          lastAutoSweepAt: "2026-11-20T12:00:00Z",
          checks: [],
        },
      ],
    },
    {
      id: "prop-800-bell-sync",
      propertyName: "800 Bell Building",
      address: "800 Bell St",
      hcadAccount: "0010550000001",
      tier: "1",
      tierConfirmed: true,
      trackerStatus: "Active / High Priority",
      updatedAt: "2026-11-05T12:00:00Z",
      checklist: [
        {
          id: "chk-04",
          status: "Flagged",
          lastAutoSweepAt: "2026-11-10T12:00:00Z",
          checks: [
            {
              date: "2020-03-01",
              discoveredAt: "2026-11-10",
              source: "auto-sweep",
              automated: true,
              adverse: true,
              agencyRecordId: "comptroller:old-2020",
              result: "[AUTO-SWEEP] Historical permit",
            },
          ],
        },
        {
          id: "chk-10",
          status: "Flagged",
          lastAutoSweepAt: "2026-11-10T12:00:00Z",
          checks: [
            {
              date: "2026-11-01",
              discoveredAt: "2026-11-10",
              source: "auto-sweep",
              automated: true,
              adverse: true,
              agencyRecordId: "tdlr-tabs:TABS2026048000",
              result: "[AUTO-SWEEP] False substring hit at 4800 Bellaire Blvd",
            },
          ],
        },
      ],
    },
    null
  );
  const recChk04 = reconciledTdlrAndHist.checklist.find((r) => r.id === "chk-04");
  const recChk10 = reconciledTdlrAndHist.checklist.find((r) => r.id === "chk-10");
  assert.equal(recChk04.status, "In Progress");
  assert.equal(recChk04.checks[0].historicalBaseline, true);
  assert.equal(recChk04.checks[0].adverse, false);
  assert.equal(recChk10.checks.length, 0);
  assert.equal(recChk10.status, "To Do");

  const logProp = {
    checklist: [
      {
        id: "chk-04",
        stage: "1",
        activity: "Tax Permits",
        checks: [{ date: "2019-01-01", result: "[AUTO-SWEEP] Historical permit", source: "auto-sweep", historicalBaseline: true, adverse: false }],
      },
    ],
  };
  const rebuiltLog = rebuildFindingsLog(logProp);
  assert.equal(rebuiltLog[0].historicalBaseline, true);
});

test("isLegacyUnconfirmedPlatSeed rejects bogus 4-digit DPV-2026-* seeds and unconfirmed 2026-10-16 seeds while retaining 8-digit ILMS DPVs", () => {
  assert.equal(
    isLegacyUnconfirmedPlatSeed({ id: "plat-DPV-2026-1520", appNo: "DPV-2026-1520", tier: "1", tierConfirmed: true }),
    true
  );
  assert.equal(
    isLegacyUnconfirmedPlatSeed({
      id: "plat-2026-1510",
      appNo: "2026-1510",
      tier: "2",
      tierConfirmed: false,
      sourceCycleKey: "2026-10-16",
    }),
    true
  );
  assert.equal(
    isLegacyUnconfirmedPlatSeed({
      id: "plat-DPV-26073533",
      appNo: "DPV-26073533",
      address: "801 McGowen St",
      tier: "1",
      tierConfirmed: true,
      updatedAt: "2026-11-10T12:00:00Z",
    }),
    false
  );
});

test("Activity Log external stream filter, 180-day historicalBaseline parity, and transitive groupActivityEventsByProperty", () => {
  assert.equal(HISTORICAL_AUTO_SWEEP_MAX_AGE_DAYS, 180);

  // Verify 128-day-old live finding stays adverse (<= 180d) rather than being downgraded at 90d
  const liveEvents = synthesizeLiveMonitorEvents({
    staticLog: { generatedAt: "2026-11-19T12:00:00Z", events: [], dailyRuns: [] },
    watchedProperties: [
      {
        id: "prop-800-bell",
        propertyName: "800 Bell Building",
        address: "800 Bell St",
        hcadAccount: "0010550000001",
        tier: "1",
        tierConfirmed: true,
        checklist: [
          {
            id: "chk-04",
            activity: "Tax Permits",
            status: "Flagged",
            lastAutoSweepAt: "2026-11-20T13:00:00Z",
            checks: [
              {
                date: "2026-07-15",
                discoveredAt: "2026-11-20T13:00:00Z",
                source: "auto-sweep",
                automated: true,
                adverse: true,
                agencyRecordId: "comptroller:128d",
                result: "[AUTO-SWEEP] Active Sales Tax Permit opened at 800 Bell St",
              },
            ],
          },
        ],
      },
    ],
    nowIso: "2026-11-20T14:00:00Z",
  });
  const hit128 = liveEvents.events.find((e) => e.id.includes("comptroller:128d"));
  assert.ok(hit128);
  assert.equal(hit128.adverse, true);
  assert.equal(Boolean(hit128.historicalBaseline), false);

  // Transitive order-independent multi-alias bridging: (1) address+appNo, (2) hcad+watchPropertyId, (3) bridge hcad+address
  const transitiveEvents = [
    {
      id: "ev-ag-1",
      stream: "agenda",
      severity: "warning",
      adverse: true,
      localDate: "2026-11-18",
      timestamp: "2026-11-18T12:00:00Z",
      address: "4705 Liberty Rd",
      appNo: "2026-1524",
      title: "Plat Filing: 4705 Liberty Rd",
    },
    {
      id: "ev-wl-1",
      stream: "watchlist",
      severity: "warning",
      adverse: true,
      localDate: "2026-11-19",
      timestamp: "2026-11-19T12:00:00Z",
      watchPropertyId: "prop-liberty",
      hcad: "0040570000008",
      address: "",
      title: "Watchlist Hit: Liberty Tract",
    },
    {
      id: "ev-perm-1",
      stream: "permits",
      severity: "critical",
      adverse: true,
      localDate: "2026-11-20",
      timestamp: "2026-11-20T12:00:00Z",
      hcad: "0040570000008",
      address: "4705 Liberty Rd",
      title: "Demolition Permit: 4705 Liberty Rd",
    },
    {
      id: "ev-staff-1",
      stream: "staff",
      severity: "info",
      adverse: false,
      localDate: "2026-11-20",
      timestamp: "2026-11-20T13:00:00Z",
      watchPropertyId: "prop-liberty",
      address: "4705 Liberty Rd",
      title: "Staff Note",
    },
    {
      id: "ev-hist-1",
      stream: "watchlist",
      severity: "info",
      adverse: false,
      historicalBaseline: true,
      localDate: "2026-11-19",
      timestamp: "2026-11-19T11:00:00Z",
      address: "910 Bagby St",
      hcad: "0010660000002",
      title: "Historical Comptroller Permit (2019)",
    },
  ];
  const wmExt = computeWatermarkState({
    events: transitiveEvents,
    nowIso: "2026-11-20T14:00:00Z",
    excludeStaff: true,
  });
  assert.equal(wmExt.unreadCount, 3);

  const filteredExt = filterActivityEvents({
    events: transitiveEvents,
    watermarkState: wmExt,
    rangeMode: "7d",
    streamFilter: "external",
    nowIso: "2026-11-20T14:00:00Z",
  });
  const propGroups = groupActivityEventsByProperty(filteredExt);
  assert.equal(propGroups.length, 1, "Transitively linked address, HCAD, and watchPropertyId events must coalesce into 1 group");
  assert.equal(propGroups[0].events.length, 3);
  assert.equal(propGroups[0].maxSeverity, "critical");
  assert.equal(propGroups[0].appNo, "2026-1524");

  // Unnumbered "0 <STREET>" reserve addresses on distinct HCAD accounts must NOT coalesce into one Property Card
  const unnumberedGroups = groupActivityEventsByProperty([
    {
      id: "agenda:item:1",
      stream: "agenda",
      severity: "warning",
      adverse: true,
      localDate: "2026-11-18",
      timestamp: "2026-11-18T12:00:00Z",
      appNo: "2026-1101",
      hcad: "0410000000001",
      address: "0 Bellfort Ave",
      title: "Plat Filing A",
    },
    {
      id: "agenda:item:2",
      stream: "agenda",
      severity: "warning",
      adverse: true,
      localDate: "2026-11-18",
      timestamp: "2026-11-18T12:05:00Z",
      appNo: "2026-1899",
      hcad: "0990000000099",
      address: "0 Bellfort Ave",
      title: "Plat Filing B",
    },
  ]);
  assert.equal(unnumberedGroups.length, 2);

  // Single-letter directional streets (1226 W Pierce St) and multi-HCAD assemblages must coalesce into 1 Property Card
  const directionalGroups = groupActivityEventsByProperty([
    { id: "ev-ag", stream: "agenda", address: "1226 W Pierce St", appNo: "2026-1585", localDate: "2026-11-18", timestamp: "2026-11-18T12:00:00Z" },
    { id: "ev-wl", stream: "watchlist", watchPropertyId: "prop-pierce", hcad: "1490700010001", address: "", localDate: "2026-11-19", timestamp: "2026-11-19T12:00:00Z" },
    { id: "ev-perm", stream: "permits", hcad: "1490700010001", address: "1226 W Pierce St", localDate: "2026-11-20", timestamp: "2026-11-20T12:00:00Z" },
  ]);
  assert.equal(directionalGroups.length, 1);

  const assemblageGroups = groupActivityEventsByProperty([
    { id: "e1", stream: "agenda", hcad: "0231000000006, 0231000000007", address: "2501 Canal St", localDate: "2026-11-18", timestamp: "2026-11-18T12:00:00Z" },
    { id: "e2", stream: "permits", hcad: "0231000000007", address: "2501 Canal St", localDate: "2026-11-19", timestamp: "2026-11-19T12:00:00Z" },
  ]);
  assert.equal(assemblageGroups.length, 1);

  const multiUnitGroups = groupActivityEventsByProperty([
    { id: "wl:1", stream: "watchlist", watchPropertyId: "prop-101", hcad: "0410000000101", address: "909 Texas Ave #101", localDate: "2026-11-18", timestamp: "2026-11-18T12:00:00Z" },
    { id: "perm:2", stream: "permits", hcad: "0410000000308", address: "909 Texas Ave #308", localDate: "2026-11-19", timestamp: "2026-11-19T12:00:00Z" },
    { id: "staff:3", stream: "staff", watchPropertyId: "prop-101", hcad: "", address: "909 Texas Ave #101", localDate: "2026-11-20", timestamp: "2026-11-20T12:00:00Z" },
  ]);
  assert.equal(multiUnitGroups.length, 2);
  assert.equal(multiUnitGroups.find((g) => g.watchPropertyId === "prop-101").events.length, 2);
});

test("buildPlatPolygonGeometry groups Esri clockwise exterior rings and counter-clockwise holes into Polygon vs MultiPolygon", () => {
  const cwTract1 = [
    [-95.39, 29.75],
    [-95.39, 29.76],
    [-95.38, 29.76],
    [-95.38, 29.75],
    [-95.39, 29.75],
  ];
  const ccwHole1 = [
    [-95.388, 29.752],
    [-95.382, 29.752],
    [-95.382, 29.758],
    [-95.388, 29.758],
    [-95.388, 29.752],
  ];
  const cwTract2 = [
    [-95.37, 29.75],
    [-95.37, 29.76],
    [-95.36, 29.76],
    [-95.36, 29.75],
    [-95.37, 29.75],
  ];
  const singleGeom = buildPlatPolygonGeometry([cwTract1, ccwHole1]);
  assert.equal(singleGeom.type, "Polygon");
  assert.equal(singleGeom.coordinates.length, 2);

  const multiGeom = buildPlatPolygonGeometry([cwTract1, ccwHole1, cwTract2]);
  assert.equal(multiGeom.type, "MultiPolygon");
  assert.equal(multiGeom.coordinates.length, 2);
  assert.equal(multiGeom.coordinates[0].length, 2);
  assert.equal(multiGeom.coordinates[1].length, 1);
});

test("data_sources_catalog.json registers coh_plattracker_gis_polygons as active_auto with dedicated SVG", () => {
  const catalog = JSON.parse(
    fs.readFileSync(path.join(REPO_ROOT, "app", "public", "data", "data_sources_catalog.json"), "utf8")
  );
  const allFeeds = (catalog.organizations || []).flatMap((org) => org.feeds || []);
  assert.equal(allFeeds.length, 47);
  const ptFeed = allFeeds.find((f) => f.id === "coh_plattracker_gis_polygons");
  assert.ok(ptFeed);
  assert.equal(ptFeed.status, "active_auto");
  assert.ok(
    fs.existsSync(path.join(REPO_ROOT, "app", "public", "img", "doc-types", "coh-plattracker-gis-polygons.svg"))
  );
});

test("isPlatItemInQueueGroup keeps unconfirmed designated plats in Needs Screening and excludes screened-out/ETJ rows", () => {
  const desigItem = { _c: { group: "designated" } };
  assert.equal(isPlatItemInQueueGroup(desigItem, "check", { tier: "2", isConfirmed: false }), true);
  assert.equal(isPlatItemInQueueGroup(desigItem, "designated", { tier: "2", isConfirmed: false }), true);
  assert.equal(isPlatItemInQueueGroup(desigItem, "check", { tier: "2", isConfirmed: true }), false);
  assert.equal(isPlatItemInQueueGroup(desigItem, "designated", { tier: "2", isConfirmed: true }), true);
  assert.equal(isPlatItemInQueueGroup(desigItem, "t2", { tier: "2", isConfirmed: true }), true);

  assert.equal(isPlatItemInQueueGroup({ _c: { group: "check" } }, "check", { tier: "1", isConfirmed: false }), true);
  assert.equal(isPlatItemInQueueGroup({ _c: { group: "check" } }, "check", { tier: "1", isConfirmed: true }), false);
  assert.equal(isPlatItemInQueueGroup({ _c: { group: "out" } }, "check", { tier: "", isConfirmed: false }), false);
  assert.equal(isPlatItemInQueueGroup({ _c: { group: "etj" } }, "check", { tier: "", isConfirmed: false }), false);
});

test("extractCanonicalNeighborhoods collapses mixed-case and slash duplicates while splitting straddling plats", () => {
  assert.deepEqual(extractCanonicalNeighborhoods("ACRES HOME,Acres Home"), ["ACRES HOME"]);
  assert.deepEqual(extractCanonicalNeighborhoods("Greater OST/South Union"), ["GREATER OST / SOUTH UNION"]);
  assert.deepEqual(extractCanonicalNeighborhoods("GREATER OST / SOUTH UNION"), ["GREATER OST / SOUTH UNION"]);
  assert.deepEqual(extractCanonicalNeighborhoods("KINGWOOD AREA,Kingwood Area"), ["KINGWOOD AREA"]);
  assert.deepEqual(extractCanonicalNeighborhoods("SPRING BRANCH EAST,Spring Branch East"), ["SPRING BRANCH EAST"]);
  assert.deepEqual(extractCanonicalNeighborhoods("SOUTH ACRES / CRESTMONT PARK, SOUTH PARK"), [
    "SOUTH ACRES / CRESTMONT PARK",
    "SOUTH PARK",
  ]);
  assert.deepEqual(extractCanonicalNeighborhoods(""), []);
});

test("applyWatchlistDirectNeighborhoodEdit normalizes neighborhood, latches neighborhoodEditedByHuman, and clears areaIds, superNeighborhoodMatch, and superNeighborhoodId", () => {
  const prop = normalizeWatchProperty({
    id: "wl-direct-nb-edit",
    parcelId: "0530390000903",
    address: "903 SAMPLE NB ST",
    hcadAccount: "0530390000903",
    yearBuilt: "1945",
    neighborhood: "Greater Third Ward",
    superNeighborhoodMatch: "Greater Third Ward",
    superNeighborhoodId: "67",
    areaIds: "area:priority:third_ward",
  });
  assert.equal(applyWatchlistDirectNeighborhoodEdit(prop, "  Greater Third Ward  "), false);
  assert.equal(prop.neighborhoodEditedByHuman, false);

  assert.equal(applyWatchlistDirectNeighborhoodEdit(prop, " Midtown "), true);
  assert.equal(prop.neighborhood, "Midtown");
  assert.equal(prop.neighborhoodEditedByHuman, true);
  assert.equal(prop.areaIds, "");
  assert.equal(prop.superNeighborhoodMatch, "");
  assert.equal(prop.superNeighborhoodId, "");

  assert.equal(applyWatchlistDirectNeighborhoodEdit(prop, ""), true);
  assert.equal(prop.neighborhood, "");
  assert.equal(prop.neighborhoodEditedByHuman, true);
  assert.equal(prop.areaIds, "");
  assert.equal(prop.superNeighborhoodMatch, "");
  assert.equal(prop.superNeighborhoodId, "");
});

test("syncWatchlistTierToPlatReviews keeps linked Agenda review confirmed on explicit Staff Tier 4 or Archived Tier 3 sync", () => {
  const cycles = {
    "2026-10-15": {
      items: [{ app: "2026-4401", name: "Downtown Warehouse", hcad: "0410000000099" }],
      reviews: { "2026-4401": { tier: "1", tierConfirmed: true } },
    },
  };
  syncWatchlistTierToPlatReviews({
    cycles,
    cycleOrder: ["2026-10-15"],
    prop: {
      id: "plat-2026-4401",
      appNo: "2026-4401",
      sourceCycleKey: "2026-10-15",
      hcadAccount: "0410000000099",
      tier: "4",
      tierConfirmed: false,
      trackerStatus: "Archived (Tier 4)",
    },
    newTier: "4",
    respectNewerReviews: false,
  });
  assert.equal(cycles["2026-10-15"].reviews["2026-4401"].tier, "4");
  assert.equal(cycles["2026-10-15"].reviews["2026-4401"].tierConfirmed, true);
});

test("normalizeWatchProperty forwards attentionOverride so Staff-overridden Watchlist items with a Screener recommendation retain confirmed tier", () => {
  const wp = normalizeWatchProperty({
    id: "wl-att-override-screener",
    parcelId: "0420010000888",
    address: "888 OVERRIDE ST",
    hcadAccount: "0420010000888",
    tier: "",
    tierConfirmed: true,
    significanceLevel: "",
    attentionOverride: "act",
    recommendedOutcome: "closed_not_relevant",
    recommendedSignificance: "not_significant",
    advocacyStatus: "monitoring",
    trackerStatus: "Active / High Priority",
  });
  assert.equal(wp.attentionOverride, "act");
  assert.equal(wp.tier, "1");
});

test("mergeHydratedCloudWatchlistEntry absorbs fresher cloud lastAutoSweepAt and [AUTO-SWEEP] checks even when cached updatedAt is newer", () => {
  const cachedProp = normalizeWatchProperty({
    id: "prop-sweep-cache-test",
    propertyName: "1658-1660 Sample Ave",
    address: "1658-1660 Sample Ave",
    hcadAccount: "1463480010001",
    tier: "1",
    tierConfirmed: true,
    trackerStatus: "Monitoring",
    notes: "Newer human field note cached on 12/03",
    updatedAt: "2026-12-03T23:46:40.000Z",
    lastAutoSweepAt: "2026-12-03T12:00:00Z",
    checklist: [
      {
        id: "chk-05",
        status: "In Progress",
        lastAutoSweepAt: "2026-12-03T12:00:00Z",
        checks: [
          { date: "2026-11-25", result: "[AUTO-SWEEP] HCAD baseline", source: "auto-sweep", agencyRecordId: "hcad:1" },
        ],
      },
      {
        id: "chk-14",
        status: "To Do",
        lastAutoSweepAt: "2026-12-03T12:00:00Z",
        checks: [],
      },
    ],
  });

  // Nightly pipeline_push_sweep_results advances lastAutoSweepAt without bumping human updatedAt
  const cloudProp = normalizeWatchProperty({
    id: "prop-sweep-cache-test",
    propertyName: "1658-1660 Sample Ave",
    address: "1658-1660 Sample Ave",
    hcadAccount: "1463480010001",
    tier: "1",
    tierConfirmed: true,
    trackerStatus: "Monitoring",
    notes: "Older human note from 11/13",
    updatedAt: "2026-11-13T23:05:09.338Z",
    lastAutoSweepAt: "2026-12-17T17:32:20Z",
    checklist: [
      {
        id: "chk-05",
        status: "In Progress",
        lastAutoSweepAt: "2026-12-17T17:32:20Z",
        checks: [
          { date: "2026-11-25", result: "[AUTO-SWEEP] HCAD baseline", source: "auto-sweep", agencyRecordId: "hcad:1" },
        ],
      },
      {
        id: "chk-14",
        status: "Flagged",
        lastAutoSweepAt: "2026-12-17T17:32:20Z",
        checks: [
          {
            date: "2026-12-16",
            discoveredAt: "2026-12-17",
            result: "[AUTO-SWEEP] COH Permit #26109999: DEMO RES/SEWER DISC",
            source: "auto-sweep",
            agencyRecordId: "coh-permit:26109999",
            adverse: true,
          },
        ],
      },
    ],
  });

  const { entry, updated } = mergeHydratedCloudWatchlistEntry(cachedProp, cloudProp);
  assert.equal(updated, true);
  assert.equal(entry.lastAutoSweepAt, "2026-12-17T17:32:20Z");
  assert.equal(entry.notes, "Newer human field note cached on 12/03");
  const chk14 = findChecklistRow(entry.checklist, "chk-14");
  assert.equal(chk14.lastAutoSweepAt, "2026-12-17T17:32:20Z");
  assert.equal(chk14.status, "Flagged");
  assert.ok(chk14.checks.some((c) => c.agencyRecordId === "coh-permit:26109999"));

  const latestTs = resolveLatestWatchlistSweepTimestamp([entry], "2026-12-10T02:03:27Z");
  assert.equal(latestTs, "2026-12-17T17:32:20Z");
});
