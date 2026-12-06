// db.js - Aavin Fresh Milk Stall Pro v2 Database & Subscription Engine
const DB_KEY = 'aavin_pro_v2_db';
const DRIVE_FILENAME = 'aavin_pro_v2_db.json';

const DEFAULT_PRODUCTS = [
  { id: 'p_aavin_green', brand: 'Aavin', name: 'Green Magic (500ml)', retailPrice: 22, wholesalePrice: 21, crateSize: 24, active: true },
  { id: 'p_aavin_orange', brand: 'Aavin', name: 'Full Cream Orange (500ml)', retailPrice: 30, wholesalePrice: 29, crateSize: 24, active: true },
  { id: 'p_aavin_blue', brand: 'Aavin', name: 'Nice Blue (500ml)', retailPrice: 20, wholesalePrice: 19, crateSize: 24, active: true },
  { id: 'p_aavin_gold', brand: 'Aavin', name: 'Premium Gold (500ml)', retailPrice: 26, wholesalePrice: 25, crateSize: 24, active: true },
  { id: 'p_aavin_curd', brand: 'Aavin', name: 'Aavin Curd (500g)', retailPrice: 35, wholesalePrice: 33, crateSize: 20, active: true },
  { id: 'p_heritage_milk', brand: 'Heritage', name: 'Heritage Full Cream (500ml)', retailPrice: 31, wholesalePrice: 29.5, crateSize: 24, active: true },
  { id: 'p_heritage_curd', brand: 'Heritage', name: 'Heritage Curd (400g)', retailPrice: 32, wholesalePrice: 30, crateSize: 20, active: true },
  { id: 'p_paneer_200', brand: 'Sri Visaka', name: 'Malai Paneer (200g)', retailPrice: 95, wholesalePrice: 85, crateSize: 10, active: true },
  { id: 'p_pbm_mix', brand: 'Sri Visaka', name: 'Paneer Butter Masala Mix', retailPrice: 35, wholesalePrice: 30, crateSize: 20, active: true },
  { id: 'p_chettinad_mix', brand: 'Sri Visaka', name: 'Chettinadu Pepper Gravy Mix', retailPrice: 35, wholesalePrice: 30, crateSize: 20, active: true }
];

function getTodayStr() {
  const d = new Date();
  const off = d.getTimezoneOffset();
  return new Date(d.getTime() - off * 60000).toISOString().split('T')[0];
}

function createInitialDB() {
  return {
    schemaVersion: 2,
    updatedAt: new Date().toISOString(),
    settings: {
      stallName: 'Aavin Fresh Milk Stall',
      whatsappNumber: '919894043765',
      upiId: 'nesamani.108-5@okhdfcbank',
      deliveryBoyPin: '1234',
      googleClientId: '',
      streets: ['Main Road', 'South Car Street', 'North Street', 'Market Street', 'Unassigned']
    },
    products: JSON.parse(JSON.stringify(DEFAULT_PRODUCTS)),
    customers: [],
    // dailyLogs[YYYY-MM-DD] = { generatedAt, entries: { [customerId]: { status: 'pending'|'delivered'|'skipped', items: [{productId, qty, price, isExtra}], cashCollected: 0, note: '' } } }
    dailyLogs: {},
    // ledger: [{ id, date, customerId, type: 'delivery'|'payment'|'adjustment', amount, note }]
    ledger: []
  };
}

let DB = loadDB();

function loadDB() {
  try {
    const raw = localStorage.getItem(DB_KEY);
    if (!raw) {
      const init = createInitialDB();
      saveDB(init, false);
      return init;
    }
    const parsed = JSON.parse(raw);
    if (!parsed.settings) parsed.settings = createInitialDB().settings;
    if (!parsed.products) parsed.products = JSON.parse(JSON.stringify(DEFAULT_PRODUCTS));
    if (!parsed.customers) parsed.customers = [];
    if (!parsed.dailyLogs) parsed.dailyLogs = {};
    if (!parsed.ledger) parsed.ledger = [];
    return parsed;
  } catch (e) {
    console.error('DB load error', e);
    return createInitialDB();
  }
}

