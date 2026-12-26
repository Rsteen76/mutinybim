import { currentWorkNotes, saidWorkNote, workNoteProblem, WORK_NOTE_CHARS, WORK_NOTES_PER_LINE, withoutWorkNote, type WorkNote } from "@permitzip/bim-kernel";

const note = (over: Partial<WorkNote> = {}): WorkNote => ({ line: "b1", person: "ana", kind: "agent", name: "Assistant A", doing: "Laying out the lights", at: "2026-01-10T12:00:00.000Z", ...over });
const NOW = Date.parse("2026-01-10T12:00:00.000Z");

describe("work notes", () => {
  it("keeps one note per author on a line: the new one replaces the old one", () => {
    const kept = saidWorkNote([note()], note({ doing: "Lights done, starting receptacles" }), NOW);
    expect(kept.map((n) => n.doing)).toEqual(["Lights done, starting receptacles"]);
  });

  it("keeps other authors, other lines, and a person apart from their own agent", () => {
    const others = [note({ line: "main" }), note({ person: "ben" }), note({ name: "Assistant B" }), note({ kind: "human", name: "Ana" })];
    expect(saidWorkNote(others, note(), NOW)).toHaveLength(5);
  });

  it("drops the oldest past the limit for one line, and only on that line", () => {
    let kept: readonly WorkNote[] = [note({ line: "main", at: "2026-01-09T00:00:00.000Z" })];
    for (let i = 0; i <= WORK_NOTES_PER_LINE; i += 1) kept = saidWorkNote(kept, note({ person: `p${i}`, at: new Date(NOW + i).toISOString() }), NOW + i);
    expect(kept.filter((n) => n.line === "b1")).toHaveLength(WORK_NOTES_PER_LINE);
    expect(kept.some((n) => n.person === "p0")).toBe(false);
    expect(kept.some((n) => n.line === "main")).toBe(true);
  });

  it("lets an old note go: nobody can tell that its agent stopped", () => {
    expect(currentWorkNotes([note()], NOW + 13 * 86_400_000)).toHaveLength(1);
    expect(currentWorkNotes([note(), note({ person: "ben", at: "not a date" })], NOW + 15 * 86_400_000)).toEqual([]);
  });

  it("takes back only the author's own", () => {
    expect(withoutWorkNote([note(), note({ person: "ben" })], note()).map((n) => n.person)).toEqual(["ben"]);
  });

  it("refuses empty, long and multi-line text in words", () => {
    expect(workNoteProblem("Lights on Level 1")).toBeNull();
    expect(workNoteProblem("  ")).toMatch(/Say what/);
    expect(workNoteProblem("x".repeat(WORK_NOTE_CHARS + 1))).toMatch(/at most 300/);
    expect(workNoteProblem("one\ntwo")).toMatch(/one line/);
  });
});
