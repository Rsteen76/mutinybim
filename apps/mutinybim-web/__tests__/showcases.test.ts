/** @jest-environment node */
// SPDX-License-Identifier: Apache-2.0
import { mkdtemp, rm } from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import { createApp, type App } from "../src/app";
import type { WebConfig } from "../src/config";
import { canRepresent } from "../src/showcases";

let dataDir = "";
let app: App;
let base = "";
const config = (port: number): WebConfig => ({
  port, host: "127.0.0.1", origin: `http://127.0.0.1:${port}`, dataDir, modelLimit: 3, signupOpen: true, providers: [], quote: null, secure: false,
});

beforeAll(async () => {
  dataDir = await mkdtemp(path.join(os.tmpdir(), "mutinybim-web-guests-"));
  const probe = createApp(config(0), { editor: false });
  await new Promise<void>((resolve) => probe.server.listen(0, "127.0.0.1", resolve));
  const address = probe.server.address();
  if (!address || typeof address === "string") throw new Error("no port");
  await probe.close();
  app = createApp(config(address.port), { editor: false });
  await app.listen();
  base = `http://127.0.0.1:${address.port}`;
}, 60_000);
afterAll(async () => {
  await app.close();
  await rm(dataDir, { recursive: true, force: true });
});

const form = (pathname: string, fields: Record<string, string>, cookie = "") =>
  fetch(base + pathname, { method: "POST", redirect: "manual", headers: { origin: base, cookie, "content-type": "application/x-www-form-urlencoded" }, body: new URLSearchParams(fields).toString() });

async function signUp(name: string): Promise<{ cookie: string; id: string }> {
  const email = `${name.toLowerCase()}@example.test`;
  const cookie = (await form("/signup", { name, email, password: "correct-horse" })).headers.get("set-cookie")?.match(/mutinybim_session=[^;]+/)?.[0];
  const account = await app.db.userByEmail(email);
  if (!cookie || !account) throw new Error("no session");
  return { cookie, id: account.id };
}

test("only managers and owners of an organization with a share may represent it", () => {
  const team = { id: "org", name: "Company", owner: "A", size: 3 };
  expect(canRepresent({ ...team, role: "owner", grant: "view" })).toBe(true);
  expect(canRepresent({ ...team, role: "manager", grant: "edit" })).toBe(true);
  expect(canRepresent({ ...team, role: "member", grant: "edit" })).toBe(false);
  expect(canRepresent({ ...team, role: "owner", grant: null })).toBe(false);
});

test("only explicit releases can be opened and withdrawing retires every old link", async () => {
  const owner = await signUp("Author");
  await app.db.confirmEmail(owner.id, "author@example.test");
  const other = await signUp("Other");
  const created = await form("/models", { name: "Private title", start: "blank" }, owner.cookie);
  const model = created.headers.get("location")?.match(/\/m\/([a-z0-9-]+)/)?.[1];
  if (!model) throw new Error("Expected a new model");
  const revision = (await app.models.head(model)).revision;
  const route = "/models/" + model + "/releases";
  const draft = { action: "save", revision: String(revision), title: "Test tour", organization: "", slug: "", file: "", description: "" };
  const manage = (fields: Record<string, string>) => form(route, fields, owner.cookie);
  const page = () => fetch(base + route, { headers: { cookie: owner.cookie } }).then(r => r.text());
  const feed = () => fetch(base + "/api/showcases").then(r => r.text());
  expect((await form(route, draft, other.cookie)).status).toBeGreaterThanOrEqual(400);
  expect((await manage({ ...draft, revision: String(revision + 1) })).status).toBe(409);
  expect((await manage(draft)).status).toBe(303);
  const id = (await page()).match(/showcase-preview\/([a-f0-9-]+)/)?.[1];
  if (!id) throw new Error("Missing private preview");
  expect((await fetch(base + "/showcase-preview/" + id + "/walk")).status).toBe(404);
  expect((await fetch(base + "/showcase/" + id + "/walk")).status).toBe(404);
  expect(await feed()).toBe("[]");
  expect((await manage({ id, action: "publish" })).status).toBe(409);
  expect((await manage({ id, action: "publish", consent: "yes", portfolio: "yes" })).status).toBe(409);
  expect((await manage({ id, action: "publish", consent: "yes" })).status).toBe(303);
  const link = (await page()).match(/showcase\/([a-f0-9-]+)/)?.[1];
  if (!link) throw new Error("Missing public link");
  expect(await feed()).toBe("[]");
  const walk = base + "/showcase/" + link + "/walk";
  const body = await (await fetch(walk)).text();
  expect(body).toContain('"modelId":"play"');
  expect(body).not.toContain("Private title");
  expect(body).not.toContain(owner.id);
  expect((await manage({ action: "withdraw", id, link })).status).toBe(303);
  expect((await fetch(walk)).status).toBe(404);
  expect((await manage({ id, action: "publish", consent: "yes", listed: "yes" })).status).toBe(303);
  expect(await feed()).toContain("Test tour");
  expect((await fetch(walk)).status).toBe(404);
  expect((await manage({ action: "withdraw", id, link })).status).toBe(409);
}, 60_000);
