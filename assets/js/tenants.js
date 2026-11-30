// Dev 2 (Shikhar): Tenant Directory & Profiles (reads db.json via REPMS_STORE)
(function () {
  const { byId, esc, money, shortMoney, modal, csv, toast } = window.repms;
  const PAGE_SIZE = 6;
  let currentPage = 1;
  let activeTenantId = null;
  let hydrationAttempted = false;

  const searchInput = byId('tenantSearchInput');
  const propFilter = byId('tenantPropertyFilter');
  const statusFilter = byId('tenantStatusFilter');
  const classFilter = byId('tenantClassFilter');
  const tableBody = byId('tenantTableBody');

  const MONTH_NAMES = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec'];

  function daysUntil(dateStr) {
    if (!dateStr) return 365;
    const target = new Date(dateStr + 'T00:00:00');
    return Math.ceil((target - Date.now()) / 86400000);
  }

  function formatShortTerm(startStr, endStr) {
    const fmt = (s) => {
      if (!s || !/^\d{4}-\d{2}-\d{2}$/.test(s)) return s || '—';
      const d = new Date(s + 'T00:00:00');
      return `${MONTH_NAMES[d.getMonth()]} ${d.getFullYear()}`;
    };
    return `${fmt(startStr)} – ${fmt(endStr)}`;
  }

  function formatFullDate(s) {
    if (!s || !/^\d{4}-\d{2}-\d{2}$/.test(s)) return s || '—';
    return new Date(s + 'T00:00:00').toLocaleDateString('en-US', { month: 'short', day: '2-digit', year: 'numeric' });
  }

  function normalizeStatus(status, leaseEnd) {
    if (status === 'Delinquent') return '30+ Days Delinquent';
    if (status) return status;
    const days = daysUntil(leaseEnd);
    return days >= 0 && days <= 60 ? 'Expiring Soon' : 'Active';
  }

  function inferAssetClass(tenant, properties) {
    if (tenant.assetClass) {
      return tenant.assetClass[0].toUpperCase() + tenant.assetClass.slice(1).toLowerCase();
    }
    const prop = properties.find(p => p.name === tenant.property);
    if (prop?.assetClass) {
      return prop.assetClass[0].toUpperCase() + prop.assetClass.slice(1).toLowerCase();
    }
    return 'Commercial';
  }

  function enrichTenant(raw, db) {
    const assetClass = inferAssetClass(raw, db.properties || []);
    const status = normalizeStatus(raw.paymentStatus, raw.leaseEnd);
    const rent = Number(raw.monthlyRent || 0);
    const slug = String(raw.name || 'tenant').toLowerCase().replace(/[^a-z0-9]+/g, '.');
    return {
      ...raw,
      assetClass,
      category: raw.category || `${assetClass} Tenant`,
      leaseStart: raw.leaseStart || '2025-01-01',
      leaseEnd: raw.leaseEnd || '2027-12-31',
      sqft: Number(raw.sqft || 1800),
      escrowBalance: Number(raw.escrowBalance ?? rent * 2),
      paymentStatus: status,
      email: raw.email || `billing@${slug}.example`,
      phone: raw.phone || '+1 (555) 210-4400',
      billingContact: raw.billingContact || raw.name,
      emergencyContact: raw.emergencyContact || 'Primary Contact On File',
      renewalOption: raw.renewalOption || '1-year renewal option at market terms',
      paymentHistory: Array.isArray(raw.paymentHistory) && raw.paymentHistory.length
        ? raw.paymentHistory
        : [
            { month: 'Nov 2026', amount: rent, status: status === '30+ Days Delinquent' ? 'Overdue' : status === 'Grace Period' ? 'Pending' : 'Paid' },
            { month: 'Oct 2026', amount: rent, status: 'Paid' }
          ]
    };
  }

  function initials(name) {
    const parts = String(name || 'T').trim().split(/\s+/);
    return (parts[0]?.[0] || '') + (parts[1]?.[0] || parts[0]?.[1] || '');
  }

  const CLASS_BADGE = {
    Commercial: 'bg-primary-subtle text-primary',
    Residential: 'bg-info-subtle text-info',
    Retail: 'bg-danger-subtle text-danger',
    Industrial: 'bg-warning-subtle text-warning'
  };

  function statusBadge(status) {
    if (status === '30+ Days Delinquent') return '<span class="badge bg-danger-subtle text-danger border border-danger">30+ Days Overdue</span>';
    if (status === 'Grace Period') return '<span class="badge bg-warning-subtle text-warning border border-warning">Grace Period</span>';
    if (status === 'Expiring Soon') return '<span class="badge bg-info-subtle text-info border border-info">Expiring Soon</span>';
    return '<span class="badge bg-success-subtle text-success border border-success">Current / Paid</span>';
  }

  async function hydrateFromDbJsonIfStale() {
    if (hydrationAttempted) return;
    hydrationAttempted = true;
    const db = REPMS_STORE.read();
    const looksStale = db.tenants.length <= 3 && db.tenants.every(t => !t.leaseEnd);
    if (!looksStale) return;
    try {
      const res = await fetch('../db.json', { cache: 'no-store' });
      if (!res.ok) return;
      const remote = await res.json();
      if (!Array.isArray(remote.tenants) || !remote.tenants.length) return;
      const byIdMap = new Map(remote.tenants.map(t => [t.id, t]));
      const merged = db.tenants.map(t => byIdMap.has(t.id) ? { ...byIdMap.get(t.id), ...t, leaseEnd: t.leaseEnd || byIdMap.get(t.id).leaseEnd } : t);
      remote.tenants.forEach(rt => {
        if (!merged.some(t => t.id === rt.id)) merged.push(rt);
      });
      db.tenants = merged;
      REPMS_STORE.save(db);
    } catch {
      // Offline or file:// fallback: enrichTenant handles all defaults safely.
    }
  }

  function syncPropertySelects(db, tenants) {
    const propNames = [...new Set([
      ...(db.properties || []).map(p => p.name),
      ...tenants.map(t => t.property)
    ].filter(Boolean))];

    if (propFilter) {
      const prev = propFilter.value || 'all';
      propFilter.innerHTML = '<option value="all">All Properties</option>' +
        propNames.map(n => `<option value="${esc(n)}">${esc(n)}</option>`).join('');
      propFilter.value = propNames.includes(prev) ? prev : 'all';
    }

    const modalSelect = byId('addTenantPropertySelect');
    if (modalSelect) {
      const prev = modalSelect.value;
      modalSelect.innerHTML = '<option value="">Select property</option>' +
        propNames.map(n => `<option value="${esc(n)}">${esc(n)}</option>`).join('');
      if (propNames.includes(prev)) modalSelect.value = prev;
    }
  }

  function getFilteredTenants() {
    const db = REPMS_STORE.read();
    const all = (db.tenants || []).map(t => enrichTenant(t, db));
    syncPropertySelects(db, all);

    const q = (searchInput?.value || '').trim().toLowerCase();
    const prop = propFilter?.value || 'all';
    const status = statusFilter?.value || 'all';
    const cls = classFilter?.value || 'all';

    const filtered = all.filter(t => {
      const matchesQ = !q || `${t.id} ${t.name} ${t.category} ${t.property} ${t.unit} ${t.email}`.toLowerCase().includes(q);
      const matchesProp = prop === 'all' || t.property === prop;
      const matchesStatus = status === 'all' || t.paymentStatus === status || (status === 'Expiring Soon' && daysUntil(t.leaseEnd) >= 0 && daysUntil(t.leaseEnd) <= 60);
      const matchesClass = cls === 'all' || t.assetClass.toLowerCase() === cls.toLowerCase();
      return matchesQ && matchesProp && matchesStatus && matchesClass;
    });

    return { db, all, filtered };
  }

  function renderKPIs(all) {
    const total = all.length;
    const activeCount = all.filter(t => t.paymentStatus === 'Active').length;
    const delinquentCount = all.filter(t => t.paymentStatus === '30+ Days Delinquent').length;
    const graceCount = all.filter(t => t.paymentStatus === 'Grace Period').length;
    const expiringCount = all.filter(t => t.paymentStatus === 'Expiring Soon' || (daysUntil(t.leaseEnd) >= 0 && daysUntil(t.leaseEnd) <= 60)).length;
    const totalMonthlyRent = all.reduce((s, t) => s + Number(t.monthlyRent || 0), 0);
    const delinquencyPct = total ? ((delinquentCount / total) * 100).toFixed(1) : '0.0';

    const avgTenureYears = total
      ? (all.reduce((s, t) => {
          const start = new Date((t.leaseStart || '2024-01-01') + 'T00:00:00');
          return s + Math.max(0.2, (Date.now() - start) / (365.25 * 86400000));
        }, 0) / total).toFixed(1)
      : '0.0';

    if (byId('kpiTotalTenants')) byId('kpiTotalTenants').textContent = total.toLocaleString('en-US');
    if (byId('kpiTotalTenantsTrend')) byId('kpiTotalTenantsTrend').innerHTML = `<i class="bi bi-arrow-up-right"></i> ${activeCount} current · ${shortMoney(totalMonthlyRent)}/mo`;
    if (byId('kpiDelinquencyRate')) byId('kpiDelinquencyRate').textContent = `${delinquencyPct}%`;
    if (byId('kpiDelinquencyTrend')) {
      byId('kpiDelinquencyTrend').className = `rep-kpi__trend ${delinquentCount ? 'text-danger' : 'text-success'}`;
      byId('kpiDelinquencyTrend').textContent = `${delinquentCount} overdue · ${graceCount} grace period`;
    }
    if (byId('kpiExpiringSoon')) byId('kpiExpiringSoon').textContent = expiringCount;
    if (byId('kpiExpiringTrend')) byId('kpiExpiringTrend').textContent = expiringCount ? `${expiringCount} renewal action needed` : 'All leases > 60 days';
    if (byId('kpiAvgTenure')) byId('kpiAvgTenure').textContent = `${avgTenureYears} Years`;
    if (byId('kpiAvgTenureTrend')) byId('kpiAvgTenureTrend').textContent = `${total ? Math.round(((total - delinquentCount) / total) * 100) : 100}% standing`;
    if (byId('tenantActiveBadge')) byId('tenantActiveBadge').textContent = `${activeCount} Current`;
  }

  function populateDrawer(tenant, db) {
    if (!tenant) return;
    activeTenantId = tenant.id;
    const init = initials(tenant.name).toUpperCase();
    byId('tenantProfileDrawerLabel').textContent = tenant.name;
    byId('drawerTenantLocation').textContent = `${tenant.property} — ${tenant.unit}`;
    byId('drawerTenantAvatar').textContent = init;
    byId('drawerTenantTitle').textContent = tenant.name;
    byId('drawerTenantStatus').innerHTML = statusBadge(tenant.paymentStatus);
    byId('drawerTenantPhone').textContent = tenant.phone;
    byId('drawerTenantEmail').textContent = tenant.email;
    byId('drawerBillingContact').textContent = `Billing Contact: ${tenant.billingContact}`;
    byId('drawerEmergencyContact').textContent = `Emergency Contact: ${tenant.emergencyContact}`;
    byId('drawerLeaseStart').textContent = formatFullDate(tenant.leaseStart);
    byId('drawerLeaseEnd').textContent = formatFullDate(tenant.leaseEnd);
    byId('drawerSqft').textContent = `${Number(tenant.sqft || 0).toLocaleString('en-US')} sq ft`;
    byId('drawerDeposit').textContent = money(tenant.escrowBalance);
    byId('drawerRenewalOption').textContent = tenant.renewalOption;

    const ledgerRows = [...tenant.paymentHistory];
    (db.rentRoll || []).filter(r => r.tenant === tenant.name).forEach(r => {
      ledgerRows.unshift({
        month: formatFullDate(r.dueDate),
        amount: r.totalDue || r.rent || tenant.monthlyRent,
        status: r.status || 'Paid'
      });
    });

    byId('drawerPaymentLedgerBody').innerHTML = ledgerRows.slice(0, 6).map(item => {
      const cls = item.status === 'Paid' ? 'bg-success-subtle text-success'
        : item.status === 'Overdue' ? 'bg-danger-subtle text-danger'
        : 'bg-warning-subtle text-warning';
      return `<tr>
        <td>${esc(item.month)}</td>
        <td class="font-mono">${money(item.amount)}</td>
        <td><span class="badge ${cls}">${esc(item.status)}</span></td>
      </tr>`;
    }).join('') || '<tr><td colspan="3" class="text-muted small">No ledger records yet.</td></tr>';

    const orders = (db.workOrders || []).filter(w =>
      w.property === tenant.property || String(w.unit || '').toLowerCase() === String(tenant.unit || '').toLowerCase()
    );
    const maintBox = byId('drawerMaintenanceBox');
    if (orders.length) {
      const w = orders[0];
      const wCls = w.status === 'Resolved' || w.status === 'Completed' ? 'bg-success-subtle text-success' : 'bg-warning-subtle text-warning';
      maintBox.innerHTML = `<div class="fw-semibold">${esc(w.issue)}</div>
        <div class="text-muted small">Work Order #${esc(w.id)} · ${esc(w.unit)}</div>
        <span class="badge ${wCls} mt-2">${esc(w.status)}</span>`;
    } else {
      maintBox.innerHTML = '<div class="text-muted small">No open maintenance requests for this unit.</div>';
    }
  }

  function renderPagination(totalFiltered, totalPages) {
    const startIdx = totalFiltered ? (currentPage - 1) * PAGE_SIZE + 1 : 0;
    const endIdx = Math.min(currentPage * PAGE_SIZE, totalFiltered);
    if (byId('tenantPaginationInfo')) {
      byId('tenantPaginationInfo').textContent = totalFiltered
        ? `Showing ${startIdx}–${endIdx} of ${totalFiltered} tenants`
        : 'Showing 0 tenants';
    }
    const nav = byId('tenantPaginationControls');
    if (!nav) return;

    const items = [];
    items.push(`<li class="page-item ${currentPage <= 1 ? 'disabled' : ''}">
      <a class="page-link" href="#" data-page="${currentPage - 1}">Previous</a>
    </li>`);
    for (let p = 1; p <= totalPages; p++) {
      items.push(`<li class="page-item ${p === currentPage ? 'active' : ''}">
        <a class="page-link" href="#" data-page="${p}">${p}</a>
      </li>`);
    }
    items.push(`<li class="page-item ${currentPage >= totalPages ? 'disabled' : ''}">
      <a class="page-link" href="#" data-page="${currentPage + 1}">Next</a>
    </li>`);
    nav.innerHTML = items.join('');
  }

  function render() {
    const { db, all, filtered } = getFilteredTenants();
    renderKPIs(all);

    const totalPages = Math.max(1, Math.ceil(filtered.length / PAGE_SIZE));
    if (currentPage > totalPages) currentPage = totalPages;
    const pageRows = filtered.slice((currentPage - 1) * PAGE_SIZE, currentPage * PAGE_SIZE);

    if (byId('tenantTableSubtitle')) {
      byId('tenantTableSubtitle').textContent = `${filtered.length} of ${all.length} tenant records shown`;
    }

    if (tableBody) {
      tableBody.innerHTML = pageRows.length ? pageRows.map(t => {
        const days = daysUntil(t.leaseEnd);
        const daysText = days < 0
          ? `<small class="text-danger">Expired ${Math.abs(days)}d ago</small>`
          : days <= 60
          ? `<small class="text-danger fw-medium">${days} days remaining</small>`
          : `<small class="text-muted">${days} days remaining</small>`;
        const avatarStyle = t.paymentStatus === '30+ Days Delinquent' ? 'bg-danger-subtle text-danger'
          : t.paymentStatus === 'Grace Period' ? 'bg-warning-subtle text-warning'
          : 'bg-primary-subtle text-primary';

        return `<tr data-tenant-id="${esc(t.id)}">
          <td class="px-4">
            <div class="d-flex align-items-center gap-3">
              <div class="rounded-circle ${avatarStyle} d-flex align-items-center justify-content-center fw-bold" style="width:38px;height:38px;">
                ${esc(initials(t.name).toUpperCase())}
              </div>
              <div>
                <div class="fw-semibold">${esc(t.name)}</div>
                <div class="text-muted small">${esc(t.category)}</div>
              </div>
            </div>
          </td>
          <td>${esc(t.property)} — ${esc(t.unit)}</td>
          <td><span class="badge ${CLASS_BADGE[t.assetClass] || 'bg-secondary-subtle text-secondary'}">${esc(t.assetClass)}</span></td>
          <td>
            <div>${esc(formatShortTerm(t.leaseStart, t.leaseEnd))}</div>
            ${daysText}
          </td>
          <td class="font-mono">${money(t.monthlyRent)} / mo</td>
          <td>${statusBadge(t.paymentStatus)}</td>
          <td class="font-mono">${money(t.escrowBalance)}</td>
          <td class="px-4 text-end">
            <div class="d-inline-flex gap-1">
              <button type="button" class="btn btn-sm btn-outline-primary" data-action="view" data-tenant-id="${esc(t.id)}" data-bs-toggle="offcanvas" data-bs-target="#tenantProfileDrawer" title="View Profile">
                <i class="bi bi-eye"></i>
              </button>
              <div class="dropdown d-inline-block">
                <button type="button" class="btn btn-sm btn-outline-secondary" data-bs-toggle="dropdown" aria-expanded="false" title="Tenant Actions">
                  <i class="bi bi-three-dots"></i>
                </button>
                <ul class="dropdown-menu dropdown-menu-end shadow-sm">
                  <li><button type="button" class="dropdown-item" data-action="mark-paid" data-tenant-id="${esc(t.id)}"><i class="bi bi-check-circle text-success me-2"></i>Mark Paid & Log Rent</button></li>
                  <li><button type="button" class="dropdown-item" data-action="set-status" data-status="Grace Period" data-tenant-id="${esc(t.id)}"><i class="bi bi-clock text-warning me-2"></i>Set Grace Period</button></li>
                  <li><button type="button" class="dropdown-item" data-action="set-status" data-status="30+ Days Delinquent" data-tenant-id="${esc(t.id)}"><i class="bi bi-exclamation-triangle text-danger me-2"></i>Flag Delinquent</button></li>
                  <li><hr class="dropdown-divider"></li>
                  <li><button type="button" class="dropdown-item text-danger" data-action="delete" data-tenant-id="${esc(t.id)}"><i class="bi bi-trash me-2"></i>Remove Tenant</button></li>
                </ul>
              </div>
            </div>
          </td>
        </tr>`;
      }).join('') : '<tr><td colspan="8" class="text-center py-5 text-muted">No tenants match the current filters.</td></tr>';
    }

    renderPagination(filtered.length, totalPages);

    if (activeTenantId) {
      const current = all.find(t => t.id === activeTenantId);
      if (current) populateDrawer(current, db);
    }
  }

  [searchInput, propFilter, statusFilter, classFilter].forEach(el => {
    el?.addEventListener(el === searchInput ? 'input' : 'change', () => {
      currentPage = 1;
      render();
    });
  });

  byId('resetTenantFiltersBtn')?.addEventListener('click', () => {
    if (searchInput) searchInput.value = '';
    if (propFilter) propFilter.selectedIndex = 0;
    if (statusFilter) statusFilter.selectedIndex = 0;
    if (classFilter) classFilter.selectedIndex = 0;
    currentPage = 1;
    render();
  });

  byId('tenantPaginationControls')?.addEventListener('click', (e) => {
    const link = e.target.closest('[data-page]');
    if (!link) return;
    e.preventDefault();
    const targetPage = Number(link.dataset.page);
    if (targetPage >= 1) {
      currentPage = targetPage;
      render();
    }
  });

  byId('exportTenantsBtn')?.addEventListener('click', () => {
    const { filtered } = getFilteredTenants();
    csv('repms-tenants.csv', [
      ['ID', 'Tenant', 'Asset Class', 'Property', 'Unit', 'Lease Start', 'Lease End', 'Monthly Rent', 'Status', 'Escrow'],
      ...filtered.map(t => [t.id, t.name, t.assetClass, t.property, t.unit, t.leaseStart, t.leaseEnd, t.monthlyRent, t.paymentStatus, t.escrowBalance])
    ]);
    toast('Tenant directory exported!');
  });

  tableBody?.addEventListener('click', (e) => {
    const trigger = e.target.closest('[data-action]');
    if (!trigger) return;
    const action = trigger.dataset.action;
    const id = trigger.dataset.tenantId;
    const db = REPMS_STORE.read();
    const idx = db.tenants.findIndex(t => t.id === id);
    if (idx === -1) return;

    if (action === 'view') {
      populateDrawer(enrichTenant(db.tenants[idx], db), db);
      return;
    }

    if (action === 'mark-paid') {
      const t = enrichTenant(db.tenants[idx], db);
      t.paymentStatus = 'Active';
      const nowLabel = new Date().toLocaleDateString('en-US', { month: 'short', year: 'numeric' });
      t.paymentHistory = [{ month: nowLabel, amount: t.monthlyRent, status: 'Paid' }, ...t.paymentHistory].slice(0, 6);
      db.tenants[idx] = t;
      db.rentRoll = [
        {
          invoiceId: 'INV-' + Date.now().toString().slice(-4),
          property: t.property,
          tenant: t.name,
          totalDue: t.monthlyRent,
          dueDate: new Date().toISOString().slice(0, 10),
          status: 'Paid'
        },
        ...(db.rentRoll || [])
      ];
      REPMS_STORE.save(db, {
        property: t.property,
        icon: 'bi-cash-stack text-success',
        event: `Payment Logged: ${t.name}`,
        status: 'Paid',
        badge: 'success',
        time: 'Just now'
      });
      toast(`Payment recorded for ${t.name}!`);
      return;
    }

    if (action === 'set-status') {
      const nextStatus = trigger.dataset.status;
      db.tenants[idx].paymentStatus = nextStatus;
      REPMS_STORE.save(db, {
        property: db.tenants[idx].property,
        icon: 'bi-exclamation-circle text-warning',
        event: `${db.tenants[idx].name} marked ${nextStatus}`,
        status: nextStatus,
        badge: nextStatus === 'Grace Period' ? 'warning' : 'danger',
        time: 'Just now'
      });
      toast(`${db.tenants[idx].name} updated to ${nextStatus}.`);
      return;
    }

    if (action === 'delete') {
      const removed = db.tenants.splice(idx, 1)[0];
      if (activeTenantId === id) activeTenantId = null;
      REPMS_STORE.save(db, {
        property: removed.property,
        icon: 'bi-person-dash text-danger',
        event: `Tenant Removed: ${removed.name}`,
        status: 'Archived',
        badge: 'secondary',
        time: 'Just now'
      });
      toast(`${removed.name} removed from directory.`);
    }
  });

  function getActiveDrawerTenant() {
    const db = REPMS_STORE.read();
    const raw = db.tenants.find(t => t.id === activeTenantId);
    return raw ? { db, tenant: enrichTenant(raw, db) } : null;
  }

  byId('drawerRemindBtn')?.addEventListener('click', () => {
    const res = getActiveDrawerTenant();
    if (!res) return;
    REPMS_STORE.properties.addActivity(res.tenant.property, `Payment reminder sent to ${res.tenant.name}`, 'Reminder Sent', 'info');
    toast(`Payment reminder sent to ${res.tenant.email}`);
  });

  byId('drawerNoticeBtn')?.addEventListener('click', () => {
    const res = getActiveDrawerTenant();
    if (!res) return;
    REPMS_STORE.properties.addActivity(res.tenant.property, `Formal notice issued to ${res.tenant.name}`, 'Notice Issued', 'warning');
    toast(`Formal notice logged for ${res.tenant.name}`, 'warning');
  });

  byId('drawerRenewBtn')?.addEventListener('click', () => {
    const res = getActiveDrawerTenant();
    if (!res) return;
    const { db, tenant } = res;
    const start = new Date(tenant.leaseEnd + 'T00:00:00');
    start.setDate(start.getDate() + 1);
    const end = new Date(start);
    end.setFullYear(end.getFullYear() + 3);
    const newLease = {
      id: 'LSE-' + String((db.leases?.length || 0) + 1).padStart(3, '0'),
      tenantName: tenant.name,
      property: tenant.property,
      unit: tenant.unit,
      assetClass: tenant.assetClass,
      stage: 'renewal',
      startDate: start.toISOString().slice(0, 10),
      endDate: end.toISOString().slice(0, 10),
      monthlyRent: Math.round(tenant.monthlyRent * 1.035),
      securityDeposit: tenant.escrowBalance,
      escalationType: 'Fixed Annual %',
      escalationRate: 3.5,
      effectiveDate: start.toISOString().slice(0, 10),
      noticeDeadline: new Date().toISOString().slice(0, 10),
      escalationStatus: 'Pending Review',
      signerName: tenant.billingContact,
      executionDate: 'Renewal Draft',
      notes: `Auto-drafted renewal from Tenant Profile (${tenant.id}).`
    };
    db.leases = [newLease, ...(db.leases || [])];
    REPMS_STORE.save(db, {
      property: tenant.property,
      icon: 'bi-arrow-repeat text-success',
      event: `Renewal Lease Drafted: ${tenant.name}`,
      status: 'Renewal',
      badge: 'info',
      time: 'Just now'
    });
    toast(`Renewal lease ${newLease.id} added to Lease Hub!`);
  });

  byId('drawerDownloadBtn')?.addEventListener('click', () => {
    const res = getActiveDrawerTenant();
    if (!res) return;
    const { tenant } = res;
    const content = [
      `REPMS TENANT DOSSIER — ${tenant.id}`,
      `==========================================`,
      `Tenant Name:       ${tenant.name}`,
      `Asset Class:       ${tenant.assetClass} (${tenant.category})`,
      `Property & Unit:   ${tenant.property} — ${tenant.unit} (${tenant.sqft} sq ft)`,
      `Status:            ${tenant.paymentStatus}`,
      `Monthly Rent:      ${money(tenant.monthlyRent)}`,
      `Deposit Escrow:    ${money(tenant.escrowBalance)}`,
      `Lease Term:        ${tenant.leaseStart} to ${tenant.leaseEnd}`,
      `Email / Phone:     ${tenant.email} | ${tenant.phone}`,
      `Billing Contact:   ${tenant.billingContact}`,
      `Emergency Contact: ${tenant.emergencyContact}`,
      `Renewal Option:    ${tenant.renewalOption}`,
      ``,
      `RECENT PAYMENT HISTORY`,
      ...tenant.paymentHistory.map(p => `- ${p.month}: ${money(p.amount)} (${p.status})`)
    ].join('\n');
    const url = URL.createObjectURL(new Blob([content], { type: 'text/plain' }));
    const a = document.createElement('a');
    a.href = url;
    a.download = `${tenant.id}-${tenant.name.toLowerCase().replace(/[^a-z0-9]+/g, '-')}.txt`;
    a.click();
    URL.revokeObjectURL(url);
    toast('Tenant dossier downloaded!');
  });

  byId('addTenantForm')?.addEventListener('submit', (e) => {
    e.preventDefault();
    const d = Object.fromEntries(new FormData(e.currentTarget));
    if (!d.name?.trim() || !d.property || !d.unit?.trim()) {
      toast('Please fill tenant name, property, and unit.', 'danger');
      return;
    }
    const db = REPMS_STORE.read();
    const rent = Number(d.monthlyRent) || 0;
    const escrow = Number(d.escrowBalance) || rent * 2;
    const newTenant = {
      id: 'TEN-' + String(101 + (db.tenants?.length || 0)),
      name: d.name.trim(),
      assetClass: d.assetClass || 'Commercial',
      category: `${d.assetClass || 'Commercial'} Tenant`,
      email: d.email?.trim() || '',
      phone: d.phone?.trim() || '',
      property: d.property,
      unit: d.unit.trim(),
      sqft: Number(d.sqft) || 2200,
      leaseStart: d.leaseStart || new Date().toISOString().slice(0, 10),
      leaseEnd: d.leaseEnd || '2028-12-31',
      monthlyRent: rent,
      escrowBalance: escrow,
      paymentStatus: 'Active',
      billingContact: d.name.trim(),
      emergencyContact: [d.emergencyName?.trim(), d.emergencyPhone?.trim()].filter(Boolean).join(' ') || 'On File',
      renewalOption: 'Standard 3-year renewal option',
      paymentHistory: [{ month: 'Nov 2026', amount: rent, status: 'Paid' }]
    };

    db.tenants = [newTenant, ...(db.tenants || [])];
    REPMS_STORE.save(db, {
      property: newTenant.property,
      icon: 'bi-person-plus text-info',
      event: `New Tenant: ${newTenant.name}`,
      status: 'Onboarded',
      badge: 'success',
      time: 'Just now'
    });
    currentPage = 1;
    e.currentTarget.reset();
    modal('addTenantModal', false);
    toast(`Tenant ${newTenant.name} added!`);
  });

  render();
  window.addEventListener('repms:change', render);
  REPMS_STORE.ready.then(async () => {
    await hydrateFromDbJsonIfStale();
    render();
  });
})();
