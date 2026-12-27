import { refuse, registerEditHook } from "../command-core";
import type { Beam } from "../types";
import { BEAMS_DEPTH_SQUARE_FEATURE, beamDepthScale, beamTooSteepForSquareDepth } from "./beam-depth";
import { writerReads } from "../schema-version/registry";
import { coreElementName, decidingUndo, peerReads } from "./feature";

/**
 * Refuse a sloped beam said to be square to its depth while an older app or server would read it. A level one looks the
 * same either way, so it is stored: new beams say square, and one older app must not stop everyone drawing beams.
 */
export function refuseSquareDepthForOlderPeer(beam: Beam): void {
  if (beamDepthScale(beam) === 1 || peerReads(BEAMS_DEPTH_SQUARE_FEATURE)) return;
  refuse("invalid_value", "This beam's depth can't be measured square to it yet: the model server, or another app open on this model, is an older version that would draw a sloped beam too shallow. Update it, then try again, or measure the depth vertically", [beam.id]);
}

/** `set_beam_depth` itself is as new as the field: an older server can't run it. An older app open on the model can still draw what it stores. */
export function refuseBeamDepthOnOlderServer(): void {
  if (!writerReads(BEAMS_DEPTH_SQUARE_FEATURE)) refuse("invalid_value", "This beam's depth can't be changed this way yet: the model server is an older version without this command. Update it, then try again");
}

/**
 * However an edit gets there (drawn, placed again, an end raised, the depth's measure changed), a beam whose depth
 * is square to it stays at 45° or less: its vertical depth grows without limit as it nears plumb.
 */
registerEditHook("beam-square-depth", (_base, working, touchedIds) => {
  if (decidingUndo()) return;
  for (const id of touchedIds) {
    const beam = working[id];
    if (beam?.kind !== "beam" || !beamTooSteepForSquareDepth(beam)) continue;
    refuse("invalid_value", `${coreElementName(beam)} would be steeper than 45°. Its depth is measured square to it, and its ends are plumb, so that depth stops describing it past 45°. Lower the slope, or draw a member that steep as a brace or a column`, [id]);
  }
});
