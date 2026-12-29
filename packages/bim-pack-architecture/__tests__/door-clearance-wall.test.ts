// SPDX-License-Identifier: Apache-2.0
/** @jest-environment node */
import { installFirstPartyAddOns } from "@permitzip/bim-first-party";
import { DEFAULT_LINT_CONFIG, LintEngine } from "@permitzip/bim-lint";
import { twoLevels } from "../../bim-kernel/__tests__/a13a-fixtures";
import { DOOR_CLEARANCE_RULES } from "../src";

beforeAll(() => installFirstPartyAddOns());

function check({ x = 2050, level = "L1", exterior = false, across = false, cut = false } = {}) {
  const m = twoLevels("wall-at-door");
  const wall = (id: string, levelId: string, x0: number, y0: number, x1: number, y1: number) =>
    m.ok({ type: "create_element", elementId: id, kind: "wall", levelId, size: { thicknessMm: 120, heightMm: 2800 },
      placement: { kind: "line", start: { x: x0, y: y0 }, end: { x: x1, y: y1 } } });
  wall("host", "L1", 0, 0, 4000, 0);
  m.ok({ type: "create_hosted", elementId: "door", kind: "opening", openingType: "door", hostId: "host", mark: "D", s: 2000, side: 1,
    size: { widthMm: 900, heightMm: 2100 }, values: { "architecture.is_external": exterior } });
  if (across) wall("other", level, 0, -600, 4000, -600);
  else wall("other", level, x, 0, x, 2400);
  if (cut) m.ok({ type: "create_hosted", elementId: "cut", kind: "opening", openingType: "opening", hostId: "other", mark: "Passage", s: 2000, side: 1,
    size: { widthMm: 1200, heightMm: 2300 }, values: { "opening.sill_mm": 0 } });
  const engine = new LintEngine();
  engine.build(m.head);
  return engine.check({ config: { ...DEFAULT_LINT_CONFIG, ruleset: "coordination" }, onlyRules: DOOR_CLEARANCE_RULES });
}

it("identifies the wall dividing the opening and its door once, excluding the host", () => {
  expect(check()).toMatchObject([{ rule: "architecture.door_clearance", elementIds: ["door", "other"] }]);
});

it("uses the exterior finding when a wall blocks the landing", () => {
  expect(check({ exterior: true, across: true })).toMatchObject([{ rule: "architecture.exterior_door_landing", elementIds: ["door", "other"] }]);
});

it("respects a passage cut through the other wall", () => {
  expect(check({ across: true, cut: true })).toEqual([]);
});

it("ignores a wall at the jamb or on the next floor", () => {
  expect(check({ x: 2510 })).toEqual([]);
  expect(check({ level: "L2" })).toEqual([]);
});
