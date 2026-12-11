const http = require("node:http");
const fs = require("node:fs/promises");
const path = require("node:path");
const { randomUUID } = require("node:crypto");

const ROOT = __dirname;
const PUBLIC_DIR = path.join(ROOT, "public");
const DATA_FILE = path.resolve(process.env.ALAM_DATA_FILE || path.join(ROOT, "data", "store-data.json"));
const DATA_DIR = path.dirname(DATA_FILE);
const PORT = process.env.PORT ? Number(process.env.PORT) : 3000;
let writeQueue = Promise.resolve();

const departments = [
  { id: "medicine", name: "Medicine", color: "#e7f5ed" },
  { id: "clothing", name: "Clothing", color: "#f4eefa" },
  { id: "food", name: "Food", color: "#fff2df" }
];

const states = [
  ["Andhra Pradesh", "Amaravati"], ["Arunachal Pradesh", "Itanagar"],
  ["Assam", "Dispur"], ["Bihar", "Patna"], ["Chhattisgarh", "Raipur"],
  ["Goa", "Panaji"], ["Gujarat", "Gandhinagar"], ["Haryana", "Chandigarh"],
  ["Himachal Pradesh", "Shimla"], ["Jharkhand", "Ranchi"], ["Karnataka", "Bengaluru"],
  ["Kerala", "Thiruvananthapuram"], ["Madhya Pradesh", "Bhopal"],
  ["Maharashtra", "Mumbai"], ["Manipur", "Imphal"], ["Meghalaya", "Shillong"],
  ["Mizoram", "Aizawl"], ["Nagaland", "Kohima"], ["Odisha", "Bhubaneswar"],
  ["Punjab", "Chandigarh"], ["Rajasthan", "Jaipur"], ["Sikkim", "Gangtok"],
  ["Tamil Nadu", "Chennai"], ["Telangana", "Hyderabad"], ["Tripura", "Agartala"],
  ["Uttar Pradesh", "Lucknow"], ["Uttarakhand", "Dehradun"], ["West Bengal", "Kolkata"],
  ["Andaman and Nicobar Islands", "Port Blair"], ["Chandigarh", "Chandigarh"],
  ["Dadra and Nagar Haveli and Daman and Diu", "Daman"], ["Delhi", "New Delhi"],
  ["Jammu and Kashmir", "Srinagar"], ["Ladakh", "Leh"],
  ["Lakshadweep", "Kavaratti"], ["Puducherry", "Puducherry"]
];

function initialData() {
  const branches = states.map(([state, city]) => ({
    id: `branch-${state.toLowerCase().replace(/[^a-z0-9]+/g, "-")}`,
    state,
    city,
    market: "Main Market",
    status: "planned",
    teams: Object.fromEntries(departments.map(({ id }) => [id, { manager: "", workers: [] }]))
  }));
  const active = [
    { state: "West Bengal", city: "Kolkata", market: "Rajabazar" },
    { state: "Madhya Pradesh", city: "Bhopal", market: "Chowk Bazaar" },
    { state: "Delhi", city: "Delhi", market: "Chandni Chowk" }
  ];
  active.forEach((location) => {
    const branch = branches.find((item) => item.state === location.state);
    branch.city = location.city;
    branch.market = location.market;
    branch.status = "active";
    branch.teams = Object.fromEntries(departments.map(({ id }) => [id, {
      manager: "Demo Manager",
      workers: ["Demo Worker 1", "Demo Worker 2"]
    }]));
  });
  return {
    departments,
    branches,
    orders: [],
    nextOrderNumber: 1001
  };
}

async function loadData() {
  await fs.mkdir(DATA_DIR, { recursive: true });
  try {
    return JSON.parse(await fs.readFile(DATA_FILE, "utf8"));
  } catch (error) {
    if (error.code !== "ENOENT") throw error;
    const data = initialData();
    await saveData(data);
    return data;
  }
}

async function saveData(data) {
  const snapshot = JSON.stringify(data, null, 2);
  const job = writeQueue.then(async () => {
    const temporaryFile = `${DATA_FILE}.${randomUUID()}.tmp`;
    await fs.writeFile(temporaryFile, snapshot, "utf8");
    await fs.rename(temporaryFile, DATA_FILE);
  });
  writeQueue = job.catch(() => {});
  return job;
}

