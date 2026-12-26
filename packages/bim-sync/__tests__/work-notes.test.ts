/**
 * @jest-environment node
 *
 * "I'm on this branch, doing this": one short note per author on each line of
 * a model, kept beside the branch list, so an agent on any branch can read
 * who is working on what.
 *
 * - The server says who wrote a note. A client can't sign one as someone else.
 * - Posting needs edit access to that line. Reading shows only readable lines.
 * - A note changes no model revision, and a closed branch's notes stop showing.
 */
import { WORK_NOTE_CHARS, type Actor, type BranchRef } from "@permitzip/bim-kernel";
import { BranchService, BRANCHES_WORK_NOTES_FEATURE, InMemoryBranchRegistry, type BranchCaller, type BranchRegistry, type BranchServerMessage, type PrincipalLineage } from "../src";
import type { HistoryReader } from "../src/branches/history";
import { branchClientMessageSchemas } from "../src/branches/protocol";

const history: HistoryReader = { headRevision: async () => 7, elementsAt: async () => ({}), changesBetween: async () => [] };
const agent = (person: string, name = "Assistant", run = "run-1"): Actor => ({ id: `agent:${person}:${run}`, name, kind: "agent" });
const as = (actor: Actor, over: Partial<BranchCaller> = {}): BranchCaller => ({ actorId: actor.id, actor, canWrite: true, ...over });
const rights = (may: (id: string) => readonly ("read" | "edit")[]): PrincipalLineage => {
  const rightsOf = (chain: readonly { readonly lineage: { readonly id: string } }[]) => new Map(chain.map((r) => [r.lineage.id, new Set(may(r.lineage.id))]));
  return { lineageId: "main", rights: new Map(), rightsOf: rightsOf as PrincipalLineage["rightsOf"] };
};

async function site() {
  const registry = new InMemoryBranchRegistry();
  const lights = await registry.create({ baseModelId: "site-1", name: "Lights", baseRevision: 3, createdBy: "ana" });
  const pipes = await registry.create({ baseModelId: "site-1", name: "Pipes", baseRevision: 3, createdBy: "ben" });
  const on = (branch: BranchRef | null) => new BranchService({ modelId: branch?.modelId ?? "site-1", registry, history, branch });
  return { registry, lights, pipes, main: on(null), onLights: on(lights), onPipes: on(pipes) };
}
const say = (service: BranchService, who: BranchCaller, doing: string | null): Promise<BranchServerMessage> => service.handle({ type: "work_note_set", requestId: "w1", doing }, who);
const read = async (service: BranchService, who: BranchCaller) => {
  const answer = await service.handle({ type: "work_note_list", requestId: "w2" }, who);
  if (answer.type !== "work_notes") throw new Error(JSON.stringify(answer));
  return answer.notes;
};

