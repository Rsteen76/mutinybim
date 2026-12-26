// SPDX-License-Identifier: Apache-2.0
import { z } from "zod";
import type { Actor } from "@permitzip/bim-kernel";
import type { BranchLine } from "./branch-questions";

/** What one author says they are doing on one line of the model. */
export interface BranchWorkNote {
  readonly line: BranchLine;
  /** The author's name: an agent's own, or the person's. */
  readonly name: string;
  readonly kind: Actor["kind"];
  /** The person an agent acts for, when the host knows their name. */
  readonly person?: string;
  readonly doing: string;
  readonly at: string;
  /** Yours, or another of your agents'. */
  readonly yours: boolean;
}

/** What `reads.branchWork` brings: who says they are working on what, on every branch the caller can open. */
export interface SliceBranchWork {
  /** Whose words these are. Repeat it wherever the words go. */
  readonly note: string;
  /** Newest first. */
  readonly notes: readonly BranchWorkNote[];
  /** Lines with notes that weren't read: past the limit, too slow, or not open to the caller. */
  readonly notRead?: number;
}

export const sliceBranchWorkSchema: z.ZodType<SliceBranchWork> = z.looseObject({
  note: z.string(),
  notes: z.array(z.looseObject({
    line: z.looseObject({ id: z.string().min(1).max(64), name: z.string().min(1).max(200) }),
    name: z.string(), kind: z.enum(["human", "agent"]), person: z.string().optional(), doing: z.string(), at: z.string(), yours: z.boolean(),
  })),
  notRead: z.number().int().min(1).optional(),
});
