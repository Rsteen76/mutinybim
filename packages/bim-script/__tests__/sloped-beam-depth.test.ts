/** @jest-environment node */
// SPDX-License-Identifier: Apache-2.0
/**
 * A beam drawn by a script is as deep square to it as its size says, a script can keep the old vertical depth, and a
 * sloped beam from before it could say is asked about once, with both depths and what each does to its bearing.
 */
import { installFirstPartyAddOns } from "@permitzip/bim-first-party";
import { BEAMS_DEPTH_SQUARE_FEATURE, beamVerticalDepthMm, DEFAULT_SETTINGS, executeCommand, withUpgradePolicy, type Beam, type Command, type ModelState, type Revision } from "@permitzip/bim-kernel";
import { BEAM_DEPTH_MEASURE_RULE_ID } from "@permitzip/bim-pack-structural";
import { building, checks, defineScript, runScript, sliceModel, units, type ClashReport, type ScriptContext } from "@permitzip/bim-script";
import { serverProtocol } from "@permitzip/bim-sync";

installFirstPartyAddOns();
const { ft, in: inch } = units;
const EVERY = serverProtocol().features;
const OLDER = EVERY.filter((f) => f !== BEAMS_DEPTH_SQUARE_FEATURE);
const RUN_IN = 120;
const DEPTH_IN = 11.25;
const PLUMB_IN = DEPTH_IN * Math.hypot(1, 1 / 3);

async function drawn(build: (ctx: ScriptContext, level: string) => void, features: readonly string[] = EVERY) {
  const script = defineScript({
    kind: "layout", parameters: {}, reads: { all: true },
    run(ctx) {
      build(ctx, building.level(ctx, { name: "Level 1", elevation: ft(0) }));
      ctx.report("structure", checks.clashReport(ctx, { types: ["structure"], detail: "full", maxFindings: 100 }));
    },
  });
  let model: ModelState = { modelId: "depths", revision: 0 as Revision, elements: {}, connections: [], settings: DEFAULT_SETTINGS };
  const output = await runScript(script, { slice: sliceModel(model, script.manifest.reads, [], features), values: {}, scriptHash: "sha256:depths" });
  if (output.kind !== "edits") throw new Error("The script made no edits");
  withUpgradePolicy(() => true, () => {
    for (const cmd of output.batches as readonly Command[]) {
      const done = executeCommand(model, cmd);
      if (!done.ok) throw new Error(done.error.message);
      model = done.model;
    }
  });
  const found = output.report?.find((r) => r.label === "structure")?.value as ClashReport;
  const beam = (id = "r") => model.elements[id] as Beam;
  return {
    beam,
    /** Its depth straight down, inches. */
    downIn: (id = "r") => beamVerticalDepthMm(beam(id), beam(id).depthMm ?? NaN) / 25.4,
    asked: (found.findings ?? []).filter((f) => f.rule === BEAM_DEPTH_MEASURE_RULE_ID),
    gaps: (found.findings ?? []).filter((f) => f.rule === "struct.bearing_length").map((f) => f.message),
  };
}

type BeamSpec = Parameters<typeof building.beam>[1];
const at = (yIn: number) => ({ x: ft(0), y: inch(yIn) });
/** A 2x12 at 4:12 rising from 9 ft. */
const rafter = (ctx: ScriptContext, level: string, spec: Partial<BeamSpec> = {}) =>
  building.beam(ctx, { id: "r", level, from: at(0), to: at(RUN_IN), width: inch(1.5), depth: inch(DEPTH_IN), startOffset: inch(108), endOffset: inch(108 + RUN_IN / 3), material: "timber", mark: "R-1", ...spec });
/** The same line from a command that says nothing about its depth, as beams were stored before. */
const unsaid = (ctx: ScriptContext, level: string, more: object = {}, rise = RUN_IN / 3) => ctx.edit({
  type: "create_element", elementId: "r", levelId: level, kind: "beam", placement: { kind: "line", start: { x: 0, y: 0 }, end: { x: 0, y: RUN_IN * 25.4 } },
  baseOffsetMm: 108 * 25.4, endOffsetMm: (108 + rise) * 25.4, size: { widthMm: 38.1, depthMm: DEPTH_IN * 25.4 }, values: { mark: "R-1", "material.id": "timber" }, ...more,
} as Command);
const place = (ctx: ScriptContext, level: string, vertical: "center" | "bottom") => ctx.edit({
  type: "set_element_placement", elementId: "r", placement: { kind: "line", levelId: level, start: { x: 0, y: 0 }, end: { x: 0, y: RUN_IN * 25.4 }, startOffsetMm: 0, endOffsetMm: RUN_IN / 3 * 25.4, lateral: "center", vertical },
});

describe("building.beam", () => {
  it("draws a sloped beam its size deep square to it, and vertically where a script says so", async () => {
    const square = await drawn((ctx, level) => { rafter(ctx, level); });
    expect(square.beam()).toMatchObject({ depthMeasured: "square", depthMm: 285.75 });
    expect(square.downIn()).toBeCloseTo(PLUMB_IN, 6);
    const vertical = await drawn((ctx, level) => { rafter(ctx, level, { depthMeasured: "vertical" }); });
    expect(vertical.beam()).toMatchObject({ depthMeasured: "vertical", depthMm: 285.75 });
    expect(vertical.downIn()).toBeCloseTo(DEPTH_IN, 6);
    expect([...square.asked, ...vertical.asked]).toEqual([]);
  });

  it("refuses another word", async () => {
    await expect(drawn((ctx, level) => { rafter(ctx, level, { depthMeasured: "plumb" as "square" }); })).rejects.toThrow(/depthMeasured is "square".*or "vertical"/);
  });

  it("goes on drawing on an older server, all but a sloped beam square to its depth", async () => {
    const level = await drawn((ctx, l) => { rafter(ctx, l, { endOffset: inch(108) }); }, OLDER);
    expect(level.beam()).not.toHaveProperty("depthMeasured");
    const vertical = await drawn((ctx, l) => { rafter(ctx, l, { depthMeasured: "vertical" }); }, OLDER);
    expect(vertical.beam()).not.toHaveProperty("depthMeasured");
    await expect(drawn((ctx, l) => { rafter(ctx, l); }, OLDER)).rejects.toThrow(/older version that would draw a sloped beam too shallow.*or measure the depth vertically/);
  });
});

