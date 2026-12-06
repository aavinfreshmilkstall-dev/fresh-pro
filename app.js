// app.js - Main Application Controller for Aavin Fresh Milk Stall Pro v2
let currentTab = 'route';
let selectedDate = getTodayStr();
let selectedStreetFilter = 'ALL';
let searchQuery = '';
let isDeliveryBoyMode = sessionStorage.getItem('aavin_dboy_mode') === '1';

window.addEventListener('DOMContentLoaded', () => {
  const dateInput = document.getElementById('routeDate');
  if (dateInput) {
    dateInput.value = selectedDate;
    dateInput.addEventListener('change', (e) => {
      selectedDate = e.target.value || getTodayStr();
      syncDailyRouteFromSubscriptions(selectedDate);
      renderAll();
    });
  }

  // Ensure today's default subscriptions are populated automatically on startup
  syncDailyRouteFromSubscriptions(selectedDate);
  applyDeliveryBoyUI();
  renderAll();
  setTimeout(initGoogleDriveClient, 800);
});

window.switchTab = function(tab) {
  if (isDeliveryBoyMode && !['route', 'load'].includes(tab)) {
    alert('Restricted in Delivery Boy Mode. Unlock Owner Mode first.');
    return;
  }
  currentTab = tab;
  document.querySelectorAll('.tab-view').forEach(el => el.classList.add('hidden'));
  const activeView = document.getElementById('view-' + tab);
  if (activeView) activeView.classList.remove('hidden');

  document.querySelectorAll('.nav-btn').forEach(btn => {
    btn.classList.toggle('active', btn.dataset.tab === tab);
  });
  renderAll();
};

function toggleDeliveryBoyMode() {
  if (!isDeliveryBoyMode) {
    isDeliveryBoyMode = true;
    sessionStorage.setItem('aavin_dboy_mode', '1');
    applyDeliveryBoyUI();
    switchTab('route');
  } else {
    const pin = prompt('Enter 4-digit Owner PIN to exit Delivery Boy Mode:');
    if (pin === (DB.settings.deliveryBoyPin || '1234')) {
      isDeliveryBoyMode = false;
      sessionStorage.removeItem('aavin_dboy_mode');
      applyDeliveryBoyUI();
      renderAll();
    } else if (pin !== null) {
      alert('Incorrect PIN');
    }
  }
}

function applyDeliveryBoyUI() {
  const banner = document.getElementById('dboyBanner');
  const toggleBtn = document.getElementById('dboyToggleBtn');
  const restrictedTabs = document.querySelectorAll('.owner-only-nav');
  if (isDeliveryBoyMode) {
    banner.classList.remove('hidden');
    toggleBtn.textContent = '🔒 Unlock Owner';
    restrictedTabs.forEach(el => el.classList.add('hidden'));
  } else {
    banner.classList.add('hidden');
    toggleBtn.textContent = '🛵 Delivery Mode';
    restrictedTabs.forEach(el => el.classList.remove('hidden'));
  }
}

window.renderAll = function() {
  document.getElementById('headerStallName').textContent = DB.settings.stallName || 'Aavin Fresh Milk Stall';
  renderRouteView();
  renderMorningLoadView();
  if (!isDeliveryBoyMode) {
    renderCustomersView();
    renderProductsView();
    renderReportsView();
    renderSettingsView();
  }
};

