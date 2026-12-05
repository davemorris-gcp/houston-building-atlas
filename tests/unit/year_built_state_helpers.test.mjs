import test from "node:test";
import assert from "node:assert/strict";

import {
  applyHumanYearInputToReview,
  applyReviewYearTransition,
  applyWatchPropertyYearTransition,
  computeSiteDemolitionOverrideState,
  extractStandingYear,
  extractStandingYearOrDecade,
  hasStandingYearText,
  isReviewYearCleared,
  isWatchPropertyYearCleared,
  normalizeNonZeroYearText,
  planWatchlistYearEdit,
  reconcileReviewYearFromCloudParcel,
  resolveAgendaSitePatchYear,
  resolveAssessmentFallbackYear,
  resolveAssessmentYearBuilt,
  resolveEffectiveParcelYearLabel,
  resolveFetchedWatchlistYearAutofill,
  resolveLinkedReviewPatchYear,
  resolvePublishedOverrideYear,
  resolveSyncYearTransitionArgs,
} from "../../app/js/yearBuiltStateHelpers.js";
import { pruneStaleCarriedFromCycle } from "../../app/js/parcelIdentityPolicy.js";

test("extractStandingYear enforces 4-digit bounds and rejects decades or demolition text", () => {
  assert.equal(extractStandingYear("c. 1925"), 1925);
  assert.equal(extractStandingYear("ca. 1925?"), 1925);
  assert.equal(extractStandingYear("1812 / 1925"), 1925);
  assert.equal(extractStandingYear("1920s"), 0);
  assert.equal(extractStandingYear("1920's"), 0);
  assert.equal(extractStandingYear("1920\u2019s"), 0);
  assert.equal(extractStandingYear("Demolished in 1945"), 0);
  assert.equal(extractStandingYear("Vacant since 1950"), 0);
  assert.equal(extractStandingYear("ID1925"), 0);
  assert.equal(extractStandingYear("1925A"), 0);
});

test("extractStandingYearOrDecade parses decade labels within historic bounds", () => {
  assert.equal(extractStandingYearOrDecade(1925), 1925);
  assert.equal(extractStandingYearOrDecade("c. 1926"), 1926);
  assert.equal(extractStandingYearOrDecade("1920s"), 1920);
  assert.equal(extractStandingYearOrDecade("1980's"), 1980);
  assert.equal(extractStandingYearOrDecade("1840s"), 1840);
  assert.equal(extractStandingYearOrDecade("1830s"), 0);
  assert.equal(extractStandingYearOrDecade("1810s / 1920s"), 1920);
  assert.equal(extractStandingYearOrDecade("ID1920s"), 0);
  assert.equal(extractStandingYearOrDecade("Demolished in 1945"), 0);
  assert.equal(extractStandingYearOrDecade("Unknown"), 0);
});

test("normalizeNonZeroYearText, hasStandingYearText, and cleared-year predicates classify sentinels", () => {
  assert.equal(normalizeNonZeroYearText(" 1925 "), "1925");
  assert.equal(normalizeNonZeroYearText("0"), "");
  assert.equal(normalizeNonZeroYearText(0), "");
  assert.equal(normalizeNonZeroYearText(false), "");

  assert.equal(hasStandingYearText("c. 1926"), true);
  assert.equal(hasStandingYearText("1920s"), true);
  assert.equal(hasStandingYearText("1830s"), false);
  assert.equal(hasStandingYearText("Demolished in 1945"), false);
  assert.equal(hasStandingYearText("0"), false);

  assert.equal(isReviewYearCleared({ yearBuilt: "", humanEditedFields: ["yearBuilt"] }), true);
  assert.equal(isReviewYearCleared({ yearBuilt: "   ", humanEditedFields: ["yearBuilt"] }), true);
  assert.equal(isReviewYearCleared({ yearBuilt: "0" }), true);
  assert.equal(isReviewYearCleared({ yearBuilt: "", cloudYearCleared: true }), true);
  assert.equal(isReviewYearCleared({ yearBuilt: "1928", humanEditedFields: ["yearBuilt"] }), false);
  assert.equal(isReviewYearCleared({ yearBuilt: "" }), false);

  assert.equal(isWatchPropertyYearCleared({ yearBuilt: "", yearClearedByHuman: true }), true);
  assert.equal(isWatchPropertyYearCleared({ yearBuilt: "0" }), true);
  assert.equal(isWatchPropertyYearCleared({ yearBuilt: 0 }), true);
  assert.equal(isWatchPropertyYearCleared({ yearBuilt: "1928", yearClearedByHuman: true }), false);
  assert.equal(isWatchPropertyYearCleared({ yearBuilt: "" }), false);
});

