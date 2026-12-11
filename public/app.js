const state = {
  branches: [],
  departments: [],
  orders: [],
  dashboard: null,
  currentUser: null,
  users: [],
  seller: null,
  sellerProducts: [],
  sellers: [],
  cart: new Map(),
  marketplaceProducts: [],
  marketplaceStates: [],
  marketplaceFeeRate: 5,
  departmentFilter: "all",
  currentView: "overview",
  editingBranchId: null,
  editingProductId: null,
  toastTimer: null
};

const money = new Intl.NumberFormat("en-IN", {
  style: "currency",
  currency: "INR",
  maximumFractionDigits: 2
});
const shortMoney = new Intl.NumberFormat("en-IN", {
  style: "currency",
  currency: "INR",
  maximumFractionDigits: 0
});
const departmentNames = { medicine: "Medicine", clothing: "Clothing", food: "Food" };
const viewNames = {
  overview: "Overview", orders: "Orders & bills", branches: "Branch network",
  users: "Team accounts", sellers: "Seller applications", "my-store": "My store"
};

function escapeHtml(value) {
  return String(value ?? "").replace(/[&<>"']/g, (character) => ({
    "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;"
  })[character]);
}

function formatDate(value) {
  return new Date(value).toLocaleDateString("en-IN", { day: "numeric", month: "short", year: "numeric" });
}

async function api(url, options = {}) {
  const response = await fetch(url, {
    ...options,
    credentials: "same-origin",
    headers: { "Content-Type": "application/json", ...(options.headers || {}) }
  });
  const payload = await response.json();
  if (!response.ok) {
    const error = new Error(payload.error || "The request could not be completed.");
    error.status = response.status;
    throw error;
  }
  return payload;
}

async function loadData() {
  const isSeller = state.currentUser.role === "seller";
  const [dashboard, branches, orders, departments, seller, sellerProducts] = await Promise.all([
    api("/api/dashboard"),
    isSeller ? Promise.resolve([]) : api("/api/branches"),
    api("/api/orders"),
    api("/api/departments"),
    isSeller ? api("/api/marketplace/seller/me") : Promise.resolve(null),
    isSeller ? api("/api/marketplace/products/mine") : Promise.resolve([])
  ]);
  state.dashboard = dashboard;
  state.branches = branches;
  state.orders = orders;
  state.departments = departments;
  state.seller = seller;
  state.sellerProducts = sellerProducts;
  document.querySelector("#marketplace-screen").classList.add("hidden");
  document.querySelector("#app-shell").classList.remove("hidden");
  document.querySelector("#auth-screen").classList.add("hidden");
  applyRoleUi();
  renderAll();
}

function isSuperuser() {
  return state.currentUser && state.currentUser.role === "superuser";
}

function canManageTeams() {
  return state.currentUser && ["superuser", "department_admin"].includes(state.currentUser.role);
}

function roleName(user) {
  if (user.role === "superuser") return "Superuser";
  if (user.role === "seller") return "Local seller";
  const department = departmentNames[user.departmentId] || "Department";
  return user.role === "department_admin" ? `${department} admin` : `${department} worker`;
}

function applyRoleUi() {
  const user = state.currentUser;
  const isSeller = user.role === "seller";
  const departmentId = user.role === "superuser" ? "all" : user.departmentId;
  state.departmentFilter = departmentId;
  document.querySelector("#profile-name").textContent = user.name;
  document.querySelector("#profile-role").textContent = roleName(user);
  const initials = user.name.split(/\s+/).slice(0, 2).map((part) => part[0]).join("").toUpperCase();
  document.querySelector("#profile-avatar").textContent = initials;
  document.querySelector("#header-avatar").textContent = initials;
  document.querySelector("#metric-sales-note").textContent = isSeller
    ? "Your local store sales"
    : user.role === "superuser" ? "Across all departments" : `${departmentNames[user.departmentId]} department`;
  document.querySelector("#accounts-nav").classList.toggle("hidden", !["superuser", "department_admin"].includes(user.role));
  document.querySelector("#seller-applications-nav").classList.toggle("hidden", user.role !== "superuser");
  document.querySelector("#store-nav").classList.toggle("hidden", !isSeller);
  document.querySelector('[data-view="branches"]').classList.toggle("hidden", isSeller);
  document.querySelector("#add-branch-button").classList.toggle("hidden", !["superuser", "department_admin"].includes(user.role));
  document.querySelector("#new-order-button").classList.toggle("hidden", isSeller);
  document.querySelector("#recent-order-button").classList.toggle("hidden", isSeller);
  document.querySelector(".department-nav").classList.toggle("hidden", isSeller);
  document.querySelector(".sidebar-divider").classList.toggle("hidden", isSeller);
  document.querySelector(".sidebar-divider + .workspace-label").classList.toggle("hidden", isSeller);
  document.querySelector("#orders-nav").innerHTML = isSeller
    ? '<span class="nav-icon">▤</span> Store orders'
    : '<span class="nav-icon">▤</span> Orders & bills';
  document.querySelector("#workspace-eyebrow").textContent = user.role === "superuser"
    ? "HEAD OFFICE · SUPERUSER"
    : isSeller ? "LOCAL MARKETPLACE · SELLER"
      : `${departmentNames[user.departmentId].toUpperCase()} · ${user.role === "department_admin" ? "ADMIN" : "WORKER"}`;
  document.querySelectorAll(".department-link").forEach((button) => {
    const restricted = isSeller || (user.role !== "superuser" && button.dataset.department !== user.departmentId);
    button.classList.toggle("hidden", restricted);
    button.classList.toggle("selected", button.dataset.department === departmentId);
  });
  const departmentOptions = state.departments.map((department) =>
    `<option value="${escapeHtml(department.id)}">${escapeHtml(department.name)}</option>`
  ).join("");
  document.querySelector("#order-department").innerHTML = departmentOptions;
  document.querySelector("#team-department").innerHTML = departmentOptions;
  document.querySelector("#orders-filter").innerHTML = [
    ...(user.role === "superuser" ? ['<option value="all">All departments</option>'] : []),
    ...state.departments.map((department) => `<option value="${escapeHtml(department.id)}">${escapeHtml(department.name)}</option>`)
  ].join("");
  document.querySelector("#orders-filter").value = departmentId;
}

function renderAll() {
  renderDashboard();
  renderDepartmentCards();
  renderOrders();
  renderBranches();
  if (state.currentUser.role === "seller") renderSellerStore();
}

