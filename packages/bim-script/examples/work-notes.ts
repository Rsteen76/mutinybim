/**
 * Say what you are working on, and see who else is working on this model.
 *
 * Each author keeps one short note on each branch (or on Main). Every other
 * branch can read it, so two agents don't draw the same thing. Saying it again
 * replaces it. It isn't part of the model: no revision, nothing to merge.
 *
 * On Showcase (`npm run demo`), sheet G-713 walks through it.
 *
 * See who is working on what (changes nothing):
 *   npm run example -- work-notes
 * Say it, on your own branch:
 *   parameters: { step: "say", doing: "Laying out the Level 1 lights. Not touching the panels." }
 * Take it back when you are done:
 *   parameters: { step: "done" }
 */
import { branches, defineScript } from "@permitzip/bim-script";

export default defineScript({
  kind: "layout",
  reads: { branchWork: true },
  parameters: {
    step: {
      type: "choice", label: "Step", default: "read",
      choices: [
        { value: "read", label: "See who is working on what" },
        { value: "say", label: "Say what you are doing" },
        { value: "done", label: "Take your note back" },
      ],
    },
    doing: { type: "text", label: "What you are doing on this branch", default: "", maxLength: 300 },
  },
  run(ctx, p) {
    if (p.step === "say") {
      branches.setWork(ctx, { doing: p.doing });
      return;
    }
    if (p.step === "done") {
      branches.setWork(ctx, { doing: null });
      return;
    }
    const work = branches.work(ctx);
    if (!work) {
      ctx.report("Work notes", "This model server doesn't keep work notes.");
      return;
    }
    ctx.report("Work notes", {
      note: work.note,
      working: work.notes.map((n) => ({ on: n.line.name, who: n.name, agent: n.kind === "agent", for: n.person, doing: n.doing, said: n.at, yours: n.yours })),
      notRead: work.notRead,
    });
  },
});
