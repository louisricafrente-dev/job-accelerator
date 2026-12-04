/* Centralized Bulacan Mode: renders Direct Companies inside #job-feed using native .job-card UI
   and drives the dedicated #btn-bulacan-harvest button. */
(function () {
  let outreachCompanies = [];
  let activeDraftCompanyId = null;
  let bulacanPollTimer = null;
  let wasBulacanRunning = false;

  function authHeaders(extra) {
    const h = Object.assign({ 'Content-Type': 'application/json' }, extra || {});
    if (typeof getSessionToken === 'function') {
      const tok = getSessionToken();
      if (tok) h['Authorization'] = `Bearer ${tok}`;
    }
    return h;
  }

  function esc(v) {
    if (typeof escapeHtml === 'function') return escapeHtml(String(v || ''));
    return String(v || '').replace(/[&<>"']/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
  }

  function notify(msg, type) {
    if (typeof showToast === 'function') showToast(msg, type || 'info');
  }

  function sourceLabel(src) {
    if (src === 'google_maps') return 'Google Maps';
    if (src === 'jobs_db') return 'Jobs DB';
    if (src === 'seed') return 'Verified Local';
    return src || 'Manual';
  }

  const ICON = {
    mail: '<svg class="icon-svg" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><rect x="2" y="4" width="20" height="16" rx="2"/><path d="m22 7-10 6L2 7"/></svg>',
    pin: '<svg class="icon-svg" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M20 10c0 6-8 12-8 12s-8-6-8-12a8 8 0 0 1 16 0Z"/><circle cx="12" cy="10" r="3"/></svg>',
    phone: '<svg class="icon-svg" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M22 16.9v3a2 2 0 0 1-2.2 2 19.8 19.8 0 0 1-8.6-3.1 19.5 19.5 0 0 1-6-6A19.8 19.8 0 0 1 2.1 4.2 2 2 0 0 1 4.1 2h3a2 2 0 0 1 2 1.7c.1 1 .4 1.9.7 2.8a2 2 0 0 1-.5 2.1L8 9.9a16 16 0 0 0 6 6l1.3-1.3a2 2 0 0 1 2.1-.4c.9.3 1.8.6 2.8.7a2 2 0 0 1 1.7 2Z"/></svg>',
    link: '<svg class="icon-svg" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M15 3h6v6"/><path d="M10 14 21 3"/><path d="M18 13v6a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2V8a2 2 0 0 1 2-2h6"/></svg>',
  };
  let companyFilter = 'all';

  const STATUS_LABELS = {
    new: 'New',
    drafted: 'Drafted',
    emailed: 'Emailed',
    follow_up: 'Follow up',
    replied: 'Replied',
    screening: 'Screening',
    tech_exam: 'Tech exam',
    interview: 'Interview',
    offer: 'Offer',
    rejected: 'Rejected',
    not_interested: 'Not interested',
    bounced: 'Bounced',
  };
  const FALLBACK_STATUSES = Object.keys(STATUS_LABELS);
  let outreachStatuses = FALLBACK_STATUSES.slice();

  function statusLabel(status) {
    return STATUS_LABELS[status] || String(status || '').replace(/_/g, ' ');
  }

  function tierChipClass(tier) {
    if (tier === 'SJDM / Bulacan') return 'tier-sjdm';
    if (tier === '1-Ride Corridor') return 'tier-ride';
    return '';
  }

  function visibleCompanies() {
    if (companyFilter === 'has_email') return outreachCompanies.filter(c => Boolean(c.contact_email));
    if (outreachStatuses.includes(companyFilter)) {
      return outreachCompanies.filter(c => (c.outreach_status || 'new') === companyFilter);
    }
    return outreachCompanies;
  }

  function renderStatusSummary() {
    const el = document.getElementById('bulacan-status-summary');
    if (!el) return;
    const counts = {};
    for (const c of outreachCompanies) {
      const s = c.outreach_status || 'new';
      counts[s] = (counts[s] || 0) + 1;
    }
    const pill = (key, label, count) => {
      const active = companyFilter === key ? ' active' : '';
      const cls = key === 'all' ? '' : ` is-${key.replace(/_/g, '-')}`;
      return `<button type="button" class="bulacan-status-pill bulacan-status-filter${cls}${active}" data-status="${key}" onclick="setBulacanCompanyFilter('${key}')" aria-pressed="${active ? 'true' : 'false'}">${label} <span class="bulacan-status-count">${count}</span></button>`;
    };
    el.innerHTML = pill('all', 'All', outreachCompanies.length)
      + outreachStatuses.map(s => pill(s, statusLabel(s), counts[s] || 0)).join('');
  }

  function setBulacanCompanyFilter(f) {
    const valid = ['all', 'has_email'].concat(outreachStatuses);
    companyFilter = valid.includes(f) ? f : 'all';
    document.querySelectorAll('[data-company-filter]').forEach(btn => {
      const on = btn.getAttribute('data-company-filter') === companyFilter;
      btn.classList.toggle('active', on);
      btn.setAttribute('aria-pressed', String(on));
    });
    renderCompaniesInMainFeed();
  }

  function renderCompaniesInMainFeed() {
    const feed = document.getElementById('job-feed');
    const countEl = document.getElementById('search-count');
    const contextEl = document.getElementById('summary-context');
    const coCountBadge = document.getElementById('bulacan-co-count');
    if (coCountBadge) coCountBadge.textContent = String(outreachCompanies.length);
    if (!feed) return;
    renderStatusSummary();

    const list = visibleCompanies();
    if (countEl) {
      const withEmail = list.filter(c => Boolean(c.contact_email)).length;
      countEl.textContent = `${list.length} local companies (${withEmail} with email)`;
    }
    if (contextEl) contextEl.textContent = 'Bulacan Mode: direct cold-email outreach';

    if (!list.length) {
      feed.innerHTML = `
        <div class="state-empty enhanced-empty-state">
          <h3 class="empty-state-title">No companies match</h3>
          <p class="empty-state-subtitle">Clear the search or filter, turn on + Full QC, or click Harvest to discover local businesses.</p>
        </div>`;
      return;
    }

    feed.innerHTML = list.map(c => {
      const primaryUrl = (c.careers_url || c.website || c.facebook_url || '').trim();
      const hasUrl = /^https?:\/\//i.test(primaryUrl);
      const status = String(c.outreach_status || 'new');
      const label = statusLabel(status);
      const statusClass = 'is-' + status.replace(/_/g, '-');
      const title = hasUrl
        ? `<a href="${esc(primaryUrl)}" target="_blank" rel="noopener noreferrer" class="bulacan-card-title">${esc(c.name)}</a>`
        : `<h3 class="bulacan-card-title">${esc(c.name)}</h3>`;
      const links = [
        c.website ? `<a href="${esc(c.website)}" target="_blank" rel="noopener noreferrer" class="btn-bulacan-ghost">Site ${ICON.link}</a>` : '',
        c.facebook_url ? `<a href="${esc(c.facebook_url)}" target="_blank" rel="noopener noreferrer" class="btn-bulacan-ghost">Facebook ${ICON.link}</a>` : '',
        c.careers_url && c.careers_url !== c.website ? `<a href="${esc(c.careers_url)}" target="_blank" rel="noopener noreferrer" class="btn-bulacan-ghost">${c.source === 'jobs_db' ? 'Job post' : 'Careers'} ${ICON.link}</a>` : '',
        `<button type="button" class="btn-bulacan-ghost" onclick="promptUpdateCompanyEmail(${c.id}, '${esc(c.contact_email)}')">${c.contact_email ? 'Edit email' : 'Add email'}</button>`,
      ].join('');
      return `
        <article class="bulacan-company-card">
          <div class="bulacan-card-body">
            <div class="bulacan-card-header">
              ${title}
              <span class="bulacan-card-category">${esc(c.category)}</span>
              <span class="bulacan-status-pill ${statusClass}">${esc(label)}</span>
            </div>
            <div class="bulacan-card-meta">
              <span class="bulacan-meta-chip ${tierChipClass(c.commute_tier)}">${esc(c.commute_tier)}</span>
              <span class="bulacan-meta-chip">${esc(sourceLabel(c.source))}</span>
              <span class="bulacan-meta-chip">${ICON.pin}${esc(c.location || 'Bulacan / North QC corridor')}</span>
              ${c.contact_email ? `<span class="bulacan-contact-chip">${ICON.mail}${esc(c.contact_email)}</span>` : ''}
              ${c.contact_phone ? `<span class="bulacan-contact-chip">${ICON.phone}${esc(c.contact_phone)}</span>` : ''}
              ${c.last_contacted_at ? `<span class="bulacan-meta-chip">Emailed ${esc(c.last_contacted_at)}</span>` : ''}
            </div>
            ${c.notes ? `<p class="bulacan-card-notes">${esc(c.notes)}</p>` : ''}
          </div>
          <div class="bulacan-card-actions">
            <button type="button" class="btn-bulacan-primary" onclick="openOutreachDraftModal(${c.id})">${ICON.mail} Cold email</button>
            <select class="bulacan-status-select" aria-label="Outreach status for ${esc(c.name)}" onchange="updateOutreachStatus(${c.id}, this.value)">
              ${outreachStatuses.map(s =>
                `<option value="${s}" ${status === s ? 'selected' : ''}>${statusLabel(s)}</option>`
              ).join('')}
            </select>
            <div class="bulacan-card-links">${links}</div>
          </div>
        </article>`;
    }).join('');
  }
  async function loadBulacanCompaniesIntoFeed() {
    const feed = document.getElementById('job-feed');
    const loadMoreBtn = document.getElementById('load-more-btn');
    if (loadMoreBtn) loadMoreBtn.style.display = 'none';
    if (feed) {
      feed.innerHTML = '<div class="job-card-skeleton" aria-hidden="true"></div><div class="job-card-skeleton" aria-hidden="true"></div>';
    }

    const params = new URLSearchParams();
    const search = document.getElementById('search-input')?.value?.trim() || '';
    const includeQC = Boolean(window.bulacanIncludeQC);
    if (search) params.set('search', search);
    params.set('limit', '250');

    try {
      const resp = await fetch(`/api/outreach/companies?${params.toString()}`, { headers: authHeaders() });
      if (!resp.ok) throw new Error(`HTTP ${resp.status}`);
      const data = await resp.json();
      let list = data.companies || [];
      if (Array.isArray(data.statuses) && data.statuses.length) {
        outreachStatuses = data.statuses;
      }
      if (!includeQC) {
        list = list.filter(c => c.commute_tier !== 'Quezon City');
      }
      outreachCompanies = list;
      if (companyFilter !== 'all' && companyFilter !== 'has_email' && !outreachStatuses.includes(companyFilter)) {
        companyFilter = 'all';
      }
      renderCompaniesInMainFeed();
    } catch (err) {
      if (feed) {
        feed.innerHTML = `<div class="state-empty"><p>Could not load Bulacan companies: ${esc(err.message)}</p></div>`;
      }
    }
  }

  function renderBulacanHarvestButton(st) {
    const btn = document.getElementById('btn-bulacan-harvest');
    if (!btn || !st) return;
    const state = st.state || 'idle';
    const busy = Boolean(st.running) || state === 'queued' || state === 'stopping';
    btn.classList.toggle('is-busy', busy);
    btn.setAttribute('aria-pressed', String(busy));
    if (st.running) btn.textContent = `Stop (${Math.max(0, Math.min(100, Number(st.pct || 0)))}%)`;
    else if (state === 'queued') btn.textContent = 'Queued...';
    else if (state === 'stopping') btn.textContent = 'Stopping...';
    else btn.textContent = 'Harvest';
    btn.title = st.step ? `${st.step} - ${st.jobs_added || 0} jobs, ${st.emails_crawled || 0} emails` : 'Run Near-Bulacan job scrape and local company harvest';
  }
  async function pollBulacanHarvestStatus() {
    clearTimeout(bulacanPollTimer);
    try {
      const resp = await fetch('/api/outreach/bulacan-scrape/status', { headers: authHeaders() });
      if (!resp.ok) return;
      const st = await resp.json();
      renderBulacanHarvestButton(st);
      const busy = Boolean(st.running) || st.state === 'queued' || st.state === 'stopping';
      if (busy) {
        wasBulacanRunning = true;
        bulacanPollTimer = setTimeout(pollBulacanHarvestStatus, 2500);
      } else if (wasBulacanRunning) {
        wasBulacanRunning = false;
        notify(`Bulacan harvest ${st.state === 'complete' ? 'complete' : st.state}: +${st.jobs_added || 0} jobs, ${st.companies_processed || 0} companies, ${st.emails_crawled || 0} emails.`, st.state === 'error' ? 'error' : 'success');
        if (typeof loadStats === 'function') loadStats();
        if (typeof loadJobs === 'function') loadJobs({ bypassCache: true });
      }
    } catch (_) {}
  }

  async function triggerBulacanHarvest() {
    const btn = document.getElementById('btn-bulacan-harvest');
    const stopping = btn && btn.classList.contains('is-busy');
    const url = stopping ? '/api/outreach/bulacan-scrape/stop' : '/api/outreach/bulacan-scrape/start';
    const resp = await fetch(url, {
      method: 'POST',
      headers: authHeaders(),
      body: JSON.stringify({ mode: 'all', include_osm: false, include_qc: Boolean(window.bulacanIncludeQC), days: 14 }),
    });
    if (!resp.ok) {
      notify('Could not update Bulacan harvest (admin login required).', 'error');
      return;
    }
    const data = await resp.json();
    renderBulacanHarvestButton(data.status || data);
    if (stopping) notify('Stopping Bulacan harvest...', 'info');
    else notify(data.queued ? 'Bulacan harvest queued for the Local Worker on your PC.' : 'Bulacan harvest started.', 'info');
    wasBulacanRunning = true;
    pollBulacanHarvestStatus();
  }
  function openAddCompanyModal() {
    const modal = document.getElementById('bulacan-add-modal');
    if (modal) modal.style.display = 'flex';
  }

  function closeAddCompanyModal() {
    const modal = document.getElementById('bulacan-add-modal');
    if (modal) modal.style.display = 'none';
  }

  async function submitNewOutreachCompany(ev) {
    if (ev) ev.preventDefault();
    const payload = {
      name: document.getElementById('new-co-name')?.value?.trim() || '',
      category: document.getElementById('new-co-category')?.value || 'Software / Agency',
      location: document.getElementById('new-co-location')?.value?.trim() || '',
      commute_tier: document.getElementById('new-co-tier')?.value || 'SJDM / Bulacan',
      contact_email: document.getElementById('new-co-email')?.value?.trim() || '',
      website: document.getElementById('new-co-website')?.value?.trim() || '',
      careers_url: document.getElementById('new-co-careers')?.value?.trim() || '',
      notes: document.getElementById('new-co-notes')?.value?.trim() || '',
      source: 'manual',
    };
    if (!payload.name) {
      notify('Company name is required.', 'warning');
      return;
    }
    const resp = await fetch('/api/outreach/companies', {
      method: 'POST',
      headers: authHeaders(),
      body: JSON.stringify(payload),
    });
    if (!resp.ok) {
      notify('Failed to save company.', 'error');
      return;
    }
    ['new-co-name', 'new-co-location', 'new-co-email', 'new-co-website', 'new-co-careers', 'new-co-notes'].forEach(id => {
      const el = document.getElementById(id);
      if (el) el.value = '';
    });
    closeAddCompanyModal();
    notify('Company added to Bulacan Mode directory.', 'success');
    loadBulacanCompaniesIntoFeed();
  }

  async function updateOutreachStatus(companyId, newStatus) {
    const resp = await fetch(`/api/outreach/companies/${companyId}`, {
      method: 'PUT',
      headers: authHeaders(),
      body: JSON.stringify({ outreach_status: newStatus }),
    });
    if (resp.ok) {
      notify(`Updated status to ${newStatus.replace('_', ' ')}.`, 'success');
      loadBulacanCompaniesIntoFeed();
    }
  }

  async function promptUpdateCompanyEmail(companyId, currentEmail) {
    const email = window.prompt('Enter HR / Contact Email:', currentEmail || '');
    if (email === null) return;
    const resp = await fetch(`/api/outreach/companies/${companyId}`, {
      method: 'PUT',
      headers: authHeaders(),
      body: JSON.stringify({ contact_email: email.trim() }),
    });
    if (resp.ok) {
      notify('Contact email updated.', 'success');
      loadBulacanCompaniesIntoFeed();
    }
  }

  async function openOutreachDraftModal(companyId) {
    activeDraftCompanyId = companyId;
    const modal = document.getElementById('outreach-draft-modal');
    const resp = await fetch(`/api/outreach/companies/${companyId}/draft`, { headers: authHeaders() });
    if (!resp.ok) {
      notify('Could not generate draft.', 'error');
      return;
    }
    const data = await resp.json();
    const draft = data.draft || {};
    document.getElementById('draft-to').value = draft.to || '';
    document.getElementById('draft-subject').value = draft.subject || '';
    document.getElementById('draft-body').value = draft.body || '';
    if (modal) modal.style.display = 'flex';
  }

  function closeOutreachDraftModal() {
    const modal = document.getElementById('outreach-draft-modal');
    if (modal) modal.style.display = 'none';
    activeDraftCompanyId = null;
  }

  function copyOutreachDraft() {
    const to = document.getElementById('draft-to').value;
    const subject = document.getElementById('draft-subject').value;
    const body = document.getElementById('draft-body').value;
    const full = `To: ${to}\nSubject: ${subject}\n\n${body}`;
    navigator.clipboard.writeText(full).then(() => notify('Cold email copied to clipboard.', 'success'));
  }

  function openOutreachInGmail() {
    const to = encodeURIComponent(document.getElementById('draft-to').value.trim());
    const su = encodeURIComponent(document.getElementById('draft-subject').value.trim());
    const body = encodeURIComponent(document.getElementById('draft-body').value);
    window.open(`https://mail.google.com/mail/?view=cm&fs=1&to=${to}&su=${su}&body=${body}`, '_blank', 'noopener');
  }

  async function markActiveDraftEmailed() {
    if (!activeDraftCompanyId) return;
    await updateOutreachStatus(activeDraftCompanyId, 'emailed');
    closeOutreachDraftModal();
  }

  window.loadBulacanCompaniesIntoFeed = loadBulacanCompaniesIntoFeed;
  window.setBulacanCompanyFilter = setBulacanCompanyFilter;
  window.triggerBulacanHarvest = triggerBulacanHarvest;
  window.pollBulacanHarvestStatus = pollBulacanHarvestStatus;
  window.openAddCompanyModal = openAddCompanyModal;
  window.closeAddCompanyModal = closeAddCompanyModal;
  window.submitNewOutreachCompany = submitNewOutreachCompany;
  window.updateOutreachStatus = updateOutreachStatus;
  window.promptUpdateCompanyEmail = promptUpdateCompanyEmail;
  window.openOutreachDraftModal = openOutreachDraftModal;
  window.closeOutreachDraftModal = closeOutreachDraftModal;
  window.copyOutreachDraft = copyOutreachDraft;
  window.openOutreachInGmail = openOutreachInGmail;
  window.markActiveDraftEmailed = markActiveDraftEmailed;
})();