function renderSellerStore() {
  const seller = state.seller;
  const status = seller.approved
    ? '<span class="status-pill">Approved storefront</span><p>Your approved listings are visible to customers in the public marketplace.</p>'
    : '<span class="status-pill planned">Review in progress</span><p>Your store is private until Alam approves it. You can add and manage products while you wait.</p>';
  document.querySelector("#seller-status-card").innerHTML = `
    <div class="store-status-copy"><div class="eyebrow">${escapeHtml(departmentNames[seller.departmentId])} STORE</div><h2>${escapeHtml(seller.storeName)}</h2><p>${escapeHtml(seller.market)}, ${escapeHtml(seller.city)} · ${escapeHtml(seller.state)}</p>${status}</div>
    <div class="store-metrics"><div><span>Customer sales</span><strong>${money.format(state.dashboard.totals.revenue)}</strong></div><div><span>Orders</span><strong>${state.dashboard.totals.orderCount}</strong></div><div><span>Estimated seller earnings</span><strong>${money.format(state.dashboard.totals.profit)}</strong></div></div>`;
  document.querySelector("#seller-fee-note").innerHTML = `<span>i</span> Alam Traders records a ${escapeHtml(state.marketplaceFeeRate)}% marketplace fee on customer bills. Your product cost and seller earnings are private to your store and Alam.`;
  const host = document.querySelector("#seller-products-table");
  host.innerHTML = state.sellerProducts.map((product) => {
    const listing = product.stock < 1 ? "Out of stock" : product.active ? "Active" : "Paused";
    return `<tr>
      <td><span class="order-customer">${escapeHtml(product.name)}</span>${product.description ? `<span class="order-subtext">${escapeHtml(product.description)}</span>` : ""}</td>
      <td class="amount-cell">${money.format(product.price)}</td><td>${money.format(product.costPrice)}</td>
      <td>${Number(product.stock).toLocaleString("en-IN")}</td>
      <td><span class="account-status ${product.active && product.stock ? "" : "inactive"}">${listing}</span></td>
      <td><button class="account-action" data-edit-product="${escapeHtml(product.id)}">Edit</button></td>
    </tr>`;
  }).join("");
  document.querySelector("#seller-products-empty").classList.toggle("hidden", state.sellerProducts.length > 0);
}

async function loadSellerApplications() {
  state.sellers = await api("/api/marketplace/sellers");
  const host = document.querySelector("#seller-applications-table");
  host.innerHTML = state.sellers.map((seller) => `
    <tr>
      <td><span class="order-customer">${escapeHtml(seller.storeName)}</span><span class="order-subtext">${escapeHtml(seller.ownerEmail)}</span></td>
      <td>${escapeHtml(seller.ownerName)}<span class="order-subtext">${escapeHtml(seller.phone)}</span></td>
      <td>${escapeHtml(departmentNames[seller.departmentId])}</td>
      <td>${escapeHtml(seller.market)}, ${escapeHtml(seller.city)}<span class="order-subtext">${escapeHtml(seller.state)}</span></td>
      <td>${Number(seller.productCount).toLocaleString("en-IN")}</td>
      <td><span class="account-status ${seller.approved && seller.active ? "" : "inactive"}">${seller.active ? seller.approved ? "Approved" : "Pending" : "Suspended"}</span></td>
      <td><button class="account-action ${seller.approved ? "activate" : ""}" data-toggle-seller="${escapeHtml(seller.id)}" data-approved="${!seller.approved}" ${seller.active ? "" : "disabled"}>${seller.approved ? "Pause listing" : "Approve store"}</button></td>
    </tr>`).join("");
  document.querySelector("#seller-applications-empty").classList.toggle("hidden", state.sellers.length > 0);
}

function renderDashboard() {
  const { totals } = state.dashboard;
  document.querySelector("#metric-revenue").textContent = shortMoney.format(totals.revenue);
  document.querySelector("#metric-profit").textContent = shortMoney.format(totals.profit);
  document.querySelector("#metric-orders").textContent = totals.orderCount.toLocaleString("en-IN");
  document.querySelector("#metric-branches").textContent = totals.activeBranches.toLocaleString("en-IN");
  document.querySelector("#metric-planned").textContent = totals.plannedBranches.toLocaleString("en-IN");
  document.querySelector("#metric-total-branches").textContent = state.branches.length.toLocaleString("en-IN");
  document.querySelector("#branch-nav-count").textContent = state.branches.length.toLocaleString("en-IN");
}

function renderDepartmentCards() {
  const host = document.querySelector("#department-cards");
  host.innerHTML = state.dashboard.departments.map((department) => `
    <article class="department-card card-${escapeHtml(department.id)}" data-dept-card="${escapeHtml(department.id)}" tabindex="0" role="button" aria-label="View ${escapeHtml(department.name)} orders">
      <div class="dept-card-top">
        <div class="dept-card-name"><span class="dept-dot ${escapeHtml(department.id)}-dot"></span>${escapeHtml(department.name)}</div>
        <span class="dept-card-orders">${department.orderCount} ${department.orderCount === 1 ? "order" : "orders"}</span>
      </div>
      <div class="dept-card-revenue">${shortMoney.format(department.revenue)}</div>
      <div class="dept-card-foot"><span>Profit ${shortMoney.format(department.profit)}</span><strong>${shortMoney.format(department.commission)} commission</strong></div>
    </article>`).join("");
}

function orderRows(orders) {
  return orders.map((order) => {
    const department = escapeHtml(order.departmentName || departmentNames[order.departmentId] || "Department");
    const date = formatDate(order.createdAt);
    const status = order.status || "sourcing";
    const statusLabels = { sourcing: "Needs sourcing", purchased: "Purchased", delivered: "Delivered" };
    const nextAction = status === "sourcing"
      ? `<button class="fulfillment-button" data-fulfill-order="${escapeHtml(order.id)}" data-next-status="purchased">Mark bought</button>`
      : status === "purchased"
        ? `<button class="fulfillment-button" data-fulfill-order="${escapeHtml(order.id)}" data-next-status="delivered">Mark delivered</button>`
        : "";
    return `<tr>
      <td>#AT-${Number(order.number).toString().padStart(4, "0")}</td>
      <td><span class="order-customer">${escapeHtml(order.customer)}</span>${order.customerPhone ? `<span class="order-subtext">${escapeHtml(order.customerPhone)}</span>` : ""}</td>
      <td><span class="dept-pill ${escapeHtml(order.departmentId)}"><span class="dept-dot ${escapeHtml(order.departmentId)}-dot"></span>${department}</span></td>
      <td>${escapeHtml(order.branchName)}<span class="order-subtext">${escapeHtml(order.state)}</span></td>
      <td><span class="fulfillment-pill ${escapeHtml(status)}">${escapeHtml(statusLabels[status] || status)}</span></td>
      <td>${escapeHtml(date)}</td>
      <td class="amount-cell">${money.format(order.total)}</td>
      <td><div class="order-actions">${nextAction}<button class="view-bill" data-view-bill="${escapeHtml(order.id)}">Bill</button></div></td>
    </tr>`;
  }).join("");
}

