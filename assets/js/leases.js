// Dev 2 (Shikhar): Lease Lifecycle & Escalation Hub (reads db.json via REPMS_STORE)
(function () {
  const { byId, esc, money, shortMoney, modal, csv, toast } = window.repms;
  const PAGE_SIZE = 6;
  let activeStage = 'all';
  let currentPage = 1;
  let activeLeaseId = null;
  let hydrationAttempted = false;

  const STAGE_ORDER = ['draft', 'legal', 'signature', 'active', 'renewal', 'expired'];
  const STAGE_META = {
    draft:     { label: 'Draft', badge: 'bg-secondary-subtle text-secondary', docLabel: 'DRAFT' },
    legal:     { label: 'Legal Review', badge: 'bg-warning-subtle text-warning', docLabel: 'LEGAL REVIEW' },
    signature: { label: 'Signature Pending', badge: 'bg-info-subtle text-info', docLabel: 'SIGNATURE PENDING' },
    active:    { label: 'Active Executed', badge: 'bg-success-subtle text-success', docLabel: 'EXECUTED' },
    renewal:   { label: 'Renewal Review', badge: 'bg-warning-subtle text-warning', docLabel: 'RENEWAL REVIEW' },
    expired:   { label: 'Expired / M-to-M', badge: 'bg-danger-subtle text-danger', docLabel: 'EXPIRED' }
  };

  const MONTH_NAMES = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec'];

  function daysUntil(dateStr) {
    if (!dateStr || !/^\d{4}-\d{2}-\d{2}$/.test(dateStr)) return 365;
    return Math.ceil((new Date(dateStr + 'T00:00:00') - Date.now()) / 86400000);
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

  function enrichLease(raw, db) {
    const tenant = (db.tenants || []).find(t => t.name === raw.tenantName);
    const propName = raw.property || tenant?.property || 'Skyline Executive Tower';
    const prop = (db.properties || []).find(p => p.name === propName);
    const assetClass = raw.assetClass
      || tenant?.assetClass
      || (prop?.assetClass ? prop.assetClass[0].toUpperCase() + prop.assetClass.slice(1) : 'Commercial');
    const rent = Number(raw.monthlyRent || 0);
    const rate = Number(raw.escalationRate ?? 3.5);
    const projectedRent = Math.round(rent * (1 + rate / 100));
    const stage = STAGE_ORDER.includes(raw.stage) ? raw.stage : 'active';

    return {
      ...raw,
      property: propName,
      unit: raw.unit || tenant?.unit || 'Suite 101',
      assetClass,
      stage,
      startDate: raw.startDate || tenant?.leaseStart || '2024-01-01',
      endDate: raw.endDate || '2027-12-31',
      monthlyRent: rent,
      securityDeposit: Number(raw.securityDeposit ?? rent * 2),
      escalationType: raw.escalationType || 'Fixed Annual %',
      escalationRate: rate,
      projectedRent,
      bumpAmount: projectedRent - rent,
      effectiveDate: raw.effectiveDate || '2027-01-01',
      noticeDeadline: raw.noticeDeadline || '2026-12-01',
      escalationStatus: raw.escalationStatus || 'Pending Review',
      signerName: raw.signerName || tenant?.billingContact || raw.tenantName,
      executionDate: raw.executionDate || (stage === 'active' ? '2024-01-01' : STAGE_META[stage].label),
      notes: raw.notes || 'Standard commercial lease provisions apply.'
    };
  }

  async function hydrateFromDbJsonIfStale() {
    if (hydrationAttempted) return;
    hydrationAttempted = true;
    const db = REPMS_STORE.read();
    const looksStale = (db.leases || []).length <= 2 && (db.leases || []).every(l => l.escalationRate === undefined);
    if (!looksStale) return;
    try {
      const res = await fetch('../db.json', { cache: 'no-store' });
      if (!res.ok) return;
      const remote = await res.json();
      if (!Array.isArray(remote.leases) || !remote.leases.length) return;
      const byIdMap = new Map(remote.leases.map(l => [l.id, l]));
      const merged = (db.leases || []).map(l => byIdMap.has(l.id) ? { ...byIdMap.get(l.id), ...l, escalationRate: l.escalationRate ?? byIdMap.get(l.id).escalationRate } : l);
      remote.leases.forEach(rl => {
        if (!merged.some(l => l.id === rl.id)) merged.push(rl);
      });
      db.leases = merged;
      REPMS_STORE.save(db);
    } catch {
      // Fallback gracefully when running without HTTP server
    }
  }

  function syncModalSelects(db) {
    const tenantSelect = byId('leaseTenantSelect');
    if (tenantSelect) {
      const prev = tenantSelect.value;
      const names = [...new Set([...(db.tenants || []).map(t => t.name), ...(db.leases || []).map(l => l.tenantName)].filter(Boolean))];
      tenantSelect.innerHTML = '<option value="">Select tenant</option>' +
        names.map(n => `<option value="${esc(n)}">${esc(n)}</option>`).join('');
      if (names.includes(prev)) tenantSelect.value = prev;
    }

    const propSelect = byId('leasePropertySelect');
    if (propSelect) {
      const prev = propSelect.value;
      const names = [...new Set([...(db.properties || []).map(p => p.name), ...(db.leases || []).map(l => l.property)].filter(Boolean))];
      propSelect.innerHTML = '<option value="">Select property</option>' +
        names.map(n => `<option value="${esc(n)}">${esc(n)}</option>`).join('');
      if (names.includes(prev)) propSelect.value = prev;
    }
  }

  function renderKPIs(all, db) {
    const active = all.filter(l => l.stage === 'active');
    const escalations = all.filter(l => l.escalationRate > 0 && l.stage !== 'expired');
    const avgEsc = escalations.length
      ? (escalations.reduce((s, l) => s + l.escalationRate, 0) / escalations.length).toFixed(1)
      : '0.0';
    const renewals = all.filter(l => l.stage === 'renewal');
    const renewalArr = renewals.reduce((s, l) => s + l.monthlyRent * 12, 0);
    const expiring90 = all.filter(l => {
      const d = daysUntil(l.endDate);
      return d >= 0 && d <= 90;
    });
    const nonRenewed = expiring90.filter(l => l.stage !== 'active').length;
    const avgOcc = REPMS_STORE.properties.getDashboardSummary().avgOccupancy;

    if (byId('kpiActiveLeases')) byId('kpiActiveLeases').textContent = active.length.toLocaleString('en-US');
    if (byId('kpiActiveLeasesTrend')) byId('kpiActiveLeasesTrend').textContent = `${avgOcc}% portfolio occupancy`;
    if (byId('kpiEscalations')) byId('kpiEscalations').textContent = escalations.length;
    if (byId('kpiEscalationsTrend')) byId('kpiEscalationsTrend').textContent = `Avg +${avgEsc}% scheduled`;
    if (byId('kpiNegotiations')) byId('kpiNegotiations').textContent = renewals.length;
    if (byId('kpiNegotiationsTrend')) byId('kpiNegotiationsTrend').textContent = `${shortMoney(renewalArr)} ARR at stake`;
    if (byId('kpiExpiring90')) byId('kpiExpiring90').textContent = expiring90.length;
    if (byId('kpiExpiring90Trend')) byId('kpiExpiring90Trend').textContent = `${nonRenewed} awaiting renewal`;
  }

  function renderPipeline(all) {
    document.querySelectorAll('#leasePipelineStages .lease-stage').forEach(btn => {
      const stage = btn.dataset.stage;
      const items = all.filter(l => l.stage === stage);
      const totalMonthly = items.reduce((s, l) => s + l.monthlyRent, 0);
      const isSelected = activeStage === stage;

      btn.classList.toggle('btn-primary', isSelected);
      btn.classList.toggle('btn-outline-secondary', !isSelected);

      const labelEl = btn.querySelector('.stage-label');
      const countEl = btn.querySelector('.stage-count');
      const valEl = btn.querySelector('.stage-value');
      if (labelEl) labelEl.className = `small stage-label ${isSelected ? '' : 'text-muted'}`;
      if (countEl) countEl.textContent = items.length;
      if (valEl) {
        valEl.className = `small stage-value ${isSelected ? 'opacity-75' : 'text-muted'}`;
        valEl.textContent = `${shortMoney(totalMonthly)}/mo`;
      }
    });

    const clearBtn = byId('clearStageFilterBtn');
    if (clearBtn) clearBtn.classList.toggle('d-none', activeStage === 'all');
  }

  function renderEscalations(all) {
    const escalations = all.filter(l => l.escalationRate > 0 && l.stage !== 'expired');
    if (byId('escalationCountBadge')) byId('escalationCountBadge').textContent = `${escalations.length} Upcoming`;

    const escBadge = (st) => {
      if (st === 'Executed') return 'bg-primary-subtle text-primary border border-primary';
      if (st === 'Notice Sent') return 'bg-success-subtle text-success border border-success';
      return 'bg-warning-subtle text-warning border border-warning';
    };

    const tbody = byId('escalationTableBody');
    if (!tbody) return;
    tbody.innerHTML = escalations.map(l => {
      const days = daysUntil(l.effectiveDate);
      const daysNote = days >= 0 ? `in ${days}d` : 'Effective';
      return `<tr data-lease-id="${esc(l.id)}">
        <td class="px-4">
          <div class="fw-semibold font-mono">#${esc(l.id)}</div>
          <div class="small text-muted">${esc(l.tenantName)}</div>
        </td>
        <td>${esc(l.property)} — ${esc(l.unit)}</td>
        <td>${esc(l.escalationType)} (${esc(l.escalationRate)}%)</td>
        <td class="font-mono">${money(l.monthlyRent)}</td>
        <td class="font-mono text-success">
          ${money(l.projectedRent)}
          <small class="d-block text-muted">+${money(l.bumpAmount)}/mo</small>
        </td>
        <td>
          <div>${esc(formatFullDate(l.effectiveDate))}</div>
          <small class="text-muted">${esc(daysNote)}</small>
        </td>
        <td>${esc(formatFullDate(l.noticeDeadline))}</td>
        <td class="px-4">
          <button type="button" class="btn btn-sm p-0 border-0 bg-transparent" data-action="cycle-escalation" data-lease-id="${esc(l.id)}" title="Click to advance escalation status">
            <span class="badge ${escBadge(l.escalationStatus)}">${esc(l.escalationStatus)}</span>
          </button>
        </td>
      </tr>`;
    }).join('') || '<tr><td colspan="8" class="text-center py-4 text-muted">No escalation clauses configured.</td></tr>';
  }

  function renderMasterRegister(all) {
    const filtered = activeStage === 'all' ? all : all.filter(l => l.stage === activeStage);
    const totalPages = Math.max(1, Math.ceil(filtered.length / PAGE_SIZE));
    if (currentPage > totalPages) currentPage = totalPages;
    const pageRows = filtered.slice((currentPage - 1) * PAGE_SIZE, currentPage * PAGE_SIZE);

    if (byId('masterLeaseSubtitle')) {
      byId('masterLeaseSubtitle').textContent = activeStage === 'all'
        ? 'Complete lease agreement inventory'
        : `Filtered by stage: ${STAGE_META[activeStage]?.label || activeStage}`;
    }
    if (byId('masterLeaseCountBadge')) {
      byId('masterLeaseCountBadge').textContent = `${filtered.length} ${filtered.length === 1 ? 'record' : 'records'}`;
    }

    const tbody = byId('masterLeaseTableBody');
    if (tbody) {
      tbody.innerHTML = pageRows.length ? pageRows.map(l => {
        const meta = STAGE_META[l.stage] || STAGE_META.active;
        const days = daysUntil(l.endDate);
        const daysBadge = days < 0
          ? '<small class="d-block text-danger">Expired</small>'
          : days <= 90
          ? `<small class="d-block text-warning">${days}d remaining</small>`
          : `<small class="d-block text-muted">${days}d remaining</small>`;
        const nextIdx = STAGE_ORDER.indexOf(l.stage) + 1;
        const canAdvance = nextIdx > 0 && nextIdx < STAGE_ORDER.length;

        return `<tr data-lease-id="${esc(l.id)}">
          <td class="px-4 font-mono">#${esc(l.id)}</td>
          <td>
            <div class="fw-semibold">${esc(l.tenantName)}</div>
            <div class="small text-muted">${esc(l.property)} — ${esc(l.unit)}</div>
          </td>
          <td>${esc(l.assetClass)}</td>
          <td>
            <div>${esc(formatShortTerm(l.startDate, l.endDate))}</div>
            ${daysBadge}
          </td>
          <td class="font-mono">${money(l.monthlyRent)}</td>
          <td>${esc(l.escalationType)} (${esc(l.escalationRate)}%)</td>
          <td><span class="badge ${meta.badge}">${esc(meta.label)}</span></td>
          <td class="px-4 text-end">
            <div class="d-inline-flex gap-1">
              <button type="button" class="btn btn-sm btn-outline-primary" data-action="view" data-lease-id="${esc(l.id)}" data-bs-toggle="modal" data-bs-target="#leaseDocumentModal">
                <i class="bi bi-file-earmark-text me-1"></i>View Agreement
              </button>
              ${canAdvance ? `<button type="button" class="btn btn-sm btn-outline-secondary" data-action="advance-stage" data-lease-id="${esc(l.id)}" title="Advance to ${esc(STAGE_META[STAGE_ORDER[nextIdx]].label)}">
                <i class="bi bi-arrow-right"></i>
              </button>` : ''}
            </div>
          </td>
        </tr>`;
      }).join('') : '<tr><td colspan="8" class="text-center py-4 text-muted">No leases in this stage.</td></tr>';
    }

    const startIdx = filtered.length ? (currentPage - 1) * PAGE_SIZE + 1 : 0;
    const endIdx = Math.min(currentPage * PAGE_SIZE, filtered.length);
    if (byId('leasePaginationInfo')) {
      byId('leasePaginationInfo').textContent = filtered.length
        ? `Showing ${startIdx}–${endIdx} of ${filtered.length} leases`
        : 'Showing 0 leases';
    }
    const nav = byId('leasePaginationControls');
    if (nav) {
      const items = [];
      items.push(`<li class="page-item ${currentPage <= 1 ? 'disabled' : ''}"><a class="page-link" href="#" data-page="${currentPage - 1}">Previous</a></li>`);
      for (let p = 1; p <= totalPages; p++) {
        items.push(`<li class="page-item ${p === currentPage ? 'active' : ''}"><a class="page-link" href="#" data-page="${p}">${p}</a></li>`);
      }
      items.push(`<li class="page-item ${currentPage >= totalPages ? 'disabled' : ''}"><a class="page-link" href="#" data-page="${currentPage + 1}">Next</a></li>`);
      nav.innerHTML = items.join('');
    }
  }

  function renderBottomPanels(all) {
    const exp90 = all.filter(l => {
      const d = daysUntil(l.endDate);
      return d >= 0 && d <= 90;
    }).length;
    const sigCount = all.filter(l => l.stage === 'signature').length;
    const legalCount = all.filter(l => l.stage === 'legal').length;
    const expiredCount = all.filter(l => l.stage === 'expired').length;

    const attentionEl = byId('attentionRequiredList');
    if (attentionEl) {
      attentionEl.innerHTML = `
        <div class="list-group-item bg-transparent px-0">
          <div class="d-flex justify-content-between">
            <div>
              <div class="fw-semibold">${exp90} ${exp90 === 1 ? 'lease' : 'leases'} expiring within 90 days</div>
              <div class="text-muted small">Renewal action required</div>
            </div>
            <span class="badge bg-danger-subtle text-danger">${exp90 ? 'High' : 'Clear'}</span>
          </div>
        </div>
        <div class="list-group-item bg-transparent px-0">
          <div class="d-flex justify-content-between">
            <div>
              <div class="fw-semibold">${sigCount} ${sigCount === 1 ? 'signature' : 'signatures'} pending</div>
              <div class="text-muted small">Documents awaiting execution</div>
            </div>
            <span class="badge bg-warning-subtle text-warning">${sigCount ? 'Pending' : 'Clear'}</span>
          </div>
        </div>
        <div class="list-group-item bg-transparent px-0">
          <div class="d-flex justify-content-between">
            <div>
              <div class="fw-semibold">${legalCount} ${legalCount === 1 ? 'agreement' : 'agreements'} in legal review · ${expiredCount} holdover</div>
              <div class="text-muted small">Awaiting legal or renewal sign-off</div>
            </div>
            <span class="badge bg-info-subtle text-info">Review</span>
          </div>
        </div>`;
    }

    const eventsEl = byId('upcomingLeaseEventsList');
    if (eventsEl) {
      const upcoming = all
        .filter(l => l.stage !== 'expired')
        .slice(0, 3);
      eventsEl.innerHTML = upcoming.map(l => {
        const icon = l.stage === 'renewal' ? 'bi-arrow-repeat text-success'
          : l.stage === 'signature' ? 'bi-file-earmark-check text-warning'
          : 'bi-calendar-event text-primary';
        const title = l.stage === 'renewal' ? 'Renewal Decision'
          : l.stage === 'signature' ? 'Agreement Signature'
          : 'Rent Escalation';
        const dt = l.stage === 'renewal' ? l.endDate : l.effectiveDate;
        return `<div class="list-group-item bg-transparent px-0">
          <div class="d-flex gap-3">
            <div class="fs-4"><i class="bi ${icon}"></i></div>
            <div>
              <div class="fw-semibold">${title}</div>
              <div class="text-muted small">${esc(l.tenantName)} · ${esc(formatFullDate(dt))}</div>
            </div>
          </div>
        </div>`;
      }).join('') || '<div class="text-muted small">No upcoming lease events.</div>';
    }
  }

  function populateDocumentModal(lease) {
    if (!lease) return;
    activeLeaseId = lease.id;
    const meta = STAGE_META[lease.stage] || STAGE_META.active;

    byId('leaseDocumentModalLabel').textContent = `Lease Agreement — ${lease.tenantName}`;
    byId('docModalSubtitle').textContent = `Agreement #${lease.id} · ${meta.label}`;
    byId('docAssetSubtitle').textContent = `${lease.assetClass} Lease Agreement`;
    byId('docStatusBadge').textContent = meta.docLabel;
    byId('docStatusBadge').className = `badge ${meta.badge} border`;
    byId('docAgreementId').textContent = `#${lease.id}`;
    byId('docExecutionDate').textContent = formatFullDate(lease.executionDate);
    byId('docTenantName').textContent = lease.tenantName;
    byId('docPremisesTerm').textContent = `The landlord leases the premises located at ${lease.property} — ${lease.unit} to ${lease.tenantName} for the contractual term beginning ${formatFullDate(lease.startDate)} and ending ${formatFullDate(lease.endDate)}.`;
    byId('docRentDeposit').textContent = `The monthly base rent shall be ${money(lease.monthlyRent)}. The tenant shall maintain a security deposit of ${money(lease.securityDeposit)} according to the terms of this agreement.`;
    byId('docEscalationClause').textContent = `Base rent shall adjust via ${lease.escalationType} at ${lease.escalationRate}% annually (projected ${money(lease.projectedRent)}/mo effective ${formatFullDate(lease.effectiveDate)}).`;
    byId('docNotes').textContent = lease.notes;
    byId('docTenantSigner').textContent = lease.signerName;
    byId('docTenantSignedDate').textContent = lease.stage === 'active' || lease.stage === 'renewal'
      ? `Digitally signed · ${formatFullDate(lease.executionDate)}`
      : `Status: ${meta.label}`;

    const amendForm = byId('docAmendForm');
    if (amendForm) {
      amendForm.monthlyRent.value = lease.monthlyRent;
      amendForm.endDate.value = lease.endDate;
      amendForm.escalationRate.value = lease.escalationRate;
      amendForm.stage.value = lease.stage;
    }
    byId('docAmendBox')?.classList.add('d-none');
  }

  function render() {
    const db = REPMS_STORE.read();
    syncModalSelects(db);
    const all = (db.leases || []).map(l => enrichLease(l, db));

    renderKPIs(all, db);
    renderPipeline(all);
    renderEscalations(all);
    renderMasterRegister(all);
    renderBottomPanels(all);

    if (activeLeaseId) {
      const current = all.find(l => l.id === activeLeaseId);
      if (current) populateDocumentModal(current);
    }
  }

  byId('leasePipelineStages')?.addEventListener('click', (e) => {
    const btn = e.target.closest('.lease-stage');
    if (!btn) return;
    const stage = btn.dataset.stage;
    activeStage = activeStage === stage ? 'all' : stage;
    currentPage = 1;
    render();
  });

  byId('clearStageFilterBtn')?.addEventListener('click', () => {
    activeStage = 'all';
    currentPage = 1;
    render();
  });

  byId('leasePaginationControls')?.addEventListener('click', (e) => {
    const link = e.target.closest('[data-page]');
    if (!link) return;
    e.preventDefault();
    const p = Number(link.dataset.page);
    if (p >= 1) {
      currentPage = p;
      render();
    }
  });

  byId('escalationTableBody')?.addEventListener('click', (e) => {
    const btn = e.target.closest('[data-action="cycle-escalation"]');
    if (!btn) return;
    const db = REPMS_STORE.read();
    const lease = (db.leases || []).find(l => l.id === btn.dataset.leaseId);
    if (!lease) return;
    const order = ['Pending Review', 'Notice Sent', 'Executed'];
    const cur = lease.escalationStatus || 'Pending Review';
    lease.escalationStatus = order[(order.indexOf(cur) + 1) % order.length];
    REPMS_STORE.save(db, {
      property: lease.property || 'Portfolio',
      icon: 'bi-graph-up-arrow text-warning',
      event: `Escalation ${lease.id}: ${lease.escalationStatus}`,
      status: lease.escalationStatus,
      badge: lease.escalationStatus === 'Executed' ? 'success' : 'info',
      time: 'Just now'
    });
    toast(`Escalation marked ${lease.escalationStatus}`);
  });

  byId('masterLeaseTableBody')?.addEventListener('click', (e) => {
    const btn = e.target.closest('[data-action]');
    if (!btn) return;
    const db = REPMS_STORE.read();
    const raw = (db.leases || []).find(l => l.id === btn.dataset.leaseId);
    if (!raw) return;

    if (btn.dataset.action === 'view') {
      populateDocumentModal(enrichLease(raw, db));
      return;
    }

    if (btn.dataset.action === 'advance-stage') {
      const idx = STAGE_ORDER.indexOf(raw.stage || 'active');
      if (idx >= 0 && idx < STAGE_ORDER.length - 1) {
        const next = STAGE_ORDER[idx + 1];
        raw.stage = next;
        if (next === 'active' && (!raw.executionDate || raw.executionDate === 'Draft' || raw.executionDate === 'Pending Signature')) {
          raw.executionDate = new Date().toISOString().slice(0, 10);
        }
        REPMS_STORE.save(db, {
          property: raw.property || 'Portfolio',
          icon: 'bi-file-earmark-check text-primary',
          event: `Lease #${raw.id} moved to ${STAGE_META[next].label}`,
          status: STAGE_META[next].label,
          badge: next === 'active' ? 'success' : 'info',
          time: 'Just now'
        });
        toast(`Lease #${raw.id} advanced to ${STAGE_META[next].label}`);
      }
    }
  });

  byId('exportLeasesBtn')?.addEventListener('click', () => {
    const db = REPMS_STORE.read();
    const all = (db.leases || []).map(l => enrichLease(l, db));
    csv('repms-leases.csv', [
      ['Lease ID', 'Tenant', 'Property', 'Unit', 'Asset Class', 'Stage', 'Start Date', 'End Date', 'Monthly Rent', 'Escalation %', 'Security Deposit'],
      ...all.map(l => [l.id, l.tenantName, l.property, l.unit, l.assetClass, STAGE_META[l.stage].label, l.startDate, l.endDate, l.monthlyRent, l.escalationRate, l.securityDeposit])
    ]);
    toast('Leases register exported!');
  });

  byId('docPrintBtn')?.addEventListener('click', () => {
    window.print();
  });

  byId('docDownloadBtn')?.addEventListener('click', () => {
    const db = REPMS_STORE.read();
    const raw = (db.leases || []).find(l => l.id === activeLeaseId);
    if (!raw) return;
    const l = enrichLease(raw, db);
    const content = [
      `REPMS ENTERPRISE — LEASE AGREEMENT #${l.id}`,
      `=================================================`,
      `Status:           ${STAGE_META[l.stage].label}`,
      `Landlord:         REPMS Enterprise`,
      `Tenant:           ${l.tenantName}`,
      `Premises:         ${l.property} — ${l.unit} (${l.assetClass})`,
      `Term:             ${l.startDate} to ${l.endDate}`,
      `Monthly Rent:     ${money(l.monthlyRent)}`,
      `Security Deposit: ${money(l.securityDeposit)}`,
      `Escalation:       ${l.escalationType} @ ${l.escalationRate}% (Projected ${money(l.projectedRent)}/mo)`,
      `Signer:           ${l.signerName}`,
      `Notes:            ${l.notes}`
    ].join('\n');
    const url = URL.createObjectURL(new Blob([content], { type: 'text/plain' }));
    const a = document.createElement('a');
    a.href = url;
    a.download = `Agreement-${l.id}.txt`;
    a.click();
    URL.revokeObjectURL(url);
    toast(`Downloaded Agreement-${l.id}.txt`);
  });

  byId('docAmendToggleBtn')?.addEventListener('click', () => {
    byId('docAmendBox')?.classList.toggle('d-none');
  });

  byId('docAmendForm')?.addEventListener('submit', (e) => {
    e.preventDefault();
    const d = Object.fromEntries(new FormData(e.currentTarget));
    const db = REPMS_STORE.read();
    const lease = (db.leases || []).find(l => l.id === activeLeaseId);
    if (!lease) return;
    lease.monthlyRent = Number(d.monthlyRent) || lease.monthlyRent;
    lease.endDate = d.endDate || lease.endDate;
    lease.escalationRate = Number(d.escalationRate ?? lease.escalationRate);
    lease.stage = d.stage || lease.stage;
    REPMS_STORE.save(db, {
      property: lease.property || 'Portfolio',
      icon: 'bi-pencil-square text-primary',
      event: `Lease Amended: #${lease.id} (${lease.tenantName})`,
      status: STAGE_META[lease.stage]?.label || 'Updated',
      badge: 'primary',
      time: 'Just now'
    });
    byId('docAmendBox')?.classList.add('d-none');
    toast(`Lease #${lease.id} terms updated!`);
  });

  byId('createLeaseForm')?.addEventListener('submit', (e) => {
    e.preventDefault();
    const d = Object.fromEntries(new FormData(e.currentTarget));
    if (!d.tenantName || !d.property || !d.unit?.trim()) {
      toast('Please select tenant, property, and unit.', 'danger');
      return;
    }
    const db = REPMS_STORE.read();
    const rent = Number(d.monthlyRent) || 0;
    const rate = Number(d.escalationRate || 3.5);
    const newLease = {
      id: 'LSE-' + String((db.leases?.length || 0) + 1).padStart(3, '0'),
      tenantName: d.tenantName,
      property: d.property,
      unit: d.unit.trim(),
      assetClass: d.assetClass || 'Commercial',
      stage: 'draft',
      startDate: d.startDate || new Date().toISOString().slice(0, 10),
      endDate: d.endDate || '2029-12-31',
      monthlyRent: rent,
      securityDeposit: Number(d.securityDeposit) || rent * 2,
      escalationType: d.escalationType || 'Fixed Annual %',
      escalationRate: rate,
      effectiveDate: d.startDate || '2027-01-01',
      noticeDeadline: '2026-12-15',
      escalationStatus: 'Pending Review',
      signerName: d.tenantName,
      executionDate: 'Draft',
      notes: d.notes?.trim() || 'Drafted via Lease Hub.'
    };
    db.leases = [newLease, ...(db.leases || [])];
    REPMS_STORE.save(db, {
      property: newLease.property,
      icon: 'bi-file-earmark-text text-primary',
      event: `New Lease Drafted: ${newLease.tenantName}`,
      status: 'Draft',
      badge: 'info',
      time: 'Just now'
    });
    activeStage = 'all';
    currentPage = 1;
    e.currentTarget.reset();
    modal('createLeaseModal', false);
    toast(`Lease #${newLease.id} drafted!`);
  });

  render();
  window.addEventListener('repms:change', render);
  REPMS_STORE.ready.then(async () => {
    await hydrateFromDbJsonIfStale();
    render();
  });
})();