test("resolveAssessmentFallbackYear and applyHumanYearInputToReview enforce cloud unset preservation and human lock transitions", () => {
  assert.equal(
    resolveAssessmentFallbackYear({ rawCloudParcel: { year_built: "" }, parcel: { year_built: 1949 } }),
    ""
  );
  assert.equal(
    resolveAssessmentFallbackYear({ rawCloudParcel: { year_built: 0 }, parcel: { year_built: 1949 } }),
    0
  );
  assert.equal(
    resolveAssessmentFallbackYear({ rawCloudParcel: null, parcel: { year_built: 1928 } }),
    1928
  );
  // Narrower single-lot cleared (0) cloud row must not override a wider multi-HCAD site fallback
  assert.equal(
    resolveAssessmentFallbackYear(
      {
        rawCloudParcel: { parcel_id: "0111111111111", hcad_num: "0111111111111", related_hcads: "0111111111111", year_built: 0 },
        parcel: { year_built: 1925 },
      },
      ["0111111111111", "0222222222222"]
    ),
    1925
  );

  const rev = { yearBuilt: "1949", carriedFields: ["yearBuilt", "address"], carriedFromCycle: "2026-10-01" };
  assert.equal(applyHumanYearInputToReview(rev, " c. 1926 "), true);
  assert.equal(rev.yearBuilt, "c. 1926");
  assert.deepEqual(rev.humanEditedFields, ["yearBuilt"]);
  assert.deepEqual(rev.carriedFields, ["address"]);

  assert.equal(applyHumanYearInputToReview(rev, ""), true);
  assert.equal(rev.yearBuilt, "");
  assert.equal(rev.cloudYearCleared, true);
  assert.deepEqual(rev.humanEditedFields, ["yearBuilt"]);
});

test("resolveSyncYearTransitionArgs validates core modes, coerces 0, and rejects invalid arguments", () => {
  assert.deepEqual(
    resolveSyncYearTransitionArgs({ mode: "set", yearText: "0", humanLock: "clear" }),
    { mode: "clear", yearText: "", humanLock: "clear", carriedTag: "clear" }
  );
  assert.deepEqual(
    resolveSyncYearTransitionArgs({ mode: "set", yearText: "1928", carriedTag: "keep" }),
    { mode: "set", yearText: "1928", humanLock: "clear", carriedTag: "keep" }
  );
  assert.equal(resolveSyncYearTransitionArgs({ mode: "set", yearText: "   " }), null);
  assert.throws(() => resolveSyncYearTransitionArgs({ mode: "clear_cloud_flag" }), TypeError);
  assert.throws(() => resolveSyncYearTransitionArgs({ mode: "bogus" }), TypeError);
  assert.throws(() => resolveSyncYearTransitionArgs({ mode: "clear", carriedTag: "bogus" }), TypeError);
});

test("applyReviewYearTransition applies clear, 0-coercion, set, unset, and clear_cloud_flag idempotently", () => {
  const rev = { yearBuilt: "1949", humanEditedFields: [] };
  assert.equal(applyReviewYearTransition(rev, { mode: "clear", humanLock: "mark" }), true);
  assert.equal(rev.cloudYearCleared, true);
  assert.deepEqual(rev.humanEditedFields, ["yearBuilt"]);
  assert.equal(applyReviewYearTransition(rev, { mode: "clear", humanLock: "mark" }), false);

  const revSet = { yearBuilt: "", cloudYearCleared: true, humanEditedFields: ["yearBuilt"] };
  assert.equal(applyReviewYearTransition(revSet, { mode: "set", yearText: " c. 1926 ", humanLock: "clear" }), true);
  assert.equal(revSet.yearBuilt, "c. 1926");
  assert.equal("cloudYearCleared" in revSet, false);

  const revUnset = { yearBuilt: "1920", cloudYearCleared: true, humanEditedFields: ["yearBuilt", "tier"] };
  assert.equal(applyReviewYearTransition(revUnset, { mode: "unset", humanLock: "clear" }), true);
  assert.equal(revUnset.yearBuilt, "");
  assert.deepEqual(revUnset.humanEditedFields, ["tier"]);

  const revLiteralZero = { yearBuilt: "0", cloudYearCleared: true, humanEditedFields: ["yearBuilt"] };
  assert.equal(applyReviewYearTransition(revLiteralZero, { mode: "clear_cloud_flag", humanLock: "clear" }), true);
  assert.equal(revLiteralZero.yearBuilt, "");
  assert.equal(isReviewYearCleared(revLiteralZero), false);
});

test("applyReviewYearTransition and pruneStaleCarriedFromCycle validate args and clean stale carried metadata", () => {
  assert.equal(applyReviewYearTransition(null, { mode: "clear" }), false);
  assert.throws(() => applyReviewYearTransition(null, { mode: "bogus" }), TypeError);
  assert.throws(() => applyReviewYearTransition({}, { mode: "clear", humanLock: "bogus" }), TypeError);
  assert.throws(() => applyReviewYearTransition({}, { mode: "clear", carriedTag: "bogus" }), TypeError);
  assert.throws(() => applyReviewYearTransition(null, { mode: "set", yearText: "   " }), TypeError);

  const revCarriedOnly = {
    yearBuilt: "",
    cloudYearCleared: true,
    carriedFields: ["yearBuilt"],
    carriedFromCycle: "2026-10-01",
  };
  assert.equal(applyReviewYearTransition(revCarriedOnly, { mode: "clear", carriedTag: "clear" }), true);
  assert.deepEqual(revCarriedOnly.carriedFields, []);
  assert.equal("carriedFromCycle" in revCarriedOnly, false);

  const revWithConfirm = {
    carriedFields: ["", "   "],
    carriedFromCycle: "2026-10-01",
    carriedConfirmedFromCycle: "2026-10-01",
  };
  assert.equal(pruneStaleCarriedFromCycle(revWithConfirm), false);
  delete revWithConfirm.carriedConfirmedFromCycle;
  assert.equal(pruneStaleCarriedFromCycle(revWithConfirm), true);
  assert.equal("carriedFromCycle" in revWithConfirm, false);
});