function renderOrders() {
  const filtered = state.departmentFilter === "all"
    ? state.orders
    : state.orders.filter((order) => order.departmentId === state.departmentFilter);
  const recent = filtered.slice(0, 5);
  document.querySelector("#orders-table-body").innerHTML = orderRows(recent);
  document.querySelector("#all-orders-table-body").innerHTML = orderRows(filtered);
  document.querySelector("#orders-empty").classList.toggle("hidden", recent.length > 0);
  document.querySelector("#all-orders-empty").classList.toggle("hidden", filtered.length > 0);
  document.querySelector("#orders-count").textContent = `${filtered.length} ${filtered.length === 1 ? "order" : "orders"}`;
  document.querySelector("#orders-filter").value = state.departmentFilter;
}

function renderBranches() {
  const active = state.dashboard.totals.activeBranches;
  document.querySelector("#branch-live-summary").textContent = `${active} active`;
  document.querySelector("#branch-planned-summary").textContent = `${state.branches.length - active} planned`;
  document.querySelector("#branch-nav-count").textContent = state.branches.length.toLocaleString("en-IN");
  const sorted = [...state.branches].sort((a, b) => {
    if (a.status !== b.status) return a.status === "active" ? -1 : 1;
    return a.state.localeCompare(b.state) || a.market.localeCompare(b.market);
  });
  document.querySelector("#branch-grid").innerHTML = sorted.map((branch) => {
    const teamCount = Object.values(branch.teams).reduce((sum, team) => sum + team.workers.length + (team.manager ? 1 : 0), 0);
    const teams = state.departments.map((department) => {
      const team = branch.teams[department.id] || { manager: "", workers: [] };
      const manage = canManageTeams()
        ? `<button class="manage-team-button" data-manage-team="${escapeHtml(branch.id)}" data-team-department="${escapeHtml(department.id)}">Manage</button>`
        : "";
      return `<div class="branch-team-line"><span><strong>${escapeHtml(department.name)}</strong> · ${escapeHtml(team.manager || "Manager unassigned")} · ${team.workers.length} ${team.workers.length === 1 ? "worker" : "workers"}</span>${manage}</div>`;
    }).join("");
    return `<article class="branch-card">
      <div class="branch-card-top"><div><h3>${escapeHtml(branch.state)}</h3><p class="branch-market">${escapeHtml(branch.market)}, ${escapeHtml(branch.city)}</p></div><span class="status-pill ${branch.status === "active" ? "" : "planned"}">${escapeHtml(branch.status)}</span></div>
      <div class="branch-card-divider"></div>${teams}
      <div class="branch-card-foot"><span class="team-count">${teamCount} team members</span><span class="team-count">${escapeHtml(branch.id.startsWith("branch-") ? "State location" : "Local branch")}</span></div>
    </article>`;
  }).join("");
}

function showView(view) {
  if (!viewNames[view]) return;
  if (view === "users" && !["superuser", "department_admin"].includes(state.currentUser.role)) return;
  if (view === "sellers" && state.currentUser.role !== "superuser") return;
  if (view === "my-store" && state.currentUser.role !== "seller") return;
  if (view === "branches" && state.currentUser.role === "seller") return;
  state.currentView = view;
  for (const name of Object.keys(viewNames)) {
    document.querySelector(`#${name}-view`).classList.toggle("hidden", name !== view);
  }
  document.querySelectorAll(".nav-link").forEach((button) => {
    button.classList.toggle("active", button.dataset.view === view);
  });
  document.querySelector("#breadcrumb-current").textContent = viewNames[view];
  document.querySelector("#page-title").innerHTML = view === "overview"
    ? `Good morning, ${escapeHtml(state.currentUser.name)}<span class="heading-period">.</span>`
    : `${escapeHtml(viewNames[view])}<span class="heading-period">.</span>`;
  const subtitles = {
    overview: state.currentUser.role === "superuser"
      ? "A clear view of your orders, teams and business across India."
      : `Your ${departmentNames[state.currentUser.departmentId]} department orders and results.`,
    orders: "Every customer bill and department order, all in one place.",
    branches: "Set up local-market branches and manage department teams across India.",
    users: "Create department logins and manage access for your team.",
    sellers: "Approve local stores before their products become visible to shoppers.",
    "my-store": sellerSubtitle()
  };
  document.querySelector("#page-subtitle").textContent = subtitles[view];
  if (view === "users") {
    loadUsers().catch((error) => toast(error.message, true));
  }
  if (view === "sellers") loadSellerApplications().catch((error) => toast(error.message, true));
}

function sellerSubtitle() {
  return "Manage your products, stock and customer orders.";
}

function setDepartmentFilter(departmentId) {
  state.departmentFilter = departmentId;
  document.querySelectorAll(".department-link").forEach((button) => {
    button.classList.toggle("selected", button.dataset.department === departmentId);
  });
  renderOrders();
}

function showModal(id) {
  document.querySelector(`#${id}`).classList.remove("hidden");
  document.body.style.overflow = "hidden";
}

function closeModals() {
  document.querySelectorAll(".modal-backdrop").forEach((modal) => modal.classList.add("hidden"));
  document.body.style.overflow = "";
}

function toast(message, isError = false) {
  const element = document.querySelector("#toast");
  element.textContent = message;
  element.classList.toggle("error", isError);
  element.classList.remove("hidden");
  clearTimeout(state.toastTimer);
  state.toastTimer = setTimeout(() => element.classList.add("hidden"), 3400);
}

async function openOrderModal(departmentId = "medicine") {
  const form = document.querySelector("#order-form");
  form.reset();
  form.elements.departmentId.value = state.currentUser.role === "superuser"
    ? departmentId
    : state.currentUser.departmentId;
  document.querySelector("#order-error").classList.add("hidden");
  document.querySelector("#item-list").innerHTML = "";
  addItemRow();
  await updateOrderBranches();
  calculatePreview();
  showModal("order-modal");
}

async function updateOrderBranches() {
  const departmentId = document.querySelector("#order-department").value;
  const select = document.querySelector("#order-branch");
  const branches = await api(`/api/branches?department=${encodeURIComponent(departmentId)}`);
  select.innerHTML = branches.length
    ? branches.map((branch) => `<option value="${escapeHtml(branch.id)}">${escapeHtml(branch.market)}, ${escapeHtml(branch.city)} · ${escapeHtml(branch.state)}</option>`).join("")
    : `<option value="">No staffed active branches</option>`;
}