// ---------------- TAB 1: DAILY DELIVERY ROUTE (STREET GROUPED + 1-TAP) ----------------
function renderRouteView() {
  const log = DB.dailyLogs[selectedDate] || { entries: {} };
  const entries = log.entries || {};

  // Populate street filter dropdown
  const streetSelect = document.getElementById('streetFilter');
  const streets = ['ALL', ...(DB.settings.streets || [])];
  streetSelect.innerHTML = streets.map(s => `<option value="${s}" ${selectedStreetFilter === s ? 'selected' : ''}>${s === 'ALL' ? 'All Streets' : s}</option>`).join('');

  let totalStops = 0, deliveredStops = 0, pendingStops = 0, cashTotal = 0;
  const grouped = {};

  DB.customers.forEach(c => {
    const entry = entries[c.id];
    if (!entry) return;
    totalStops++;
    if (entry.status === 'delivered') deliveredStops++;
    if (entry.status === 'pending') pendingStops++;
    cashTotal += Number(entry.cashCollected || 0);

    const st = c.street || 'Unassigned';
    if (selectedStreetFilter !== 'ALL' && st !== selectedStreetFilter) return;
    if (searchQuery && !c.name.toLowerCase().includes(searchQuery) && !(c.phone || '').includes(searchQuery)) return;

    if (!grouped[st]) grouped[st] = [];
    grouped[st].push({ customer: c, entry });
  });

  document.getElementById('kpiTotalStops').textContent = totalStops;
  document.getElementById('kpiDelivered').textContent = deliveredStops;
  document.getElementById('kpiPending').textContent = pendingStops;
  document.getElementById('kpiCash').textContent = '₹' + cashTotal.toFixed(0);

  const listEl = document.getElementById('routeList');
  const streetKeys = Object.keys(grouped).sort((a, b) => {
    const idxA = (DB.settings.streets || []).indexOf(a);
    const idxB = (DB.settings.streets || []).indexOf(b);
    return (idxA === -1 ? 999 : idxA) - (idxB === -1 ? 999 : idxB);
  });

  if (streetKeys.length === 0) {
    listEl.innerHTML = `<div class="card" style="text-align:center;color:var(--muted);padding:26px;">
      No deliveries scheduled for <b>${selectedDate}</b>.<br><br>
      <button class="btn btn-primary" onclick="forceRegenerateRoute()">🔄 Load Default Subscriptions</button>
    </div>`;
    return;
  }

  let html = '';
  streetKeys.forEach(street => {
    const rows = grouped[street].sort((a, b) => (a.customer.houseOrder || 999) - (b.customer.houseOrder || 999));
    const doneInStreet = rows.filter(r => r.entry.status === 'delivered').length;
    html += `<div class="street-header">
      <span>📍 ${street}</span>
      <span>${doneInStreet} / ${rows.length} Delivered</span>
    </div>`;

    rows.forEach(({ customer: c, entry }) => {
      const orderAmt = (entry.items || []).reduce((s, i) => s + i.qty * i.price, 0);
      const chips = (entry.items || []).map(it => {
        const p = DB.products.find(x => x.id === it.productId);
        const pname = p ? p.name : it.productId;
        return `<span class="chip">${pname} × ${it.qty}${it.isExtra ? ' (Extra)' : ''}</span>`;
      }).join('');

      const statusBadge = entry.status === 'delivered'
        ? `<span class="badge badge-green">✓ Delivered</span>`
        : entry.status === 'skipped'
        ? `<span class="badge badge-red">✕ Skipped</span>`
        : `<span class="badge badge-amber">⏳ Pending</span>`;

      html += `<div class="deliv-item ${entry.status}">
        <div class="deliv-top">
          <div>
            <div class="cust-name">#${c.houseOrder || '-'} ${c.name} ${statusBadge}</div>
            <div class="cust-meta">${c.address ? c.address + ' • ' : ''}Due: <b>₹${Number(c.balance || 0).toFixed(0)}</b> • Today: <b>₹${orderAmt.toFixed(0)}</b></div>
          </div>
          <div class="row" style="gap:5px;">
            ${c.phone ? `<a class="btn btn-outline btn-sm" href="tel:${c.phone}">📞</a>` : ''}
            ${c.phone ? `<button class="btn btn-outline btn-sm" onclick="sendWhatsAppReceipt('${c.id}')">💬</button>` : ''}
          </div>
        </div>
        <div class="items-chips">${chips}</div>
        <div class="deliv-actions">
          ${entry.status !== 'delivered'
            ? `<button class="btn btn-success btn-sm" onclick="quickDeliver('${c.id}')">✅ 1-Tap Deliver</button>`
            : `<button class="btn btn-outline btn-sm" onclick="undoDelivery('${c.id}')">↩️ Undo</button>`}
          <button class="btn btn-primary btn-sm" onclick="openCashCollectModal('${c.id}')">💵 Cash (₹${entry.cashCollected || 0})</button>
          <button class="btn btn-outline btn-sm" onclick="openExtraItemModal('${c.id}')">➕ Extra</button>
          ${entry.status !== 'skipped'
            ? `<button class="btn btn-danger btn-sm" onclick="quickSkip('${c.id}')">⏭️ Skip</button>`
            : ''}
        </div>
      </div>`;
    });
  });

  listEl.innerHTML = html;
}

