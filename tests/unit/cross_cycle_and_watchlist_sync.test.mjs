import test from "node:test";
import assert from "node:assert/strict";

import {
  classifyPlatItem,
  linkCrossCycleHistory,
  parseHcadAccountList,
  propagatePlatReviewFieldsAcrossCycles,
} from "../../app/js/platMonitorHelpers.js";
import { isReviewYearCleared } from "../../app/js/yearBuiltStateHelpers.js";
import {
  dedupeWatchlistProperties,
  findLinkedPlatReviewsForWatchProperty,
  mergeDuplicateWatchlistPair,
  normalizeWatchProperty,
  reconcileWatchlistProperty,
  serializeWatchPropertyForSync,
  syncWatchlistTierToPlatReviews,
  syncWatchlistYearToPlatReviews,
} from "../../app/js/watchlistSyncHelpers.js";

function makeTwoCycleFixture(c1Rev, c2Rev) {
  return {
    "2026-10-01": {
      items: [{ app: "2026-1522", name: "Eastwood Reserve", hcad: "0332280550022" }],
      reviews: { "2026-1522": { ...c1Rev } },
    },
    "2026-10-15": {
      items: [{ app: "2026-1522", name: "Eastwood Reserve", hcad: "0332280550022" }],
      reviews: { "2026-1522": { ...c2Rev } },
    },
  };
}

test("linkCrossCycleHistory preserves cloudYearCleared without copying stale HCAD year", () => {
  const cycles = {
    "2026-10-01": {
      items: [{ app: "2026-1522", name: "Eastwood Reserve", hcad: "0332280550022", atlas: { primaryAddress: "7108 EASTWOOD ST", earliestYearBuilt: 1949 } }],
      reviews: { "2026-1522": { yearBuilt: "", cloudYearCleared: true, tier: "3", tierConfirmed: true } },
    },
    "2026-10-15": {
      items: [{ app: "2026-1522", name: "Eastwood Reserve", hcad: "0332280550022", atlas: { primaryAddress: "7108 EASTWOOD ST", earliestYearBuilt: 1949 } }],
      reviews: { "2026-1522": { yearBuilt: "", cloudYearCleared: true, tier: "3", tierConfirmed: true } },
    },
  };
  linkCrossCycleHistory(cycles, ["2026-10-15", "2026-10-01"]);
  assert.equal(cycles["2026-10-15"].reviews["2026-1522"].yearBuilt, "");
  assert.equal(cycles["2026-10-15"].items[0].priorCycles[0].yearCleared, true);
});

test("linkCrossCycleHistory carries cleared year forward and later restores standing year", () => {
  const cycles = {
    "2026-10-01": {
      items: [{ app: "2026-1522", name: "Eastwood Reserve", hcad: "0332280550022", atlas: { primaryAddress: "7108 EASTWOOD ST", earliestYearBuilt: 1949 } }],
      reviews: { "2026-1522": { yearBuilt: "", humanEditedFields: ["yearBuilt"], tier: "3", tierConfirmed: true } },
    },
    "2026-10-15": {
      items: [{ app: "2026-1522", name: "Eastwood Reserve", hcad: "0332280550022", atlas: { primaryAddress: "7108 EASTWOOD ST", earliestYearBuilt: 1949 } }],
      reviews: { "2026-1522": { yearBuilt: "1949", autoEnriched: true, why: "Atlas matched HCAD parcel at 7108 EASTWOOD ST." } },
    },
  };
  linkCrossCycleHistory(cycles, ["2026-10-15", "2026-10-01"]);
  assert.equal(cycles["2026-10-15"].reviews["2026-1522"].yearBuilt, "");
  assert.equal(cycles["2026-10-15"].reviews["2026-1522"].cloudYearCleared, true);

  cycles["2026-10-01"].reviews["2026-1522"] = { yearBuilt: "1928", humanEditedFields: ["yearBuilt"], tier: "2", tierConfirmed: true };
  linkCrossCycleHistory(cycles, ["2026-10-15", "2026-10-01"]);
  assert.equal(cycles["2026-10-15"].reviews["2026-1522"].yearBuilt, "1928");
  assert.equal(cycles["2026-10-15"].reviews["2026-1522"].cloudYearCleared, undefined);
});

