import type { BimElement, ElementId } from "../types";
import { partBodyMaterials } from "./part-materials";
import { isProjectAssetRef, PROJECT_LAYER_SET_ENTRY_TYPE, projectMaterialRecordId } from "./project";

const NO_REFS: readonly string[] = [];

/** The materials a project layer set's layers name; empty for any other record. */
export function layerMaterials(el: BimElement | undefined): readonly string[] {
  if (el?.kind !== "service_catalog") return NO_REFS;
  const entry: object = el.entry;
  if (!("type" in entry) || entry.type !== PROJECT_LAYER_SET_ENTRY_TYPE || !("layers" in entry) || !Array.isArray(entry.layers)) return NO_REFS;
  const out: string[] = [];
  for (const l of entry.layers as readonly unknown[]) {
    if (typeof l === "object" && l !== null && "materialId" in l && typeof l.materialId === "string") out.push(l.materialId);
  }
  return out;
}

/**
 * The project material records a record can't be written without: those its
 * part type's body or its layer set's layers name (`gate.ts` refuses one the
 * model doesn't have). A merge lands them no later than the record.
 */
export function materialRecordRefs(el: BimElement): ElementId[] {
  // A merge reads records as they were stored: one from elsewhere may have no solids listed.
  const named = el.kind !== "part_type" ? layerMaterials(el) : Array.isArray(el.definition.geometry) ? partBodyMaterials(el.definition) : NO_REFS;
  return [...new Set(named.map((ref) => ref.trim()).filter(isProjectAssetRef).map(projectMaterialRecordId))];
}