function addItemRow(item = {}) {
  const row = document.createElement("div");
  row.className = "item-row";
  row.innerHTML = `
    <label>Item name<input class="item-name" maxlength="100" placeholder="Product" value="${escapeHtml(item.name || "")}" required></label>
    <label>Qty<input class="item-quantity" type="number" min="1" step="1" value="${escapeHtml(item.quantity ?? 1)}" required></label>
    <label>Cost / unit<input class="item-cost" type="number" min="0" step="0.01" placeholder="0.00" value="${escapeHtml(item.unitCost ?? "")}" required></label>
    <label>Price / unit<input class="item-price" type="number" min="0" step="0.01" placeholder="0.00" value="${escapeHtml(item.unitPrice ?? "")}" required></label>
    <button type="button" class="remove-item" aria-label="Remove item">×</button>`;
  document.querySelector("#item-list").append(row);
  calculatePreview();
}

function readOrderItems() {
  return [...document.querySelectorAll(".item-row")].map((row) => ({
    name: row.querySelector(".item-name").value.trim(),
    quantity: Number(row.querySelector(".item-quantity").value),
    unitCost: Number(row.querySelector(".item-cost").value),
    unitPrice: Number(row.querySelector(".item-price").value)
  }));
}

function calculatePreview() {
  const items = readOrderItems();
  const total = items.reduce((sum, item) => sum + (item.quantity || 0) * (item.unitPrice || 0), 0);
  const cost = items.reduce((sum, item) => sum + (item.quantity || 0) * (item.unitCost || 0), 0);
  const rate = Number(document.querySelector("#order-form").elements.commissionRate.value) || 0;
  const commission = Math.max(0, total - cost) * rate / 100;
  document.querySelector("#preview-total").textContent = money.format(total);
  document.querySelector("#preview-commission").textContent = money.format(commission);
  document.querySelector("#preview-profit").textContent = money.format(total - cost - commission);
}

function renderBill(order) {
  const isMarketplaceOrder = order.source === "marketplace";
  const itemRows = order.items.map((item) => `<tr><td>${escapeHtml(item.name)}</td><td>${Number(item.quantity)}</td><td>${money.format(item.unitPrice)}</td><td>${money.format(item.lineTotal)}</td></tr>`).join("");
  const phone = order.customerPhone ? `<div><span>PHONE</span><strong>${escapeHtml(order.customerPhone)}</strong></div>` : "";
  const deliveryAddress = isMarketplaceOrder && order.shippingAddress
    ? `<div><span>DELIVERY ADDRESS</span><strong>${escapeHtml(order.shippingAddress.addressLine)}, ${escapeHtml(order.shippingAddress.city)}, ${escapeHtml(order.shippingAddress.state)} ${escapeHtml(order.shippingAddress.pincode)}</strong></div>`
    : "";
  const sellerName = isMarketplaceOrder ? order.sellerName : "Alam Traders";
  const sellerSubtitle = `${escapeHtml(order.departmentName)} · ${escapeHtml(order.branchName)}, ${escapeHtml(order.state)}`;
  const invoiceFoot = isMarketplaceOrder
    ? "Cash on delivery. This bill is for products sold by the local store shown above."
    : "Thank you for shopping with Alam Traders. Team commissions are an internal business expense and are not charged to customers.";
  document.querySelector("#bill-content").innerHTML = `
    <article class="invoice">
      <div class="invoice-brand"><div><h2 id="bill-title">${escapeHtml(sellerName)}</h2><p>${sellerSubtitle}</p></div><div class="invoice-number"><strong>INVOICE #AT-${Number(order.number).toString().padStart(4, "0")}</strong><span>${escapeHtml(formatDate(order.createdAt))}</span></div></div>
      <div class="invoice-customer"><div><span>BILLED TO</span><strong>${escapeHtml(order.customer)}</strong></div>${phone}<div><span>DEPARTMENT</span><strong>${escapeHtml(order.departmentName)}</strong></div>${deliveryAddress}</div>
      <table><thead><tr><th>ITEM</th><th>QTY</th><th>UNIT PRICE</th><th>AMOUNT</th></tr></thead><tbody>${itemRows}</tbody></table>
      <div class="invoice-total"><div><span>Items subtotal</span><strong>${money.format(order.total)}</strong></div><div class="grand-total"><span>Amount due</span><strong>${money.format(order.total)}</strong></div></div>
      <p class="invoice-foot">${invoiceFoot}</p>
    </article>`;
  showModal("bill-modal");
}

async function loadMarketplaceProducts() {
  const params = new URLSearchParams();
  const search = document.querySelector("#market-search").value.trim();
  const department = document.querySelector("#market-department-filter").value;
  const selectedState = document.querySelector("#market-state-filter").value;
  if (search) params.set("search", search);
  if (department) params.set("department", department);
  if (selectedState) params.set("state", selectedState);
  const query = params.toString();
  state.marketplaceProducts = await api(`/api/marketplace/products${query ? `?${query}` : ""}`);
  const host = document.querySelector("#market-product-grid");
  host.innerHTML = state.marketplaceProducts.map((product) => `
    <article class="market-product-card">
      <div class="product-art ${escapeHtml(product.departmentId)}"><span>${escapeHtml(departmentNames[product.departmentId].slice(0, 1))}</span><small>${escapeHtml(product.departmentName)}</small></div>
      <div class="product-card-copy"><div class="product-location">${escapeHtml(product.market)}, ${escapeHtml(product.city)}</div>
        <h3>${escapeHtml(product.name)}</h3><p>${escapeHtml(product.description || "Available from your local neighbourhood store.")}</p>
        <div class="product-store">Sold by <strong>${escapeHtml(product.storeName)}</strong></div>
        <div class="product-buy-row"><strong>${money.format(product.price)}</strong><button class="button button-primary" data-add-cart="${escapeHtml(product.id)}">Add to cart</button></div>
      </div>
    </article>`).join("");
  const empty = state.marketplaceProducts.length === 0;
  document.querySelector("#market-empty").classList.toggle("hidden", !empty);
  document.querySelector("#market-result-count").textContent = `${state.marketplaceProducts.length} ${state.marketplaceProducts.length === 1 ? "product" : "products"} from local stores`;
  document.querySelector("#market-empty-title").textContent = search || department || selectedState
    ? "No matching products"
    : "No products listed yet";
  document.querySelector("#market-empty-copy").textContent = search || department || selectedState
    ? "Try another search or clear a filter to explore more local products."
    : "Local stores will appear here as soon as Alam approves their storefronts.";
}