function saveDB(newDb = DB, bumpTimestamp = true) {
  if (bumpTimestamp) newDb.updatedAt = new Date().toISOString();
  DB = newDb;
  localStorage.setItem(DB_KEY, JSON.stringify(DB));
  if (window.updateSyncBadge) window.updateSyncBadge('unsynced');
}

// Check if a customer's subscription runs on a given YYYY-MM-DD date
function isSubActiveOnDate(sub, dateStr) {
  if (!sub || !sub.active) return false;
  if (sub.startDate && dateStr < sub.startDate) return false;
  if (sub.endDate && dateStr > sub.endDate) return false;
  if (sub.pausedDates && sub.pausedDates.includes(dateStr)) return false;
  if (sub.pauseFrom && sub.pauseTo && dateStr >= sub.pauseFrom && dateStr <= sub.pauseTo) return false;

  const d = new Date(dateStr + 'T00:00:00');
  const dayOfWeek = d.getDay(); // 0=Sun..6=Sat
  const schedule = sub.schedule || 'daily';

  if (schedule === 'daily') return true;
  if (schedule === 'weekdays') return dayOfWeek >= 1 && dayOfWeek <= 5;
  if (schedule === 'weekends') return dayOfWeek === 0 || dayOfWeek === 6;
  if (schedule === 'alternate') {
    const anchor = new Date((sub.startDate || '2026-01-01') + 'T00:00:00');
    const diffDays = Math.round((d - anchor) / 86400000);
    return diffDays >= 0 && diffDays % 2 === 0;
  }
  if (schedule === 'custom' && Array.isArray(sub.customDays)) {
    return sub.customDays.includes(dayOfWeek);
  }
  return true;
}

function getProductPriceForCustomer(product, customer) {
  if (!product) return 0;
  return customer && customer.tier === 'wholesale' ? Number(product.wholesalePrice || product.retailPrice) : Number(product.retailPrice);
}

// Generate or sync default daily deliveries from active subscriptions for a date
function syncDailyRouteFromSubscriptions(dateStr) {
  if (!DB.dailyLogs[dateStr]) {
    DB.dailyLogs[dateStr] = { generatedAt: new Date().toISOString(), entries: {} };
  }
  const log = DB.dailyLogs[dateStr];
  let addedCount = 0;

  DB.customers.forEach(c => {
    if (c.active === false) return;
    const existing = log.entries[c.id];
    // Preserve existing extra items if already created
    const existingExtras = existing ? (existing.items || []).filter(i => i.isExtra) : [];

    const subItems = [];
    (c.subscriptions || []).forEach(sub => {
      if (isSubActiveOnDate(sub, dateStr) && Number(sub.qty) > 0) {
        const prod = DB.products.find(p => p.id === sub.productId);
        if (prod) {
          subItems.push({
            productId: prod.id,
            qty: Number(sub.qty),
            price: getProductPriceForCustomer(prod, c),
            isExtra: false
          });
        }
      }
    });

    if (subItems.length > 0 || existingExtras.length > 0) {
      if (!existing) {
        log.entries[c.id] = {
          status: 'pending',
          items: [...subItems, ...existingExtras],
          cashCollected: 0,
          note: ''
        };
        addedCount++;
      } else if (existing.status === 'pending') {
        // Refresh subscription items while keeping manual extras intact
        existing.items = [...subItems, ...existingExtras];
      }
    }
  });

  saveDB(DB);
  return addedCount;
}

