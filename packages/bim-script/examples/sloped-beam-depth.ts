// SPDX-License-Identifier: Apache-2.0
/** A 2x12 rafter at 4:12 on two posts, its depth measured both ways. Run with npm run example -- sloped-beam-depth. */
import { building, checks, defineScript, units } from "@permitzip/bim-script";

const { ft, in: inch } = units;
const SLOPE = 4 / 12;
const DEPTH_IN = 11.25;
/** The rafter's top line where it starts, above the level. */
const TOP_IN = 108;
const POST_IN = 3.5;
const RUN_IN = 120;

export default defineScript({
  kind: "layout",
  reads: { levels: true, kinds: ["beam", "column", "wall", "slab", "component", "element_type"] },
  run(ctx) {
    const level = ctx.model.levels()[0]?.id ?? building.level(ctx, { name: "Level 1", elevation: ft(0) });
    const x = 1200;
    // The posts are cut for a rafter 11 1/4 in. deep square to it, so its underside meets each post's low edge.
    const plumbIn = DEPTH_IN * Math.hypot(1, SLOPE);
    const post = (mark: string, yIn: number) => building.column(ctx, {
      level, at: { x: ft(x), y: inch(yIn) }, width: inch(POST_IN), depth: inch(POST_IN), height: inch(TOP_IN + (yIn - POST_IN / 2) * SLOPE - plumbIn), columnMaterial: "wood", mark,
    });
    post("P-1", POST_IN / 2);
    post("P-2", RUN_IN - POST_IN / 2);
    // Drawn with the depth measured vertically, as every sloped beam was before.
    const rafter = building.beam(ctx, {
      level, from: { x: ft(x), y: inch(0) }, to: { x: ft(x), y: inch(RUN_IN) }, width: inch(1.5), depth: inch(DEPTH_IN),
      startOffset: inch(TOP_IN), endOffset: inch(TOP_IN + RUN_IN * SLOPE), depthMeasured: "vertical", material: "timber", mark: "R-1",
    });
    const gaps = () => checks.clashReport(ctx, { ids: [rafter], types: ["structure"] }).by_rule["struct.bearing_length"] ?? 0;
    const before = gaps();
    // Its size is what was meant: the top line stays, and the underside drops 5/8 in. onto the posts.
    building.setBeamDepth(ctx, rafter, { measured: "square" });
    ctx.report("Bearing gaps", { depth_vertical: before, depth_square: gaps() });
    if (ctx.decisions.storybook({ limit: 1 }).strictProvenance) {
      ctx.note({ publicNote: "Drew a synthetic rafter on two posts and measured its depth square to it." });
    }
    ctx.label("Measure a sloped rafter's depth square to it");
  },
});
