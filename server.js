const http = require("node:http");
const fs = require("node:fs/promises");
const path = require("node:path");
const { promisify } = require("node:util");
const {
  randomBytes,
  randomUUID,
  scrypt: rawScrypt,
  timingSafeEqual
} = require("node:crypto");

const ROOT = __dirname;
const PUBLIC_DIR = path.join(ROOT, "public");
const DATA_FILE = path.resolve(process.env.ALAM_DATA_FILE || path.join(ROOT, "data", "store-data.json"));
const DATA_DIR = path.dirname(DATA_FILE);
const PORT = process.env.PORT ? Number(process.env.PORT) : 3000;
let writeQueue = Promise.resolve();
const scrypt = promisify(rawScrypt);
const sessions = new Map();
const loginAttempts = new Map();
const SESSION_TTL_MS = 12 * 60 * 60 * 1000;
const MAX_LOGIN_ATTEMPTS = 10;
const LOGIN_LOCK_MS = 15 * 60 * 1000;
let setupInProgress = false;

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
    users: [],
    sellers: [],
    products: [],
    marketplaceFeeRate: 5,
    nextOrderNumber: 1001
  };
}

async function loadData() {
  await fs.mkdir(DATA_DIR, { recursive: true });
  try {
    const data = JSON.parse(await fs.readFile(DATA_FILE, "utf8"));
    let changed = false;
    if (!Array.isArray(data.users)) {
      data.users = [];
      changed = true;
    }
    if (!Array.isArray(data.sellers)) {
      data.sellers = [];
      changed = true;
    }
    if (!Array.isArray(data.products)) {
      data.products = [];
      changed = true;
    }
    if (!Number.isFinite(data.marketplaceFeeRate)) {
      data.marketplaceFeeRate = 5;
      changed = true;
    }
    if (changed) await saveData(data);
    return data;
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

function publicUser(user) {
  return {
    id: user.id,
    name: user.name,
    email: user.email,
    role: user.role,
    departmentId: user.departmentId,
    active: user.active,
    createdAt: user.createdAt
  };
}

function normalizeEmail(value) {
  return typeof value === "string" ? value.trim().toLowerCase() : "";
}

function validEmail(value) {
  return value.length <= 254 && /^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(value);
}

function getCookie(request, name) {
  const cookies = request.headers.cookie || "";
  const pair = cookies.split(";").map((part) => part.trim()).find((part) => part.startsWith(`${name}=`));
  return pair ? pair.slice(name.length + 1) : "";
}

function setSessionCookie(response, token) {
  const secure = process.env.NODE_ENV === "production" ? "; Secure" : "";
  response.setHeader("Set-Cookie", `alam_session=${token}; Path=/; HttpOnly; SameSite=Lax; Max-Age=${SESSION_TTL_MS / 1000}${secure}`);
}

function clearSessionCookie(response) {
  const secure = process.env.NODE_ENV === "production" ? "; Secure" : "";
  response.setHeader("Set-Cookie", `alam_session=; Path=/; HttpOnly; SameSite=Lax; Max-Age=0${secure}`);
}

function getSessionUser(request, data) {
  const token = getCookie(request, "alam_session");
  if (!token) return null;
  const session = sessions.get(token);
  if (!session) return null;
  if (session.expiresAt <= Date.now()) {
    sessions.delete(token);
    return null;
  }
  const user = data.users.find((item) => item.id === session.userId && item.active);
  if (!user) {
    sessions.delete(token);
    return null;
  }
  return user;
}

function originMatchesHost(request) {
  const origin = request.headers.origin;
  if (!origin) return true;
  try {
    return new URL(origin).host === new URL(`http://${request.headers.host}`).host;
  } catch {
    return false;
  }
}

function isLocalSetupRequest(request) {
  const address = request.socket.remoteAddress || "";
  const host = (request.headers.host || "").toLowerCase();
  const loopbackAddress = address === "::1" || address === "127.0.0.1" || address.startsWith("::ffff:127.");
  const loopbackHost = /^(localhost|127(?:\.\d{1,3}){3}|\[::1\])(?::\d+)?$/.test(host);
  return loopbackAddress && loopbackHost;
}

function createSession(user, response) {
  const now = Date.now();
  for (const [token, session] of sessions) {
    if (session.expiresAt <= now) sessions.delete(token);
  }
  const token = randomBytes(32).toString("hex");
  sessions.set(token, { userId: user.id, expiresAt: now + SESSION_TTL_MS });
  setSessionCookie(response, token);
}

async function hashPassword(password, salt = randomBytes(16).toString("hex")) {
  const hash = await scrypt(password, salt, 64);
  return { salt, hash: hash.toString("hex") };
}

async function verifyPassword(password, user) {
  const actual = await scrypt(password, user.passwordSalt, 64);
  const expected = Buffer.from(user.passwordHash, "hex");
  return actual.length === expected.length && timingSafeEqual(actual, expected);
}

function validateAccount(body, data, allowedRoles) {
  if (!body || typeof body !== "object" || Array.isArray(body)) {
    return { error: "Account details must be sent as a JSON object." };
  }
  const name = typeof body.name === "string" ? body.name.trim() : "";
  const email = normalizeEmail(body.email);
  const password = typeof body.password === "string" ? body.password : "";
  const departmentId = typeof body.departmentId === "string" ? body.departmentId : "";
  const role = typeof body.role === "string" ? body.role : "";
  if (!name || name.length > 100) return { error: "Enter a name of 1 to 100 characters." };
  if (!validEmail(email)) return { error: "Enter a valid email address." };
  if (password.length < 10 || password.length > 128) {
    return { error: "Password must be between 10 and 128 characters." };
  }
  if (!allowedRoles.includes(role)) return { error: "Choose an allowed account role." };
  if (role !== "superuser" && !data.departments.some((department) => department.id === departmentId)) {
    return { error: "Choose a valid department." };
  }
  if (data.users.some((user) => user.email === email)) return { error: "An account with that email already exists." };
  return { name, email, password, departmentId: role === "superuser" ? null : departmentId, role };
}

async function createUser(data, account, createSellerProfile = null) {
  const credentials = await hashPassword(account.password);
  if (data.users.some((user) => user.email === account.email)) {
    const error = new Error("An account with that email already exists.");
    error.status = 409;
    throw error;
  }
  const user = {
    id: randomUUID(),
    name: account.name,
    email: account.email,
    role: account.role,
    departmentId: account.departmentId,
    active: true,
    passwordSalt: credentials.salt,
    passwordHash: credentials.hash,
    createdAt: new Date().toISOString()
  };
  const sellerProfile = createSellerProfile ? createSellerProfile(user) : null;
  if (sellerProfile) {
    user.sellerId = sellerProfile.id;
    data.sellers.push(sellerProfile);
  }
  data.users.push(user);
  try {
    await saveData(data);
  } catch (error) {
    data.users.splice(data.users.indexOf(user), 1);
    if (sellerProfile) data.sellers.splice(data.sellers.indexOf(sellerProfile), 1);
    throw error;
  }
  return user;
}

async function initializeSuperuser(data) {
  if (data.users.length) return;
  const name = process.env.ALAM_SUPERUSER_NAME || "";
  const email = process.env.ALAM_SUPERUSER_EMAIL || "";
  const password = process.env.ALAM_SUPERUSER_PASSWORD || "";
  if (!name && !email && !password) return;
  if (!name || !email || !password) {
    throw new Error("Set ALAM_SUPERUSER_NAME, ALAM_SUPERUSER_EMAIL, and ALAM_SUPERUSER_PASSWORD together.");
  }
  const account = validateAccount({ name, email, password, role: "superuser" }, data, ["superuser"]);
  if (account.error) throw new Error(`Could not create the configured Alam superuser: ${account.error}`);
  await createUser(data, account);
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

function getDashboard(data, departmentId = null) {
  const orders = departmentId
    ? data.orders.filter((order) => order.departmentId === departmentId)
    : data.orders;
  const revenue = orders.reduce((sum, order) => sum + order.total, 0);
  const commission = orders.reduce((sum, order) => sum + order.commission, 0);
  const departmentStats = data.departments.filter((department) => !departmentId || department.id === departmentId).map((department) => {
    const departmentOrders = orders.filter((order) => order.departmentId === department.id);
    return {
      ...department,
      orderCount: departmentOrders.length,
      revenue: departmentOrders.reduce((sum, order) => sum + order.total, 0),
      commission: departmentOrders.reduce((sum, order) => sum + order.commission, 0),
      profit: departmentOrders.reduce((sum, order) => sum + order.profit, 0)
    };
  });
  const activeBranches = data.branches.filter((branch) => {
    if (branch.status !== "active") return false;
    if (!departmentId) return true;
    const team = branch.teams[departmentId];
    return team && team.manager && team.workers.length > 0;
  }).length;
  return {
    totals: {
      revenue,
      profit: orders.reduce((sum, order) => sum + order.profit, 0),
      commission,
      orderCount: orders.length,
      activeBranches,
      plannedBranches: data.branches.length - activeBranches
    },
    departments: departmentStats
  };
}

function getSellerDashboard(data, user) {
  const orders = data.orders.filter((order) => order.sellerId === user.sellerId);
  const revenue = orders.reduce((sum, order) => sum + order.total, 0);
  const sellerCosts = orders.reduce((sum, order) => sum + (order.sellerCostTotal || 0), 0);
  const platformFees = orders.reduce((sum, order) => sum + order.commission, 0);
  const profit = revenue - sellerCosts - platformFees;
  const department = data.departments.find((item) => item.id === user.departmentId);
  return {
    totals: {
      revenue,
      profit,
      commission: platformFees,
      orderCount: orders.length,
      activeBranches: 0,
      plannedBranches: 0
    },
    departments: department ? [{
      ...department,
      orderCount: orders.length,
      revenue,
      commission: platformFees,
      profit
    }] : []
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

function findSeller(data, user) {
  return data.sellers.find((seller) => seller.id === user.sellerId && seller.userId === user.id) || null;
}

function publicProduct(product, data) {
  const seller = data.sellers.find((item) => item.id === product.sellerId);
  const department = data.departments.find((item) => item.id === product.departmentId);
  return {
    id: product.id,
    name: product.name,
    description: product.description,
    price: product.price,
    stock: product.stock,
    departmentId: product.departmentId,
    departmentName: department ? department.name : "Department",
    storeName: seller ? seller.storeName : "Local store",
    city: seller ? seller.city : "",
    state: seller ? seller.state : "",
    market: seller ? seller.market : ""
  };
}

function liveProducts(data, filters = {}) {
  const search = (filters.search || "").toLowerCase();
  return data.products.filter((product) => {
    const seller = data.sellers.find((item) => item.id === product.sellerId && item.approved);
    const owner = seller && data.users.find((item) => item.id === seller.userId && item.active);
    if (!product.active || product.stock < 1 || !seller || !owner) return false;
    if (filters.department && product.departmentId !== filters.department) return false;
    if (filters.state && seller.state !== filters.state) return false;
    if (filters.city && seller.city.toLowerCase() !== filters.city.toLowerCase()) return false;
    if (search && !`${product.name} ${product.description} ${seller.storeName} ${seller.market} ${seller.city}`.toLowerCase().includes(search)) {
      return false;
    }
    return true;
  }).map((product) => publicProduct(product, data));
}

function validateProduct(body) {
  if (!body || typeof body !== "object" || Array.isArray(body)) {
    return { error: "Product details must be sent as a JSON object." };
  }
  const name = typeof body.name === "string" ? body.name.trim() : "";
  const description = typeof body.description === "string" ? body.description.trim() : "";
  const costPrice = Number(body.costPrice);
  const price = Number(body.price);
  const stock = Number(body.stock);
  if (!name || name.length > 100) return { error: "Product name must be 1 to 100 characters." };
  if (description.length > 600) return { error: "Product description must be 600 characters or fewer." };
  if (!Number.isFinite(costPrice) || costPrice < 0 || costPrice > 1000000000 ||
    !Number.isFinite(price) || price <= 0 || price > 1000000000) {
    return { error: "Enter a valid product cost and a selling price greater than zero." };
  }
  if (!Number.isInteger(stock) || stock < 0 || stock > 1000000) {
    return { error: "Stock must be a whole number from 0 to 1,000,000." };
  }
  if (body.active !== undefined && typeof body.active !== "boolean") {
    return { error: "Product availability must be true or false." };
  }
  return { name, description, costPrice, price, stock, active: body.active !== false };
}

function customerOrderSummary(order) {
  return {
    number: order.number,
    sellerName: order.sellerName,
    total: order.total,
    status: order.status,
    paymentMethod: order.paymentMethod,
    items: order.items.map((item) => ({
      name: item.name,
      quantity: item.quantity,
      unitPrice: item.unitPrice,
      lineTotal: item.lineTotal
    }))
  };
}

async function handlePublicMarketplace(request, response, url, data) {
  if (url.pathname === "/api/marketplace/options" && request.method === "GET") {
    return sendJson(response, 200, {
      departments: data.departments,
      states: states.map(([name]) => name),
      marketplaceFeeRate: data.marketplaceFeeRate
    });
  }
  if (url.pathname === "/api/marketplace/products" && request.method === "GET") {
    const department = url.searchParams.get("department") || "";
    if (department && !data.departments.some((item) => item.id === department)) {
      return sendJson(response, 400, { error: "Choose a valid department." });
    }
    return sendJson(response, 200, liveProducts(data, {
      department,
      state: url.searchParams.get("state") || "",
      city: url.searchParams.get("city") || "",
      search: url.searchParams.get("search") || ""
    }));
  }
  if (url.pathname === "/api/marketplace/sellers/register" && request.method === "POST") {
    if (!data.users.some((user) => user.role === "superuser")) {
      return sendJson(response, 403, { error: "Alam must initialize the superuser account before local stores can register." });
    }
    const body = await readJson(request);
    const account = validateAccount({
      ...body,
      role: "seller",
      departmentId: body && body.departmentId
    }, data, ["seller"]);
    if (account.error) return sendJson(response, 400, { error: account.error });
    const storeName = typeof body.storeName === "string" ? body.storeName.trim() : "";
    const phone = typeof body.phone === "string" ? body.phone.trim() : "";
    const state = typeof body.state === "string" ? body.state.trim() : "";
    const city = typeof body.city === "string" ? body.city.trim() : "";
    const market = typeof body.market === "string" ? body.market.trim() : "";
    if (!storeName || storeName.length > 100 || !phone || phone.length > 30 ||
      !states.some(([name]) => name === state) || !city || city.length > 80 ||
      !market || market.length > 100) {
      return sendJson(response, 400, { error: "Enter a store name, phone, valid state, city, and local market." });
    }
    const user = await createUser(data, account, (owner) => ({
      id: randomUUID(),
      userId: owner.id,
      storeName,
      phone,
      state,
      city,
      market,
      departmentId: account.departmentId,
      approved: false,
      createdAt: new Date().toISOString()
    }));
    createSession(user, response);
    return sendJson(response, 201, { user: publicUser(user), seller: findSeller(data, user) });
  }
  if (url.pathname === "/api/marketplace/checkout" && request.method === "POST") {
    const body = await readJson(request);
    if (!body || typeof body !== "object" || Array.isArray(body)) {
      return sendJson(response, 400, { error: "Checkout details must be sent as a JSON object." });
    }
    const customer = typeof body.customer === "string" ? body.customer.trim() : "";
    const phone = typeof body.phone === "string" ? body.phone.trim() : "";
    const addressLine = typeof body.addressLine === "string" ? body.addressLine.trim() : "";
    const city = typeof body.city === "string" ? body.city.trim() : "";
    const state = typeof body.state === "string" ? body.state.trim() : "";
    const pincode = typeof body.pincode === "string" ? body.pincode.trim() : "";
    const phoneDigits = phone.replace(/\D/g, "");
    const items = Array.isArray(body.items) ? body.items : [];
    if (!customer || customer.length > 100 || phoneDigits.length < 10 || phoneDigits.length > 15 ||
      !addressLine || addressLine.length > 200 || !city || city.length > 80 ||
      !states.some(([name]) => name === state) || !/^\d{6}$/.test(pincode) ||
      !items.length || items.length > 50) {
      return sendJson(response, 400, { error: "Enter your name, phone, delivery address, Indian state, six-digit PIN code, and cart items." });
    }

    const requested = new Map();
    for (const item of items) {
      const productId = item && typeof item.productId === "string" ? item.productId : "";
      const quantity = Number(item && item.quantity);
      if (!productId || !Number.isInteger(quantity) || quantity < 1 || quantity > 1000) {
        return sendJson(response, 400, { error: "Each cart item needs a product and a whole-number quantity." });
      }
      requested.set(productId, (requested.get(productId) || 0) + quantity);
    }

    const groups = new Map();
    for (const [productId, quantity] of requested) {
      const product = data.products.find((item) => item.id === productId && item.active);
      const seller = product && data.sellers.find((item) =>
        item.id === product.sellerId && item.approved &&
        data.users.some((owner) => owner.id === item.userId && owner.active)
      );
      if (!product || !seller || product.stock < quantity) {
        return sendJson(response, 409, { error: "A cart item is unavailable or has insufficient stock. Refresh the store and try again." });
      }
      const group = groups.get(seller.id) || { seller, items: [] };
      group.items.push({ product, quantity });
      groups.set(seller.id, group);
    }

    const orders = [];
    for (const { seller, items: sellerItems } of groups.values()) {
      const orderItems = sellerItems.map(({ product, quantity }) => ({
        productId: product.id,
        name: product.name,
        quantity,
        unitCost: product.costPrice,
        unitPrice: product.price,
        lineTotal: product.price * quantity,
        lineCost: product.costPrice * quantity
      }));
      const total = orderItems.reduce((sum, item) => sum + item.lineTotal, 0);
      const sellerCostTotal = orderItems.reduce((sum, item) => sum + item.lineCost, 0);
      const commission = Math.round(total * data.marketplaceFeeRate) / 100;
      const order = {
        id: randomUUID(),
        number: data.nextOrderNumber++,
        source: "marketplace",
        sellerId: seller.id,
        sellerName: seller.storeName,
        departmentId: seller.departmentId,
        departmentName: data.departments.find((item) => item.id === seller.departmentId).name,
        branchId: seller.id,
        branchName: `${seller.market}, ${seller.city}`,
        state: seller.state,
        customer,
        customerPhone: phone,
        shippingAddress: { addressLine, city, state, pincode },
        paymentMethod: "Cash on delivery",
        items: orderItems,
        status: "sourcing",
        total,
        costTotal: 0,
        sellerCostTotal,
        commissionRate: data.marketplaceFeeRate,
        commission,
        profit: commission,
        sellerNetProfit: total - sellerCostTotal - commission,
        createdAt: new Date().toISOString()
      };
      orders.push(order);
    }
    for (const [productId, quantity] of requested) {
      data.products.find((product) => product.id === productId).stock -= quantity;
    }
    data.orders.push(...orders);
    await saveData(data);
    return sendJson(response, 201, {
      orders: orders.map(customerOrderSummary),
      total: orders.reduce((sum, order) => sum + order.total, 0)
    });
  }
  return sendJson(response, 404, { error: "Marketplace route not found." });
}

async function handleAuthApi(request, response, url, data) {
  if (url.pathname === "/api/auth/status" && request.method === "GET") {
    const setupRequired = data.users.length === 0;
    return sendJson(response, 200, {
      setupRequired,
      setupAllowed: setupRequired && isLocalSetupRequest(request)
    });
  }
  if (url.pathname === "/api/auth/setup" && request.method === "POST") {
    if (!isLocalSetupRequest(request)) {
      return sendJson(response, 403, { error: "For safety, create the first Alam superuser from localhost on the server machine." });
    }
    if (data.users.length || setupInProgress) {
      return sendJson(response, 409, { error: "Initial setup has already been completed." });
    }
    setupInProgress = true;
    try {
      const body = await readJson(request);
      const account = validateAccount({ ...body, role: "superuser", departmentId: null }, data, ["superuser"]);
      if (account.error) return sendJson(response, 400, { error: account.error });
      const user = await createUser(data, account);
      createSession(user, response);
      return sendJson(response, 201, { user: publicUser(user) });
    } finally {
      setupInProgress = false;
    }
  }
  if (url.pathname === "/api/auth/login" && request.method === "POST") {
    const ip = request.socket.remoteAddress || "unknown";
    const attempt = loginAttempts.get(ip);
    if (attempt && attempt.lockedUntil > Date.now()) {
      return sendJson(response, 429, { error: "Too many sign-in attempts. Try again in 15 minutes." });
    }
    const body = await readJson(request);
    const email = normalizeEmail(body && body.email);
    const password = body && typeof body.password === "string" && body.password.length <= 128 ? body.password : "";
    const user = data.users.find((item) => item.email === email);
    const valid = user && user.active
      ? await verifyPassword(password, user)
      : (await scrypt(password, "alam-traders-invalid-user", 64), false);
    if (!valid) {
      const failures = (attempt && attempt.lockedUntil > 0 && attempt.lockedUntil <= Date.now()
        ? 0
        : attempt ? attempt.failures : 0) + 1;
      loginAttempts.set(ip, {
        failures,
        lockedUntil: failures >= MAX_LOGIN_ATTEMPTS ? Date.now() + LOGIN_LOCK_MS : 0
      });
      return sendJson(response, 401, { error: "Email or password is incorrect." });
    }
    loginAttempts.delete(ip);
    createSession(user, response);
    return sendJson(response, 200, { user: publicUser(user) });
  }
  if (url.pathname === "/api/auth/logout" && request.method === "POST") {
    sessions.delete(getCookie(request, "alam_session"));
    clearSessionCookie(response);
    return sendJson(response, 200, { success: true });
  }
  if (url.pathname === "/api/auth/me" && request.method === "GET") {
    const user = getSessionUser(request, data);
    if (!user) return sendJson(response, 401, { error: "Sign in to continue." });
    return sendJson(response, 200, { user: publicUser(user) });
  }
  return sendJson(response, 404, { error: "Authentication route not found." });
}

function branchForUser(branch, user) {
  if (user.role === "superuser") return {
    ...branch,
    teamCount: Object.values(branch.teams).reduce((sum, team) => sum + team.workers.length + (team.manager ? 1 : 0), 0)
  };
  const team = branch.teams[user.departmentId] || { manager: "", workers: [] };
  return {
    ...branch,
    teams: { [user.departmentId]: team },
    teamCount: team.workers.length + (team.manager ? 1 : 0)
  };
}

async function handleUsersApi(request, response, url, data, user) {
  if (!["superuser", "department_admin"].includes(user.role)) {
    return sendJson(response, 403, { error: "Only Alam and department admins can manage team accounts." });
  }
  if (url.pathname === "/api/users" && request.method === "GET") {
    const users = user.role === "superuser"
      ? data.users
      : data.users.filter((item) => item.departmentId === user.departmentId);
    return sendJson(response, 200, users.map(publicUser));
  }
  if (url.pathname === "/api/users" && request.method === "POST") {
    const body = await readJson(request);
    const allowedRoles = user.role === "superuser" ? ["department_admin", "worker"] : ["worker"];
    const account = validateAccount(body, data, allowedRoles);
    if (account.error) return sendJson(response, 400, { error: account.error });
    if (user.role !== "superuser" && account.departmentId !== user.departmentId) {
      return sendJson(response, 403, { error: "Department administrators can only add workers to their department." });
    }
    const created = await createUser(data, account);
    return sendJson(response, 201, publicUser(created));
  }
  const match = url.pathname.match(/^\/api\/users\/([^/]+)$/);
  if (match && request.method === "PATCH") {
    const target = data.users.find((item) => item.id === decodeURIComponent(match[1]));
    if (!target) return sendJson(response, 404, { error: "Team account not found." });
    const body = await readJson(request);
    if (!body || typeof body.active !== "boolean") {
      return sendJson(response, 400, { error: "Set the account active status to true or false." });
    }
    if (target.id === user.id) return sendJson(response, 400, { error: "You cannot deactivate your own account." });
    if (user.role !== "superuser" &&
      (target.role !== "worker" || target.departmentId !== user.departmentId)) {
      return sendJson(response, 403, { error: "You can only manage worker accounts in your department." });
    }
    if (target.role === "superuser" && !body.active &&
      data.users.filter((item) => item.role === "superuser" && item.active).length <= 1) {
      return sendJson(response, 400, { error: "The last active superuser cannot be deactivated." });
    }
    target.active = body.active;
    await saveData(data);
    return sendJson(response, 200, publicUser(target));
  }
  return sendJson(response, 404, { error: "Team account route not found." });
}

async function handleSellerApi(request, response, url, data, user) {
  const seller = findSeller(data, user);
  if (!seller) return sendJson(response, 403, { error: "No local seller profile is linked to this account." });
  if (url.pathname === "/api/marketplace/seller/me" && request.method === "GET") {
    return sendJson(response, 200, seller);
  }
  if (url.pathname === "/api/marketplace/products/mine" && request.method === "GET") {
    return sendJson(response, 200, data.products.filter((product) => product.sellerId === seller.id));
  }
  if (url.pathname === "/api/marketplace/products" && request.method === "POST") {
    const body = await readJson(request);
    const productData = validateProduct(body);
    if (productData.error) return sendJson(response, 400, { error: productData.error });
    const product = {
      id: randomUUID(),
      sellerId: seller.id,
      departmentId: seller.departmentId,
      ...productData,
      createdAt: new Date().toISOString(),
      updatedAt: new Date().toISOString()
    };
    data.products.push(product);
    await saveData(data);
    return sendJson(response, 201, product);
  }
  const productMatch = url.pathname.match(/^\/api\/marketplace\/products\/([^/]+)$/);
  if (productMatch && request.method === "PUT") {
    const product = data.products.find((item) =>
      item.id === decodeURIComponent(productMatch[1]) && item.sellerId === seller.id
    );
    if (!product) return sendJson(response, 404, { error: "Your product was not found." });
    const body = await readJson(request);
    const productData = validateProduct(body);
    if (productData.error) return sendJson(response, 400, { error: productData.error });
    Object.assign(product, productData, { updatedAt: new Date().toISOString() });
    await saveData(data);
    return sendJson(response, 200, product);
  }
  return sendJson(response, 404, { error: "Seller route not found." });
}

async function handleApi(request, response, url, data) {
  if (!["GET", "HEAD", "OPTIONS"].includes(request.method) && !originMatchesHost(request)) {
    return sendJson(response, 403, { error: "Request origin is not allowed." });
  }
  if ((url.pathname === "/api/marketplace/options" && request.method === "GET") ||
    (url.pathname === "/api/marketplace/products" && request.method === "GET") ||
    (url.pathname === "/api/marketplace/sellers/register" && request.method === "POST") ||
    (url.pathname === "/api/marketplace/checkout" && request.method === "POST")) {
    return handlePublicMarketplace(request, response, url, data);
  }
  if (url.pathname.startsWith("/api/auth/")) {
    return handleAuthApi(request, response, url, data);
  }
  const user = getSessionUser(request, data);
  if (!user) return sendJson(response, 401, { error: "Sign in to continue." });
  if (url.pathname.startsWith("/api/marketplace/seller/") ||
    (url.pathname === "/api/marketplace/products/mine") ||
    (url.pathname === "/api/marketplace/products" && request.method === "POST") ||
    (/^\/api\/marketplace\/products\/[^/]+$/.test(url.pathname) && request.method === "PUT")) {
    if (user.role !== "seller") return sendJson(response, 403, { error: "This route is for local seller accounts." });
    return handleSellerApi(request, response, url, data, user);
  }
  if (url.pathname === "/api/marketplace/sellers" && request.method === "GET") {
    if (user.role !== "superuser") return sendJson(response, 403, { error: "Only Alam can review local seller applications." });
    return sendJson(response, 200, data.sellers.map((seller) => {
      const owner = data.users.find((item) => item.id === seller.userId);
      return {
        ...seller,
        ownerName: owner ? owner.name : "",
        ownerEmail: owner ? owner.email : "",
        productCount: data.products.filter((product) => product.sellerId === seller.id).length,
        active: Boolean(owner && owner.active)
      };
    }));
  }
  const sellerMatch = url.pathname.match(/^\/api\/marketplace\/sellers\/([^/]+)$/);
  if (sellerMatch && request.method === "PATCH") {
    if (user.role !== "superuser") return sendJson(response, 403, { error: "Only Alam can approve or pause local sellers." });
    const seller = data.sellers.find((item) => item.id === decodeURIComponent(sellerMatch[1]));
    if (!seller) return sendJson(response, 404, { error: "Seller application not found." });
    const body = await readJson(request);
    if (!body || typeof body.approved !== "boolean") {
      return sendJson(response, 400, { error: "Set seller approval to true or false." });
    }
    seller.approved = body.approved;
    seller.updatedAt = new Date().toISOString();
    await saveData(data);
    return sendJson(response, 200, seller);
  }
  if (user.role === "seller" && url.pathname === "/api/dashboard" && request.method === "GET") {
    return sendJson(response, 200, getSellerDashboard(data, user));
  }
  if (url.pathname.startsWith("/api/users")) {
    return handleUsersApi(request, response, url, data, user);
  }
  const departmentId = user.role === "superuser" ? null : user.departmentId;
  if (url.pathname === "/api/dashboard" && request.method === "GET") {
    return sendJson(response, 200, getDashboard(data, departmentId));
  }
  if (url.pathname === "/api/departments" && request.method === "GET") {
    return sendJson(response, 200, departmentId
      ? data.departments.filter((department) => department.id === departmentId)
      : data.departments);
  }
  if (url.pathname === "/api/branches" && request.method === "GET") {
    if (user.role === "seller") return sendJson(response, 403, { error: "Sellers manage their storefront, not branch teams." });
    const requestedDepartment = url.searchParams.get("department");
    if (requestedDepartment && departmentId && requestedDepartment !== departmentId) {
      return sendJson(response, 403, { error: "You can only access branches in your department." });
    }
    const selectedDepartment = requestedDepartment || departmentId;
    if (selectedDepartment && !data.departments.some((department) => department.id === selectedDepartment)) {
      return sendJson(response, 400, { error: "Choose a valid department." });
    }
    const branches = data.branches.map((branch) => branchForUser(branch, user));
    if (!requestedDepartment) return sendJson(response, 200, branches);
    return sendJson(response, 200, branches.filter((branch) => {
      const team = branch.teams[selectedDepartment];
      return branch.status === "active" && team && team.manager && team.workers.length > 0;
    }));
  }
  if (url.pathname === "/api/orders" && request.method === "GET") {
    if (user.role === "seller") {
      const orders = data.orders.filter((order) => order.sellerId === user.sellerId);
      return sendJson(response, 200, [...orders].sort((a, b) => b.createdAt.localeCompare(a.createdAt)));
    }
    const requestedDepartment = url.searchParams.get("department");
    if (requestedDepartment && departmentId && requestedDepartment !== departmentId) {
      return sendJson(response, 403, { error: "You can only access orders in your department." });
    }
    const selectedDepartment = requestedDepartment || departmentId;
    const orders = selectedDepartment
      ? data.orders.filter((order) => order.departmentId === selectedDepartment)
      : data.orders;
    const visibleOrders = user.role === "superuser"
      ? orders
      : orders.filter((order) => order.source !== "marketplace");
    return sendJson(response, 200, [...visibleOrders].sort((a, b) => b.createdAt.localeCompare(a.createdAt)));
  }
  if (url.pathname === "/api/orders" && request.method === "POST") {
    if (user.role === "seller") {
      return sendJson(response, 403, { error: "Seller orders are created by customer checkout." });
    }
    const body = await readJson(request);
    if (departmentId && body && body.departmentId !== departmentId) {
      return sendJson(response, 403, { error: "You can only create orders for your department." });
    }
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
    if (user.role === "seller" && order.sellerId !== user.sellerId) {
      return sendJson(response, 403, { error: "You can only update orders for your own store." });
    }
    if (order.source === "marketplace" && user.role !== "seller" && user.role !== "superuser") {
      return sendJson(response, 403, { error: "Only the seller or Alam can update marketplace fulfillment." });
    }
    if (departmentId && user.role !== "seller" && order.departmentId !== departmentId) {
      return sendJson(response, 403, { error: "You can only update orders in your department." });
    }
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
    if (!["superuser", "department_admin"].includes(user.role)) {
      return sendJson(response, 403, { error: "Only department admins can add branches." });
    }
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
    if (!["superuser", "department_admin"].includes(user.role)) {
      return sendJson(response, 403, { error: "Only department admins can manage branch teams." });
    }
    if (departmentId && body.departmentId !== departmentId) {
      return sendJson(response, 403, { error: "You can only manage teams in your department." });
    }
    if (departmentId &&
      ((typeof body.city === "string" && body.city.trim() !== branch.city) ||
        (typeof body.market === "string" && body.market.trim() !== branch.market))) {
      return sendJson(response, 403, { error: "Only the superuser can change shared branch location details." });
    }
    if (user.role !== "superuser" && body.status !== undefined && body.status !== branch.status) {
      return sendJson(response, 403, { error: "Only the superuser can activate or pause a branch." });
    }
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
    return sendJson(response, 200, branchForUser(branch, user));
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
  await initializeSuperuser(data);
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
