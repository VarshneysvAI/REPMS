(function () {
  const DB_KEY = 'REPMS_DATABASE_V1';
  const ROADMAP_KEY = 'REPMS_ESG_ROADMAP_V1';
  const YIELD_CLASSES = [
    { match: ['commercial', 'office'], label: 'Class-A Office' },
    { match: ['industrial', 'logistics'], label: 'Logistics Parks' },
    { match: ['retail'], label: 'Retail Strip Centers' },
    { match: ['residential', 'multi-family'], label: 'Multi-Family Resi' }
  ];

  function readDatabase() {
    const db = typeof window.REPMS_STORE?.read === 'function'
      ? window.REPMS_STORE.read()
      : JSON.parse(localStorage.getItem(DB_KEY) || '{"properties":[],"recentActivity":[],"esg":{}}');
    if (!Array.isArray(db.properties)) db.properties = [];
    if (!Array.isArray(db.recentActivity)) db.recentActivity = [];
    if (!db.esg || typeof db.esg !== 'object') db.esg = {};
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

  function propertiesFor(db) {
    return typeof window.REPMS_STORE?.properties?.getAll === 'function'
      ? window.REPMS_STORE.properties.getAll()
      : db.properties;
  }

  function propertyArea(property) {
    const explicitArea = Number(property.totalSqFt || property.totalSqft || property.areaSqFt || property.squareFeet || property.sqft);
    if (explicitArea > 0) return explicitArea;
    return (property.floors || []).flatMap(floor => floor.units || [])
      .reduce((total, unit) => total + Number(unit.sqft || 0), 0);
  }

  function propertyYield(property) {
    const explicitYield = Number(property.yieldPerSqFt || property.avgYieldPerSqFt);
    if (explicitYield > 0) return explicitYield;
    const area = propertyArea(property);
    const annualRevenue = Number(property.annualRevenue || Number(property.monthlyRevenue || 0) * 12);
    return area > 0 && annualRevenue > 0 ? annualRevenue / area : null;
  }

  function propertyScore(property, db) {
    const score = Number(property.energyStarScore || property.energyStar || property.esg?.energyStarScore || db.esg.energyStarScore);
    return Number.isFinite(score) && score > 0 ? score : null;
  }

  function metricValue(label) {
    const card = [...document.querySelectorAll('.rep-metric-card')]
      .find(item => item.querySelector('.text-muted.small.fw-medium')?.textContent.trim() === label);
    return card?.querySelector('.rep-metric-val');
  }

  function updateMetric(label, value) {
    const element = metricValue(label);
    if (element) element.textContent = value;
  }

  function updateEnergyScore(score) {
    const element = metricValue('ESG Energy Star Score');
    if (element) element.innerHTML = `${score}<span class="fs-6 font-normal"> / 100</span>`;
    const progress = element?.closest('.rep-metric-card').querySelector('.progress-bar');
    if (progress) progress.style.width = `${Math.max(0, Math.min(100, score))}%`;
  }

  function syncBenchmarks() {
    const db = readDatabase();
    const properties = propertiesFor(db);
    const valued = properties.filter(property => Number(property.capRate) > 0);
    if (valued.length) {
      const weighted = valued.filter(property => Number(property.valuation) > 0);
      const totalValue = weighted.reduce((sum, property) => sum + Number(property.valuation), 0);
      const capRate = totalValue > 0
        ? weighted.reduce((sum, property) => sum + Number(property.capRate) * Number(property.valuation), 0) / totalValue
        : valued.reduce((sum, property) => sum + Number(property.capRate), 0) / valued.length;
      updateMetric('Portfolio Cap Rate', `${capRate.toFixed(2)}%`);
    }

    const yielding = properties.map(property => ({ property, value: propertyYield(property), area: propertyArea(property) }))
      .filter(item => item.value !== null);
    if (yielding.length) {
      const weighted = yielding.filter(item => item.area > 0);
      const areaTotal = weighted.reduce((sum, item) => sum + item.area, 0);
      const average = areaTotal > 0
        ? weighted.reduce((sum, item) => sum + item.value * item.area, 0) / areaTotal
        : yielding.reduce((sum, item) => sum + item.value, 0) / yielding.length;
      const element = metricValue('Avg. Yield / SqFt');
      if (element) element.innerHTML = `$${average.toFixed(2)}<span class="fs-6 font-normal">/sqft</span>`;
    }

    YIELD_CLASSES.forEach(group => {
      const row = [...document.querySelectorAll('.yield-row')]
        .find(item => item.querySelector('.yield-label')?.textContent.trim() === group.label);
      if (!row) return;
      const matches = properties.filter(property => group.match.includes(String(property.assetClass || '').toLowerCase()));
      const eligible = matches.filter(property => Number(property.capRate) > 0);
      if (!eligible.length) return;
      const weighted = eligible.filter(property => Number(property.valuation) > 0);
      const valueTotal = weighted.reduce((sum, property) => sum + Number(property.valuation), 0);
      const average = valueTotal > 0
        ? weighted.reduce((sum, property) => sum + Number(property.capRate) * Number(property.valuation), 0) / valueTotal
        : eligible.reduce((sum, property) => sum + Number(property.capRate), 0) / eligible.length;
      row.querySelector('.yield-value').textContent = `${average.toFixed(2)}%`;
      row.querySelector('.yield-fill').style.width = `${Math.max(0, Math.min(100, average * 10))}%`;
    });

    const scoreValues = properties.map(property => propertyScore(property, db)).filter(score => score !== null);
    const score = scoreValues.length
      ? Math.round(scoreValues.reduce((sum, value) => sum + value, 0) / scoreValues.length)
      : Number(db.esg.energyStarScore);
    if (Number.isFinite(score) && score > 0) updateEnergyScore(score);
    const reduction = Number(db.esg.carbonReductionTons || db.esg.carbonOffsetTons);
    if (reduction > 0) updateMetric('Carbon Reduction', `-${reduction.toLocaleString()} MT`);
    toast('Benchmarks synced with live portfolio!');
  }

  function scorecardRows(db, properties) {
    const staticRows = [...document.querySelectorAll('.esg-property-card')].map(card => {
      const score = Number(card.querySelector('.rep-gauge-val')?.textContent);
      const solarText = [...card.querySelectorAll('.d-flex.justify-content-between')]
        .find(row => row.textContent.includes('Solar Offset'))?.lastElementChild?.textContent.trim() || '';
      return {
        name: card.querySelector('h6')?.textContent.trim() || 'Property',
        yield: '',
        score: Number.isFinite(score) ? score : '',
        solar: solarText
      };
    });
    const rows = staticRows.map(row => {
      const property = properties.find(item => item.name === row.name);
      if (!property) return row;
      return {
        ...row,
        yield: propertyYield(property),
        score: propertyScore(property, db) ?? row.score,
        solar: property.esg?.solarOffsetPercent ?? property.solarOffsetPercent ?? property.solarOffset ?? row.solar
      };
    });
    properties.filter(property => !staticRows.some(row => row.name === property.name))
      .forEach(property => rows.push({
        name: property.name,
        yield: propertyYield(property),
        score: propertyScore(property, db) ?? '',
        solar: property.esg?.solarOffsetPercent ?? property.solarOffsetPercent ?? property.solarOffset ?? ''
      }));
    return rows;
  }

  function downloadCsv() {
    const db = readDatabase();
    const rows = [
      ['Property', 'Yield per SqFt', 'Energy Star Score', 'Solar Offset'],
      ...scorecardRows(db, propertiesFor(db)).map(property => [
        property.name,
        property.yield === null || property.yield === '' ? '' : Number(property.yield).toFixed(2),
        property.score ?? '',
        property.solar
      ])
    ];
    if (typeof window.repms?.csv === 'function') {
      window.repms.csv('repms-esg-telemetry.csv', rows);
    } else {
      const csv = rows.map(row => row.map(value => `"${String(value ?? '').replace(/"/g, '""')}"`).join(',')).join('\r\n');
      const url = URL.createObjectURL(new Blob([csv], { type: 'text/csv;charset=utf-8' }));
      const link = document.createElement('a');
      link.href = url;
      link.download = 'repms-esg-telemetry.csv';
      link.click();
      setTimeout(() => URL.revokeObjectURL(url), 1000);
    }
    toast('ESG telemetry exported to CSV!');
  }

  function auditCompliance() {
    const db = readDatabase();
    const properties = propertiesFor(db);
    const records = properties.length
      ? properties.map(property => ({ name: property.name, score: propertyScore(property, db) }))
      : [...document.querySelectorAll('.esg-property-card')].map(card => ({
        name: card.querySelector('h6')?.textContent.trim() || 'ESG Property',
        score: Number(card.querySelector('.rep-gauge-val')?.textContent)
      }));
    const compliant = records.filter(record => Number(record.score) >= 85);
    compliant.forEach(record => {
      const event = `Energy Star compliance verified (score ${record.score}/100)`;
      if (typeof window.REPMS_STORE?.properties?.addActivity === 'function') {
        window.REPMS_STORE.properties.addActivity(record.name, event, 'Verified', 'success');
      } else {
        saveDatabase(db, {
          property: record.name,
          icon: 'bi-patch-check text-success',
          event,
          status: 'Verified',
          badge: 'success',
          time: 'Just now'
        });
      }
    });
    toast('LEED Compliance Audit verified!');
  }

  function setMilestoneState(item, verified) {
    item.classList.toggle('is-verified', verified);
    item.setAttribute('aria-pressed', String(verified));
    let indicator = item.querySelector('.rep-milestone-verification');
    if (!indicator) {
      indicator = document.createElement('span');
      indicator.className = 'rep-milestone-verification badge ms-2';
      item.querySelector('.rep-timeline-content')?.appendChild(indicator);
    }
    indicator.className = `rep-milestone-verification badge ms-2 ${verified ? 'bg-success-subtle text-success' : 'bg-secondary-subtle text-secondary'}`;
    indicator.textContent = verified ? 'Verified' : 'Not verified';
  }

  function initializeRoadmap() {
    const savedState = JSON.parse(localStorage.getItem(ROADMAP_KEY) || '{}');
    document.querySelectorAll('.rep-timeline-item').forEach((item, index) => {
      const key = String(index);
      item.dataset.milestoneId = key;
      item.setAttribute('role', 'button');
      item.setAttribute('tabindex', '0');
      setMilestoneState(item, Boolean(savedState[key]));
    });

    function toggleMilestone(item) {
      const state = JSON.parse(localStorage.getItem(ROADMAP_KEY) || '{}');
      const key = item.dataset.milestoneId;
      state[key] = !state[key];
      localStorage.setItem(ROADMAP_KEY, JSON.stringify(state));
      setMilestoneState(item, state[key]);
    }

    document.querySelector('.rep-timeline')?.addEventListener('click', event => {
      const item = event.target.closest('.rep-timeline-item');
      if (item) toggleMilestone(item);
    });
    document.querySelector('.rep-timeline')?.addEventListener('keydown', event => {
      if (event.key !== 'Enter' && event.key !== ' ') return;
      const item = event.target.closest('.rep-timeline-item');
      if (!item) return;
      event.preventDefault();
      toggleMilestone(item);
    });
  }

  function animateGauges() {
    const circumference = 2 * Math.PI * 40;
    document.querySelectorAll('.esg-property-card').forEach(card => {
      const score = Number(card.querySelector('.rep-gauge-val')?.textContent);
      const circle = card.querySelector('.meter-circle');
      if (!circle || !Number.isFinite(score)) return;
      const offset = circumference * (1 - Math.max(0, Math.min(100, score)) / 100);
      circle.style.strokeDasharray = `${circumference}`;
      circle.style.transition = 'stroke-dashoffset 900ms ease';
      circle.style.strokeDashoffset = `${circumference}`;
      requestAnimationFrame(() => { circle.style.strokeDashoffset = `${offset}`; });
    });
  }

  document.querySelector('[data-action="sync-benchmarks"]')?.addEventListener('click', syncBenchmarks);
  document.querySelector('[data-action="audit-compliance"]')?.addEventListener('click', auditCompliance);
  document.querySelector('[data-action="download-csv"]')?.addEventListener('click', downloadCsv);
  document.querySelector('[data-action="print-report"]')?.addEventListener('click', () => window.print());

  function initialize() {
    initializeRoadmap();
    animateGauges();
  }

  Promise.resolve(window.REPMS_STORE?.ready).then(initialize).catch(error => {
    console.error('Unable to initialize ESG analytics:', error);
    toast('ESG analytics could not be initialized.', 'danger');
  });
})();
