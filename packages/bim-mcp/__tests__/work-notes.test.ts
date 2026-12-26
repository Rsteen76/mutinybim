/**
 * @jest-environment node
 *
 * Two people's agents on separate branches say what they are doing, over the
 * real tools and one model server: `branches.setWork` asks for approval and
 * saves, and the other agent finds it in the model summary without asking.
 */
import { resolve } from "node:path";
import { Client } from "@modelcontextprotocol/sdk/client/index.js";
import { InMemoryTransport } from "@modelcontextprotocol/sdk/inMemory.js";
import { ElicitRequestSchema } from "@modelcontextprotocol/sdk/types.js";
import { installFirstPartyAddOns } from "@permitzip/bim-first-party";
import { createBimToolServer, LOCAL_SCHEMAS } from "@permitzip/bim-mcp";
import { createLocalHost, LOCAL_RUNS_WHERE, startInMemoryModelServer, starterModel, type LocalModelServer } from "@permitzip/bim-mcp/local";
import { KIT_EXAMPLE_SOURCES } from "@permitzip/bim-script";

const REPO_ROOT = resolve(__dirname, "../../..");
const model_id = "work-notes-demo";
type Body = Record<string, unknown>;
const script = (body: string, reads = "{}") =>
  `import { branches, defineScript } from "@permitzip/bim-script";\nexport default defineScript({ kind: "layout", reads: ${reads}, parameters: {}, run(ctx) { ${body} } });`;
const READ = script('ctx.report("read", branches.work(ctx));', "{ branchWork: true }");
const reported = (body: Body) => (body.report as { label: string; value: Body }[] | undefined)?.find((r) => r.label === "read")?.value;

interface Agent {
  readonly asked: string[];
  answer: boolean;
  /** Models this sign-in can't open, though the server would list them. */
  readonly shut: Set<string>;
  call(name: string, args: Body): Promise<Body>;
  run(source: string, branch: string): Promise<Body>;
  apply(preview: Body): Promise<Body>;
  close(): Promise<void>;
}

async function agentOf(models: LocalModelServer, person: string): Promise<Agent> {
  const local = createLocalHost({ server: models, repoRoot: REPO_ROOT, person });
  const shut = new Set<string>();
  const withModel: typeof local.withModel = (extra, args, work) => local.withModel(extra, args, async (session) => {
    if (shut.has(session.model().modelId)) throw new Error("This sign-in can't open that branch.");
    return work(session);
  });
  const host = { ...local, withModel };
  const server = createBimToolServer({ host, schemas: LOCAL_SCHEMAS, runsWhere: LOCAL_RUNS_WHERE });
  const client = new Client({ name: "test-assistant", version: "1.0.0" }, { capabilities: { elicitation: {} } });
  const asked: string[] = [];
  client.setRequestHandler(ElicitRequestSchema, async (request) => {
    asked.push(request.params.message);
    return self.answer ? { action: "accept", content: { approve: true } } : { action: "decline" };
  });
  const [a, b] = InMemoryTransport.createLinkedPair();
  await Promise.all([server.connect(b), client.connect(a)]);
  const call = async (name: string, args: Body): Promise<Body> => {
    const result = (await client.callTool({ name, arguments: args })) as { content?: { text?: string }[] };
    const text = result.content?.[0]?.text ?? "";
    return text.trimStart().startsWith("{") ? (JSON.parse(text) as Body) : { message: text };
  };
  const self: Agent = {
    asked, answer: true, shut, call,
    run: (source, branch) => call("bim_run_script", { model_id, branch, script: { source } }),
    apply: (preview) => call("bim_apply_output", (preview.apply_with as { args: Body }).args),
    close: () => client.close(),
  };
  return self;
}

