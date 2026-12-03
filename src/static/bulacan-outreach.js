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

  function tierBadgeClass(tier) {
    if (tier === 'SJDM / Bulacan') return 'badge-level-junior';
    if (tier === '1-Ride Corridor') return 'badge-level-mid';
    return 'badge-level-unspecified';
  }

  function renderCompaniesInMainFeed() {
    const feed = document.getElementById('job-feed');
    const countEl = document.getElementById('search-count');
    const contextEl = document.getElementById('summary-context');
    const coCountBadge = document.getElementById('bulacan-co-count');
    if (coCountBadge) coCountBadge.textContent = String(outreachCompanies.length);
    if (!feed) return;

    if (countEl) {
      const withEmail = outreachCompanies.filter(c => Boolean(c.contact_email)).length;
      countEl.textContent = `${outreachCompanies.length} local companies (${withEmail} with email)`;
    }
    if (contextEl) {
      contextEl.textContent = 'Bulacan Mode · Direct Cold-Email Outreach';
    }

    if (!outreachCompanies.length) {
      feed.innerHTML = `
        <div class="state-empty enhanced-empty-state">
          <h3 class="empty-state-title">No companies match your search</h3>
          <p class="empty-state-subtitle">Try clearing search text, enabling "+ Full QC", or click Harvest to discover local businesses.</p>
          <div class="empty-state-actions">
            <button type="button" class="btn-empty-primary" onclick="openAddCompanyModal()">+ Add Company</button>
          </div>
        </div>`;
      return;
    }

    feed.innerHTML = outreachCompanies.map((c, idx) => {
      const primaryUrl = (c.careers_url || c.website || c.facebook_url || '').trim();
      const hasUrl = /^https?:\/\//i.test(primaryUrl);
      const hasEmail = Boolean(c.contact_email);
      const statusLabel = String(c.outreach_status || 'new').replace('_', ' ');

      return `
        <div class="job-card" id="company-card-${idx}">
          <div class="job-main-block">
            <div class="job-headline">
              ${hasUrl
                ? `<a href="${esc(primaryUrl)}" target="_blank" rel="noopener noreferrer" class="job-title-link">${esc(c.name)}</a>`
                : `<span class="job-title-link" style="cursor:default;">${esc(c.name)}</span>`
              }
              <span class="company-identifier">· ${esc(c.category)}</span>
              <span class="badge-date ${c.outreach_status === 'emailed' ? 'date-recent' : ''}">${esc(statusLabel)}</span>
            </div>

            <div class="job-meta-row">
              <span class="badge-platform">${esc(sourceLabel(c.source))}</span>
              <span class="badge-level ${tierBadgeClass(c.commute_tier)}">${esc(c.commute_tier)}</span>
              <span class="job-location-tag">${esc(c.location || 'Bulacan / North QC Corridor')}</span>
              ${hasEmail ? `<span class="job-skills-matched">${esc(c.contact_email)}</span>` : ''}
              ${c.contact_phone ? `<span class="badge-date">${esc(c.contact_phone)}</span>` : ''}
              ${c.last_contacted_at ? `<span class="badge-date date-recent">Emailed ${esc(c.last_contacted_at)}</span>` : ''}
            </div>

            ${c.notes ? `<div class="job-meta-row" style="margin-top:4px;"><span class="job-description-note" style="margin:0;">${esc(c.notes)}</span></div>` : ''}
          </div>

          <div class="job-actions">
            <button type="button" class="btn-card btn-card-primary" onclick="openOutreachDraftModal(${c.id})">Cold Email</button>
            ${c.website ? `<a href="${esc(c.website)}" target="_blank" rel="noopener noreferrer" class="btn-card">Site ↗</a>` : ''}
            ${c.facebook_url ? `<a href="${esc(c.facebook_url)}" target="_blank" rel="noopener noreferrer" class="btn-card">FB ↗</a>` : ''}
            ${c.careers_url && c.careers_url !== c.website ? `<a href="${esc(c.careers_url)}" target="_blank" rel="noopener noreferrer" class="btn-card">${c.source === 'jobs_db' ? 'Job Post' : 'Careers'} ↗</a>` : ''}
            <select class="filter-select" style="min-width:116px;height:32px;padding:2px 8px;font-size:12px;" aria-label="Outreach status for ${esc(c.name)}" onchange="updateOutreachStatus(${c.id}, this.value)">
              ${['new', 'drafted', 'emailed', 'follow_up', 'replied', 'not_interested'].map(s =>
                `<option value="${s}" ${c.outreach_status === s ? 'selected' : ''}>${s.replace('_', ' ')}</option>`
              ).join('')}
            </select>
            <button type="button" class="btn-card" onclick="promptUpdateCompanyEmail(${c.id}, '${esc(c.contact_email)}')" title="Set or edit HR email">Email</button>
          </div>
        </div>
      `;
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
      if (!includeQC) {
        list = list.filter(c => c.commute_tier !== 'Quezon City');
      }
      outreachCompanies = list;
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
    btn.classList.toggle('active', busy);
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
    const stopping = btn && btn.classList.contains('active');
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