test("linkCrossCycleHistory does not fabricate Cycle 2 year from confirmedVacant static atlas fallback", () => {
  const cycles = {
    "2026-10-01": {
      cycleKey: "2026-10-01",
      items: [{ app: "2026-1523", name: "Stale Vacant Reserve", hcad: "0999999000009", atlas: { earliestYearBuilt: 1949, confirmedVacant: true } }],
      reviews: { "2026-1523": {} },
    },
    "2026-10-15": {
      cycleKey: "2026-10-15",
      items: [{ app: "2026-1523", name: "Stale Vacant Reserve", hcad: "0999999000009", deferral: "DEF1", atlas: { earliestYearBuilt: 1949, confirmedVacant: true } }],
      reviews: { "2026-1523": {} },
    },
  };
  linkCrossCycleHistory(cycles, ["2026-10-15", "2026-10-01"]);
  assert.equal(cycles["2026-10-15"].reviews["2026-1523"].yearBuilt || "", "");
});

test("linkCrossCycleHistory unsets downstream carried cleared/standing years when prior transitions to unset while keeping human locks", () => {
  const clearedCarry = {
    "2026-10-01": {
      items: [{ app: "2026-1588", name: "Sample Carry Site", hcad: "0999999000008" }],
      reviews: { "2026-1588": { yearBuilt: "", cloudYearCleared: true, humanEditedFields: ["yearBuilt"] } },
    },
    "2026-10-15": {
      items: [{ app: "2026-1588", name: "Sample Carry Site", hcad: "0999999000008" }],
      reviews: {},
    },
  };
  linkCrossCycleHistory(clearedCarry, ["2026-10-15", "2026-10-01"]);
  assert.equal(clearedCarry["2026-10-15"].reviews["2026-1588"].cloudYearCleared, true);
  clearedCarry["2026-10-01"].reviews["2026-1588"] = { yearBuilt: "" };
  linkCrossCycleHistory(clearedCarry, ["2026-10-15", "2026-10-01"]);
  assert.equal(isReviewYearCleared(clearedCarry["2026-10-15"].reviews["2026-1588"]), false);

  const lockedDownstream = {
    "2026-10-01": {
      items: [{ app: "2026-1590", name: "Sample Locked Carry Site", hcad: "0999999000010" }],
      reviews: { "2026-1590": { yearBuilt: "" } },
    },
    "2026-10-15": {
      items: [{ app: "2026-1590", name: "Sample Locked Carry Site", hcad: "0999999000010" }],
      reviews: { "2026-1590": { yearBuilt: "1932", carriedFields: ["yearBuilt"], humanEditedFields: ["yearBuilt"] } },
    },
  };
  linkCrossCycleHistory(lockedDownstream, ["2026-10-15", "2026-10-01"]);
  assert.equal(lockedDownstream["2026-10-15"].reviews["2026-1590"].yearBuilt, "1932");
});

test("propagatePlatReviewFieldsAcrossCycles supersedes peer humanEditedFields locks on clear and standing restore", () => {
  const clearCycles = makeTwoCycleFixture(
    { yearBuilt: "1949", humanEditedFields: ["yearBuilt"] },
    { yearBuilt: "", humanEditedFields: ["yearBuilt"] }
  );
  propagatePlatReviewFieldsAcrossCycles(clearCycles, ["2026-10-15", "2026-10-01"], "2026-10-15", clearCycles["2026-10-15"].items[0], ["yearBuilt"]);
  assert.equal(clearCycles["2026-10-01"].reviews["2026-1522"].yearBuilt, "");
  assert.equal(clearCycles["2026-10-01"].reviews["2026-1522"].cloudYearCleared, true);
  assert.deepEqual(clearCycles["2026-10-01"].reviews["2026-1522"].humanEditedFields, []);

  const restoreCycles = makeTwoCycleFixture(
    { yearBuilt: "1928", humanEditedFields: ["yearBuilt"] },
    { yearBuilt: "", cloudYearCleared: true, humanEditedFields: ["yearBuilt"] }
  );
  propagatePlatReviewFieldsAcrossCycles(restoreCycles, ["2026-10-15", "2026-10-01"], "2026-10-01", restoreCycles["2026-10-01"].items[0], ["yearBuilt"]);
  assert.equal(restoreCycles["2026-10-15"].reviews["2026-1522"].yearBuilt, "1928");
  assert.equal(restoreCycles["2026-10-15"].reviews["2026-1522"].cloudYearCleared, undefined);
  assert.deepEqual(restoreCycles["2026-10-15"].reviews["2026-1522"].humanEditedFields, []);
});