test("applyWatchPropertyYearTransition enforces clear, set, unset, 0-coercion, and upfront validation", () => {
  const wp = { yearBuilt: 1949, yearClearedByHuman: false };
  assert.equal(applyWatchPropertyYearTransition(wp, { mode: "clear" }), true);
  assert.equal(wp.yearBuilt, "");
  assert.equal(wp.yearClearedByHuman, true);
  assert.equal(applyWatchPropertyYearTransition(wp, { mode: "set", yearText: " 1920s " }), true);
  assert.equal(wp.yearBuilt, "1920s");
  assert.equal(wp.yearClearedByHuman, false);
  assert.equal(applyWatchPropertyYearTransition(wp, { mode: "set", yearText: "0" }), true);
  assert.equal(wp.yearClearedByHuman, true);
  assert.equal(applyWatchPropertyYearTransition(wp, { mode: "unset" }), true);
  assert.equal(wp.yearClearedByHuman, false);

  assert.equal(applyWatchPropertyYearTransition(null, { mode: "clear" }), false);
  assert.throws(() => applyWatchPropertyYearTransition(null, { mode: "invalid" }), TypeError);
  assert.throws(() => applyWatchPropertyYearTransition(null, { mode: "set", yearText: "" }), TypeError);
});

test("resolveEffectiveParcelYearLabel and resolveAssessmentYearBuilt enforce verified year authority", () => {
  assert.equal(resolveEffectiveParcelYearLabel({ rawCloudParcelYear: "", watchProp: null }), "");
  assert.equal(resolveEffectiveParcelYearLabel({ rawCloudParcelYear: 0, watchProp: { yearBuilt: "1926" } }), 0);
  assert.equal(resolveEffectiveParcelYearLabel({ rawCloudParcelYear: 1926, watchProp: { yearBuilt: "c. 1926" } }), "c. 1926");
  assert.equal(resolveEffectiveParcelYearLabel({ rawCloudParcelYear: 1930, watchProp: { yearBuilt: "c. 1926" } }), 1930);
  assert.equal(resolveEffectiveParcelYearLabel({ rawCloudParcelYear: "", watchProp: { yearBuilt: "", yearClearedByHuman: true } }), 0);

  assert.equal(
    resolveAssessmentYearBuilt({ cloudParcel: { year_built: "" }, review: { yearBuilt: "1925" }, watchProp: { yearBuilt: "", yearClearedByHuman: true }, atlasFallbackYear: 1949 }),
    1925
  );
  assert.equal(
    resolveAssessmentYearBuilt({ cloudParcel: { year_built: "" }, review: { yearBuilt: "1920s" }, watchProp: { yearBuilt: "", yearClearedByHuman: true }, atlasFallbackYear: 1949 }),
    ""
  );
});

test("computeSiteDemolitionOverrideState honors curated overrides, mixed demolished+vacant sites, and diverged review HCADs", () => {
  const overrideWins = computeSiteDemolitionOverrideState({
    rawHcadInputs: ["0999999000001"],
    curatedOverrides: { "0999999000001": { year_built: 1935 } },
    parcelBreakdown: [{ hcad: "0999999000001", oldestYearBuilt: 1912, allYearsBuilt: [1912] }],
  });
  assert.equal(overrideWins.oldestRemainingYear, 1935);

  const mixedDemoVacant = computeSiteDemolitionOverrideState({
    rawHcadInputs: ["0999999000001", "0999999000002"],
    curatedOverrides: { "0999999000001": { year_built: 0, suppress_only: true } },
    parcelBreakdown: [
      { hcad: "0999999000001", oldestYearBuilt: 1949, allYearsBuilt: [1949] },
      { hcad: "0999999000002", isVacant: true },
    ],
  });
  assert.equal(mixedDemoVacant.allDemolished, true);
  assert.deepEqual(mixedDemoVacant.demolishedYears, [1949]);

  const divergedBreakdown = computeSiteDemolitionOverrideState({
    rawHcadInputs: ["0999999000002"],
    staticHcadInputs: ["0111111111111"],
    parcelBreakdown: [{ hcad: "0111111111111", oldestYearBuilt: 1915, allYearsBuilt: [1915] }],
    review: { hcad: "0999999000002", humanEditedFields: ["hcad"] },
  });
  assert.deepEqual(divergedBreakdown.hcadIds, ["0999999000002"]);
  assert.equal(divergedBreakdown.oldestRemainingYear, 0);
});

test("computeSiteDemolitionOverrideState preserves confirmedVacant against raw HCAD hydration and placeholders while honoring verified standing years", () => {
  const hydratedMap = new Map([["0999999000001", { hcad: "0999999000001", allYears: [1949] }]]);
  const unreviewedVacant = computeSiteDemolitionOverrideState({
    rawHcadInputs: ["0999999000001"],
    localHcadMap: hydratedMap,
    parcelBreakdown: [{ hcad: "0999999000001", oldestYearBuilt: 1949, allYearsBuilt: [1949] }],
    confirmedVacant: true,
    review: {},
  });
  assert.equal(unreviewedVacant.allDemolished, true);
  assert.equal(unreviewedVacant.yearSuppressed, true);

  for (const placeholder of ["Demolished", "Demolished in 1945", "Vacant", "Unknown"]) {
    const state = computeSiteDemolitionOverrideState({
      rawHcadInputs: ["0999999000001"],
      localHcadMap: hydratedMap,
      confirmedVacant: true,
      review: { yearBuilt: placeholder },
    });
    assert.equal(state.yearSuppressed, true);
  }

  for (const verifiedYr of [1925, "c. 1926", "1920s"]) {
    const state = computeSiteDemolitionOverrideState({
      rawHcadInputs: ["0999999000001"],
      confirmedVacant: true,
      cloudParcelYear: verifiedYr,
    });
    assert.equal(state.allDemolished, false);
  }
});