function renderCart() {
  const host = document.querySelector("#cart-lines");
  const items = [...state.cart.values()];
  const total = items.reduce((sum, item) => sum + item.product.price * item.quantity, 0);
  document.querySelector("#cart-count").textContent = items.reduce((sum, item) => sum + item.quantity, 0).toLocaleString("en-IN");
  document.querySelector("#cart-total").textContent = money.format(total);
  document.querySelector("#checkout-content").classList.toggle("hidden", items.length === 0);
  if (items.length === 0) {
    host.innerHTML = '<div class="cart-empty"><div class="empty-icon">⌑</div><strong>Your cart is waiting for something local</strong><span>Browse products and add an item to get started.</span></div>';
    return;
  }
  host.innerHTML = items.map(({ product, quantity }) => `
    <div class="cart-line">
      <div class="cart-line-copy"><strong>${escapeHtml(product.name)}</strong><span>${escapeHtml(product.storeName)} · ${money.format(product.price)} each</span></div>
      <div class="quantity-control"><button type="button" aria-label="Remove one" data-cart-delta="${escapeHtml(product.id)}" data-delta="-1">−</button><span>${quantity}</span><button type="button" aria-label="Add one" data-cart-delta="${escapeHtml(product.id)}" data-delta="1">+</button></div>
      <strong class="cart-line-total">${money.format(product.price * quantity)}</strong>
      <button type="button" class="cart-remove" aria-label="Remove ${escapeHtml(product.name)}" data-remove-cart="${escapeHtml(product.id)}">×</button>
    </div>`).join("");
}

function changeCart(productId, delta) {
  const item = state.cart.get(productId);
  if (!item) return;
  item.quantity += delta;
  if (item.quantity < 1) state.cart.delete(productId);
  renderCart();
}

function openProductModal(product = null) {
  state.editingProductId = product ? product.id : null;
  const form = document.querySelector("#product-form");
  form.reset();
  document.querySelector("#product-error").classList.add("hidden");
  document.querySelector("#product-modal-title").textContent = product ? "Edit product" : "Add a product";
  document.querySelector("#save-product-button").textContent = product ? "Save changes" : "Save product";
  if (product) {
    form.elements.name.value = product.name;
    form.elements.price.value = product.price;
    form.elements.costPrice.value = product.costPrice;
    form.elements.stock.value = product.stock;
    form.elements.description.value = product.description;
    form.elements.active.checked = product.active;
  }
  showModal("product-modal");
}

async function submitProduct(event) {
  event.preventDefault();
  const form = event.currentTarget;
  const button = document.querySelector("#save-product-button");
  const error = document.querySelector("#product-error");
  const product = {
    name: form.elements.name.value.trim(),
    price: Number(form.elements.price.value),
    costPrice: Number(form.elements.costPrice.value),
    stock: Number(form.elements.stock.value),
    description: form.elements.description.value.trim(),
    active: form.elements.active.checked
  };
  error.classList.add("hidden");
  button.disabled = true;
  button.textContent = "Saving…";
  try {
    const url = state.editingProductId
      ? `/api/marketplace/products/${encodeURIComponent(state.editingProductId)}`
      : "/api/marketplace/products";
    await api(url, { method: state.editingProductId ? "PUT" : "POST", body: JSON.stringify(product) });
    closeModals();
    await loadData();
    toast(state.editingProductId ? "Product updated." : "Product added to your store.");
  } catch (requestError) {
    error.textContent = requestError.message;
    error.classList.remove("hidden");
  } finally {
    button.disabled = false;
    button.textContent = state.editingProductId ? "Save changes" : "Save product";
  }
}

async function submitCheckout(event) {
  event.preventDefault();
  const form = event.currentTarget;
  const button = document.querySelector("#checkout-submit");
  const error = document.querySelector("#checkout-error");
  const payload = {
    customer: form.elements.customer.value.trim(),
    phone: form.elements.phone.value.trim(),
    addressLine: form.elements.addressLine.value.trim(),
    city: form.elements.city.value.trim(),
    state: form.elements.state.value,
    pincode: form.elements.pincode.value.trim(),
    items: [...state.cart.values()].map(({ product, quantity }) => ({ productId: product.id, quantity }))
  };
  error.classList.add("hidden");
  button.disabled = true;
  button.textContent = "Placing order…";
  try {
    const result = await api("/api/marketplace/checkout", { method: "POST", body: JSON.stringify(payload) });
    state.cart.clear();
    renderCart();
    document.querySelector("#checkout-content").classList.add("hidden");
    document.querySelector("#checkout-success").innerHTML = `
      <div class="success-mark">✓</div><h3>Order placed</h3>
      <p>Your cash-on-delivery order${result.orders.length === 1 ? " is" : "s are"} with local stores.</p>
      <div class="success-orders">${result.orders.map((order) => `<div><span>AT-${Number(order.number).toString().padStart(4, "0")} · ${escapeHtml(order.sellerName)}<small>${order.items.map((item) => `${escapeHtml(item.name)} × ${Number(item.quantity)}`).join(", ")}</small></span><strong>${money.format(order.total)}</strong></div>`).join("")}</div>
      <button class="button button-primary" id="continue-shopping-button">Continue shopping</button>`;
    document.querySelector("#checkout-success").classList.remove("hidden");
    await loadMarketplaceProducts();
  } catch (requestError) {
    error.textContent = requestError.message;
    error.classList.remove("hidden");
  } finally {
    button.disabled = false;
    button.textContent = "Place order";
  }
}

function openTeamModal(branchId, departmentId) {
  const branch = state.branches.find((item) => item.id === branchId);
  if (!branch) return;
  state.editingBranchId = branch.id;
  document.querySelector("#team-error").classList.add("hidden");
  document.querySelector("#team-form").reset();
  document.querySelector("#team-state-field").classList.add("hidden");
  document.querySelector("#team-status-field").classList.toggle("hidden", !isSuperuser());
  document.querySelector("#team-modal-title").textContent = "Manage branch team";
  document.querySelector("#team-modal-subtitle").textContent = `${branch.market}, ${branch.city} · ${branch.state}`;
  document.querySelector("#team-department").value = departmentId;
  document.querySelector("#team-status").value = branch.status;
  document.querySelector("#team-city").value = branch.city;
  document.querySelector("#team-market").value = branch.market;
  document.querySelector("#team-city").readOnly = !isSuperuser();
  document.querySelector("#team-market").readOnly = !isSuperuser();
  const team = branch.teams[departmentId] || { manager: "", workers: [] };
  document.querySelector("#team-manager").value = team.manager;
  document.querySelector("#team-workers").value = team.workers.join("\n");
  showModal("team-modal");
}