function sendJson(response, status, payload) {
  response.writeHead(status, {
    "Content-Type": "application/json; charset=utf-8",
    "Cache-Control": "no-store"
  });
  response.end(JSON.stringify(payload));
}

async function readJson(request) {
  let body = "";
  for await (const chunk of request) {
    body += chunk;
    if (body.length > 1024 * 1024) {
      const error = new Error("Request body must be smaller than 1 MB.");
      error.status = 413;
      throw error;
    }
  }
  try {
    return JSON.parse(body);
  } catch {
    const error = new Error("Request body must be valid JSON.");
    error.status = 400;
    throw error;
  }
}

function getDashboard(data) {
  const revenue = data.orders.reduce((sum, order) => sum + order.total, 0);
  const costs = data.orders.reduce((sum, order) => sum + order.costTotal, 0);
  const commission = data.orders.reduce((sum, order) => sum + order.commission, 0);
  const departmentStats = data.departments.map((department) => {
    const orders = data.orders.filter((order) => order.departmentId === department.id);
    return {
      ...department,
      orderCount: orders.length,
      revenue: orders.reduce((sum, order) => sum + order.total, 0),
      commission: orders.reduce((sum, order) => sum + order.commission, 0),
      profit: orders.reduce((sum, order) => sum + order.profit, 0)
    };
  });
  return {
    totals: {
      revenue,
      profit: revenue - costs - commission,
      commission,
      orderCount: data.orders.length,
      activeBranches: data.branches.filter((branch) => branch.status === "active").length,
      plannedBranches: data.branches.filter((branch) => branch.status !== "active").length
    },
    departments: departmentStats
  };
}

function validateOrder(body, data) {
  if (!body || typeof body !== "object" || Array.isArray(body)) {
    return { errors: ["Order details must be sent as a JSON object."] };
  }
  const errors = [];
  const department = data.departments.find((item) => item.id === body.departmentId);
  const branch = data.branches.find((item) => {
    const team = item.teams[body.departmentId];
    return item.id === body.branchId && item.status === "active" &&
      team && team.manager && team.workers.length > 0;
  });
  const customer = typeof body.customer === "string" ? body.customer.trim() : "";
  const items = Array.isArray(body.items) ? body.items : [];
  const commissionRate = body.commissionRate === null || body.commissionRate === ""
    ? Number.NaN
    : Number(body.commissionRate);

  if (!department) errors.push("Choose a valid department.");
  if (!branch) errors.push("Choose an active branch.");
  if (!customer || customer.length > 100) errors.push("Customer name is required and must be 100 characters or fewer.");
  if (typeof body.customerPhone === "string" && body.customerPhone.trim().length > 30) {
    errors.push("Customer phone must be 30 characters or fewer.");
  }
  if (!items.length || items.length > 50) errors.push("Add between 1 and 50 bill items.");
  if (!Number.isFinite(commissionRate) || commissionRate < 0 || commissionRate > 100) {
    errors.push("Commission rate must be between 0 and 100 percent.");
  }

  const cleanItems = items.map((item, index) => {
    const row = item && typeof item === "object" && !Array.isArray(item) ? item : {};
    const name = typeof row.name === "string" ? row.name.trim() : "";
    const quantity = Number(row.quantity);
    const unitCost = Number(row.unitCost);
    const unitPrice = Number(row.unitPrice);
    if (!name || name.length > 100) errors.push(`Item ${index + 1} needs a name of 100 characters or fewer.`);
    if (!Number.isInteger(quantity) || quantity < 1 || quantity > 100000) {
      errors.push(`Item ${index + 1} quantity must be a positive whole number.`);
    }
    if (![unitCost, unitPrice].every((value) => Number.isFinite(value) && value >= 0 && value <= 1000000000)) {
      errors.push(`Item ${index + 1} prices must be between 0 and 1,000,000,000 rupees.`);
    }
    return {
      name,
      quantity,
      unitCost,
      unitPrice,
      lineTotal: quantity * unitPrice,
      lineCost: quantity * unitCost
    };
  });

  if (errors.length) return { errors };
  return {
    department,
    branch,
    customer,
    customerPhone: typeof body.customerPhone === "string" ? body.customerPhone.trim() : "",
    items: cleanItems,
    commissionRate
  };
}

