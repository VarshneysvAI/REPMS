(function () {
  const DB_KEY = 'REPMS_DATABASE_V1';
  const STAGES = ['inquiry', 'tour_booked', 'application', 'credit_check', 'lease_sent'];
  const CATEGORY_BADGES = {
    office: 'bg-primary-subtle text-primary border border-primary-subtle',
    residential: 'bg-info-subtle text-info border border-info-subtle',
    industrial: 'bg-warning-subtle text-warning border border-warning-subtle',
    retail: 'bg-success-subtle text-success border border-success-subtle'
  };

  function newLeadId() {
    return `lead-${Date.now()}-${Math.random().toString(36).slice(2, 8)}`;
  }

  function escapeHtml(value) {
    return String(value ?? '').replace(/[&<>"']/g, character => ({
      '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;'
    })[character]);
  }

  function toast(message, type) {
    if (typeof window.repms?.toast === 'function') {
      window.repms.toast(message, type);
      return;
    }

    let container = document.getElementById('repmsToastBox');
    if (!container) {
      container = document.createElement('div');
      container.id = 'repmsToastBox';
      container.className = 'toast-container position-fixed bottom-0 end-0 p-3';
      container.style.zIndex = '1090';
      document.body.appendChild(container);
    }
    const element = document.createElement('div');
    element.className = `toast align-items-center text-bg-${type || 'success'} border-0`;
    element.setAttribute('role', 'status');
    element.innerHTML = '<div class="d-flex"><div class="toast-body"></div><button type="button" class="btn-close btn-close-white me-2 m-auto" data-bs-dismiss="toast" aria-label="Close"></button></div>';
    element.querySelector('.toast-body').textContent = message;
    container.appendChild(element);
    element.addEventListener('hidden.bs.toast', () => element.remove());
    new bootstrap.Toast(element, { delay: 2500 }).show();
  }

  function readDatabase() {
    const db = typeof window.REPMS_STORE?.read === 'function'
      ? window.REPMS_STORE.read()
      : JSON.parse(localStorage.getItem(DB_KEY) || '{"properties":[],"recentActivity":[],"leads":[],"esg":{}}');
    if (!Array.isArray(db.leads)) db.leads = [];
    if (!Array.isArray(db.vacancies)) db.vacancies = [];
    if (!Array.isArray(db.recentActivity)) db.recentActivity = [];
    return db;
  }

  function saveDatabase(db, activity) {
    if (typeof window.REPMS_STORE?.save === 'function') {
      window.REPMS_STORE.save(db, activity);
    } else {
      if (activity) db.recentActivity = [activity, ...db.recentActivity].slice(0, 8);
      localStorage.setItem(DB_KEY, JSON.stringify(db));
    }
  }

  function seedLeadsFromCards() {
    return [...document.querySelectorAll('.crm-column')].flatMap((column, stageIndex) =>
      [...column.querySelectorAll('.crm-card')].map((card, cardIndex) => {
        const categoryBadge = card.querySelector('.crm-applicant-name')?.parentElement.querySelector('.badge');
        const category = categoryBadge?.textContent.trim().toLowerCase() || 'office';
        const text = [...card.querySelectorAll('.crm-card > div:last-child span')]
          .map(element => element.textContent.trim()).filter(Boolean);
        return {
          id: `seed-lead-${stageIndex}-${cardIndex}`,
          name: card.querySelector('.crm-applicant-name')?.textContent.trim() || 'Prospective tenant',
          category,
          unit: card.querySelector('.crm-target-unit')?.textContent.replace(/^\s*/, '').trim() || 'Unit not specified',
          stage: STAGES[stageIndex],
          incomeRatio: text[0] || '',
          source: text[1] || ''
        };
      })
    );
  }

  function renderVacancies(db) {
    const grid = document.getElementById('vacancyGrid');
    if (!grid) return;
    grid.hidden = false;

    const categoryLabels = {
      office: 'Office',
      residential: 'Residential',
      industrial: 'Industrial',
      retail: 'Retail'
    };
    const categoryClasses = {
      office: 'bg-primary text-white',
      residential: 'bg-info text-white',
      industrial: 'bg-warning text-dark',
      retail: 'bg-success text-white'
    };
    const properties = new Map((db.properties || []).map(property => [property.name, property]));
    const vacancies = db.vacancies || [];

    grid.innerHTML = vacancies.length ? vacancies.map(vacancy => {
      const property = properties.get(vacancy.property);
      const rawCategory = String(vacancy.category || property?.assetClass || 'office').toLowerCase();
      const category = rawCategory === 'commercial' ? 'office' : rawCategory;
      const label = categoryLabels[category] || 'Office';
      const badgeClass = categoryClasses[category] || categoryClasses.office;
      const unit = String(vacancy.unit || 'Unit not specified');
      const propertyName = String(vacancy.property || 'Property');
      const title = `${unit} — ${propertyName}`;
      const image = property?.image
        ? `<img src="${escapeHtml(property.image)}" alt="${escapeHtml(title)}">`
        : '';

      return `<div class="col-12 col-md-6 col-lg-4 unit-item" data-category="${escapeHtml(category)}" data-unit="${escapeHtml(unit)}" data-property="${escapeHtml(propertyName)}">
        <div class="unit-card">
          <div class="unit-card-img-wrap">
            ${image}
            <span class="unit-card-badge ${badgeClass}"><i class="bi bi-check-circle me-1"></i> Available Now</span>
          </div>
          <div class="unit-card-body">
            <div class="d-flex justify-content-between align-items-start mb-1">
              <div class="unit-card-title">${escapeHtml(title)}</div>
              <div class="unit-card-price">${window.repms?.money(vacancy.monthlyRent) || '$0'}<span class="fs-6 text-muted font-normal">/mo</span></div>
            </div>
            <p class="text-muted small mb-2"><i class="bi bi-geo-alt me-1"></i> ${escapeHtml(label)} • ${escapeHtml(propertyName)}</p>
            <div class="unit-card-specs">
              <span><i class="bi bi-aspect-ratio me-1"></i> ${Number(vacancy.sqft || 0).toLocaleString('en-US')} sqft</span>
              <span><i class="bi bi-building me-1"></i> ${escapeHtml(label)}</span>
            </div>
            <div class="mt-auto pt-3 border-top border-secondary border-opacity-25 d-flex justify-content-between align-items-center">
              <span class="text-muted small">Available Now</span>
              <button class="btn btn-outline-primary btn-sm rounded-pill px-3" data-bs-toggle="modal" data-bs-target="#scheduleTourModal" data-book-tour data-unit="${escapeHtml(unit)}" data-property="${escapeHtml(propertyName)}">
                Book Tour
              </button>
            </div>
          </div>
        </div>
      </div>`;
    }).join('') : '<div class="col-12 text-center text-muted py-5">No vacancies are currently available.</div>';
  }

  function renderMetrics(db) {
    const vacancies = db.vacancies || [];
    const leads = db.leads || [];
    const totalSqft = vacancies.reduce((sum, vacancy) => sum + Number(vacancy.sqft || 0), 0);
    const properties = db.properties || [];
    const totalUnits = properties.reduce((sum, property) => sum + Number(property.totalUnits || 0), 0);
    const occupiedUnits = properties.reduce((sum, property) =>
      sum + Number(property.totalUnits || 0) * Number(property.occupancyRate || 0) / 100, 0);
    const occupancy = totalUnits ? (occupiedUnits / totalUnits) * 100 : 0;
    const scheduledTours = leads.filter(lead => lead.stage === 'tour_booked').length;
    const applications = leads.filter(lead => lead.stage === 'application' || lead.stage === 'credit_check').length;

    const inventoryValue = document.getElementById('vacantInventoryValue');
    if (inventoryValue) inventoryValue.textContent = `${vacancies.length} ${vacancies.length === 1 ? 'Unit' : 'Units'}`;
    const inventorySubtitle = document.getElementById('vacantInventorySubtitle');
    if (inventorySubtitle) inventorySubtitle.textContent = `${totalSqft.toLocaleString('en-US')} total sqft available`;

    const leadCount = document.getElementById('activeLeadCount');
    if (leadCount) leadCount.textContent = `${leads.length} Leads`;
    const tourCount = document.getElementById('tourCountBadge');
    if (tourCount) tourCount.textContent = `${scheduledTours} Tours Scheduled`;
    const applicationCount = document.getElementById('applicationCountSubtitle');
    if (applicationCount) applicationCount.textContent = `${applications} in application check`;

    const leaseUpRate = document.getElementById('leaseUpRate');
    if (leaseUpRate) leaseUpRate.textContent = `${occupancy.toFixed(1)}%`;
    const leaseUpProgress = document.getElementById('leaseUpProgress');
    if (leaseUpProgress) leaseUpProgress.style.width = `${Math.max(0, Math.min(100, occupancy))}%`;
  }

  function renderKanban(db) {
    renderMetrics(db);
    const columns = [...document.querySelectorAll('.crm-column')];
    columns.forEach((column, stageIndex) => {
      const stage = STAGES[stageIndex];
      const leads = db.leads.filter(lead => lead.stage === stage);
      const count = column.querySelector('.crm-column-header .badge');
      if (count) count.textContent = leads.length;
      column.querySelectorAll('.crm-card').forEach(card => card.remove());

      const fragment = document.createDocumentFragment();
      leads.forEach(lead => {
        const card = document.createElement('div');
        card.className = `crm-card${stage === 'lease_sent' ? ' border-success border-opacity-50' : ''}`;
        const category = String(lead.category || 'office').toLowerCase();
        const details = [lead.incomeRatio, lead.source].filter(Boolean);
        if (lead.tourDate || lead.tourTime) {
          details.unshift([lead.tourDate, lead.tourTime].filter(Boolean).join(' '));
        }
        card.innerHTML = `
          <div class="d-flex justify-content-between align-items-start mb-2">
            <span class="crm-applicant-name">${escapeHtml(lead.name || 'Prospective tenant')}</span>
            <span class="badge ${CATEGORY_BADGES[category] || CATEGORY_BADGES.office}" style="font-size:0.65rem;">${escapeHtml(category)}</span>
          </div>
          <div class="crm-target-unit mb-2">${escapeHtml(lead.unit || 'Unit not specified')}${lead.property ? ` · ${escapeHtml(lead.property)}` : ''}</div>
          <div class="d-flex justify-content-between align-items-center gap-2">
            <span class="crm-metric-badge">${escapeHtml(details[0] || 'New lead')}</span>
            ${stage === 'lease_sent'
              ? `<span class="badge bg-success-subtle text-success border border-success-subtle" style="font-size:0.7rem;">${escapeHtml(details[1] || 'Out for Signature')}</span>`
              : `<span class="text-muted small">${escapeHtml(details[1] || '')}</span><button type="button" class="btn btn-link btn-sm p-0 text-nowrap lead-advance-btn" data-lead-id="${escapeHtml(lead.id)}">Advance &rarr;</button>`}
          </div>`;
        fragment.appendChild(card);
      });

      column.appendChild(fragment);
    });
  }

  function categoryForUnit(unit, property) {
    const vacancy = [...document.querySelectorAll('.unit-item')].find(item =>
      item.dataset.unit === unit && (!property || item.dataset.property === property)
    );
    return vacancy?.dataset.category || 'office';
  }

  window.filterUnits = function (category, button) {
    document.querySelectorAll('.rep-filter-btn').forEach(item => item.classList.remove('active'));
    button?.classList.add('active');
    document.querySelectorAll('.unit-item').forEach(item => {
      item.style.display = category === 'all' || item.dataset.category === category ? '' : 'none';
    });
  };

  window.setTourUnit = function (unitName, propertyName = '') {
    const input = document.getElementById('tourUnitInput');
    if (input) input.value = unitName;
    const propertyInput = document.querySelector('#tourForm [name="property"]');
    if (propertyInput) propertyInput.value = propertyName;
  };

  document.getElementById('vacancyGrid')?.addEventListener('click', event => {
    const button = event.target.closest('[data-book-tour]');
    if (button) window.setTourUnit(button.dataset.unit, button.dataset.property);
  });

  window.handleTourSubmit = function (event) {
    event.preventDefault();
    const form = event.currentTarget;
    const values = Object.fromEntries(new FormData(form));
    const db = readDatabase();
    const lead = {
      id: newLeadId(),
      name: values.name.trim(),
      category: categoryForUnit(values.unit.trim(), values.property),
      unit: values.unit.trim(),
      property: values.property,
      stage: 'tour_booked',
      tourDate: values.date,
      tourTime: values.time,
      tourFormat: values.format,
      assignedAgent: values.agent,
      source: 'Scheduled tour'
    };
    db.leads.unshift(lead);
    saveDatabase(db, {
      property: lead.property || lead.unit,
      icon: 'bi-calendar-event text-primary',
      event: `Property Tour Scheduled: ${lead.name}`,
      status: 'Booked',
      badge: 'info',
      time: 'Just now'
    });
    renderKanban(db);
    bootstrap.Modal.getOrCreateInstance(document.getElementById('scheduleTourModal')).hide();
    form.reset();
    toast('Tour scheduled successfully! Notification dispatched to agent.');
  };

  window.handleAddLeadSubmit = function (event) {
    event.preventDefault();
    const form = event.currentTarget;
    const values = Object.fromEntries(new FormData(form));
    const db = readDatabase();
    db.leads.unshift({
      id: newLeadId(),
      name: values.name.trim(),
      category: values.category,
      unit: 'Unit not specified',
      stage: 'inquiry',
      incomeRatio: values.incomeRatio.trim(),
      source: values.source
    });
    saveDatabase(db, {
      property: 'Leasing Pipeline',
      icon: 'bi-person-plus text-success',
      event: `New Prospective Lead: ${values.name.trim()}`,
      status: 'Inquiry',
      badge: 'success',
      time: 'Just now'
    });
    renderKanban(db);
    bootstrap.Modal.getOrCreateInstance(document.getElementById('addLeadModal')).hide();
    form.reset();
    toast('New prospective lead added to CRM pipeline!');
  };

  document.querySelector('.crm-kanban-wrapper')?.addEventListener('click', event => {
    const button = event.target.closest('.lead-advance-btn');
    if (!button) return;
    const db = readDatabase();
    const lead = db.leads.find(item => item.id === button.dataset.leadId);
    if (!lead) return;
    const nextStage = STAGES[STAGES.indexOf(lead.stage) + 1];
    if (!nextStage) return;
    lead.stage = nextStage;
    saveDatabase(db, {
      property: lead.unit || 'Leasing Pipeline',
      icon: 'bi-arrow-right-circle text-primary',
      event: `Lead Advanced: ${lead.name}`,
      status: nextStage.replace('_', ' '),
      badge: 'primary',
      time: 'Just now'
    });
    renderKanban(db);
    toast(`${lead.name} advanced to ${nextStage.replace('_', ' ')}.`);
  });

  function initialize() {
    const db = readDatabase();
    renderVacancies(db);
    if (!db.leads.length) {
      db.leads = seedLeadsFromCards();
      if (db.leads.length) saveDatabase(db);
    }
    renderKanban(db);
  }

  Promise.resolve(window.REPMS_STORE?.ready).then(initialize).catch(error => {
    console.error('Unable to initialize the leasing CRM:', error);
    toast('The leasing pipeline could not be loaded.', 'danger');
  });
})();