async function openAddBranchModal() {
  const form = document.querySelector("#team-form");
  form.reset();
  state.editingBranchId = null;
  document.querySelector("#team-error").classList.add("hidden");
  document.querySelector("#team-modal-title").textContent = "Add a local branch";
  document.querySelector("#team-modal-subtitle").textContent = "Create an outlet in any Indian state or union territory.";
  document.querySelector("#team-state-field").classList.remove("hidden");
  document.querySelector("#team-status-field").classList.toggle("hidden", !isSuperuser());
  const states = [...new Set(state.branches.map((branch) => branch.state))].sort((a, b) => a.localeCompare(b));
  document.querySelector("#team-state").innerHTML = states.map((name) => `<option value="${escapeHtml(name)}">${escapeHtml(name)}</option>`).join("");
  document.querySelector("#team-status").value = "planned";
  document.querySelector("#team-department").value = "medicine";
  document.querySelector("#team-city").value = "";
  document.querySelector("#team-market").value = "";
  document.querySelector("#team-city").readOnly = false;
  document.querySelector("#team-market").readOnly = false;
  document.querySelector("#team-manager").value = "";
  document.querySelector("#team-workers").value = "";
  showModal("team-modal");
}

async function submitOrder(event) {
  event.preventDefault();
  const form = event.currentTarget;
  const errorElement = document.querySelector("#order-error");
  const saveButton = document.querySelector("#save-order-button");
  const payload = {
    departmentId: form.elements.departmentId.value,
    branchId: form.elements.branchId.value,
    customer: form.elements.customer.value.trim(),
    customerPhone: form.elements.customerPhone.value.trim(),
    commissionRate: Number(form.elements.commissionRate.value),
    items: readOrderItems()
  };
  errorElement.classList.add("hidden");
  saveButton.disabled = true;
  saveButton.textContent = "Saving order…";
  try {
    const order = await api("/api/orders", { method: "POST", body: JSON.stringify(payload) });
    closeModals();
    await loadData();
    renderBill(order);
    toast(`Order #AT-${String(order.number).padStart(4, "0")} saved.`);
  } catch (error) {
    errorElement.textContent = error.message;
    errorElement.classList.remove("hidden");
  } finally {
    saveButton.disabled = false;
    saveButton.textContent = "Save order & create bill";
  }
}

async function submitTeam(event) {
  event.preventDefault();
  const form = event.currentTarget;
  const errorElement = document.querySelector("#team-error");
  const saveButton = document.querySelector("#save-team-button");
  const payload = {
    state: form.elements.state.value,
    departmentId: form.elements.departmentId.value,
    city: form.elements.city.value.trim(),
    market: form.elements.market.value.trim(),
    manager: form.elements.manager.value.trim(),
    workers: form.elements.workers.value.split(/\r?\n/).map((name) => name.trim()).filter(Boolean)
  };
  if (isSuperuser()) payload.status = form.elements.status.value;
  errorElement.classList.add("hidden");
  saveButton.disabled = true;
  saveButton.textContent = "Saving…";
  try {
    const url = state.editingBranchId
      ? `/api/branches/${encodeURIComponent(state.editingBranchId)}`
      : "/api/branches";
    const method = state.editingBranchId ? "PUT" : "POST";
    await api(url, { method, body: JSON.stringify(payload) });
    closeModals();
    await loadData();
    toast(state.editingBranchId ? "Branch team updated." : "Local branch added. Assign a team to activate it.");
  } catch (error) {
    errorElement.textContent = error.message;
    errorElement.classList.remove("hidden");
  } finally {
    saveButton.disabled = false;
    saveButton.textContent = "Save team & branch";
  }
}

function showAuth(mode, message = "") {
  document.querySelector("#marketplace-screen").classList.add("hidden");
  document.querySelector("#app-shell").classList.add("hidden");
  document.querySelector("#auth-screen").classList.remove("hidden");
  document.querySelector(".auth-card").classList.toggle("seller-auth", mode === "seller-signup");
  document.querySelector("#setup-panel").classList.toggle("hidden", mode !== "setup");
  document.querySelector("#setup-blocked-panel").classList.toggle("hidden", mode !== "blocked");
  document.querySelector("#login-panel").classList.toggle("hidden", mode !== "login");
  document.querySelector("#seller-signup-panel").classList.toggle("hidden", mode !== "seller-signup");
  document.querySelector("#back-to-market-button").classList.toggle("hidden", mode === "seller-signup");
  document.querySelector("#signup-in-login-button").classList.toggle("hidden", mode !== "login");
  for (const id of ["setup-error", "login-error", "seller-signup-error"]) {
    const element = document.querySelector(`#${id}`);
    const visibleMessage = (mode === "setup" && id === "setup-error") ||
      (mode === "login" && id === "login-error") ||
      (mode === "seller-signup" && id === "seller-signup-error");
    element.textContent = visibleMessage ? message : "";
    element.classList.toggle("hidden", !visibleMessage || !message);
  }
  if (mode === "login") document.querySelector("#login-form").elements.email.focus();
  if (mode === "setup") document.querySelector("#setup-form").elements.name.focus();
  if (mode === "seller-signup") document.querySelector("#seller-signup-form").elements.name.focus();
}

function showMarketplace() {
  document.querySelector("#app-shell").classList.add("hidden");
  document.querySelector("#auth-screen").classList.add("hidden");
  document.querySelector("#marketplace-screen").classList.remove("hidden");
  loadMarketplaceProducts().catch((error) => toast(error.message, true));
}

async function openStaffLogin() {
  try {
    const status = await api("/api/auth/status");
    if (status.setupRequired) showAuth(status.setupAllowed ? "setup" : "blocked");
    else showAuth("login");
  } catch (error) {
    showAuth("login", error.message);
  }
}

async function enterApp(user) {
  state.currentUser = user;
  await loadData();
  showView(user.role === "seller" ? "my-store" : "overview");
}

async function initializeAuth() {
  const options = await api("/api/marketplace/options");
  state.marketplaceStates = options.states;
  state.marketplaceFeeRate = options.marketplaceFeeRate;
  const stateOptions = options.states.map((name) => `<option value="${escapeHtml(name)}">${escapeHtml(name)}</option>`).join("");
  document.querySelector("#market-state-filter").insertAdjacentHTML("beforeend", stateOptions);
  document.querySelector("#seller-state-select").innerHTML = `<option value="">Choose a state</option>${stateOptions}`;
  document.querySelector("#checkout-state").innerHTML = `<option value="">Choose a state</option>${stateOptions}`;
  const status = await api("/api/auth/status");
  if (status.setupRequired) {
    showMarketplace();
    return;
  }
  try {
    const session = await api("/api/auth/me");
    await enterApp(session.user);
  } catch (error) {
    if (error.status !== 401) throw error;
    showMarketplace();
  }
}