window.forceRegenerateRoute = function() {
  const count = syncDailyRouteFromSubscriptions(selectedDate);
  renderAll();
  alert(`Route synced! ${count} new subscription entries added for ${selectedDate}.`);
};

window.quickDeliver = function(custId) {
  setDeliveryStatus(selectedDate, custId, 'delivered');
  renderRouteView();
};

window.quickSkip = function(custId) {
  setDeliveryStatus(selectedDate, custId, 'skipped', 0);
  renderRouteView();
};

window.undoDelivery = function(custId) {
  setDeliveryStatus(selectedDate, custId, 'pending', 0);
  renderRouteView();
};

window.openCashCollectModal = function(custId) {
  const entry = DB.dailyLogs[selectedDate]?.entries[custId];
  const cust = DB.customers.find(c => c.id === custId);
  if (!entry || !cust) return;
  const orderAmt = (entry.items || []).reduce((s, i) => s + i.qty * i.price, 0);
  const val = prompt(`Cash collected from ${cust.name} (Today's order: ₹${orderAmt}, Total Due: ₹${cust.balance}):`, entry.cashCollected || orderAmt);
  if (val === null) return;
  setDeliveryStatus(selectedDate, custId, 'delivered', Number(val) || 0);
  renderRouteView();
};

window.openExtraItemModal = function(custId) {
  const cust = DB.customers.find(c => c.id === custId);
  if (!cust) return;
  const prodOptions = DB.products.filter(p => p.active).map(p => `<option value="${p.id}">${p.brand} - ${p.name} (₹${getProductPriceForCustomer(p, cust)})</option>`).join('');
  openModal(`Add Extra Item for ${cust.name}`, `
    <div style="margin-bottom:10px;">
      <label>Select Product</label>
      <select id="extraProdSel">${prodOptions}</select>
    </div>
    <div style="margin-bottom:14px;">
      <label>Extra Quantity (Packets / Units)</label>
      <input type="number" id="extraProdQty" value="1" min="0.5" step="0.5">
    </div>
    <button class="btn btn-primary btn-block" onclick="saveExtraItem('${custId}')">Add to ${selectedDate} Delivery</button>
  `);
};

window.saveExtraItem = function(custId) {
  const prodId = document.getElementById('extraProdSel').value;
  const qty = Number(document.getElementById('extraProdQty').value) || 0;
  const cust = DB.customers.find(c => c.id === custId);
  const prod = DB.products.find(p => p.id === prodId);
  if (!cust || !prod || qty <= 0) return;

  if (!DB.dailyLogs[selectedDate]) DB.dailyLogs[selectedDate] = { generatedAt: new Date().toISOString(), entries: {} };
  if (!DB.dailyLogs[selectedDate].entries[custId]) {
    DB.dailyLogs[selectedDate].entries[custId] = { status: 'pending', items: [], cashCollected: 0, note: '' };
  }
  const entry = DB.dailyLogs[selectedDate].entries[custId];
  entry.items.push({
    productId: prod.id,
    qty,
    price: getProductPriceForCustomer(prod, cust),
    isExtra: true
  });
  saveDB(DB);
  closeModal();
  renderAll();
};

// ---------------- TAB 2: MORNING LOAD COUNTER ----------------
function renderMorningLoadView() {
  const load = getMorningLoadSummary(selectedDate);
  const tbody = document.getElementById('morningLoadBody');
  let totalPkts = 0, totalVal = 0;

  if (load.length === 0) {
    tbody.innerHTML = `<tr><td colspan="5" style="text-align:center;color:var(--muted);">No active load items for ${selectedDate}.</td></tr>`;
  } else {
    tbody.innerHTML = load.map(row => {
      totalPkts += row.totalQty;
      totalVal += row.totalValue;
      const crates = Math.floor(row.totalQty / row.crateSize);
      const loose = row.totalQty % row.crateSize;
      return `<tr>
        <td><b>${row.name}</b><br><span style="font-size:11px;color:var(--muted);">${row.brand}</span></td>
        <td class="num">${row.subQty}</td>
        <td class="num">${row.extraQty}</td>
        <td class="num"><b>${row.totalQty}</b><br><span style="font-size:11px;color:var(--primary-dark);">${crates} cr + ${loose}</span></td>
        <td class="num">₹${row.totalValue.toFixed(0)}</td>
      </tr>`;
    }).join('');
  }

  document.getElementById('loadTotalPackets').textContent = totalPkts;
  document.getElementById('loadTotalValue').textContent = '₹' + totalVal.toFixed(0);
}