test("propagatePlatReviewFieldsAcrossCycles normalizes whitespace and literal 0 inputs as cleared", () => {
  for (const clearedInput of ["   ", "0"]) {
    const cycles = makeTwoCycleFixture({ yearBuilt: "1928" }, { yearBuilt: clearedInput, humanEditedFields: ["yearBuilt"] });
    propagatePlatReviewFieldsAcrossCycles(cycles, ["2026-10-15", "2026-10-01"], "2026-10-15", cycles["2026-10-15"].items[0], ["yearBuilt"]);
    assert.equal(cycles["2026-10-01"].reviews["2026-1522"].yearBuilt, "");
    assert.equal(cycles["2026-10-01"].reviews["2026-1522"].cloudYearCleared, true);
  }
});

test("propagatePlatReviewFieldsAcrossCycles deletes carried yearBuilt on unset without clobbering surviving carriedFromCycle", () => {
  const cycles = {
    "2026-10-01": {
      items: [{ app: "2026-1705", name: "Sample Unset Prop Plat", hcad: "0999999000005" }],
      reviews: { "2026-1705": { yearBuilt: "1925", carriedFields: ["yearBuilt", "address"], carriedFromCycle: "2026-09-17", humanEditedFields: ["yearBuilt"] } },
    },
    "2026-10-15": {
      items: [{ app: "2026-1705", name: "Sample Unset Prop Plat", hcad: "0999999000005" }],
      reviews: { "2026-1705": { yearBuilt: "" } },
    },
  };
  const touched = propagatePlatReviewFieldsAcrossCycles(cycles, ["2026-10-15", "2026-10-01"], "2026-10-15", cycles["2026-10-15"].items[0], ["yearBuilt"]);
  assert.equal(touched.length, 1);
  assert.equal(cycles["2026-10-01"].reviews["2026-1705"].yearBuilt, "");
  assert.deepEqual(cycles["2026-10-01"].reviews["2026-1705"].carriedFields, ["address"]);
  assert.equal(cycles["2026-10-01"].reviews["2026-1705"].carriedFromCycle, "2026-09-17");

  const staleTagCycles = {
    "2026-10-01": {
      items: [{ app: "2026-1706", name: "Sample Stale Tag Plat", hcad: "0999999000006" }],
      reviews: { "2026-1706": { yearBuilt: "", carriedFields: ["yearBuilt"], carriedFromCycle: "2026-10-15" } },
    },
    "2026-10-15": {
      items: [{ app: "2026-1706", name: "Sample Stale Tag Plat", hcad: "0999999000006" }],
      reviews: { "2026-1706": { yearBuilt: "" } },
    },
  };
  propagatePlatReviewFieldsAcrossCycles(staleTagCycles, ["2026-10-15", "2026-10-01"], "2026-10-15", staleTagCycles["2026-10-15"].items[0], ["yearBuilt"]);
  assert.deepEqual(staleTagCycles["2026-10-01"].reviews["2026-1706"].carriedFields, []);
  assert.equal("carriedFromCycle" in staleTagCycles["2026-10-01"].reviews["2026-1706"], false);
});

test("propagatePlatReviewFieldsAcrossCycles skips yearBuilt propagation from narrower single-lot plat onto wider multi-HCAD peer", () => {
  const cycles = {
    "2026-09-17": {
      items: [{ app: "2026-099", name: "Assemblage Reserve", hcad: "2222222222222, 1111111111111" }],
      reviews: { "2026-099": { hcad: "2222222222222, 1111111111111", yearBuilt: "1910" } },
    },
    "2026-10-01": {
      items: [{ app: "2026-100", name: "Assemblage Reserve", hcad: "1111111111111" }],
      reviews: { "2026-100": { hcad: "1111111111111", yearBuilt: "", cloudYearCleared: true, humanEditedFields: ["yearBuilt"] } },
    },
  };
  const touched = propagatePlatReviewFieldsAcrossCycles(
    cycles,
    ["2026-10-01", "2026-09-17"],
    "2026-10-01",
    cycles["2026-10-01"].items[0],
    ["yearBuilt"]
  );
  assert.equal(touched.length, 0);
  assert.equal(cycles["2026-09-17"].reviews["2026-099"].yearBuilt, "1910");
});