async function submitLogin(event) {
  event.preventDefault();
  const form = event.currentTarget;
  const button = document.querySelector("#login-submit");
  button.disabled = true;
  button.textContent = "Signing in…";
  try {
    const result = await api("/api/auth/login", {
      method: "POST",
      body: JSON.stringify({ email: form.elements.email.value, password: form.elements.password.value })
    });
    form.reset();
    await enterApp(result.user);
  } catch (error) {
    showAuth("login", error.message);
  } finally {
    button.disabled = false;
    button.textContent = "Sign in";
  }
}

async function submitSetup(event) {
  event.preventDefault();
  const form = event.currentTarget;
  const button = document.querySelector("#setup-submit");
  button.disabled = true;
  button.textContent = "Creating account…";
  try {
    const result = await api("/api/auth/setup", {
      method: "POST",
      body: JSON.stringify({
        name: form.elements.name.value,
        email: form.elements.email.value,
        password: form.elements.password.value
      })
    });
    form.reset();
    await enterApp(result.user);
  } catch (error) {
    showAuth("setup", error.message);
  } finally {
    button.disabled = false;
    button.textContent = "Create superuser account";
  }
}

async function logout() {
  try {
    await api("/api/auth/logout", { method: "POST", body: "{}" });
    state.currentUser = null;
    state.users = [];
    state.seller = null;
    state.sellerProducts = [];
    showMarketplace();
  } catch (error) {
    toast(error.message, true);
  }
}

async function submitSellerSignup(event) {
  event.preventDefault();
  const form = event.currentTarget;
  const button = document.querySelector("#seller-signup-submit");
  const error = document.querySelector("#seller-signup-error");
  const body = Object.fromEntries(new FormData(form).entries());
  error.classList.add("hidden");
  button.disabled = true;
  button.textContent = "Creating store…";
  try {
    const result = await api("/api/marketplace/sellers/register", { method: "POST", body: JSON.stringify(body) });
    form.reset();
    await enterApp(result.user);
    toast("Seller account created. Add your products while Alam reviews your store.");
  } catch (requestError) {
    error.textContent = requestError.message;
    error.classList.remove("hidden");
  } finally {
    button.disabled = false;
    button.textContent = "Create seller account";
  }
}

async function loadUsers() {
  state.users = await api("/api/users");
  document.querySelector("#accounts-description").textContent = isSuperuser()
    ? "Create department admins and worker accounts across the business."
    : `Create and manage worker logins for ${departmentNames[state.currentUser.departmentId]}.`;
  renderUsers();
}

function renderUsers() {
  const host = document.querySelector("#users-table-body");
  document.querySelector("#users-empty").classList.toggle("hidden", state.users.length > 0);
  host.innerHTML = state.users.map((user) => {
    const isSelf = user.id === state.currentUser.id;
    const canChange = !isSelf && (isSuperuser() || user.role === "worker");
    const action = canChange
      ? `<button class="account-action ${user.active ? "" : "activate"}" data-toggle-user="${escapeHtml(user.id)}" data-active="${!user.active}">${user.active ? "Suspend" : "Reactivate"}</button>`
      : `<span class="team-count">${isSelf ? "You" : "Managed by Alam"}</span>`;
    const roleClass = user.role === "worker" ? "worker" : "";
    return `<tr>
      <td class="order-customer">${escapeHtml(user.name)}</td>
      <td>${escapeHtml(user.email)}</td>
      <td><span class="role-pill ${roleClass}">${escapeHtml(roleName(user))}</span></td>
      <td>${escapeHtml(user.departmentId ? departmentNames[user.departmentId] : "All departments")}</td>
      <td><span class="account-status ${user.active ? "" : "inactive"}">${user.active ? "Active" : "Suspended"}</span></td>
      <td>${action}</td>
    </tr>`;
  }).join("");
}

function openUserModal() {
  const form = document.querySelector("#user-form");
  form.reset();
  document.querySelector("#user-error").classList.add("hidden");
  const roleSelect = document.querySelector("#user-role");
  roleSelect.innerHTML = isSuperuser()
    ? '<option value="department_admin">Department admin</option><option value="worker">Worker</option>'
    : '<option value="worker">Worker</option>';
  const departmentSelect = document.querySelector("#user-department");
  departmentSelect.innerHTML = state.departments.map((department) =>
    `<option value="${escapeHtml(department.id)}">${escapeHtml(department.name)}</option>`
  ).join("");
  document.querySelector("#user-department-field").classList.toggle("hidden", !isSuperuser());
  document.querySelector("#user-modal-subtitle").textContent = isSuperuser()
    ? "Create a department admin or a worker login."
    : `Create a worker login for ${departmentNames[state.currentUser.departmentId]}.`;
  showModal("user-modal");
}

async function submitUser(event) {
  event.preventDefault();
  const form = event.currentTarget;
  const errorElement = document.querySelector("#user-error");
  const button = document.querySelector("#save-user-button");
  const payload = {
    name: form.elements.name.value.trim(),
    email: form.elements.email.value.trim(),
    role: form.elements.role.value,
    departmentId: isSuperuser() ? form.elements.departmentId.value : state.currentUser.departmentId,
    password: form.elements.password.value
  };
  errorElement.classList.add("hidden");
  button.disabled = true;
  button.textContent = "Creating…";
  try {
    await api("/api/users", { method: "POST", body: JSON.stringify(payload) });
    closeModals();
    await loadUsers();
    toast("Team account created.");
  } catch (error) {
    errorElement.textContent = error.message;
    errorElement.classList.remove("hidden");
  } finally {
    button.disabled = false;
    button.textContent = "Create account";
  }
}