test("resolveAgendaSitePatchYear enforces tri-state suppression, circa/decade labels, and partial-demolition precedence", () => {
  assert.deepEqual(
    resolveAgendaSitePatchYear({ siteDemo: { yearSuppressed: true }, review: { yearBuilt: "1949" }, atlasFallbackYear: 1949 }),
    { effectiveYear: "", patchYear: 0, yearSuppressed: true }
  );
  assert.deepEqual(
    resolveAgendaSitePatchYear({ siteDemo: { yearSuppressed: false, anyDemolished: true, oldestRemainingYear: 1938 }, review: { yearBuilt: "" }, parcelYearBuilt: 1915, atlasFallbackYear: 1915 }),
    { effectiveYear: "1938", patchYear: 1938, yearSuppressed: false }
  );
  assert.deepEqual(
    resolveAgendaSitePatchYear({ siteDemo: { yearSuppressed: false, anyDemolished: true, oldestRemainingYear: 0 }, review: { yearBuilt: "" }, parcelYearBuilt: 1915, atlasFallbackYear: 1915 }),
    { effectiveYear: "", patchYear: "", yearSuppressed: false }
  );
  assert.deepEqual(
    resolveAgendaSitePatchYear({ siteDemo: { yearSuppressed: false, anyDemolished: false }, review: { yearBuilt: " c. 1926 ", humanEditedFields: ["yearBuilt"] }, parcelYearBuilt: 0 }),
    { effectiveYear: "c. 1926", patchYear: 1926, yearSuppressed: false }
  );
  assert.deepEqual(
    resolveAgendaSitePatchYear({ siteDemo: { yearSuppressed: false, anyDemolished: false }, review: { yearBuilt: "1920s", humanEditedFields: ["yearBuilt"] }, parcelYearBuilt: 1949 }),
    { effectiveYear: "1920s", patchYear: "", yearSuppressed: false }
  );
  assert.deepEqual(
    resolveAgendaSitePatchYear({ siteDemo: { yearSuppressed: false, anyDemolished: false }, review: { yearBuilt: "" }, parcelYearBuilt: "bogus" }),
    { effectiveYear: "bogus", patchYear: "", yearSuppressed: false }
  );
});

test("reconcileReviewYearFromCloudParcel evaluates getSiteDemo lazily on clear, unset, and human-locked reviews while unsetting demolished circa labels", () => {
  let calls = 0;
  const siteDemo = () => {
    calls++;
    return { allDemolished: false };
  };
  const revClear = { yearBuilt: "1949" };
  assert.equal(reconcileReviewYearFromCloudParcel({ review: revClear, rawCloudParcel: { year_built: 0 }, getSiteDemo: siteDemo }), true);
  assert.equal(revClear.cloudYearCleared, true);

  const revUnset = { yearBuilt: "", cloudYearCleared: true };
  assert.equal(reconcileReviewYearFromCloudParcel({ review: revUnset, rawCloudParcel: { year_built: "" }, getSiteDemo: siteDemo }), true);
  assert.equal(revUnset.cloudYearCleared, undefined);

  const revHumanLocked = { yearBuilt: "c. 1925", humanEditedFields: ["yearBuilt"], updated: "2026-12-05T12:00:00Z" };
  assert.equal(
    reconcileReviewYearFromCloudParcel({
      review: revHumanLocked,
      rawCloudParcel: { year_built: 1925, updated_at: "2026-12-05T11:00:00Z" },
      getSiteDemo: siteDemo,
    }),
    false
  );
  assert.equal(calls, 0);

  // Non-demolished site preserves circa label ("c. 1925") after checking getSiteDemo
  const revCircaStanding = { yearBuilt: "c. 1925" };
  assert.equal(reconcileReviewYearFromCloudParcel({ review: revCircaStanding, rawCloudParcel: { year_built: 1925 }, getSiteDemo: siteDemo }), false);
  assert.equal(revCircaStanding.yearBuilt, "c. 1925");
  assert.equal(calls, 1);

  // Demolished site (allDemolished or conflicting partial demolition) unsets non-human-edited circa label
  const revCircaAllDemo = { yearBuilt: "c. 1925", carriedFields: ["yearBuilt"], carriedFromCycle: "2026-03-19" };
  assert.equal(
    reconcileReviewYearFromCloudParcel({
      review: revCircaAllDemo,
      rawCloudParcel: { year_built: 1925 },
      getSiteDemo: () => ({ allDemolished: true, anyDemolished: true, oldestRemainingYear: 0, demolishedYears: [1925] }),
    }),
    true
  );
  assert.equal(revCircaAllDemo.yearBuilt, "");
  assert.equal("carriedFromCycle" in revCircaAllDemo, false);

  const revCircaPartialDemo = { yearBuilt: "c. 1925", carriedFields: ["yearBuilt"], carriedFromCycle: "2026-03-19" };
  assert.equal(
    reconcileReviewYearFromCloudParcel({
      review: revCircaPartialDemo,
      rawCloudParcel: { year_built: 1925 },
      getSiteDemo: () => ({ allDemolished: false, anyDemolished: true, oldestRemainingYear: 1960, demolishedYears: [1925] }),
    }),
    true
  );
  assert.equal(revCircaPartialDemo.yearBuilt, "");

  const revRestore = { yearBuilt: "1949" };
  assert.equal(reconcileReviewYearFromCloudParcel({ review: revRestore, rawCloudParcel: { year_built: 1928 }, getSiteDemo: siteDemo }), true);
  assert.equal(revRestore.yearBuilt, "1928");
  assert.equal(calls, 2);
});