// Compute Morning Load Summary across all non-skipped entries for a date
function getMorningLoadSummary(dateStr) {
  const log = DB.dailyLogs[dateStr];
  const map = {};
  if (!log) return [];

  Object.values(log.entries).forEach(entry => {
    if (entry.status === 'skipped') return;
    (entry.items || []).forEach(item => {
      if (!map[item.productId]) {
        const p = DB.products.find(x => x.id === item.productId) || { name: item.productId, brand: '', crateSize: 24 };
        map[item.productId] = {
          productId: item.productId,
          brand: p.brand,
          name: p.name,
          crateSize: p.crateSize || 24,
          subQty: 0,
          extraQty: 0,
          totalQty: 0,
          totalValue: 0
        };
      }
      const q = Number(item.qty) || 0;
      if (item.isExtra) map[item.productId].extraQty += q;
      else map[item.productId].subQty += q;
      map[item.productId].totalQty += q;
      map[item.productId].totalValue += q * (Number(item.price) || 0);
    });
  });

  return Object.values(map).sort((a, b) => a.brand.localeCompare(b.brand) || a.name.localeCompare(b.name));
}

// Mark delivery status & update customer balance safely (idempotent)
function setDeliveryStatus(dateStr, customerId, newStatus, cashCollected = null) {
  const log = DB.dailyLogs[dateStr];
  if (!log || !log.entries[customerId]) return;
  const entry = log.entries[customerId];
  const cust = DB.customers.find(c => c.id === customerId);
  if (!cust) return;

  const orderTotal = (entry.items || []).reduce((s, it) => s + (Number(it.qty) * Number(it.price)), 0);

  // Reverse previous delivered accounting if toggling off 'delivered'
  if (entry.status === 'delivered') {
    cust.balance = Number(cust.balance || 0) - Number(entry.billedAmount || orderTotal) + Number(entry.cashCollected || 0);
  }

  entry.status = newStatus;
  if (newStatus === 'delivered') {
    const cash = cashCollected !== null ? Number(cashCollected) : Number(entry.cashCollected || 0);
    entry.cashCollected = cash;
    entry.billedAmount = orderTotal;
    entry.deliveredAt = new Date().toISOString();
    cust.balance = Number(cust.balance || 0) + orderTotal - cash;
  } else {
    entry.billedAmount = 0;
    if (cashCollected !== null) entry.cashCollected = Number(cashCollected);
  }

  saveDB(DB);
}

// Record standalone payment from customer
function recordCustomerPayment(customerId, amount, note = 'Payment received') {
  const cust = DB.customers.find(c => c.id === customerId);
  if (!cust) return;
  const amt = Number(amount) || 0;
  cust.balance = Number(cust.balance || 0) - amt;
  DB.ledger.unshift({
    id: 'pay_' + Date.now(),
    date: getTodayStr(),
    customerId,
    type: 'payment',
    amount: amt,
    note
  });
  saveDB(DB);
}

