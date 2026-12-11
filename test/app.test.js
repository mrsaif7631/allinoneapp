const assert = require("node:assert/strict");
const { spawn } = require("node:child_process");
const fs = require("node:fs/promises");
const os = require("node:os");
const path = require("node:path");
const { after, before, test } = require("node:test");

let server;
let baseUrl;
let temporaryDirectory;
let serverOutput = "";

before(async () => {
  temporaryDirectory = await fs.mkdtemp(path.join(os.tmpdir(), "alam-traders-test-"));
  const dataFile = path.join(temporaryDirectory, "store-data.json");
  server = spawn(process.execPath, [path.join(__dirname, "..", "server.js")], {
    env: { ...process.env, PORT: "0", ALAM_DATA_FILE: dataFile },
    stdio: ["ignore", "pipe", "pipe"]
  });
  server.stdout.on("data", (chunk) => {
    serverOutput += chunk.toString();
  });
  server.stderr.on("data", (chunk) => {
    serverOutput += chunk.toString();
  });

  const deadline = Date.now() + 8000;
  while (!baseUrl && Date.now() < deadline) {
    const match = serverOutput.match(/http:\/\/localhost:(\d+)/);
    if (match) {
      baseUrl = match[0];
      break;
    }
    if (server.exitCode !== null) throw new Error(`Server exited during startup:\n${serverOutput}`);
    await new Promise((resolve) => setTimeout(resolve, 30));
  }
  if (!baseUrl) throw new Error(`Server did not start in time:\n${serverOutput}`);
});

after(async () => {
  if (server && server.exitCode === null) {
    server.kill();
    await new Promise((resolve) => server.once("exit", resolve));
  }
  if (temporaryDirectory) await fs.rm(temporaryDirectory, { recursive: true, force: true });
});

async function request(pathname, options) {
  const response = await fetch(`${baseUrl}${pathname}`, options);
  return { response, body: await response.json() };
}

test("serves the dashboard and seeds the India branch directory", async () => {
  const page = await fetch(baseUrl);
  assert.equal(page.status, 200);
  assert.match(await page.text(), /Alam Traders/);

  const { response, body: branches } = await request("/api/branches");
  assert.equal(response.status, 200);
  assert.equal(branches.length, 36);
  assert.equal(branches.filter((branch) => branch.status === "active").length, 3);

  const staffed = await request("/api/branches?department=medicine");
  assert.equal(staffed.body.length, 3);
});

test("creates billed orders and calculates internal department commission", async () => {
  const branchResponse = await request("/api/branches?department=medicine");
  const branch = branchResponse.body[0];
  const created = await request("/api/orders", {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({
      departmentId: "medicine",
      branchId: branch.id,
      customer: "Test customer",
      customerPhone: "9876543210",
      commissionRate: 10,
      items: [{ name: "Test item", quantity: 2, unitCost: 50, unitPrice: 80 }]
    })
  });

  assert.equal(created.response.status, 201);
  assert.equal(created.body.total, 160);
  assert.equal(created.body.costTotal, 100);
  assert.equal(created.body.commission, 6);
  assert.equal(created.body.profit, 54);
  assert.equal(created.body.status, "sourcing");

  const purchased = await request(`/api/orders/${created.body.id}`, {
    method: "PATCH",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ status: "purchased" })
  });
  assert.equal(purchased.response.status, 200);
  assert.equal(purchased.body.status, "purchased");
  const delivered = await request(`/api/orders/${created.body.id}`, {
    method: "PATCH",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ status: "delivered" })
  });
  assert.equal(delivered.response.status, 200);
  assert.equal(delivered.body.status, "delivered");

  const dashboard = await request("/api/dashboard");
  assert.equal(dashboard.body.totals.revenue, 160);
  assert.equal(dashboard.body.totals.profit, 54);
  assert.equal(dashboard.body.departments.find((item) => item.id === "medicine").commission, 6);
});

test("rejects invalid orders and activates added branches only with a staffed team", async () => {
  const invalidOrder = await request("/api/orders", {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({
      departmentId: "medicine",
      branchId: "missing",
      customer: "",
      commissionRate: 101,
      items: [{ name: "", quantity: 0, unitCost: -1, unitPrice: 1 }]
    })
  });
  assert.equal(invalidOrder.response.status, 400);

  const newBranch = await request("/api/branches", {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ state: "Maharashtra", city: "Pune", market: "Laxmi Road" })
  });
  assert.equal(newBranch.response.status, 201);
  assert.equal(newBranch.body.status, "planned");

  const activationWithoutTeam = await request(`/api/branches/${newBranch.body.id}`, {
    method: "PUT",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({
      departmentId: "food",
      status: "active",
      manager: "",
      workers: [],
      city: "Pune",
      market: "Laxmi Road"
    })
  });
  assert.equal(activationWithoutTeam.response.status, 400);

  const activation = await request(`/api/branches/${newBranch.body.id}`, {
    method: "PUT",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({
      departmentId: "food",
      status: "active",
      manager: "Branch Manager",
      workers: ["Worker One"],
      city: "Pune",
      market: "Laxmi Road"
    })
  });
  assert.equal(activation.response.status, 200);
  const foodBranches = await request("/api/branches?department=food");
  assert(foodBranches.body.some((branch) => branch.id === newBranch.body.id));
});