test("reconcileReviewYearFromCloudParcel enforces partial-demolition conflict guards and demolishedYears matching", () => {
  const revPartialStale = { yearBuilt: "" };
  assert.equal(
    reconcileReviewYearFromCloudParcel({
      review: revPartialStale,
      rawCloudParcel: { year_built: 1915 },
      getSiteDemo: () => ({ allDemolished: false, anyDemolished: true, oldestRemainingYear: 1938 }),
    }),
    false
  );

  const revPartialMatch = { yearBuilt: "" };
  assert.equal(
    reconcileReviewYearFromCloudParcel({
      review: revPartialMatch,
      rawCloudParcel: { year_built: 1938 },
      getSiteDemo: () => ({ allDemolished: false, anyDemolished: true, oldestRemainingYear: 1938 }),
    }),
    true
  );
  assert.equal(revPartialMatch.yearBuilt, "1938");

  const demolishedMatchRev = { yearBuilt: "1915" };
  assert.equal(
    reconcileReviewYearFromCloudParcel({
      review: demolishedMatchRev,
      rawCloudParcel: { year_built: 1915 },
      getSiteDemo: () => ({ allDemolished: false, anyDemolished: true, oldestRemainingYear: 0, demolishedYears: [1915] }),
    }),
    true
  );
  assert.equal(demolishedMatchRev.yearBuilt, "");

  // Unhydrated standing sibling year (1934) that does not belong to demolished lot (1949) survives
  const unhydratedDemo = computeSiteDemolitionOverrideState({
    rawHcadInputs: ["0999999000001", "0999999000002"],
    curatedOverrides: { "0999999000001": { year_built: 0, suppress_only: true, original_hcad_year: 1949 } },
  });
  const siblingStandingRev = { yearBuilt: "1934" };
  assert.equal(
    reconcileReviewYearFromCloudParcel({
      review: siblingStandingRev,
      rawCloudParcel: { year_built: 1934 },
      getSiteDemo: () => unhydratedDemo,
    }),
    false
  );
  assert.equal(siblingStandingRev.yearBuilt, "1934");
});

test("reconcileReviewYearFromCloudParcel preserves human locks on demolition echoes and obeys cloud timestamps", () => {
  const humanEditedPartial = { yearBuilt: "1925", humanEditedFields: ["yearBuilt"], updated: "2026-12-04T19:00:00Z" };
  assert.equal(
    reconcileReviewYearFromCloudParcel({
      review: humanEditedPartial,
      rawCloudParcel: { year_built: 1925, updated_at: "2026-12-04T19:00:01Z" },
      getSiteDemo: () => ({ allDemolished: false, anyDemolished: true, oldestRemainingYear: 1938 }),
    }),
    false
  );
  assert.equal(humanEditedPartial.yearBuilt, "1925");

  const restoreLocked = { yearBuilt: "", cloudYearCleared: true, humanEditedFields: ["yearBuilt"], updated: "2026-12-04T19:00:00Z" };
  assert.equal(
    reconcileReviewYearFromCloudParcel({
      review: restoreLocked,
      rawCloudParcel: { year_built: 1928, updated_at: "2026-12-04T20:00:00Z" },
    }),
    true
  );
  assert.equal(restoreLocked.yearBuilt, "1928");
  assert.deepEqual(restoreLocked.humanEditedFields, []);

  const decadeRev = { yearBuilt: "1920s", humanEditedFields: ["yearBuilt"], updated: "2026-12-04T19:00:00Z" };
  assert.equal(
    reconcileReviewYearFromCloudParcel({
      review: decadeRev,
      rawCloudParcel: { year_built: "", updated_at: "2026-12-04T20:00:00Z" },
    }),
    false
  );
  assert.equal(decadeRev.yearBuilt, "1920s");

  const carriedCirca = { yearBuilt: "c. 1938", carriedFields: ["yearBuilt"] };
  assert.equal(
    reconcileReviewYearFromCloudParcel({ review: carriedCirca, rawCloudParcel: { year_built: 1938 } }),
    true
  );
  assert.deepEqual(carriedCirca.carriedFields, []);
});