function setupEvents() {
  document.addEventListener("click", async (event) => {
    const target = event.target.closest("button, [data-dept-card]");
    if (!target) {
      if (event.target.classList.contains("modal-backdrop")) closeModals();
      return;
    }
    if (target.id === "staff-login-button" || target.id === "footer-staff-login") return openStaffLogin();
    if (target.id === "list-store-button" || target.id === "empty-list-store-button" || target.id === "signup-in-login-button") {
      return showAuth("seller-signup");
    }
    if (target.id === "back-to-market-button") return showMarketplace();
    if (target.id === "open-cart-button") {
      renderCart();
      document.querySelector("#cart-lines").classList.remove("hidden");
      document.querySelector("#checkout-success").classList.add("hidden");
      document.querySelector("#checkout-content").classList.toggle("hidden", state.cart.size === 0);
      return showModal("cart-modal");
    }
    if (target.id === "continue-shopping-button") {
      closeModals();
      return;
    }
    if (target.dataset.addCart) {
      const product = state.marketplaceProducts.find((item) => item.id === target.dataset.addCart);
      if (product) {
        const existing = state.cart.get(product.id);
        state.cart.set(product.id, { product, quantity: (existing ? existing.quantity : 0) + 1 });
        renderCart();
        document.querySelector("#cart-lines").classList.add("hidden");
        toast(`${product.name} added to your cart.`);
      }
      return;
    }
    if (target.dataset.cartDelta) return changeCart(target.dataset.cartDelta, Number(target.dataset.delta));
    if (target.dataset.removeCart) {
      state.cart.delete(target.dataset.removeCart);
      renderCart();
      return;
    }
    if (target.dataset.toggleSeller) {
      try {
        await api(`/api/marketplace/sellers/${encodeURIComponent(target.dataset.toggleSeller)}`, {
          method: "PATCH",
          body: JSON.stringify({ approved: target.dataset.approved === "true" })
        });
        await loadSellerApplications();
        await loadMarketplaceProducts();
        toast(target.dataset.approved === "true" ? "Store approved and listings are now visible." : "Store listings paused.");
      } catch (error) { toast(error.message, true); }
      return;
    }
    if (target.dataset.editProduct) {
      const product = state.sellerProducts.find((item) => item.id === target.dataset.editProduct);
      if (product) openProductModal(product);
      return;
    }
    if (target.id === "add-product-button") return openProductModal();
    if (target.dataset.view) return showView(target.dataset.view);
    if (target.dataset.openView) return showView(target.dataset.openView);
    if (target.dataset.department) {
      setDepartmentFilter(target.dataset.department);
      return;
    }
    if (target.id === "new-order-button" || target.id === "recent-order-button" || target.hasAttribute("data-create-order")) {
      try {
        await openOrderModal(state.departmentFilter === "all" ? "medicine" : state.departmentFilter);
      } catch (error) { toast(error.message, true); }
      return;
    }
    if (target.id === "add-item-button") return addItemRow();
    if (target.classList.contains("remove-item")) {
      if (document.querySelectorAll(".item-row").length > 1) target.closest(".item-row").remove();
      calculatePreview();
      return;
    }
    if (target.hasAttribute("data-close-modal")) return closeModals();
    if (target.dataset.viewBill) {
      const order = state.orders.find((item) => item.id === target.dataset.viewBill);
      if (order) renderBill(order);
      return;
    }
    if (target.dataset.fulfillOrder) {
      try {
        await api(`/api/orders/${encodeURIComponent(target.dataset.fulfillOrder)}`, {
          method: "PATCH",
          body: JSON.stringify({ status: target.dataset.nextStatus })
        });
        await loadData();
        toast(target.dataset.nextStatus === "purchased" ? "Order marked as purchased." : "Order marked as delivered.");
      } catch (error) { toast(error.message, true); }
      return;
    }
    if (target.dataset.toggleUser) {
      try {
        await api(`/api/users/${encodeURIComponent(target.dataset.toggleUser)}`, {
          method: "PATCH",
          body: JSON.stringify({ active: target.dataset.active === "true" })
        });
        await loadUsers();
        toast(target.dataset.active === "true" ? "Account reactivated." : "Account suspended.");
      } catch (error) { toast(error.message, true); }
      return;
    }
    if (target.dataset.manageTeam) return openTeamModal(target.dataset.manageTeam, target.dataset.teamDepartment);
    if (target.id === "add-branch-button") return openAddBranchModal();
    if (target.id === "add-account-button") return openUserModal();
    if (target.id === "logout-button") return logout();
    if (target.id === "print-bill-button") return window.print();
    if (target.dataset.deptCard) {
      setDepartmentFilter(target.dataset.deptCard);
      document.querySelector("#orders-filter").value = target.dataset.deptCard;
      return showView("orders");
    }
  });

  document.querySelector("#order-form").addEventListener("submit", submitOrder);
  document.querySelector("#team-form").addEventListener("submit", submitTeam);
  document.querySelector("#user-form").addEventListener("submit", submitUser);
  document.querySelector("#product-form").addEventListener("submit", submitProduct);
  document.querySelector("#checkout-form").addEventListener("submit", submitCheckout);
  document.querySelector("#seller-signup-form").addEventListener("submit", submitSellerSignup);
  document.querySelector("#login-form").addEventListener("submit", submitLogin);
  document.querySelector("#setup-form").addEventListener("submit", submitSetup);
  let marketplaceSearchTimer = null;
  document.querySelector("#market-search").addEventListener("input", () => {
    clearTimeout(marketplaceSearchTimer);
    marketplaceSearchTimer = setTimeout(() => loadMarketplaceProducts().catch((error) => toast(error.message, true)), 250);
  });
  document.querySelector("#market-department-filter").addEventListener("change", () => {
    loadMarketplaceProducts().catch((error) => toast(error.message, true));
  });
  document.querySelector("#market-state-filter").addEventListener("change", () => {
    loadMarketplaceProducts().catch((error) => toast(error.message, true));
  });
  document.querySelector("#order-department").addEventListener("change", async () => {
    try { await updateOrderBranches(); } catch (error) { toast(error.message, true); }
  });
  document.querySelector("#item-list").addEventListener("input", calculatePreview);
  document.querySelector("#order-form").elements.commissionRate.addEventListener("input", calculatePreview);
  document.querySelector("#orders-filter").addEventListener("change", (event) => {
    setDepartmentFilter(event.target.value);
    document.querySelectorAll(".department-link").forEach((button) => {
      button.classList.toggle("selected", button.dataset.department === state.departmentFilter);
    });
  });
  document.querySelector("#team-department").addEventListener("change", (event) => {
    if (!state.editingBranchId) return;
    const branch = state.branches.find((item) => item.id === state.editingBranchId);
    if (!branch) return;
    const team = branch.teams[event.target.value] || { manager: "", workers: [] };
    document.querySelector("#team-manager").value = team.manager;
    document.querySelector("#team-workers").value = team.workers.join("\n");
  });
  document.addEventListener("keydown", (event) => {
    if (event.key === "Escape") closeModals();
  });
}

function start() {
  document.querySelector("#today-label").textContent = new Date().toLocaleDateString("en-IN", {
    weekday: "short", day: "numeric", month: "short", year: "numeric"
  });
  setupEvents();
  initializeAuth().catch((error) => {
    showAuth("login", `Could not connect to the app: ${error.message}`);
  });
}

start();