async function handleApi(request, response, url, data) {
  if (url.pathname === "/api/dashboard" && request.method === "GET") {
    return sendJson(response, 200, getDashboard(data));
  }
  if (url.pathname === "/api/departments" && request.method === "GET") {
    return sendJson(response, 200, data.departments);
  }
  if (url.pathname === "/api/branches" && request.method === "GET") {
    const departmentId = url.searchParams.get("department");
    const branches = data.branches.map((branch) => ({
      ...branch,
      teamCount: Object.values(branch.teams).reduce((sum, team) => sum + team.workers.length + (team.manager ? 1 : 0), 0)
    }));
    if (!departmentId) return sendJson(response, 200, branches);
    if (!data.departments.some((department) => department.id === departmentId)) {
      return sendJson(response, 400, { error: "Choose a valid department." });
    }
    return sendJson(response, 200, branches.filter((branch) => {
      const team = branch.teams[departmentId];
      return branch.status === "active" && team && team.manager && team.workers.length > 0;
    }));
  }
  if (url.pathname === "/api/orders" && request.method === "GET") {
    const departmentId = url.searchParams.get("department");
    const orders = departmentId
      ? data.orders.filter((order) => order.departmentId === departmentId)
      : data.orders;
    return sendJson(response, 200, [...orders].sort((a, b) => b.createdAt.localeCompare(a.createdAt)));
  }
  if (url.pathname === "/api/orders" && request.method === "POST") {
    const body = await readJson(request);
    const validated = validateOrder(body, data);
    if (validated.errors) return sendJson(response, 400, { error: validated.errors.join(" ") });
    const total = validated.items.reduce((sum, item) => sum + item.lineTotal, 0);
    const costTotal = validated.items.reduce((sum, item) => sum + item.lineCost, 0);
    const grossProfit = total - costTotal;
    const order = {
      id: randomUUID(),
      number: data.nextOrderNumber++,
      departmentId: validated.department.id,
      departmentName: validated.department.name,
      branchId: validated.branch.id,
      branchName: `${validated.branch.market}, ${validated.branch.city}`,
      state: validated.branch.state,
      customer: validated.customer,
      customerPhone: validated.customerPhone,
      items: validated.items,
      status: "sourcing",
      total,
      costTotal,
      commissionRate: validated.commissionRate,
      commission: Math.max(0, grossProfit) * validated.commissionRate / 100,
      profit: grossProfit - Math.max(0, grossProfit) * validated.commissionRate / 100,
      createdAt: new Date().toISOString()
    };
    data.orders.push(order);
    await saveData(data);
    return sendJson(response, 201, order);
  }
  const orderMatch = url.pathname.match(/^\/api\/orders\/([^/]+)$/);
  if (orderMatch && request.method === "PATCH") {
    const order = data.orders.find((item) => item.id === decodeURIComponent(orderMatch[1]));
    if (!order) return sendJson(response, 404, { error: "Order not found." });
    const body = await readJson(request);
    if (!body || typeof body !== "object" || Array.isArray(body)) {
      return sendJson(response, 400, { error: "Order update must be sent as a JSON object." });
    }
    const nextStatus = order.status === "sourcing" ? "purchased"
      : order.status === "purchased" ? "delivered"
        : null;
    if (!nextStatus || body.status !== nextStatus) {
      return sendJson(response, 400, { error: "Order fulfillment must move from sourcing to purchased, then to delivered." });
    }
    order.status = nextStatus;
    order.updatedAt = new Date().toISOString();
    await saveData(data);
    return sendJson(response, 200, order);
  }
  if (url.pathname === "/api/branches" && request.method === "POST") {
    const body = await readJson(request);
    if (!body || typeof body !== "object" || Array.isArray(body)) {
      return sendJson(response, 400, { error: "Branch details must be sent as a JSON object." });
    }
    const state = typeof body.state === "string" ? body.state.trim() : "";
    const city = typeof body.city === "string" ? body.city.trim() : "";
    const market = typeof body.market === "string" ? body.market.trim() : "";
    if (!states.some(([name]) => name === state) || !city || !market) {
      return sendJson(response, 400, { error: "Choose a state or union territory and enter a city and local market." });
    }
    if (city.length > 80 || market.length > 100) {
      return sendJson(response, 400, { error: "City or market name is too long." });
    }
    const branch = {
      id: randomUUID(),
      state,
      city,
      market,
      status: "planned",
      teams: Object.fromEntries(data.departments.map(({ id }) => [id, { manager: "", workers: [] }]))
    };
    data.branches.push(branch);
    await saveData(data);
    return sendJson(response, 201, branch);
  }
  const branchMatch = url.pathname.match(/^\/api\/branches\/([^/]+)$/);
  if (branchMatch && request.method === "PUT") {
    const branch = data.branches.find((item) => item.id === decodeURIComponent(branchMatch[1]));
    if (!branch) return sendJson(response, 404, { error: "Branch not found." });
    const body = await readJson(request);
    if (!body || typeof body !== "object" || Array.isArray(body)) {
      return sendJson(response, 400, { error: "Team details must be sent as a JSON object." });
    }
    const department = data.departments.find((item) => item.id === body.departmentId);
    const manager = typeof body.manager === "string" ? body.manager.trim() : "";
    const workers = Array.isArray(body.workers) && body.workers.every((worker) => typeof worker === "string")
      ? body.workers.map((worker) => worker.trim()).filter(Boolean)
      : null;
    if (!department || workers === null || workers.length > 50 ||
      manager.length > 100 || workers.some((worker) => worker.length > 100)) {
      return sendJson(response, 400, { error: "Choose a department and enter up to 50 valid worker names." });
    }
    if (body.status !== undefined && !["active", "planned"].includes(body.status)) {
      return sendJson(response, 400, { error: "Branch status must be active or planned." });
    }
    if ((typeof body.city === "string" && body.city.trim().length > 80) ||
      (typeof body.market === "string" && body.market.trim().length > 100)) {
      return sendJson(response, 400, { error: "City or market name is too long." });
    }
    if (body.status === "active" && (!manager || workers.length === 0)) {
      return sendJson(response, 400, { error: "Assign a manager and at least one worker before activating this branch." });
    }
    branch.teams[department.id] = { manager, workers };
    if (body.city !== undefined && typeof body.city === "string" && body.city.trim()) {
      branch.city = body.city.trim();
    }
    if (body.market !== undefined && typeof body.market === "string" && body.market.trim()) {
      branch.market = body.market.trim();
    }
    if (body.status !== undefined) branch.status = body.status;
    await saveData(data);
    return sendJson(response, 200, branch);
  }
  return sendJson(response, 404, { error: "API route not found." });
}