test("planWatchlistYearEdit guards untouched stale state, non-canonical decades, and explicit 0 re-clears", () => {
  const untouched = planWatchlistYearEdit({ prevYearBuilt: "1936", prevYearCleared: false, rawInputYear: "1936", hasCloudParcelRow: true, fallbackParcelYear: 0 });
  assert.equal(untouched.shouldSyncParcel, false);
  assert.equal(untouched.nextParcelYear, 0);

  const decadePlan = planWatchlistYearEdit({ prevYearBuilt: "1949", prevYearCleared: false, rawInputYear: "1920s", hasCloudParcelRow: true, fallbackParcelYear: 1949 });
  assert.equal(decadePlan.nextParcelYear, "");
  assert.equal(decadePlan.shouldSyncParcel, true);

  const clearPlan = planWatchlistYearEdit({ prevYearBuilt: "1924", prevYearCleared: false, rawInputYear: "", hasCloudParcelRow: true, fallbackParcelYear: 1924 });
  assert.deepEqual(clearPlan.transitionArgs, { mode: "clear" });
  assert.equal(clearPlan.nextParcelYear, 0);

  const explicitZero = planWatchlistYearEdit({ prevYearBuilt: "", prevYearCleared: true, rawInputYear: "0", hasCloudParcelRow: true, fallbackParcelYear: 1928 });
  assert.equal(explicitZero.watchYearInputChanged, true);
  assert.equal(explicitZero.nextParcelYear, 0);
});

test("resolvePublishedOverrideYear handles vacant, partial-demolition, and multi-HCAD oldest-remaining rules", () => {
  assert.deepEqual(
    resolvePublishedOverrideYear({ isVacantFlag: true, suggestedYearBuilt: 0, siteDemo: { allDemolished: false, oldestRemainingYear: 1938 } }),
    { effectiveVacant: true, standingYear: 1938, parcelYearBuilt: 1938, transitionArgs: { mode: "set", yearText: "1938" } }
  );
  assert.deepEqual(
    resolvePublishedOverrideYear({ isVacantFlag: true, suggestedYearBuilt: 0, siteDemo: { allDemolished: false, anyDemolished: true, oldestRemainingYear: 0 } }),
    { effectiveVacant: true, standingYear: 0, parcelYearBuilt: "", transitionArgs: { mode: "unset" } }
  );
  assert.deepEqual(
    resolvePublishedOverrideYear({ isVacantFlag: true, suggestedYearBuilt: 0, siteDemo: { allDemolished: true, oldestRemainingYear: 0 } }),
    { effectiveVacant: true, standingYear: 0, parcelYearBuilt: 0, transitionArgs: { mode: "clear" } }
  );
  assert.deepEqual(
    resolvePublishedOverrideYear({ isVacantFlag: false, suggestedYearBuilt: "1955", siteDemo: { hcadIds: ["0111111111111", "0222222222222"], allDemolished: false, oldestRemainingYear: 1920 } }),
    { effectiveVacant: false, standingYear: 1920, parcelYearBuilt: 1920, transitionArgs: { mode: "set", yearText: "1920" } }
  );
  assert.deepEqual(
    resolvePublishedOverrideYear({ isVacantFlag: false, suggestedYearBuilt: "1955", siteDemo: { hcadIds: ["0111111111111"], allDemolished: false, oldestRemainingYear: 1920 } }),
    { effectiveVacant: false, standingYear: 1955, parcelYearBuilt: 1955, transitionArgs: { mode: "set", yearText: "1955" } }
  );
});

test("resolveLinkedReviewPatchYear protects distinct parcels and authoritative cloud years", () => {
  assert.equal(resolveLinkedReviewPatchYear({ watchOwnParcelId: "0999999000001", entryParcelId: "0999999000001", yearPlan: { watchYearInputChanged: true, nextParcelYear: 1928 }, cachedEntryParcelYear: 1949 }), undefined);
  assert.equal(resolveLinkedReviewPatchYear({ watchOwnParcelId: "0999999000001", entryParcelId: "0999999000001", yearPlan: { watchYearInputChanged: false, nextParcelYear: 0 }, cachedEntryParcelYear: 0 }), 0);
  assert.equal(resolveLinkedReviewPatchYear({ watchOwnParcelId: "0999999000001", entryParcelId: "0999999000001", yearPlan: { watchYearInputChanged: false, nextParcelYear: "" }, cachedEntryParcelYear: "" }), "");
  assert.equal(resolveLinkedReviewPatchYear({ watchOwnParcelId: "0999999000001", entryParcelId: "0999999000001", yearPlan: { watchYearInputChanged: false, nextParcelYear: "" }, cachedEntryParcelYear: undefined }), undefined);
  assert.equal(resolveLinkedReviewPatchYear({ watchOwnParcelId: "0999999000099", entryParcelId: "CAMPUS:OAKDALE", yearPlan: { watchYearInputChanged: false, nextParcelYear: 1940 }, cachedEntryParcelYear: 0 }), 0);
});

test("resolveFetchedWatchlistYearAutofill selects verified cloud or oldest multi-parcel year while honoring cleared state", () => {
  const verified = resolveFetchedWatchlistYearAutofill({ parcels: [{ overrideYearBuilt: 1935, allYears: [1915] }], rawCloudParcelYear: 1928, watchProp: { yearBuilt: "c. 1928" }, currentInputYear: "" });
  assert.equal(verified.targetYr, "c. 1928");
  assert.equal(verified.statusReason, "populated_verified");

  const multiMin = resolveFetchedWatchlistYearAutofill({ parcels: [{ overrideYearBuilt: 1955, allYears: [1910] }, { overrideYearBuilt: 0, allYears: [1922, 1948] }], rawCloudParcelYear: "", watchProp: { yearBuilt: "" }, currentInputYear: "" });
  assert.equal(multiMin.targetYr, "1922");
  assert.equal(multiMin.statusReason, "populated_oldest");

  const cleared = resolveFetchedWatchlistYearAutofill({ parcels: [{ allYears: [1949] }], rawCloudParcelYear: 0, watchProp: { yearBuilt: "" }, currentInputYear: "" });
  assert.equal(cleared.shouldPopulate, false);
  assert.equal(cleared.statusReason, "suppressed_cleared");

  const kept = resolveFetchedWatchlistYearAutofill({ parcels: [{ allYears: [1949] }], rawCloudParcelYear: "", watchProp: { yearBuilt: "" }, currentInputYear: "1930" });
  assert.equal(kept.statusReason, "kept_existing");

  const vacant = resolveFetchedWatchlistYearAutofill({ parcels: [{ allYears: [] }], rawCloudParcelYear: "", watchProp: { yearBuilt: "" }, currentInputYear: "" });
  assert.equal(vacant.statusReason, "vacant");
});