describe("a 2x12 at 4:12 on posts cut for its true depth", () => {
  const onPosts = (ctx: ScriptContext, level: string) => {
    for (const [mark, y] of [["P-1", 1.75], ["P-2", RUN_IN - 1.75]] as const) {
      building.column(ctx, { level, at: at(y), width: inch(3.5), depth: inch(3.5), height: inch(108 + (y - 1.75) / 3 - PLUMB_IN), columnMaterial: "wood", mark });
    }
    rafter(ctx, level, { depthMeasured: "vertical" });
  };

  it("has a bearing gap measured vertically, and none measured square to it", async () => {
    const before = await drawn(onPosts);
    expect(before.gaps).toEqual(['R-1 is 0.625" above P-2 at its end: the load path takes it as the support, but nothing carries it']);
    const after = await drawn((ctx, level) => { onPosts(ctx, level); building.setBeamDepth(ctx, "r", { measured: "square" }); });
    expect(after.gaps).toEqual([]);
    expect(after.downIn()).toBeCloseTo(PLUMB_IN, 6);
  });

  it("keeps its shape, and so its gap, when its size is restated instead", async () => {
    const kept = await drawn((ctx, level) => { onPosts(ctx, level); building.setBeamDepth(ctx, ["r"], { measured: "square", depth: inch(DEPTH_IN / Math.hypot(1, 1 / 3)) }); });
    expect(kept.downIn()).toBeCloseTo(DEPTH_IN, 4);
    expect(kept.gaps).toHaveLength(1);
  });
});

it("setBeamDepth refuses to run with nothing to change", async () => {
  await expect(drawn((ctx, level) => { building.setBeamDepth(ctx, rafter(ctx, level), {}); })).rejects.toThrow(/give measured .* depth, or both/);
});

describe(BEAM_DEPTH_MEASURE_RULE_ID, () => {
  it("gives both depths, what each does to the bearing, and is only a note", async () => {
    const { asked } = await drawn((ctx, level) => unsaid(ctx, level));
    expect(asked).toMatchObject([{
      severity: "info", elementIds: ["r"],
      message: 'R-1 is 11 1/4" deep vertically, 10 11/16" square to its slope. Say 10 11/16" and no bearing changes, or keep 11 1/4" and its underside drops 5/8"',
      fix: { hint: 'building.setBeamDepth: measured "square", depth 10.673" keeps the shape; "square" alone keeps the size' },
    }]);
  });

  it("goes quiet after either choice", async () => {
    for (const spec of [{ measured: "square" }, { measured: "square", depth: inch(10.673) }, { measured: "vertical" }] as const) {
      expect((await drawn((ctx, level) => { unsaid(ctx, level); building.setBeamDepth(ctx, "r", spec); })).asked).toEqual([]);
    }
  });

  it("says what moves for a beam placed by its middle or its underside", async () => {
    const words = async (vertical: "center" | "bottom") => (await drawn((ctx, level) => { unsaid(ctx, level); place(ctx, level, vertical); })).asked.map((f) => f.message);
    expect(await words("center")).toEqual([expect.stringMatching(/its underside drops 5\/16"$/)]);
    expect(await words("bottom")).toEqual([expect.stringMatching(/its top rises 5\/8"$/)]);
  });

  it("offers a beam whose depth is its section's the word, not another size", async () => {
    const { asked } = await drawn((ctx, level) => unsaid(ctx, level, { size: undefined, classId: "struct.beam_steel", values: { mark: "B-1", "struct.section": "W16X26" } }));
    expect(asked.map((f) => f.message)).toEqual([expect.stringMatching(/^B-1 is 15 11\/16" deep vertically, .* Say vertical and no bearing changes, or square and its underside drops 7\/8"$/)]);
    expect(asked).toMatchObject([{ fix: { hint: expect.stringMatching(/measured "vertical" keeps the shape/) } }]);
  });

  it("says nothing where it makes no difference: level, a ramp, and past 45°", async () => {
    for (const rise of [0, RUN_IN / 20, RUN_IN * 1.1]) {
      const { asked } = await drawn((ctx, level) => {
        unsaid(ctx, level, {}, 0);
        ctx.edit({ type: "set_element_placement", elementId: "r", placement: { kind: "line", levelId: level, start: { x: 0, y: 0 }, end: { x: 0, y: RUN_IN * 25.4 }, startOffsetMm: 0, endOffsetMm: rise * 25.4, lateral: "center", vertical: "top" } } as Command);
      });
      expect(asked).toEqual([]);
    }
  });

  it("fits a finding's 160 characters with a long name", async () => {
    const { asked } = await drawn((ctx, level) => unsaid(ctx, level, { values: { mark: "RAFTER AT THE NORTH ENTRANCE CANOPY 12" } }));
    expect(asked[0]!.message.length).toBeLessThanOrEqual(160);
    expect(asked[0]!.message).toMatch(/drops 5\/8"$/);
  });
});