const contentTypes = {
  ".css": "text/css; charset=utf-8",
  ".html": "text/html; charset=utf-8",
  ".js": "text/javascript; charset=utf-8",
  ".json": "application/json; charset=utf-8",
  ".svg": "image/svg+xml"
};

async function serveStatic(response, pathname) {
  const requestedPath = pathname === "/" ? "/index.html" : decodeURIComponent(pathname);
  const filePath = path.resolve(PUBLIC_DIR, `.${requestedPath}`);
  if (!filePath.startsWith(`${PUBLIC_DIR}${path.sep}`) && filePath !== path.join(PUBLIC_DIR, "index.html")) {
    response.writeHead(403);
    return response.end("Forbidden");
  }
  try {
    const content = await fs.readFile(filePath);
    response.writeHead(200, {
      "Content-Type": contentTypes[path.extname(filePath)] || "application/octet-stream",
      "X-Content-Type-Options": "nosniff"
    });
    response.end(content);
  } catch (error) {
    if (error.code === "ENOENT") {
      response.writeHead(404);
      return response.end("Not found");
    }
    throw error;
  }
}

async function start() {
  const data = await loadData();
  const server = http.createServer(async (request, response) => {
    try {
      const url = new URL(request.url, `http://${request.headers.host || "localhost"}`);
      if (url.pathname.startsWith("/api/")) {
        await handleApi(request, response, url, data);
      } else if (request.method === "GET") {
        await serveStatic(response, url.pathname);
      } else {
        sendJson(response, 405, { error: "Method not allowed." });
      }
    } catch (error) {
      console.error(error);
      if (!response.headersSent) {
        sendJson(response, error.status || 500, {
          error: error.status ? error.message : "The server could not complete the request."
        });
      } else {
        response.destroy(error);
      }
    }
  });
  server.listen(PORT, () => {
    const address = server.address();
    console.log(`Alam Traders is running at http://localhost:${address.port}`);
  });
}

start().catch((error) => {
  console.error("Could not start Alam Traders:", error);
  process.exitCode = 1;
});