window.copyMorningLoadWhatsApp = function() {
  const load = getMorningLoadSummary(selectedDate);
  let msg = `*${DB.settings.stallName} - Morning Load (${selectedDate})*
`;
  load.forEach(r => {
    const crates = Math.floor(r.totalQty / r.crateSize);
    const loose = r.totalQty % r.crateSize;
    msg += `• ${r.name}: *${r.totalQty}* (${crates} Cr + ${loose} Pkt)
`;
  });
  navigator.clipboard?.writeText(msg);
  window.open(`https://wa.me/?text=${encodeURIComponent(msg)}`, '_blank');
};

// ---------------- TAB 3: CUSTOMERS & SUBSCRIPTIONS (MILKRIDE STYLE) ----------------
function renderCustomersView() {
  const q = (document.getElementById('custSearch')?.value || '').toLowerCase();
  const listEl = document.getElementById('customersList');
  const filtered = DB.customers.filter(c => c.name.toLowerCase().includes(q) || (c.street || '').toLowerCase().includes(q) || (c.phone || '').includes(q));

  if (filtered.length === 0) {
    listEl.innerHTML = `<div class="card" style="text-align:center;color:var(--muted);">No customers found. Tap "+ Add Customer" to begin.</div>`;
    return;
  }

  listEl.innerHTML = filtered.map(c => {
    const subBadges = (c.subscriptions || []).map(s => {
      const p = DB.products.find(x => x.id === s.productId);
      const isPaused = s.pauseFrom && s.pauseTo && selectedDate >= s.pauseFrom && selectedDate <= s.pauseTo;
      return `<span class="badge ${isPaused ? 'badge-red' : 'badge-blue'}">${p ? p.name : s.productId} × ${s.qty} (${s.schedule})${isPaused ? ' [PAUSED]' : ''}</span>`;
    }).join(' ');

    return `<div class="card">
      <div class="deliv-top">
        <div>
          <div class="cust-name">${c.name} <span class="badge badge-gray">${c.street || 'Unassigned'}</span></div>
          <div class="cust-meta">📞 ${c.phone || 'N/A'} • Tier: <b>${c.tier.toUpperCase()}</b> • Seq: #${c.houseOrder || '-'}</div>
        </div>
        <div style="text-align:right;">
          <div style="font-size:11px;color:var(--muted);">Balance Due</div>
          <div style="font-size:17px;font-weight:800;color:${c.balance > 0 ? 'var(--danger)' : 'var(--accent)'};">₹${Number(c.balance || 0).toFixed(0)}</div>
        </div>
      </div>
      <div style="margin:8px 0;display:flex;flex-wrap:wrap;gap:4px;">${subBadges || '<span style="font-size:12px;color:var(--muted);">No active subscriptions</span>'}</div>
      <div class="row" style="margin-top:8px;">
        <button class="btn btn-primary btn-sm" onclick="openCustomerModal('${c.id}')">✏️ Edit & Subs</button>
        <button class="btn btn-success btn-sm" onclick="openPaymentModal('${c.id}')">💰 Receive Payment</button>
        <button class="btn btn-outline btn-sm" onclick="sendWhatsAppStatement('${c.id}')">📲 Bill Statement</button>
      </div>
    </div>`;
  }).join('');
}