test("linkCrossCycleHistory skips narrower single-lot yearCleared and yearBuilt carry onto wider multi-HCAD Cycle 2 plat", () => {
  const clearCycles = {
    "2026-04-02": {
      items: [{ app: "2026-0100", name: "Single Lot Plat", hcad: "0111111111111" }],
      reviews: { "2026-0100": { hcad: "0111111111111", yearBuilt: "", cloudYearCleared: true, humanEditedFields: ["yearBuilt"] } },
    },
    "2026-04-16": {
      items: [{ app: "2026-0200", name: "Multi Lot Assemblage", hcad: "0111111111111, 0222222222222", type: "Replat (C2R)", city: "City", prevSub: "Heights", atlas: { earliestYearBuilt: 1925 } }],
      reviews: {},
    },
  };
  linkCrossCycleHistory(clearCycles, ["2026-04-02", "2026-04-16"]);
  const revAfterClear = clearCycles["2026-04-16"].reviews["2026-0200"] || {};
  assert.equal(Boolean(revAfterClear.cloudYearCleared), false);
  assert.equal(classifyPlatItem(clearCycles["2026-04-16"].items[0], revAfterClear).flags.includes("pre1976"), true);

  const standingCycles = {
    "2026-04-02": {
      items: [{ app: "2026-0101", name: "Single Lot Annex", hcad: "0111111111111" }],
      reviews: { "2026-0101": { hcad: "0111111111111", yearBuilt: "1995", humanEditedFields: ["yearBuilt"] } },
    },
    "2026-04-16": {
      items: [{ app: "2026-0201", name: "Multi Lot Assemblage", hcad: "0111111111111, 0222222222222", type: "Replat (C2R)", city: "City", prevSub: "Heights", atlas: { earliestYearBuilt: 1925 } }],
      reviews: {},
    },
  };
  linkCrossCycleHistory(standingCycles, ["2026-04-02", "2026-04-16"]);
  const revAfterStanding = standingCycles["2026-04-16"].reviews["2026-0201"] || {};
  assert.equal(revAfterStanding.yearBuilt || "", "");
  assert.equal(classifyPlatItem(standingCycles["2026-04-16"].items[0], revAfterStanding).flags.includes("pre1976"), true);
});

test("classifyPlatItem handles circa/decade pre1976 flags and suppresses pre1976 on cleared, post-1976, or vacant plats", () => {
  assert.ok(classifyPlatItem({ type: "Subdivision Plat (C2)", city: "City", prevSub: "", atlas: { earliestYearBuilt: 0 } }, { yearBuilt: "c. 1925" }).flags.includes("pre1976"));
  assert.ok(classifyPlatItem({ type: "Subdivision Plat (C2)", city: "City", prevSub: "", atlas: { earliestYearBuilt: 0 } }, { yearBuilt: "1920s" }).flags.includes("pre1976"));
  assert.equal(classifyPlatItem({ type: "Replat (C2R)", city: "City", prevSub: "Riverside", atlas: { earliestYearBuilt: 1949 } }, { yearBuilt: "", cloudYearCleared: true, humanEditedFields: ["yearBuilt"] }).flags.includes("pre1976"), false);
  assert.equal(classifyPlatItem({ type: "Replat (C2R)", city: "City", prevSub: "Riverside", atlas: { earliestYearBuilt: 1925 } }, { yearBuilt: "2015" }).flags.includes("pre1976"), false);
  assert.equal(classifyPlatItem({ type: "Replat (C2R)", city: "City", prevSub: "Riverside", atlas: { earliestYearBuilt: 1925 } }, { yearBuilt: "1980s" }).flags.includes("pre1976"), false);
  assert.equal(classifyPlatItem({ type: "Replat (C2R)", city: "City", prevSub: "Riverside", atlas: { earliestYearBuilt: 1949, confirmedVacant: true } }, {}).flags.includes("pre1976"), false);
  assert.equal(classifyPlatItem({ type: "Replat (C2R)", city: "City", prevSub: "Riverside", atlas: { earliestYearBuilt: 1915 } }, { yearBuilt: "" }, { effectiveYear: "", yearSuppressed: false }).flags.includes("pre1976"), false);
});

