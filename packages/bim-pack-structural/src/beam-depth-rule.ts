import { beamDepthScale, beamTooSteepForSquareDepth, fineLengthText, paperLengthText, unitSystemOf, type BimElement } from "@permitzip/bim-kernel";
import type { RuleContext, RuleDef } from "@permitzip/bim-pack/runtime";
import { beamDepthMm, memberSectionOf } from "./frame";
import { beamTypeReadIssue, nameOf } from "./member-checks";

export const BEAM_DEPTH_MEASURE_RULE_ID = "struct.beam_depth_measure";

const MM_PER_IN = 25.4;
const MM_PER_FT = 304.8;
/** A finding is at most 160 characters. */
const NAME_MAX = 18;
const ft = (mm: number) => Math.round((mm / MM_PER_FT) * 10) / 10;

/**
 * A sloped beam drawn before a beam could say which way its depth is measured. Its size was read vertically, so square to
 * itself it is shallower than the size says. Only the person knows which was meant, so both choices are given with what
 * each does to its bearing.
 */
function runBeamDepthMeasure(ctx: RuleContext, el: BimElement): void {
  if (el.kind !== "beam" || el.depthMeasured !== undefined || el.placement?.kind !== "line") return;
  const asSquare = { ...el, depthMeasured: "square" };
  const depthMm = beamDepthMm(ctx.model.elements, el);
  if (depthMm === null || beamTooSteepForSquareDepth(asSquare)) return;
  const scale = beamDepthScale(asSquare);
  const growsMm = depthMm * (scale - 1);
  if (growsMm <= ctx.config.tolerance_in * MM_PER_IN) return;
  const units = unitSystemOf(ctx.model);
  const say = (mm: number) => paperLengthText(mm, units);
  const squareMm = depthMm / scale;
  const { vertical, startOffsetMm, endOffsetMm } = el.placement;
  const named = nameOf(ctx, el.id);
  const name = named.length > NAME_MAX ? `${named.slice(0, NAME_MAX - 1)}…` : named;
  const bearing = vertical === "bottom" ? `its top rises ${say(growsMm)}` : `its underside drops ${say(vertical === "center" ? growsMm / 2 : growsMm)}`;
  // A depth that comes from a section can't be restated, so that beam keeps its shape by saying the depth is vertical.
  const fromSection = el.sectionOutline !== undefined || memberSectionOf(ctx.model.elements, el) !== null;
  const [keep, grow] = fromSection ? ["Say vertical", "square"] : [`Say ${say(squareMm)}`, `keep ${say(depthMm)}`];
  const mid = { x: (el.start.x + el.end.x) / 2, y: (el.start.y + el.end.y) / 2 };
  const level = el.placement.levelId ? ctx.model.elements[el.placement.levelId] : undefined;
  const z = (level?.kind === "level" ? level.elevationMm : 0) + (startOffsetMm + endOffsetMm) / 2;
  ctx.emit({
    rule: BEAM_DEPTH_MEASURE_RULE_ID, severity: "info", elementIds: [el.id],
    at: { level: ctx.levelNameOf(el), x_ft: ft(mid.x), y_ft: ft(mid.y), z_ft: ft(z) },
    message: `${name} is ${say(depthMm)} deep vertically, ${say(squareMm)} square to its slope. ${keep} and no bearing changes, or ${grow} and ${bearing}`,
    fix: {
      tool: "bim_run_script",
      hint: `building.setBeamDepth: ${fromSection ? 'measured "vertical"' : `measured "square", depth ${fineLengthText(squareMm, units)}`} keeps the shape; "square" alone keeps the size`,
    },
  });
}

/** A sloped beam that never said which way its depth is measured, where it matters by more than the clash tolerance. */
export function beamDepthMeasureRule(pack: string): RuleDef {
  return {
    id: BEAM_DEPTH_MEASURE_RULE_ID,
    version: 1,
    pack,
    coordinationGroup: "structure",
    severity: "info",
    title: "Sloped beam whose depth is measured vertically, so it is shallower than its size square to its slope. Say which was meant",
    scope: "element",
    kinds: ["beam"],
    reads: ["element_type"],
    limits: "Reported only when the two depths differ by more than the check's clash tolerance (checks.clashReport `tolerance`, default 1/2 in.), so a parking ramp's beams stay quiet. A beam that says how its depth is measured, square or vertical, is not reported. Neither is one steeper than 45°, whose depth can't be measured square to it, or a curved one. It does not know which depth was meant, and checks no bearing itself: struct.bearing_length does.",
    partialReadIssue: beamTypeReadIssue(BEAM_DEPTH_MEASURE_RULE_ID),
    run: runBeamDepthMeasure,
  };
}