window.openCustomerModal = function(custId = null) {
  const c = custId ? DB.customers.find(x => x.id === custId) : {
    id: null, name: '', phone: '', street: DB.settings.streets[0] || 'Main Road',
    houseOrder: (DB.customers.length + 1) * 10, address: '', tier: 'retail', balance: 0, active: true, subscriptions: []
  };

  const streetOpts = (DB.settings.streets || ['Unassigned']).map(s => `<option value="${s}" ${c.street === s ? 'selected' : ''}>${s}</option>`).join('');
  const prodOpts = DB.products.filter(p => p.active).map(p => `<option value="${p.id}">${p.brand} - ${p.name} (₹${p.retailPrice})</option>`).join('');

  const subsHtml = (c.subscriptions || []).map((s, idx) => {
    const p = DB.products.find(x => x.id === s.productId);
    return `<div class="card" style="padding:10px;background:#f8fafc;margin-bottom:6px;">
      <div style="display:flex;justify-content:space-between;align-items:center;">
        <b>${p ? p.name : s.productId} × ${s.qty}</b>
        <button type="button" class="btn btn-danger btn-sm" onclick="removeTempSub(${idx})">🗑️</button>
      </div>
      <div style="font-size:12px;color:var(--muted);margin-top:3px;">
        Schedule: <b>${s.schedule}</b> ${s.pauseFrom ? `| Vacation Pause: ${s.pauseFrom} to ${s.pauseTo}` : ''}
      </div>
    </div>`;
  }).join('');

  window._editingCustSubs = JSON.parse(JSON.stringify(c.subscriptions || []));

  openModal(custId ? `Edit ${c.name}` : 'Add New Customer', `
    <div class="row" style="margin-bottom:8px;">
      <div class="col"><label>Customer Name *</label><input id="mcName" value="${c.name}"></div>
      <div class="col"><label>WhatsApp Phone</label><input id="mcPhone" value="${c.phone}" placeholder="98940..."></div>
    </div>
    <div class="row" style="margin-bottom:8px;">
      <div class="col"><label>Street / Area</label><select id="mcStreet">${streetOpts}</select></div>
      <div class="col"><label>House Stop Sequence #</label><input type="number" id="mcSeq" value="${c.houseOrder || 10}"></div>
    </div>
    <div class="row" style="margin-bottom:8px;">
      <div class="col"><label>Price Tier</label>
        <select id="mcTier">
          <option value="retail" ${c.tier === 'retail' ? 'selected' : ''}>Retail Price</option>
          <option value="wholesale" ${c.tier === 'wholesale' ? 'selected' : ''}>Wholesale Price</option>
        </select>
      </div>
      <div class="col"><label>Current Balance Due (₹)</label><input type="number" id="mcBalance" value="${c.balance || 0}"></div>
    </div>
    <div style="margin-bottom:12px;"><label>Door No / Landmark</label><input id="mcAddress" value="${c.address || ''}"></div>

    <hr style="border:none;border-top:1px solid var(--border);margin:12px 0;">
    <div class="card-title">🥛 Daily / Recurring Subscriptions</div>
    <div id="tempSubsList">${subsHtml || '<div style="font-size:12px;color:var(--muted);margin-bottom:8px;">No subscriptions yet.</div>'}</div>

    <div class="card" style="background:#f0f9ff;border-color:#bae6fd;padding:10px;">
      <div class="row" style="margin-bottom:6px;">
        <div class="col"><label>Product</label><select id="newSubProd">${prodOpts}</select></div>
        <div style="width:80px;"><label>Qty</label><input type="number" id="newSubQty" value="1" min="0.5" step="0.5"></div>
      </div>
      <div class="row" style="margin-bottom:6px;">
        <div class="col"><label>Schedule</label>
          <select id="newSubSched">
            <option value="daily">Every Day (Daily)</option>
            <option value="alternate">Alternate Days</option>
            <option value="weekdays">Mon - Fri (Weekdays)</option>
            <option value="weekends">Sat - Sun (Weekends)</option>
          </select>
        </div>
        <div class="col"><label>Pause From (Optional)</label><input type="date" id="newSubPauseFrom"></div>
        <div class="col"><label>Pause To (Optional)</label><input type="date" id="newSubPauseTo"></div>
      </div>
      <button type="button" class="btn btn-outline btn-sm btn-block" onclick="addTempSub()">+ Add Subscription Plan</button>
    </div>

    <div class="row" style="margin-top:14px;">
      <button type="button" class="btn btn-primary" style="flex:1;" onclick="saveCustomerForm('${c.id || ''}')">💾 Save Customer</button>
      ${c.id ? `<button type="button" class="btn btn-danger" onclick="deleteCustomer('${c.id}')">Delete</button>` : ''}
    </div>
  `);
};

window.addTempSub = function() {
  const productId = document.getElementById('newSubProd').value;
  const qty = Number(document.getElementById('newSubQty').value) || 0;
  const schedule = document.getElementById('newSubSched').value;
  const pauseFrom = document.getElementById('newSubPauseFrom').value || '';
  const pauseTo = document.getElementById('newSubPauseTo').value || '';
  if (!productId || qty <= 0) return;

  window._editingCustSubs.push({
    id: 'sub_' + Date.now(),
    productId, qty, schedule, pauseFrom, pauseTo, active: true
  });
  renderTempSubsList();
};

