const state = {
  branches: [],
  departments: [],
  orders: [],
  dashboard: null,
  departmentFilter: "all",
  currentView: "overview",
  editingBranchId: null,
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
const viewNames = { overview: "Overview", orders: "Orders & bills", branches: "Branch network" };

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
    headers: { "Content-Type": "application/json", ...(options.headers || {}) }
  });
  const payload = await response.json();
  if (!response.ok) throw new Error(payload.error || "The request could not be completed.");
  return payload;
}

async function loadData() {
  const [dashboard, branches, orders, departments] = await Promise.all([
    api("/api/dashboard"),
    api("/api/branches"),
    api("/api/orders"),
    api("/api/departments")
  ]);
  state.dashboard = dashboard;
  state.branches = branches;
  state.orders = orders;
  state.departments = departments;
  renderAll();
}

function renderAll() {
  renderDashboard();
  renderDepartmentCards();
  renderOrders();
  renderBranches();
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
  const active = state.branches.filter((branch) => branch.status === "active").length;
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
      return `<div class="branch-team-line"><span><strong>${escapeHtml(department.name)}</strong> · ${escapeHtml(team.manager || "Manager unassigned")} · ${team.workers.length} ${team.workers.length === 1 ? "worker" : "workers"}</span><button class="manage-team-button" data-manage-team="${escapeHtml(branch.id)}" data-team-department="${escapeHtml(department.id)}">Manage</button></div>`;
    }).join("");
    return `<article class="branch-card">
      <div class="branch-card-top"><div><h3>${escapeHtml(branch.state)}</h3><p class="branch-market">${escapeHtml(branch.market)}, ${escapeHtml(branch.city)}</p></div><span class="status-pill ${branch.status === "active" ? "" : "planned"}">${escapeHtml(branch.status)}</span></div>
      <div class="branch-card-divider"></div>${teams}
      <div class="branch-card-foot"><span class="team-count">${teamCount} team members</span><span class="team-count">${escapeHtml(branch.id.startsWith("branch-") ? "State location" : "Local branch")}</span></div>
    </article>`;
  }).join("");
}

function showView(view) {
  state.currentView = view;
  for (const name of Object.keys(viewNames)) {
    document.querySelector(`#${name}-view`).classList.toggle("hidden", name !== view);
  }
  document.querySelectorAll(".nav-link").forEach((button) => {
    button.classList.toggle("active", button.dataset.view === view);
  });
  document.querySelector("#breadcrumb-current").textContent = viewNames[view];
  document.querySelector("#page-title").innerHTML = view === "overview"
    ? `Good morning, Alam Traders<span class="heading-period">.</span>`
    : `${escapeHtml(viewNames[view])}<span class="heading-period">.</span>`;
  document.querySelector("#page-subtitle").textContent = view === "overview"
    ? "A clear view of your orders, teams and business across India."
    : view === "orders"
      ? "Every customer bill and department order, all in one place."
      : "Set up local-market branches and manage department teams across India.";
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
  form.elements.departmentId.value = departmentId;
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
  const itemRows = order.items.map((item) => `<tr><td>${escapeHtml(item.name)}</td><td>${Number(item.quantity)}</td><td>${money.format(item.unitPrice)}</td><td>${money.format(item.lineTotal)}</td></tr>`).join("");
  const phone = order.customerPhone ? `<div><span>PHONE</span><strong>${escapeHtml(order.customerPhone)}</strong></div>` : "";
  document.querySelector("#bill-content").innerHTML = `
    <article class="invoice">
      <div class="invoice-brand"><div><h2 id="bill-title">Alam Traders</h2><p>${escapeHtml(order.departmentName)} · ${escapeHtml(order.branchName)}, ${escapeHtml(order.state)}</p></div><div class="invoice-number"><strong>INVOICE #AT-${Number(order.number).toString().padStart(4, "0")}</strong><span>${escapeHtml(formatDate(order.createdAt))}</span></div></div>
      <div class="invoice-customer"><div><span>BILLED TO</span><strong>${escapeHtml(order.customer)}</strong></div>${phone}<div><span>DEPARTMENT</span><strong>${escapeHtml(order.departmentName)}</strong></div></div>
      <table><thead><tr><th>ITEM</th><th>QTY</th><th>UNIT PRICE</th><th>AMOUNT</th></tr></thead><tbody>${itemRows}</tbody></table>
      <div class="invoice-total"><div><span>Items subtotal</span><strong>${money.format(order.total)}</strong></div><div class="grand-total"><span>Amount due</span><strong>${money.format(order.total)}</strong></div></div>
      <p class="invoice-foot">Thank you for shopping with Alam Traders. Team commissions are an internal business expense and are not charged to customers.</p>
    </article>`;
  showModal("bill-modal");
}

function openTeamModal(branchId, departmentId) {
  const branch = state.branches.find((item) => item.id === branchId);
  if (!branch) return;
  state.editingBranchId = branch.id;
  document.querySelector("#team-error").classList.add("hidden");
  document.querySelector("#team-form").reset();
  document.querySelector("#team-state-field").classList.add("hidden");
  document.querySelector("#team-modal-title").textContent = "Manage branch team";
  document.querySelector("#team-modal-subtitle").textContent = `${branch.market}, ${branch.city} · ${branch.state}`;
  document.querySelector("#team-department").value = departmentId;
  document.querySelector("#team-status").value = branch.status;
  document.querySelector("#team-city").value = branch.city;
  document.querySelector("#team-market").value = branch.market;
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
  const states = [...new Set(state.branches.map((branch) => branch.state))].sort((a, b) => a.localeCompare(b));
  document.querySelector("#team-state").innerHTML = states.map((name) => `<option value="${escapeHtml(name)}">${escapeHtml(name)}</option>`).join("");
  document.querySelector("#team-status").value = "planned";
  document.querySelector("#team-department").value = "medicine";
  document.querySelector("#team-city").value = "";
  document.querySelector("#team-market").value = "";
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
    status: form.elements.status.value,
    city: form.elements.city.value.trim(),
    market: form.elements.market.value.trim(),
    manager: form.elements.manager.value.trim(),
    workers: form.elements.workers.value.split(/\r?\n/).map((name) => name.trim()).filter(Boolean)
  };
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

function setupEvents() {
  document.addEventListener("click", async (event) => {
    const target = event.target.closest("button, [data-dept-card]");
    if (!target) {
      if (event.target.classList.contains("modal-backdrop")) closeModals();
      return;
    }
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
    if (target.dataset.manageTeam) return openTeamModal(target.dataset.manageTeam, target.dataset.teamDepartment);
    if (target.id === "add-branch-button") return openAddBranchModal();
    if (target.id === "print-bill-button") return window.print();
    if (target.dataset.deptCard) {
      setDepartmentFilter(target.dataset.deptCard);
      document.querySelector("#orders-filter").value = target.dataset.deptCard;
      return showView("orders");
    }
  });

  document.querySelector("#order-form").addEventListener("submit", submitOrder);
  document.querySelector("#team-form").addEventListener("submit", submitTeam);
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
  loadData().catch((error) => {
    document.querySelector(".page-content").innerHTML = `<section class="connection-error"><h1>Could not load Alam Traders</h1><p>${escapeHtml(error.message)}</p><button class="button button-primary" onclick="location.reload()">Try again</button></section>`;
  });
}

start();
