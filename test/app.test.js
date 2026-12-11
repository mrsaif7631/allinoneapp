const assert = require("node:assert/strict");
const { spawn } = require("node:child_process");
const fs = require("node:fs/promises");
const os = require("node:os");
const pathModule = require("node:path");
const { after, before, test } = require("node:test");

let server;
let baseUrl;
let temporaryDirectory;
let serverOutput = "";
const cookies = {};

before(async () => {
  temporaryDirectory = await fs.mkdtemp(pathModule.join(os.tmpdir(), "alam-traders-test-"));
  const dataFile = pathModule.join(temporaryDirectory, "store-data.json");
  server = spawn(process.execPath, [pathModule.join(__dirname, "..", "server.js")], {
    env: { ...process.env, PORT: "0", ALAM_DATA_FILE: dataFile },
    stdio: ["ignore", "pipe", "pipe"]
  });
  server.stdout.on("data", (chunk) => { serverOutput += chunk.toString(); });
  server.stderr.on("data", (chunk) => { serverOutput += chunk.toString(); });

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

async function request(pathname, options = {}, sessionName = "") {
  const headers = { ...(options.headers || {}) };
  if (sessionName && cookies[sessionName]) headers.Cookie = `alam_session=${cookies[sessionName]}`;
  const response = await fetch(`${baseUrl}${pathname}`, { ...options, headers });
  const setCookie = response.headers.get("set-cookie");
  const token = setCookie && setCookie.match(/alam_session=([a-f0-9]+)/);
  if (token && sessionName) cookies[sessionName] = token[1];
  return { response, body: await response.json() };
}

function json(body) {
  return { headers: { "Content-Type": "application/json" }, body: JSON.stringify(body) };
}

test("sets up Alam as superuser and enforces department-admin and worker access", async () => {
  const page = await fetch(baseUrl);
  assert.equal(page.status, 200);
  assert.match(await page.text(), /Create the Alam superuser/);

  const setupStatus = await request("/api/auth/status");
  assert.equal(setupStatus.body.setupRequired, true);
  assert.equal(setupStatus.body.setupAllowed, true);
  const sellerBeforeSetup = await request("/api/marketplace/sellers/register", {
    method: "POST",
    ...json({
      name: "Premature Seller",
      email: "premature@example.com",
      password: "A-long-seller-pass-1",
      storeName: "Premature Store",
      phone: "9876543210",
      departmentId: "food",
      state: "Delhi",
      city: "Delhi",
      market: "Local market"
    })
  });
  assert.equal(sellerBeforeSetup.response.status, 403);
  const crossOriginSetup = await request("/api/auth/setup", {
    method: "POST",
    headers: { Origin: "https://alam.example.com", "Content-Type": "application/json" },
    body: JSON.stringify({ name: "Remote", email: "remote@example.com", password: "A-long-owner-pass-1" })
  });
  assert.equal(crossOriginSetup.response.status, 403);
  const anonymous = await request("/api/dashboard");
  assert.equal(anonymous.response.status, 401);

  const setupAttempts = await Promise.all([1, 2].map(() => request("/api/auth/setup", {
    method: "POST",
    ...json({ name: "Alam", email: "alam@example.com", password: "A-long-owner-pass-1" })
  }, "super")));
  const setup = setupAttempts.find((attempt) => attempt.response.status === 201);
  assert(setup);
  assert.deepEqual(setupAttempts.map((attempt) => attempt.response.status).sort(), [201, 409]);
  assert.equal(setup.response.status, 201);
  assert.equal(setup.body.user.role, "superuser");
  const duplicateSetup = await request("/api/auth/setup", {
    method: "POST",
    ...json({ name: "Other", email: "other@example.com", password: "A-long-owner-pass-2" })
  });
  assert.equal(duplicateSetup.response.status, 409);

  const branches = await request("/api/branches", {}, "super");
  assert.equal(branches.response.status, 200);
  assert.equal(branches.body.length, 36);
  assert.equal(branches.body.filter((branch) => branch.status === "active").length, 3);

  const accounts = {};
  for (const departmentId of ["medicine", "clothing", "food"]) {
    const account = await request("/api/users", {
      method: "POST",
      ...json({
        name: `${departmentId} head`,
        email: `${departmentId}@example.com`,
        password: "A-long-department-pass-1",
        role: "department_admin",
        departmentId
      })
    }, "super");
    assert.equal(account.response.status, 201);
    accounts[departmentId] = account.body;
  }

  const badLogin = await request("/api/auth/login", {
    method: "POST",
    ...json({ email: "medicine@example.com", password: "wrong-password" })
  });
  assert.equal(badLogin.response.status, 401);
  const adminLogin = await request("/api/auth/login", {
    method: "POST",
    ...json({ email: "medicine@example.com", password: "A-long-department-pass-1" })
  }, "medicineAdmin");
  assert.equal(adminLogin.body.user.role, "department_admin");
  assert.equal(adminLogin.body.user.departmentId, "medicine");

  const worker = await request("/api/users", {
    method: "POST",
    ...json({
      name: "Medicine worker",
      email: "worker@example.com",
      password: "A-long-worker-pass-1",
      role: "worker",
      departmentId: "medicine"
    })
  }, "medicineAdmin");
  assert.equal(worker.response.status, 201);
  const crossDepartmentAccount = await request("/api/users", {
    method: "POST",
    ...json({
      name: "Food worker",
      email: "food-worker@example.com",
      password: "A-long-worker-pass-1",
      role: "worker",
      departmentId: "food"
    })
  }, "medicineAdmin");
  assert.equal(crossDepartmentAccount.response.status, 403);

  const workerLogin = await request("/api/auth/login", {
    method: "POST",
    ...json({ email: "worker@example.com", password: "A-long-worker-pass-1" })
  }, "worker");
  assert.equal(workerLogin.body.user.role, "worker");
  const workerDepartments = await request("/api/departments", {}, "worker");
  assert.deepEqual(workerDepartments.body.map((department) => department.id), ["medicine"]);
  const workerUsers = await request("/api/users", {}, "worker");
  assert.equal(workerUsers.response.status, 403);
  const otherDepartmentOrders = await request("/api/orders?department=food", {}, "worker");
  assert.equal(otherDepartmentOrders.response.status, 403);

  const staffedBranches = await request("/api/branches?department=medicine", {}, "worker");
  assert.equal(staffedBranches.body.length, 3);
  assert.deepEqual(Object.keys(staffedBranches.body[0].teams), ["medicine"]);
  const departmentBranchDirectory = await request("/api/branches", {}, "worker");
  assert.equal(departmentBranchDirectory.body.length, 36);
  assert.deepEqual(Object.keys(departmentBranchDirectory.body[0].teams), ["medicine"]);
  const newOrder = await request("/api/orders", {
    method: "POST",
    ...json({
      departmentId: "medicine",
      branchId: staffedBranches.body[0].id,
      customer: "Test customer",
      customerPhone: "9876543210",
      commissionRate: 10,
      items: [{ name: "Test item", quantity: 2, unitCost: 50, unitPrice: 80 }]
    })
  }, "worker");
  assert.equal(newOrder.response.status, 201);
  assert.equal(newOrder.body.total, 160);
  assert.equal(newOrder.body.commission, 6);
  assert.equal(newOrder.body.profit, 54);

  const crossDepartmentOrder = await request("/api/orders", {
    method: "POST",
    ...json({
      departmentId: "food",
      branchId: staffedBranches.body[0].id,
      customer: "Test customer",
      commissionRate: 5,
      items: [{ name: "Test item", quantity: 1, unitCost: 1, unitPrice: 2 }]
    })
  }, "worker");
  assert.equal(crossDepartmentOrder.response.status, 403);
  const foodBranches = await request("/api/branches?department=food", {}, "super");
  const foodOrder = await request("/api/orders", {
    method: "POST",
    ...json({
      departmentId: "food",
      branchId: foodBranches.body[0].id,
      customer: "Food customer",
      commissionRate: 5,
      items: [{ name: "Rice", quantity: 1, unitCost: 10, unitPrice: 20 }]
    })
  }, "super");
  assert.equal(foodOrder.response.status, 201);
  const crossDepartmentUpdate = await request(`/api/orders/${foodOrder.body.id}`, {
    method: "PATCH",
    ...json({ status: "purchased" })
  }, "worker");
  assert.equal(crossDepartmentUpdate.response.status, 403);
  const dashboard = await request("/api/dashboard", {}, "worker");
  assert.equal(dashboard.body.totals.revenue, 160);
  assert.deepEqual(dashboard.body.departments.map((department) => department.id), ["medicine"]);

  const orderPurchased = await request(`/api/orders/${newOrder.body.id}`, {
    method: "PATCH",
    ...json({ status: "purchased" })
  }, "medicineAdmin");
  assert.equal(orderPurchased.body.status, "purchased");
  const orderDelivered = await request(`/api/orders/${newOrder.body.id}`, {
    method: "PATCH",
    ...json({ status: "delivered" })
  }, "medicineAdmin");
  assert.equal(orderDelivered.body.status, "delivered");

  const newBranch = await request("/api/branches", {
    method: "POST",
    ...json({ state: "Maharashtra", city: "Pune", market: "Laxmi Road" })
  }, "super");
  assert.equal(newBranch.response.status, 201, JSON.stringify(newBranch.body));
  const departmentTeam = await request(`/api/branches/${newBranch.body.id}`, {
    method: "PUT",
    ...json({
      departmentId: "medicine",
      manager: "Medicine Manager",
      workers: ["Medicine Worker"],
      city: "Pune",
      market: "Laxmi Road"
    })
  }, "medicineAdmin");
  assert.equal(departmentTeam.response.status, 200);
  assert.equal(departmentTeam.body.status, "planned");
  const departmentLocationChange = await request(`/api/branches/${newBranch.body.id}`, {
    method: "PUT",
    ...json({
      departmentId: "medicine",
      manager: "Medicine Manager",
      workers: ["Medicine Worker"],
      city: "Mumbai",
      market: "Laxmi Road"
    })
  }, "medicineAdmin");
  assert.equal(departmentLocationChange.response.status, 403);
  const departmentActivation = await request(`/api/branches/${newBranch.body.id}`, {
    method: "PUT",
    ...json({
      departmentId: "medicine",
      status: "active",
      manager: "Medicine Manager",
      workers: ["Medicine Worker"],
      city: "Pune",
      market: "Laxmi Road"
    })
  }, "medicineAdmin");
  assert.equal(departmentActivation.response.status, 403);
  const assignTeam = await request(`/api/branches/${newBranch.body.id}`, {
    method: "PUT",
    ...json({
      departmentId: "medicine",
      status: "active",
      manager: "Branch Manager",
      workers: ["Worker One"],
      city: "Pune",
      market: "Laxmi Road"
    })
  }, "super");
  assert.equal(assignTeam.response.status, 200, JSON.stringify(assignTeam.body));
  assert.equal(assignTeam.body.status, "active");

  const selfDeactivation = await request(`/api/users/${setup.body.user.id}`, {
    method: "PATCH",
    ...json({ active: false })
  }, "super");
  assert.equal(selfDeactivation.response.status, 400);
  const deactivateWorker = await request(`/api/users/${worker.body.id}`, {
    method: "PATCH",
    ...json({ active: false })
  }, "medicineAdmin");
  assert.equal(deactivateWorker.response.status, 200);
  const suspendedSession = await request("/api/dashboard", {}, "worker");
  assert.equal(suspendedSession.response.status, 401);

  const allBusiness = await request("/api/dashboard", {}, "super");
  assert.equal(allBusiness.body.totals.revenue, 180);
  assert.equal(allBusiness.body.departments.length, 3);
  const stored = JSON.parse(await fs.readFile(pathModule.join(temporaryDirectory, "store-data.json"), "utf8"));
  assert.equal(stored.users.length, 5);
  assert(!JSON.stringify(stored.users).includes("A-long-owner-pass-1"));
  assert.equal(stored.orders[0].status, "delivered");
  assert(accounts.clothing && accounts.food);
});

test("approves local stores, protects seller data, and supports guest marketplace checkout", async () => {
  const options = await request("/api/marketplace/options");
  assert.equal(options.response.status, 200);
  assert.equal(options.body.marketplaceFeeRate, 5);
  assert.equal(options.body.states.length, 36);
  const publicProducts = await request("/api/marketplace/products");
  assert.deepEqual(publicProducts.body, []);

  const sellerA = await request("/api/marketplace/sellers/register", {
    method: "POST",
    ...json({
      name: "Bhopal Grocer",
      email: "grocer@example.com",
      password: "A-long-seller-pass-1",
      storeName: "Chowk Pantry",
      phone: "9876543210",
      departmentId: "food",
      state: "Madhya Pradesh",
      city: "Bhopal",
      market: "Chowk Bazaar"
    })
  }, "sellerA");
  assert.equal(sellerA.response.status, 201);
  assert.equal(sellerA.body.user.role, "seller");
  assert.equal(sellerA.body.seller.approved, false);

  const productA = await request("/api/marketplace/products", {
    method: "POST",
    ...json({ name: "Basmati rice", description: "Local pantry rice", price: 100, costPrice: 70, stock: 2, active: true })
  }, "sellerA");
  assert.equal(productA.response.status, 201);
  assert.equal(productA.body.costPrice, 70);
  const sellerBranches = await request("/api/branches", {}, "sellerA");
  assert.equal(sellerBranches.response.status, 403);
  const sellerTeam = await request("/api/users", {}, "sellerA");
  assert.equal(sellerTeam.response.status, 403);

  const sellerB = await request("/api/marketplace/sellers/register", {
    method: "POST",
    ...json({
      name: "Delhi Clothier",
      email: "clothier@example.com",
      password: "A-long-seller-pass-2",
      storeName: "Chandni Fabrics",
      phone: "9876543211",
      departmentId: "clothing",
      state: "Delhi",
      city: "Delhi",
      market: "Chandni Chowk"
    })
  }, "sellerB");
  assert.equal(sellerB.response.status, 201);
  const productB = await request("/api/marketplace/products", {
    method: "POST",
    ...json({ name: "Cotton scarf", price: 50, costPrice: 20, stock: 3, active: true })
  }, "sellerB");
  assert.equal(productB.response.status, 201);
  const foreignEdit = await request(`/api/marketplace/products/${productA.body.id}`, {
    method: "PUT",
    ...json({ name: "Changed rice", price: 1, costPrice: 1, stock: 1 })
  }, "sellerB");
  assert.equal(foreignEdit.response.status, 404);

  const pendingProducts = await request("/api/marketplace/products");
  assert.deepEqual(pendingProducts.body, []);
  const departmentApproval = await request(`/api/marketplace/sellers/${sellerA.body.seller.id}`, {
    method: "PATCH",
    ...json({ approved: true })
  }, "medicineAdmin");
  assert.equal(departmentApproval.response.status, 403);
  const applications = await request("/api/marketplace/sellers", {}, "super");
  assert.equal(applications.response.status, 200);
  assert.equal(applications.body.length, 2);
  for (const seller of applications.body) {
    const approval = await request(`/api/marketplace/sellers/${seller.id}`, {
      method: "PATCH",
      ...json({ approved: true })
    }, "super");
    assert.equal(approval.response.status, 200);
  }

  const listedProducts = await request("/api/marketplace/products");
  assert.equal(listedProducts.body.length, 2);
  assert(!Object.prototype.hasOwnProperty.call(listedProducts.body[0], "costPrice"));
  const checkout = await request("/api/marketplace/checkout", {
    method: "POST",
    ...json({
      customer: "Guest customer",
      phone: "9876543212",
      addressLine: "12 Market Road",
      city: "Bhopal",
      state: "Madhya Pradesh",
      pincode: "462001",
      items: [
        { productId: productA.body.id, quantity: 1 },
        { productId: productB.body.id, quantity: 2 }
      ]
    })
  });
  assert.equal(checkout.response.status, 201);
  assert.equal(checkout.body.orders.length, 2);
  assert.equal(checkout.body.total, 200);
  assert.deepEqual(checkout.body.orders.map((order) => order.paymentMethod), ["Cash on delivery", "Cash on delivery"]);
  assert.equal(checkout.body.orders.find((order) => order.sellerName === "Chowk Pantry").total, 100);
  assert.equal(checkout.body.orders.find((order) => order.sellerName === "Chandni Fabrics").total, 100);

  const sellerOrders = await request("/api/orders", {}, "sellerA");
  assert.equal(sellerOrders.body.length, 1);
  assert.equal(sellerOrders.body[0].sellerId, sellerA.body.seller.id);
  const sellerBOrders = await request("/api/orders", {}, "sellerB");
  assert.equal(sellerBOrders.body.length, 1);
  const privateSellerOrder = await request(`/api/orders/${sellerBOrders.body[0].id}`, {
    method: "PATCH",
    ...json({ status: "purchased" })
  }, "sellerA");
  assert.equal(privateSellerOrder.response.status, 403);
  const departmentOrders = await request("/api/orders", {}, "medicineAdmin");
  assert.equal(departmentOrders.body.some((order) => order.source === "marketplace"), false);
  const ownOrderUpdate = await request(`/api/orders/${sellerOrders.body[0].id}`, {
    method: "PATCH",
    ...json({ status: "purchased" })
  }, "sellerA");
  assert.equal(ownOrderUpdate.response.status, 200);
  assert.equal(ownOrderUpdate.body.status, "purchased");
  const soldOutCheckout = await request("/api/marketplace/checkout", {
    method: "POST",
    ...json({
      customer: "Guest customer",
      phone: "9876543212",
      addressLine: "12 Market Road",
      city: "Bhopal",
      state: "Madhya Pradesh",
      pincode: "462001",
      items: [{ productId: productA.body.id, quantity: 2 }]
    })
  });
  assert.equal(soldOutCheckout.response.status, 409);

  const sellerDashboard = await request("/api/dashboard", {}, "sellerA");
  assert.equal(sellerDashboard.body.totals.revenue, 100);
  assert.equal(sellerDashboard.body.totals.commission, 5);
  assert.equal(sellerDashboard.body.totals.profit, 25);
  const headDashboard = await request("/api/dashboard", {}, "super");
  assert.equal(headDashboard.body.totals.revenue, 380);
  assert.equal(headDashboard.body.totals.profit, 73.5);
  const foodTotals = headDashboard.body.departments.find((department) => department.id === "food");
  const clothingTotals = headDashboard.body.departments.find((department) => department.id === "clothing");
  assert.equal(foodTotals.revenue, 120);
  assert.equal(foodTotals.profit, 14.5);
  assert.equal(clothingTotals.revenue, 100);
  assert.equal(clothingTotals.profit, 5);
});