describe("work notes", () => {
  it("is read from every other branch and from Main, with who wrote it and where", async () => {
    const { lights, main, onLights, onPipes } = await site();
    expect(await say(onLights, as(agent("ana", "Assistant A"), { displayName: "Ana" }), "Laying out Level 1 lights")).toMatchObject({ type: "work_notes" });
    for (const service of [main, onPipes]) {
      expect(await read(service, as(agent("ben")))).toEqual([
        { line: { id: lights.branchId, name: "Lights" }, name: "Assistant A", kind: "agent", person: "Ana", doing: "Laying out Level 1 lights", at: expect.any(String), yours: false },
      ]);
    }
    expect((await read(onPipes, as(agent("ana", "Assistant A", "run-2"))))[0]).toMatchObject({ yours: true });
  });

  it("replaces the author's note, in this session or a later one, and takes it back", async () => {
    const { onLights, main } = await site();
    await say(onLights, as(agent("ana")), "Lights");
    await say(onLights, as(agent("ana", "Assistant", "run-2")), "Receptacles");
    await say(onLights, as(agent("ben")), "Checking the lights");
    expect((await read(main, as(agent("ana")))).map((n) => n.doing).sort()).toEqual(["Checking the lights", "Receptacles"]);
    await say(onLights, as(agent("ana", "Assistant", "run-3")), null);
    expect((await read(main, as(agent("ana")))).map((n) => n.doing)).toEqual(["Checking the lights"]);
  });

  it("needs edit access to that line", async () => {
    const { onLights, main, lights } = await site();
    expect(await say(onLights, as(agent("ana"), { canWrite: false }), "Lights")).toMatchObject({ type: "request_refused" });
    const viewer = as(agent("ben"), { lineage: rights(() => ["read"]) });
    expect(await say(onLights, viewer, "Lights")).toMatchObject({ type: "request_refused" });
    expect(await read(main, viewer)).toEqual([]);
    // Edit on the branch is enough; Main itself stays theirs to read only.
    const branchEditor = as(agent("ben"), { canWrite: false, lineage: rights((id) => (id === lights.branchId ? ["read", "edit"] : ["read"])) });
    expect(await say(onLights, branchEditor, "Lights")).toMatchObject({ type: "work_notes" });
    expect(await say(main, branchEditor, "Main")).toMatchObject({ type: "request_refused" });
  });

  it("refuses an author the server can't name", async () => {
    const { onLights } = await site();
    expect(await say(onLights, { actorId: "*", canWrite: true }, "Lights")).toMatchObject({ type: "request_refused" });
  });

  it("shows nothing of a branch the reader can't open", async () => {
    const { onLights, main, lights } = await site();
    await say(onLights, as(agent("ana")), "A private option");
    await say(main, as(agent("ana")), "Reviewing Main");
    const outsider = as(agent("ben"), { lineage: rights((id) => (id === lights.branchId ? [] : ["read", "edit"])) });
    expect((await read(main, outsider)).map((n) => n.line)).toEqual([{ id: "main", name: "Main" }]);
    // Someone given one branch only doesn't learn what happens on Main.
    const oneBranch = as(agent("cam"), { lineage: rights((id) => (id === lights.branchId ? ["read"] : [])) });
    expect((await read(onLights, oneBranch)).map((n) => n.line.name)).not.toContain("Main");
  });

  it("stops showing when the branch closes, and refuses new ones there", async () => {
    const { registry, onLights, main, lights } = await site();
    await say(onLights, as(agent("ana")), "Lights");
    onLights.setCurrent(await registry.close(lights.modelId));
    expect(await read(main, as(agent("ben")))).toEqual([]);
    expect(await say(onLights, as(agent("ana")), "More lights")).toMatchObject({ type: "request_refused", reason: expect.stringContaining("closed") });
  });

  it("limits length and how often one person posts", async () => {
    const { onLights } = await site();
    const schema = branchClientMessageSchemas.find((s) => s.shape.type.value === "work_note_set")!;
    expect(schema.safeParse({ type: "work_note_set", requestId: "w", doing: "x".repeat(WORK_NOTE_CHARS + 1) }).success).toBe(false);
    expect(schema.safeParse({ type: "work_note_set", requestId: "w", doing: "one\ntwo" }).success).toBe(false);
    const answers = await Promise.all(Array.from({ length: 30 }, (_, i) => say(onLights, as(agent("ana", "Assistant", `run-${i}`)), `Step ${i}`)));
    expect(answers.some((a) => a.type === "request_refused" && /Wait a moment/.test(a.reason))).toBe(true);
    expect(await say(onLights, as(agent("ben")), "Pipes")).toMatchObject({ type: "work_notes" });
  });

  it("is saved with the registry, and one unreadable row doesn't stop the model from opening", async () => {
    const { registry, onLights } = await site();
    let stored = 0;
    registry.onStored(() => { stored += 1; });
    await say(onLights, as(agent("ana")), "Lights");
    expect(stored).toBe(1);
    const saved = JSON.parse(JSON.stringify(registry.snapshot())) as ReturnType<typeof registry.snapshot>;
    expect((await new InMemoryBranchRegistry(undefined, saved).workNotes("site-1")).map((n) => n.doing)).toEqual(["Lights"]);
    const damaged = { ...saved, work: { "site-1": [...(saved.work?.["site-1"] ?? []), { line: 4 }] } } as unknown as typeof saved;
    const log = jest.spyOn(console, "error").mockImplementation(() => undefined);
    expect(await new InMemoryBranchRegistry(undefined, damaged).workNotes("site-1")).toHaveLength(1);
    expect(log).toHaveBeenCalled();
    log.mockRestore();
    // A file saved before work notes existed.
    const { work: _work, ...older } = saved;
    expect(await new InMemoryBranchRegistry(undefined, older).workNotes("site-1")).toEqual([]);
  });

  it("isn't offered by a server that doesn't keep them", async () => {
    const { registry } = await site();
    const plain: BranchRegistry = {
      list: (id) => registry.list(id), get: (id) => registry.get(id), create: (input) => registry.create(input), close: (id) => registry.close(id),
      versions: (id) => registry.versions(id), saveVersion: (input) => registry.saveVersion(input), deleteVersion: (m, v) => registry.deleteVersion(m, v),
    };
    const service = new BranchService({ modelId: "site-1", registry: plain, history });
    expect(service.servesWorkNotes()).toBe(false);
    expect(await say(service, as(agent("ana")), "Lights")).toMatchObject({ type: "request_refused", reason: expect.stringContaining("aren't available") });
    expect(BRANCHES_WORK_NOTES_FEATURE).toBe("branches:work_notes");
  });
});