// Import legacy aavin_delivery_db.json backup cleanly into v2 schema
function importLegacyBackupJSON(jsonObj) {
  if (!jsonObj || typeof jsonObj !== 'object') throw new Error('Invalid JSON file');

  // If already v2 schema
  if (jsonObj.schemaVersion === 2 && Array.isArray(jsonObj.customers)) {
    DB = { ...createInitialDB(), ...jsonObj };
    saveDB(DB);
    return { products: DB.products.length, customers: DB.customers.length };
  }

  // Legacy schema mapping (supports common structures from v1 aavin_delivery_db.json)
  let importedProducts = 0;
  let importedCustomers = 0;

  const oldProducts = jsonObj.products || jsonObj.items || [];
  if (Array.isArray(oldProducts) && oldProducts.length) {
    oldProducts.forEach((op, idx) => {
      const name = op.name || op.productName || op.title;
      if (!name) return;
      const existing = DB.products.find(p => p.name.toLowerCase() === name.toLowerCase());
      const price = Number(op.price || op.rate || op.retailPrice || 0);
      if (existing) {
        if (price > 0) existing.retailPrice = price;
      } else {
        DB.products.push({
          id: op.id || ('p_imp_' + idx + '_' + Date.now()),
          brand: op.brand || 'Aavin',
          name,
          retailPrice: price,
          wholesalePrice: Number(op.wholesalePrice || price),
          crateSize: Number(op.crateSize || 24),
          active: true
        });
        importedProducts++;
      }
    });
  }

  const oldCustomers = jsonObj.customers || jsonObj.clients || [];
  if (Array.isArray(oldCustomers)) {
    oldCustomers.forEach((oc, idx) => {
      const name = oc.name || oc.customerName;
      if (!name) return;
      const street = (oc.street || oc.area || oc.route || 'Unassigned').trim() || 'Unassigned';
      if (!DB.settings.streets.includes(street)) DB.settings.streets.push(street);

      // Map legacy default/subscription items if present
      const subs = [];
      const legacySubs = oc.subscriptions || oc.defaultItems || oc.items || [];
      if (Array.isArray(legacySubs)) {
        legacySubs.forEach(ls => {
          const matchedProd = DB.products.find(p =>
            p.id === ls.productId ||
            (ls.name && p.name.toLowerCase().includes(ls.name.toLowerCase()))
          );
          if (matchedProd && Number(ls.qty) > 0) {
            subs.push({
              id: 'sub_' + Date.now() + '_' + Math.random().toString(36).slice(2, 6),
              productId: matchedProd.id,
              qty: Number(ls.qty),
              schedule: ls.schedule || 'daily',
              active: true
            });
          }
        });
      }

      DB.customers.push({
        id: oc.id || ('c_imp_' + idx + '_' + Date.now()),
        name,
        phone: (oc.phone || oc.mobile || '').replace(/\D/g, ''),
        street,
        houseOrder: Number(oc.houseOrder || oc.seq || (idx + 1) * 10),
        address: oc.address || '',
        tier: oc.tier === 'wholesale' ? 'wholesale' : 'retail',
        balance: Number(oc.balance || oc.forwardBalance || oc.due || 0),
        active: oc.active !== false,
        subscriptions: subs
      });
      importedCustomers++;
    });
  }

  saveDB(DB);
  return { products: importedProducts, customers: importedCustomers };
}

// Parse structured WhatsApp order message from order.html
function parseWhatsAppOrderText(rawText) {
  const lines = rawText.split(/?
/).map(l => l.trim()).filter(Boolean);
  let custName = '';
  let phone = '';
  let street = 'Unassigned';
  let dateStr = getTodayStr();
  let mode = 'extra'; // 'extra' or 'subscription'
  const parsedItems = [];

  lines.forEach(line => {
    if (/^Name\s*:/i.test(line)) custName = line.replace(/^Name\s*:/i, '').trim();
    else if (/^Phone\s*:/i.test(line)) phone = line.replace(/^Phone\s*:/i, '').replace(/\D/g, '');
    else if (/^Street\s*:/i.test(line)) street = line.replace(/^Street\s*:/i, '').trim() || 'Unassigned';
    else if (/^Date\s*:/i.test(line)) {
      const m = line.match(/(\d{4}-\d{2}-\d{2})/);
      if (m) dateStr = m[1];
    }
    else if (/^Type\s*:/i.test(line)) {
      if (/sub/i.test(line)) mode = 'subscription';
    }
    else if (/^[-•*]\s*/.test(line)) {
      // Format: - [p_id] Product Name x 2 = ₹44  OR  - Product Name x 2
      const idMatch = line.match(/\[([^\]]+)\]/);
      const qtyMatch = line.match(/x\s*(\d+(?:\.\d+)?)/i);
      const qty = qtyMatch ? Number(qtyMatch[1]) : 1;
      let prod = null;
      if (idMatch) prod = DB.products.find(p => p.id === idMatch[1]);
      if (!prod) {
        const cleanName = line.replace(/^[-•*]\s*/, '').replace(/\[[^\]]+\]/, '').split(/x\s*\d/i)[0].trim().toLowerCase();
        prod = DB.products.find(p => p.name.toLowerCase().includes(cleanName) || cleanName.includes(p.name.toLowerCase()));
      }
      if (prod && qty > 0) {
        parsedItems.push({ productId: prod.id, qty, name: prod.name });
      }
    }
  });

  return { custName, phone, street, dateStr, mode, parsedItems };
}