test("normalizeWatchProperty, mergeDuplicateWatchlistPair, serializeWatchPropertyForSync, and reconcileWatchlistProperty honor cleared-year and detachment flags", () => {
  const normZero = normalizeWatchProperty({ id: "wl-zero-1", address: "100 MAIN ST", yearBuilt: "0", yearClearedByHuman: true });
  assert.equal(normZero.yearBuilt, "");
  assert.equal(normZero.yearClearedByHuman, true);

  const mergedCleared = mergeDuplicateWatchlistPair(
    normalizeWatchProperty({ id: "wl-a", address: "100 MAIN ST", yearBuilt: "", yearClearedByHuman: true }),
    normalizeWatchProperty({ id: "wl-b", address: "100 MAIN ST", yearBuilt: 1949 })
  );
  assert.equal(mergedCleared.yearBuilt, "");
  assert.equal(mergedCleared.yearClearedByHuman, true);

  const mergedRawZero = mergeDuplicateWatchlistPair(
    { id: "wl-c", address: "200 MAIN ST", yearBuilt: "   ", yearClearedByHuman: false },
    { id: "wl-d", address: "200 MAIN ST", yearBuilt: "0", yearClearedByHuman: false }
  );
  assert.equal(mergedRawZero.yearClearedByHuman, true);

  const mergedRawStanding = mergeDuplicateWatchlistPair(
    { id: "wl-e", address: "300 MAIN ST", yearBuilt: "   ", yearClearedByHuman: false },
    { id: "wl-f", address: "300 MAIN ST", yearBuilt: " 1938 ", yearClearedByHuman: false }
  );
  assert.equal(mergedRawStanding.yearBuilt, "1938");

  const serializedCleared = serializeWatchPropertyForSync(
    { id: "wl-ser-1", address: "400 MAIN ST", yearBuilt: "", yearClearedByHuman: true },
    "Preservation Staff",
    "2026-12-04T20:00:00Z"
  );
  assert.equal(serializedCleared.yearClearedByHuman, true);

  const reconciledCleared = reconcileWatchlistProperty(
    { id: "wl-rec-1", address: "400 MAIN ST", yearBuilt: 1949, updatedAt: "2026-12-04T12:00:00Z" },
    { id: "wl-rec-1", address: "400 MAIN ST", yearBuilt: "", yearClearedByHuman: true, updatedAt: "2026-12-04T20:00:00Z" },
    null
  );
  assert.equal(reconciledCleared.yearBuilt, "");
  assert.equal(reconciledCleared.yearClearedByHuman, true);

  assert.equal(normalizeWatchProperty({ id: "wl-det", parcelId: "UNPARCELED:APP_2026_1720", hcadAccount: "", parcelDetachedByHuman: true }).parcelDetachedByHuman, true);
  assert.equal(normalizeWatchProperty({ id: "wl-reatt", parcelId: "0111111111111", hcadAccount: "0111111111111", parcelDetachedByHuman: true }).parcelDetachedByHuman, false);
});