test("reconcileReviewYearFromCloudParcel isolates multi-HCAD and narrower single-lot reviews across cloud rows", async (t) => {
  const singleCloud = { parcel_id: "0111111111111", hcad_num: "0111111111111", related_hcads: "0111111111111", year_built: 0, updated_at: "2026-12-05T08:00:00Z" };
  const campusCloud = { parcel_id: "CAMPUS:ST_LUKE", hcad_num: "0111111111111", related_hcads: "0111111111111; 0222222222222", year_built: 1925, updated_at: "2026-12-05T10:00:00Z" };

  await t.test("blocks partial single-lot clear, standing year, and blank reset on 2-HCAD plat while applying full-coverage row", () => {
    const multiRev = { yearBuilt: "1934", updated: "2026-10-15T12:00:00Z" };
    assert.equal(reconcileReviewYearFromCloudParcel({ review: multiRev, rawCloudParcel: singleCloud, reviewHcads: ["0111111111111", "0222222222222"] }), false);
    assert.equal(reconcileReviewYearFromCloudParcel({ review: multiRev, rawCloudParcel: { ...singleCloud, year_built: 1985 }, reviewHcads: ["0111111111111", "0222222222222"] }), false);
    assert.equal(multiRev.yearBuilt, "1934");

    const clearedMultiRev = { yearBuilt: "", cloudYearCleared: true, humanEditedFields: ["yearBuilt"], updated: "2026-12-01T10:00:00Z" };
    assert.equal(reconcileReviewYearFromCloudParcel({ review: clearedMultiRev, rawCloudParcel: { ...singleCloud, year_built: "" }, reviewHcads: ["0111111111111", "0222222222222"] }), false);
    assert.equal(clearedMultiRev.cloudYearCleared, true);

    const fullMultiCloud = { ...singleCloud, related_hcads: "0111111111111; 0222222222222" };
    assert.equal(reconcileReviewYearFromCloudParcel({ review: multiRev, rawCloudParcel: fullMultiCloud, reviewHcads: ["0111111111111", "0222222222222"] }), true);
    assert.equal(multiRev.cloudYearCleared, true);
  });

  await t.test("preserves narrower single-lot human edits and carried clears against wider CAMPUS:* standing or unset cloud rows", () => {
    const singleClearedRev = { yearBuilt: "", cloudYearCleared: true, humanEditedFields: ["yearBuilt"], updated: "2026-12-05T09:00:00Z" };
    assert.equal(reconcileReviewYearFromCloudParcel({ review: singleClearedRev, rawCloudParcel: campusCloud, reviewHcads: ["0111111111111"] }), false);
    assert.equal(singleClearedRev.yearBuilt, "");
    assert.equal(singleClearedRev.cloudYearCleared, true);

    const singleAnnexRev = { yearBuilt: "1962", humanEditedFields: ["yearBuilt"], updated: "2026-12-05T09:00:00Z" };
    assert.equal(reconcileReviewYearFromCloudParcel({ review: singleAnnexRev, rawCloudParcel: campusCloud, reviewHcads: ["0111111111111"] }), false);
    assert.equal(singleAnnexRev.yearBuilt, "1962");

    const carriedClearPeer = { yearBuilt: "", cloudYearCleared: true, carriedFields: ["yearBuilt"], carriedFromCycle: "2026-10-15", updated: "2026-12-05T09:00:00Z" };
    assert.equal(reconcileReviewYearFromCloudParcel({ review: carriedClearPeer, rawCloudParcel: campusCloud, reviewHcads: ["0111111111111"] }), false);
    assert.equal(carriedClearPeer.cloudYearCleared, true);

    const unsetCampusCloud = { ...campusCloud, year_built: "" };
    assert.equal(reconcileReviewYearFromCloudParcel({ review: singleClearedRev, rawCloudParcel: unsetCampusCloud, reviewHcads: ["0111111111111"] }), false);
    assert.equal(singleClearedRev.cloudYearCleared, true);
  });

  await t.test("unsets unedited static standing year on an allDemolished single-lot review inside CAMPUS:*", () => {
    const uneditedDemoRev = { yearBuilt: "1949", updated: "2026-10-15T12:00:00Z" };
    assert.equal(
      reconcileReviewYearFromCloudParcel({
        review: uneditedDemoRev,
        rawCloudParcel: campusCloud,
        reviewHcads: ["0111111111111"],
        getSiteDemo: () => ({ allDemolished: true, anyDemolished: true, oldestRemainingYear: 0, demolishedYears: [1949] }),
      }),
      true
    );
    assert.equal(uneditedDemoRev.yearBuilt, "");
  });

  await t.test("preserves unparceled (reviewHcads: []) human edits against wider multi-HCAD cloud rows without activating on null", () => {
    const unparceledHumanRev = {
      yearBuilt: "1955",
      humanEditedFields: ["hcad", "yearBuilt"],
      updated: "2026-12-05T09:00:00Z",
    };
    assert.equal(
      reconcileReviewYearFromCloudParcel({
        review: unparceledHumanRev,
        rawCloudParcel: campusCloud,
        reviewHcads: [],
      }),
      false
    );
    assert.equal(unparceledHumanRev.yearBuilt, "1955");
    assert.deepEqual(unparceledHumanRev.humanEditedFields, ["hcad", "yearBuilt"]);

    const omittedHcadRev = {
      yearBuilt: "1955",
      humanEditedFields: ["yearBuilt"],
      updated: "2026-12-05T09:00:00Z",
    };
    assert.equal(
      reconcileReviewYearFromCloudParcel({
        review: omittedHcadRev,
        rawCloudParcel: campusCloud,
        reviewHcads: null,
      }),
      true
    );
    assert.equal(omittedHcadRev.yearBuilt, "1925");
  });

  await t.test("reconciles unparceled (reviewHcads: []) review against newer single-HCAD cloud row", () => {
    const singleLotNewerCloud = {
      parcel_id: "0111111111111",
      hcad_num: "0111111111111",
      related_hcads: "0111111111111",
      year_built: 1928,
      updated_at: "2026-12-05T10:00:00Z",
    };
    const unparceledSingleRev = {
      yearBuilt: "1955",
      humanEditedFields: ["yearBuilt"],
      updated: "2026-12-05T09:00:00Z",
    };
    assert.equal(
      reconcileReviewYearFromCloudParcel({
        review: unparceledSingleRev,
        rawCloudParcel: singleLotNewerCloud,
        reviewHcads: [],
      }),
      true
    );
    assert.equal(unparceledSingleRev.yearBuilt, "1928");

    // String "" and empty Set activate uncovered-sibling protection identically to []
    const unparceledStrRev = {
      yearBuilt: "1955",
      humanEditedFields: ["yearBuilt"],
      updated: "2026-12-05T09:00:00Z",
    };
    assert.equal(
      reconcileReviewYearFromCloudParcel({
        review: unparceledStrRev,
        rawCloudParcel: campusCloud,
        reviewHcads: "",
      }),
      false
    );
    assert.equal(
      reconcileReviewYearFromCloudParcel({
        review: unparceledStrRev,
        rawCloudParcel: campusCloud,
        reviewHcads: new Set(),
      }),
      false
    );
    assert.equal(unparceledStrRev.yearBuilt, "1955");
  });
});