window.removeTempSub = function(idx) {
  window._editingCustSubs.splice(idx, 1);
  renderTempSubsList();
};

function renderTempSubsList() {
  const el = document.getElementById('tempSubsList');
  if (!el) return;
  el.innerHTML = window._editingCustSubs.map((s, idx) => {
    const p = DB.products.find(x => x.id === s.productId);
    return `<div class="card" style="padding:10px;background:#f8fafc;margin-bottom:6px;">
      <div style="display:flex;justify-content:space-between;align-items:center;">
        <b>${p ? p.name : s.productId} × ${s.qty} (${s.schedule})</b>
        <button type="button" class="btn btn-danger btn-sm" onclick="removeTempSub(${idx})">🗑️</button>
      </div>
      ${s.pauseFrom ? `<div style="font-size:11px;color:var(--danger);">Paused: ${s.pauseFrom} to ${s.pauseTo}</div>` : ''}
    </div>`;
  }).join('') || '<div style="font-size:12px;color:var(--muted);">No subscriptions.</div>';
}

window.saveCustomerForm = function(existingId) {
  const name = document.getElementById('mcName').value.trim();
  if (!name) return alert('Customer name is required');
  const data = {
    id: existingId || ('c_' + Date.now()),
    name,
    phone: document.getElementById('mcPhone').value.replace(/\D/g, ''),
    street: document.getElementById('mcStreet').value,
    houseOrder: Number(document.getElementById('mcSeq').value) || 10,
    tier: document.getElementById('mcTier').value,
    balance: Number(document.getElementById('mcBalance').value) || 0,
    address: document.getElementById('mcAddress').value.trim(),
    active: true,
    subscriptions: window._editingCustSubs || []
  };

  if (existingId) {
    const idx = DB.customers.findIndex(x => x.id === existingId);
    if (idx !== -1) DB.customers[idx] = data;
  } else {
    DB.customers.push(data);
  }
  syncDailyRouteFromSubscriptions(selectedDate);
  closeModal();
  renderAll();
};

window.deleteCustomer = function(id) {
  if (!confirm('Delete this customer?')) return;
  DB.customers = DB.customers.filter(c => c.id !== id);
  saveDB(DB);
  closeModal();
  renderAll();
};

window.openPaymentModal = function(custId) {
  const c = DB.customers.find(x => x.id === custId);
  if (!c) return;
  const amt = prompt(`Record payment from ${c.name} (Current Due: ₹${c.balance}):`, c.balance > 0 ? c.balance : '');
  if (amt === null) return;
  recordCustomerPayment(custId, Number(amt) || 0, 'Cash/UPI payment');
  renderAll();
};

// ---------------- TAB 4: PRODUCTS & CATALOG ----------------
function renderProductsView() {
  const listEl = document.getElementById('productsList');
  listEl.innerHTML = DB.products.map(p => `
    <div class="card" style="display:flex;justify-content:space-between;align-items:center;">
      <div>
        <span class="badge badge-blue">${p.brand}</span> <b>${p.name}</b>
        <div class="cust-meta">Retail: <b>₹${p.retailPrice}</b> • Wholesale: <b>₹${p.wholesalePrice}</b> • Crate: ${p.crateSize} pcs</div>
      </div>
      <button class="btn btn-outline btn-sm" onclick="openProductModal('${p.id}')">Edit</button>
    </div>
  `).join('');
}

window.openProductModal = function(prodId = null) {
  const p = prodId ? DB.products.find(x => x.id === prodId) : {
    id: null, brand: 'Aavin', name: '', retailPrice: 0, wholesalePrice: 0, crateSize: 24, active: true
  };
  openModal(prodId ? 'Edit Product' : 'Add New Product', `
    <div class="row" style="margin-bottom:8px;">
      <div class="col"><label>Brand (Aavin / Heritage / Sri Visaka)</label><input id="mpBrand" value="${p.brand}"></div>
      <div class="col"><label>Product Name & Pack Size *</label><input id="mpName" value="${p.name}"></div>
    </div>
    <div class="row" style="margin-bottom:12px;">
      <div class="col"><label>Retail Price (₹)</label><input type="number" step="0.5" id="mpRetail" value="${p.retailPrice}"></div>
      <div class="col"><label>Wholesale Price (₹)</label><input type="number" step="0.5" id="mpWholesale" value="${p.wholesalePrice}"></div>
      <div class="col"><label>Crate Size (Pkts)</label><input type="number" id="mpCrate" value="${p.crateSize}"></div>
    </div>
    <button class="btn btn-primary btn-block" onclick="saveProductForm('${p.id || ''}')">💾 Save Product</button>
  `);
};