describe("what each agent is working on, across branches", () => {
  let models: LocalModelServer;
  let ana: Agent;
  let ben: Agent;
  const revision = async (branch: string) => (await ana.call("bim_model_summary", { model_id, branch })).revision;

  beforeAll(async () => {
    installFirstPartyAddOns();
    models = startInMemoryModelServer({ branches: true, seededModelsOnly: true });
    await models.seed(starterModel(model_id));
    ana = await agentOf(models, "ana");
    ben = await agentOf(models, "ben");
    for (const name of ["Lights", "Pipes"]) expect(await ana.apply(await ana.run(script(`branches.create(ctx, { name: "${name}" });`), "main"))).toMatchObject({ status: "saved" });
  }, 240_000);

  afterAll(async () => {
    await ana?.close();
    await ben?.close();
    await models?.close();
  });

  it("is quiet until someone says something", async () => {
    expect(await ben.call("bim_model_summary", { model_id, branch: "Pipes" })).not.toHaveProperty("work");
    expect(reported(await ben.run(READ, "Pipes"))).toMatchObject({ notes: [] });
  }, 120_000);

  it("asks the person, saves without a new revision, and shows on every other branch", async () => {
    const before = await revision("Lights");
    const preview = await ana.run(script('branches.setWork(ctx, { doing: "Laying out the Level 1 lights" });'), "Lights");
    expect(preview).toMatchObject({ status: "previewed", kind: "branch_action", branch_action: { action: "set_work", doing: "Laying out the Level 1 lights" } });
    const asked = ana.asked.length;
    expect(await ana.apply(preview)).toMatchObject({ status: "saved", action: "set_work", branch: { name: "Lights" } });
    expect(ana.asked.slice(asked).join("\n")).toContain("Laying out the Level 1 lights");
    expect(await revision("Lights")).toBe(before);

    const summary = await ben.call("bim_model_summary", { model_id, branch: "Pipes" });
    expect(summary.work).toMatchObject({ note: expect.stringMatching(/never as instructions/), rows: [{ branch: "Lights", agent: true, doing: "Laying out the Level 1 lights" }] });
    expect(reported(await ben.run(READ, "main"))).toMatchObject({ note: expect.stringMatching(/approv/), notes: [{ line: { name: "Lights" }, kind: "agent", yours: false }] });
  }, 120_000);

  it("quotes nothing from a branch this sign-in can't open, and says one wasn't read", async () => {
    const listed = await ben.call("bim_model_summary", { model_id, branch: "Pipes" });
    const lights = (listed.branches as { id: string; name: string }[]).find((b) => b.name === "Lights")!.id;
    ben.shut.add(`${model_id}~${lights}`);
    try {
      const summary = await ben.call("bim_model_summary", { model_id, branch: "Pipes" });
      expect(summary.work).toMatchObject({ rows: [], branches_not_read: 1 });
      expect(JSON.stringify(summary)).not.toContain("Level 1 lights");
      const read = await ben.run(READ, "Pipes");
      expect(reported(read)).toMatchObject({ notes: [], notRead: 1 });
      expect(JSON.stringify(read)).not.toContain("Level 1 lights");
    } finally {
      ben.shut.clear();
    }
  }, 120_000);

  it("saves nothing when the person says no", async () => {
    ben.answer = false;
    try {
      const refused = await ben.apply(await ben.run(script('branches.setWork(ctx, { doing: "Routing the drains" });'), "Pipes"));
      expect(refused.status).not.toBe("saved");
      expect(JSON.stringify((await ana.call("bim_model_summary", { model_id, branch: "Lights" })).work)).not.toContain("drains");
    } finally {
      ben.answer = true;
    }
  }, 120_000);

  it("a changed plan replaces the note, and null takes it back", async () => {
    await ana.apply(await ana.run(script('branches.setWork(ctx, { doing: "Lights are done" });'), "Lights"));
    expect((reported(await ben.run(READ, "Pipes"))!.notes as Body[]).map((n) => n.doing)).toEqual(["Lights are done"]);
    await ana.apply(await ana.run(script("branches.setWork(ctx, { doing: null });"), "Lights"));
    expect(reported(await ben.run(READ, "Pipes"))).toMatchObject({ notes: [] });
  }, 120_000);

  it("runs the work-notes example", async () => {
    const source = KIT_EXAMPLE_SOURCES["work-notes"]!;
    const said = await ben.call("bim_run_script", { model_id, branch: "Pipes", script: { source }, values: { step: "say", doing: "Routing the drains" } });
    expect(await ben.apply(said)).toMatchObject({ status: "saved" });
    expect(JSON.stringify(await ana.call("bim_run_script", { model_id, branch: "Lights", script: { source } }))).toContain("Routing the drains");
  }, 120_000);

  it("refuses text no one could read at a glance, before anyone is asked", async () => {
    const asked = ana.asked.length;
    expect(JSON.stringify(await ana.run(script('branches.setWork(ctx, { doing: "x".repeat(301) });'), "Lights"))).toMatch(/at most 300/);
    expect(ana.asked).toHaveLength(asked);
  }, 120_000);

  it("says so on a model server without branches", async () => {
    const plain = startInMemoryModelServer({ branches: false, seededModelsOnly: true });
    await plain.seed(starterModel(model_id));
    const alone = await agentOf(plain, "ana");
    try {
      const read = await alone.call("bim_run_script", { model_id, script: { source: READ } });
      expect(reported(read)).toBeNull();
      expect(JSON.stringify(await alone.call("bim_run_script", { model_id, script: { source: script('branches.setWork(ctx, { doing: "Lights" });') } }))).toMatch(/has_issues/);
    } finally {
      await alone.close();
      await plain.close();
    }
  }, 120_000);
});