test("syncWatchlistYearToPlatReviews syncs clear, set, 0-sentinel, and unset without altering tiers or allowing invalid modes", () => {
  const cycles = {
    "2026-10-01": {
      items: [{ app: "2026-1522", name: "Sample Reserve", hcad: "0999999000001" }],
      reviews: { "2026-1522": { yearBuilt: "1949", tier: "2", tierConfirmed: true, humanEditedFields: ["yearBuilt", "tier"] } },
    },
    "2026-10-15": {
      items: [{ app: "2026-1522", name: "Sample Reserve", hcad: "0999999000001" }],
      reviews: { "2026-1522": { yearBuilt: "1949", tier: "1", tierConfirmed: true, humanEditedFields: ["yearBuilt", "tier"] } },
    },
  };
  const prop = { hcadAccount: "0999999000001", address: "7108 SAMPLE SMOKE ST", appNo: "2026-1522" };
  assert.equal(syncWatchlistYearToPlatReviews({ prop, cycles, cycleOrder: ["2026-10-15", "2026-10-01"], mode: "clear", nowIso: "2026-12-04T20:00:00Z" }).touched.length, 2);
  assert.equal(cycles["2026-10-01"].reviews["2026-1522"].cloudYearCleared, true);
  assert.equal(cycles["2026-10-01"].reviews["2026-1522"].tier, "2");
  assert.equal(cycles["2026-10-15"].reviews["2026-1522"].tier, "1");

  assert.equal(syncWatchlistYearToPlatReviews({ prop, cycles, cycleOrder: ["2026-10-15", "2026-10-01"], mode: "set", yearText: "1928", nowIso: "2026-12-04T20:05:00Z" }).touched.length, 2);
  assert.equal(syncWatchlistYearToPlatReviews({ prop, cycles, cycleOrder: ["2026-10-15", "2026-10-01"], mode: "set", yearText: "1928", nowIso: "2026-12-04T20:06:00Z" }).touched.length, 0);
  assert.equal(syncWatchlistYearToPlatReviews({ prop, cycles, cycleOrder: ["2026-10-15", "2026-10-01"], mode: "set", yearText: "0", nowIso: "2026-12-04T20:07:00Z" }).touched.length, 2);
  assert.equal(cycles["2026-10-15"].reviews["2026-1522"].cloudYearCleared, true);
  assert.equal(syncWatchlistYearToPlatReviews({ prop, cycles, cycleOrder: ["2026-10-15", "2026-10-01"], mode: "unset", nowIso: "2026-12-04T20:08:00Z" }).touched.length, 2);
  assert.equal(isReviewYearCleared(cycles["2026-10-15"].reviews["2026-1522"]), false);

  for (const badMode of ["unknown_mode", "clear_cloud_flag"]) {
    assert.throws(
      () => syncWatchlistYearToPlatReviews({ prop, cycles, cycleOrder: ["2026-10-15"], mode: badMode }),
      TypeError
    );
  }
});

test("syncWatchlistYearToPlatReviews strips carriedFields and respects shouldSyncItem isolation", () => {
  const cycles = {
    "2026-10-01": {
      items: [{ app: "2026-1701", name: "Sample Carried Sync Plat", hcad: "0999999000001" }],
      reviews: { "2026-1701": { yearBuilt: "1925", humanEditedFields: ["yearBuilt"] } },
    },
    "2026-10-15": {
      items: [
        { app: "2026-1702", name: "Sample Carried Sync Plat", hcad: "0999999000099" },
        { app: "2026-1711", name: "Sample Distinct Plat", hcad: "0222222222222" },
      ],
      reviews: {
        "2026-1702": { yearBuilt: "1925", carriedFields: ["yearBuilt", "address"], carriedFromCycle: "2026-10-01" },
        "2026-1711": { yearBuilt: "1960" },
      },
    },
  };
  const syncRes = syncWatchlistYearToPlatReviews({
    prop: { appNo: "2026-1711", hcadAccount: "0999999000099", address: "7110 SAMPLE ANNEX" },
    cycles,
    cycleOrder: ["2026-10-15", "2026-10-01"],
    mode: "clear",
    nowIso: "2026-12-04T20:10:00Z",
    shouldSyncItem: ({ item }) => item.hcad === "0999999000099",
  });
  assert.deepEqual(syncRes.touched.map((t) => t.appNo), ["2026-1702"]);
  assert.deepEqual(cycles["2026-10-15"].reviews["2026-1702"].carriedFields, ["address"]);
  assert.equal(cycles["2026-10-15"].reviews["2026-1711"].yearBuilt, "1960");
  linkCrossCycleHistory(cycles, ["2026-10-15", "2026-10-01"]);
  assert.equal(cycles["2026-10-15"].reviews["2026-1702"].cloudYearCleared, true);
});