window.saveProductForm = function(existingId) {
  const name = document.getElementById('mpName').value.trim();
  if (!name) return alert('Product name is required');
  const item = {
    id: existingId || ('p_' + Date.now()),
    brand: document.getElementById('mpBrand').value.trim() || 'Aavin',
    name,
    retailPrice: Number(document.getElementById('mpRetail').value) || 0,
    wholesalePrice: Number(document.getElementById('mpWholesale').value) || 0,
    crateSize: Number(document.getElementById('mpCrate').value) || 24,
    active: true
  };
  if (existingId) {
    const idx = DB.products.findIndex(x => x.id === existingId);
    if (idx !== -1) DB.products[idx] = item;
  } else {
    DB.products.push(item);
  }
  saveDB(DB);
  closeModal();
  renderAll();
};

// ---------------- TAB 5: WHATSAPP ORDER IMPORTER & STATEMENTS ----------------
window.importWhatsAppOrderBox = function() {
  const txt = document.getElementById('waPasteBox').value.trim();
  if (!txt) return alert('Paste the WhatsApp order text first.');
  const parsed = parseWhatsAppOrderText(txt);
  if (parsed.parsedItems.length === 0) {
    return alert('Could not detect any matching products in that message. Check product names or format.');
  }

  // Match existing customer by phone or name, or auto-create
  let cust = DB.customers.find(c =>
    (parsed.phone && c.phone && c.phone.endsWith(parsed.phone.slice(-10))) ||
    (parsed.custName && c.name.toLowerCase() === parsed.custName.toLowerCase())
  );

  if (!cust) {
    if (!DB.settings.streets.includes(parsed.street)) DB.settings.streets.push(parsed.street);
    cust = {
      id: 'c_' + Date.now(),
      name: parsed.custName || 'WhatsApp Customer',
      phone: parsed.phone,
      street: parsed.street,
      houseOrder: (DB.customers.length + 1) * 10,
      tier: 'retail',
      balance: 0,
      active: true,
      subscriptions: []
    };
    DB.customers.push(cust);
  }

  if (parsed.mode === 'subscription') {
    parsed.parsedItems.forEach(it => {
      cust.subscriptions.push({
        id: 'sub_' + Date.now() + '_' + Math.random().toString(36).slice(2, 5),
        productId: it.productId,
        qty: it.qty,
        schedule: 'daily',
        active: true
      });
    });
    syncDailyRouteFromSubscriptions(parsed.dateStr);
  } else {
    if (!DB.dailyLogs[parsed.dateStr]) DB.dailyLogs[parsed.dateStr] = { generatedAt: new Date().toISOString(), entries: {} };
    if (!DB.dailyLogs[parsed.dateStr].entries[cust.id]) {
      DB.dailyLogs[parsed.dateStr].entries[cust.id] = { status: 'pending', items: [], cashCollected: 0, note: 'WhatsApp Order' };
    }
    const entry = DB.dailyLogs[parsed.dateStr].entries[cust.id];
    parsed.parsedItems.forEach(it => {
      const prod = DB.products.find(p => p.id === it.productId);
      entry.items.push({
        productId: prod.id,
        qty: it.qty,
        price: getProductPriceForCustomer(prod, cust),
        isExtra: true
      });
    });
    saveDB(DB);
  }

  document.getElementById('waPasteBox').value = '';
  selectedDate = parsed.dateStr;
  document.getElementById('routeDate').value = selectedDate;
  alert(`Imported ${parsed.parsedItems.length} item(s) for ${cust.name} on ${parsed.dateStr}!`);
  switchTab('route');
};