test("resolveAssessmentFallbackYear preserves overlapping narrower standing cloud years while allowing cleared/unset fallback", () => {
  const site = ["0111111111111", "0222222222222"];
  const narrowerStandingCloud = {
    parcel_id: "0111111111111",
    hcad_num: "0111111111111",
    related_hcads: "0111111111111",
    year_built: 1920,
  };
  assert.equal(
    resolveAssessmentFallbackYear(
      { rawCloudParcel: narrowerStandingCloud, parcel: { year_built: "" } },
      site
    ),
    1920
  );
  assert.equal(
    resolveAssessmentFallbackYear(
      { rawCloudParcel: narrowerStandingCloud, parcel: { year_built: 1965 } },
      site
    ),
    1920
  );
  assert.equal(
    resolveAssessmentFallbackYear(
      { rawCloudParcel: narrowerStandingCloud, parcel: { year_built: 1910 } },
      site
    ),
    1910
  );
  // Narrower cleared (0) or unset ("") cloud rows still fall back to wider assessment year
  assert.equal(
    resolveAssessmentFallbackYear(
      { rawCloudParcel: { ...narrowerStandingCloud, year_built: 0 }, parcel: { year_built: 1955 } },
      site
    ),
    1955
  );
  assert.equal(
    resolveAssessmentFallbackYear(
      { rawCloudParcel: { ...narrowerStandingCloud, year_built: "" }, parcel: { year_built: 1955 } },
      site
    ),
    1955
  );
  // Disjoint standing cloud row falls back to derived year
  assert.equal(
    resolveAssessmentFallbackYear(
      {
        rawCloudParcel: { parcel_id: "0333333333333", hcad_num: "0333333333333", year_built: 1920 },
        parcel: { year_built: 1965 },
      },
      site
    ),
    1965
  );
});

test("computeSiteDemolitionOverrideState normalizes string/null rawHcadInputs and unwraps curatedOverrides.overrides", () => {
  const fromString = computeSiteDemolitionOverrideState({
    rawHcadInputs: "0123456789012",
    curatedOverrides: { overrides: { "0123456789012": { suppress_only: true } } },
  });
  assert.deepEqual(fromString.hcadIds, ["0123456789012"]);
  assert.deepEqual(fromString.demolishedIds, ["0123456789012"]);
  assert.equal(fromString.allDemolished, true);

  const fromNull = computeSiteDemolitionOverrideState({
    rawHcadInputs: null,
    curatedOverrides: { overrides: {} },
  });
  assert.deepEqual(fromNull.hcadIds, []);
  assert.equal(fromNull.allDemolished, false);
});