test("findLinkedPlatReviewsForWatchProperty and syncWatchlistTierToPlatReviews order chronologically and honor shouldSyncItem", () => {
  const cycles = {
    "2026-10-29": {
      items: [{ app: "2026-1721", name: "Later Cycle Item", hcad: "0222222222222" }],
      reviews: { "2026-1721": { tier: "1" } },
    },
    "2026-10-15": {
      items: [
        { app: "2026-1720", name: "Source Cycle Item", hcad: "0111111111111" },
        { app: "2026-1722", name: "Excluded Parcel Item", hcad: "0999999000088" },
      ],
      reviews: { "2026-1720": { tier: "1" }, "2026-1722": { tier: "1" } },
    },
  };
  const matches = findLinkedPlatReviewsForWatchProperty({
    prop: { appNo: "2026-1720", sourceCycleKey: "2026-10-15", hcadAccount: "0111111111111, 0222222222222, 0999999000088" },
    cycles,
    cycleOrder: ["2026-10-29", "2026-10-15"],
    sortCyclesChronologically: true,
  });
  assert.deepEqual(
    matches.map((m) => [m.cycleKey, m.appNo, m.exactSource]),
    [["2026-10-15", "2026-1720", true], ["2026-10-15", "2026-1722", false], ["2026-10-29", "2026-1721", false]]
  );
  const tierRes = syncWatchlistTierToPlatReviews({
    prop: { appNo: "2026-1720", sourceCycleKey: "2026-10-15", hcadAccount: "0111111111111, 0999999000088" },
    newTier: "4",
    cycles,
    cycleOrder: ["2026-10-29", "2026-10-15"],
    nowIso: "2026-12-04T21:00:00Z",
    shouldSyncItem: ({ item }) => item.app !== "2026-1722",
  });
  assert.deepEqual(tierRes.touched.map((t) => t.appNo), ["2026-1720"]);
  assert.equal(cycles["2026-10-15"].reviews["2026-1722"].tier, "1");
});

test("parseHcadAccountList delegates to parseRelatedHcads while keeping non-HCAD diagnostics", () => {
  const grouped = parseHcadAccountList("011 111 111 1111, 1.523E+11, 123456789012345");
  assert.deepEqual(grouped.hcadIds, ["0111111111111"]);
  assert.deepEqual(grouped.nonHcadIds, ["1.523E+11", "123456789012345"]);
  assert.equal(grouped.warnings.length, 2);
  assert.deepEqual(parseHcadAccountList("0000000000000").hcadIds, []);
});

test("dedupeWatchlistProperties keeps human-detached, distinct-campus, and one-sided campus cards separate", () => {
  const detached = { id: "plat-2026-1001", appNo: "2026-1001", address: "100 Main St", hcadAccount: "", parcelId: "UNPARCELED:APP_2026_1001", parcelDetachedByHuman: true, tier: "1" };
  const repromoted = { id: "plat-2026-1001-0111111111111", appNo: "2026-1001", address: "100 Main St", hcadAccount: "0111111111111", parcelId: "0111111111111", parcelDetachedByHuman: false, tier: "1" };
  const outDetached = dedupeWatchlistProperties([detached, repromoted]);
  assert.equal(outDetached.length, 2);
  assert.equal(outDetached.find((p) => p.id === "plat-2026-1001").parcelDetachedByHuman, true);

  const campA = { id: "wl-camp-a", appNo: "2026-2001", address: "200 Oak St", hcadAccount: "", parcelId: "CAMPUS:ALPHA", tier: "1" };
  const campB = { id: "wl-camp-b", appNo: "2026-2001", address: "200 Oak St", hcadAccount: "", parcelId: "CAMPUS:BETA", tier: "1" };
  assert.equal(dedupeWatchlistProperties([campA, campB]).length, 2);

  const campMember = { id: "wl-camp-member", appNo: "2026-2002", address: "200 Oak St", hcadAccount: "0111111111111", parcelId: "CAMPUS:ALPHA", tier: "1" };
  const disjointSingle = { id: "wl-disjoint-single", appNo: "2026-2002", address: "200 Oak St", hcadAccount: "0222222222222", parcelId: "0222222222222", tier: "1" };
  assert.equal(dedupeWatchlistProperties([campMember, disjointSingle]).length, 2);
  assert.equal(dedupeWatchlistProperties([disjointSingle, campMember]).length, 2);
  assert.equal(dedupeWatchlistProperties([detached, { ...detached, notes: "Updated" }]).length, 1);
});