window.sendWhatsAppReceipt = function(custId) {
  const c = DB.customers.find(x => x.id === custId);
  const entry = DB.dailyLogs[selectedDate]?.entries[custId];
  if (!c || !entry) return;
  const lines = (entry.items || []).map(it => {
    const p = DB.products.find(x => x.id === it.productId);
    return `• ${p ? p.name : it.productId} x ${it.qty} = ₹${(it.qty * it.price).toFixed(0)}`;
  }).join('
');
  const msg = `*${DB.settings.stallName}*
Date: ${selectedDate}
Customer: ${c.name}
${lines}
Status: ${entry.status.toUpperCase()}
Cash Paid: ₹${entry.cashCollected || 0}
*Total Balance Due: ₹${Number(c.balance || 0).toFixed(0)}*
UPI: ${DB.settings.upiId}`;
  window.open(`https://wa.me/${c.phone}?text=${encodeURIComponent(msg)}`, '_blank');
};

window.sendWhatsAppStatement = function(custId) {
  const c = DB.customers.find(x => x.id === custId);
  if (!c) return;
  const msg = `*${DB.settings.stallName} - Account Statement*
Dear ${c.name},
Your current pending milk/dairy balance is *₹${Number(c.balance || 0).toFixed(0)}*.

Pay via GPay / PhonePe / UPI:
*${DB.settings.upiId}*
Thank you!`;
  window.open(`https://wa.me/${c.phone}?text=${encodeURIComponent(msg)}`, '_blank');
};

function renderReportsView() {
  const totalReceivable = DB.customers.reduce((s, c) => s + Math.max(0, Number(c.balance || 0)), 0);
  const activeSubs = DB.customers.reduce((s, c) => s + (c.subscriptions || []).filter(x => x.active).length, 0);
  document.getElementById('repReceivable').textContent = '₹' + totalReceivable.toFixed(0);
  document.getElementById('repActiveSubs').textContent = activeSubs;
}

// ---------------- TAB 6: SETTINGS & MIGRATION ----------------
function renderSettingsView() {
  document.getElementById('setStallName').value = DB.settings.stallName || '';
  document.getElementById('setWhatsapp').value = DB.settings.whatsappNumber || '';
  document.getElementById('setUpi').value = DB.settings.upiId || '';
  document.getElementById('setPin').value = DB.settings.deliveryBoyPin || '1234';
  document.getElementById('setClientId').value = DB.settings.googleClientId || '';
  document.getElementById('setStreets').value = (DB.settings.streets || []).join(', ');
}

window.saveSettingsForm = function() {
  DB.settings.stallName = document.getElementById('setStallName').value.trim() || 'Aavin Fresh Milk Stall';
  DB.settings.whatsappNumber = document.getElementById('setWhatsapp').value.replace(/\D/g, '');
  DB.settings.upiId = document.getElementById('setUpi').value.trim();
  DB.settings.deliveryBoyPin = document.getElementById('setPin').value.trim() || '1234';
  DB.settings.googleClientId = document.getElementById('setClientId').value.trim();
  DB.settings.streets = document.getElementById('setStreets').value.split(',').map(s => s.trim()).filter(Boolean);
  saveDB(DB);
  initGoogleDriveClient();
  alert('Settings saved!');
  renderAll();
};

window.handleLegacyFileUpload = function(ev) {
  const file = ev.target.files[0];
  if (!file) return;
  const reader = new FileReader();
  reader.onload = (e) => {
    try {
      const parsed = JSON.parse(e.target.result);
      const res = importLegacyBackupJSON(parsed);
      syncDailyRouteFromSubscriptions(selectedDate);
      renderAll();
      alert(`Backup imported successfully! Added ${res.customers} customers and ${res.products} new products.`);
    } catch (err) {
      alert('Import failed: ' + err.message);
    }
  };
  reader.readAsText(file);
};

window.downloadBackupJSON = function() {
  const blob = new Blob([JSON.stringify(DB, null, 2)], { type: 'application/json' });
  const a = document.createElement('a');
  a.href = URL.createObjectURL(blob);
  a.download = `aavin_pro_v2_backup_${getTodayStr()}.json`;
  a.click();
};

// ---------------- MODAL HELPERS ----------------
function openModal(title, bodyHtml) {
  document.getElementById('modalTitle').textContent = title;
  document.getElementById('modalBody').innerHTML = bodyHtml;
  document.getElementById('appModal').classList.add('open');
}
function closeModal() {
  document.getElementById('appModal').classList.remove('open');
}
