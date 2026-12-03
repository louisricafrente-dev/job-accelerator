/* Near-Bulacan / SJDM 1-Ride Corridor Direct Company Outreach Tab */
(function () {
  let outreachCompanies = [];
  let activeDraftCompanyId = null;
  let outreachSearchTimer = null;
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

  function renderStats(stats) {
    const strip = document.getElementById('bulacan-stats-strip');
    const badge = document.getElementById('stat-bulacan');
    if (badge && stats) badge.textContent = String(stats.total || 0);
    if (!strip || !stats) return;
    strip.innerHTML = [
      { label: 'Total Companies', value: stats.total || 0 },
      { label: 'With Email', value: stats.with_email || 0 },
      { label: 'SJDM / Bulacan', value: stats.bulacan_core || 0 },
      { label: '1-Ride Corridor', value: stats.one_ride || 0 },
      { label: 'Emailed', value: stats.emailed || 0 },
      { label: 'Replied', value: stats.replied || 0 },
    ].map(m => `
      <div class="gh-metric-card">
        <span class="gh-metric-val">${m.value}</span>
        <span class="gh-metric-label">${esc(m.label)}</span>
      </div>
    `).join('');
  }

  function statusBadgeClass(st) {
    if (st === 'replied') return 'gh-offer';
    if (st === 'emailed') return 'gh-interview';
    if (st === 'follow_up') return 'gh-requirement';
    if (st === 'drafted') return 'gh-assessment';
    return '';
  }

  function renderCompanies() {
    const feed = document.getElementById('bulacan-companies-feed');
    const countEl = document.getElementById('bulacan-result-count');
    if (!feed) return;
    if (countEl) countEl.textContent = `Showing ${outreachCompanies.length} compan${outreachCompanies.length === 1 ? 'y' : 'ies'}`;

    if (!outreachCompanies.length) {
      feed.innerHTML = `<div class="gh-status">No companies match your filters. Click <strong>Sync from Jobs DB</strong> or <strong>+ Add Company</strong> to populate your Near-Bulacan directory.</div>`;
      return;
    }

    feed.innerHTML = outreachCompanies.map(c => {
      const hasEmail = Boolean(c.contact_email);
      const tierTag = c.commute_tier === 'SJDM / Bulacan' ? 'gh-offer' : (c.commute_tier === '1-Ride Corridor' ? 'gh-interview' : 'gh-assessment');
      return `
        <article class="gh-card" data-company-id="${c.id}">
          <div class="gh-card-head" style="display:flex;justify-content:space-between;gap:12px;align-items:flex-start;flex-wrap:wrap;">
            <div>
              <div style="display:flex;gap:8px;align-items:center;flex-wrap:wrap;margin-bottom:4px;">
                <span class="gh-tag ${tierTag}">${esc(c.commute_tier)}</span>
                <span class="gh-tag">${esc(c.category)}</span>
                <span class="gh-tag ${statusBadgeClass(c.outreach_status)}">${esc(c.outreach_status.replace('_', ' '))}</span>
              </div>
              <h3 style="margin:2px 0 4px;font-size:1.05rem;">${esc(c.name)}</h3>
              <p class="gh-muted" style="margin:0;">${esc(c.location || 'Bulacan / North QC Corridor')}</p>
            </div>
            <div style="display:flex;gap:8px;align-items:center;flex-wrap:wrap;">
              <select class="filter-select" aria-label="Outreach status for ${esc(c.name)}" onchange="updateOutreachStatus(${c.id}, this.value)" style="min-width:130px;">
                ${['new', 'drafted', 'emailed', 'follow_up', 'replied', 'not_interested'].map(s =>
                  `<option value="${s}" ${c.outreach_status === s ? 'selected' : ''}>${s.replace('_', ' ')}</option>`
                ).join('')}
              </select>
              <button type="button" class="btn-gmail-refresh" onclick="openOutreachDraftModal(${c.id})">Cold Email</button>
            </div>
          </div>

          <div style="display:flex;gap:14px;flex-wrap:wrap;margin-top:10px;font-size:0.88rem;">
            <span><strong>Email:</strong> ${hasEmail ? `<a href="mailto:${esc(c.contact_email)}">${esc(c.contact_email)}</a>` : '<span class="gh-muted">Not set yet</span>'}</span>
            ${c.contact_phone ? `<span><strong>Phone:</strong> ${esc(c.contact_phone)}</span>` : ''}
            ${c.website ? `<a href="${esc(c.website)}" target="_blank" rel="noopener">Website &nearr;</a>` : ''}
            ${c.careers_url ? `<a href="${esc(c.careers_url)}" target="_blank" rel="noopener">Careers Page &nearr;</a>` : ''}
            ${c.facebook_url ? `<a href="${esc(c.facebook_url)}" target="_blank" rel="noopener">Facebook &nearr;</a>` : ''}
            ${c.last_contacted_at ? `<span class="gh-muted">Last emailed: ${esc(c.last_contacted_at)}</span>` : ''}
          </div>

          ${c.notes ? `<p class="gh-muted" style="margin:8px 0 0;font-size:0.86rem;">${esc(c.notes)}</p>` : ''}

          <div style="display:flex;gap:8px;align-items:center;flex-wrap:wrap;margin-top:10px;">
            <input type="email" id="inline-email-${c.id}" value="${esc(c.contact_email)}" placeholder="Add/update HR email..." class="custom-preset-input" style="max-width:260px;" />
            <button type="button" class="btn-subtle" onclick="saveInlineOutreachEmail(${c.id})">Save Email</button>
            <button type="button" class="btn-subtle" onclick="deleteOutreachCompanyRow(${c.id})" style="margin-left:auto;">Remove</button>
          </div>
        </article>
      `;
    }).join('');
  }

  async function loadBulacanOutreach() {
    const feed = document.getElementById('bulacan-companies-feed');
    if (feed) feed.setAttribute('aria-busy', 'true');
    const params = new URLSearchParams();
    const search = document.getElementById('bulacan-search-input')?.value?.trim() || '';
    const tier = document.getElementById('bulacan-tier-filter')?.value || 'all';
    const category = document.getElementById('bulacan-category-filter')?.value || 'all';
    const status = document.getElementById('bulacan-status-filter')?.value || 'all';
    const hasEmailOnly = document.getElementById('bulacan-email-only')?.checked || false;
    if (search) params.set('search', search);
    if (tier !== 'all') params.set('tier', tier);
    if (category !== 'all') params.set('category', category);
    if (status !== 'all') params.set('status', status);
    if (hasEmailOnly) params.set('has_email_only', '1');

    try {
      const resp = await fetch(`/api/outreach/companies?${params.toString()}`, { headers: authHeaders() });
      if (!resp.ok) throw new Error(`HTTP ${resp.status}`);
      const data = await resp.json();
      outreachCompanies = data.companies || [];
      renderStats(data.stats || {});
      renderCompanies();
    } catch (err) {
      if (feed) feed.innerHTML = `<div class="gh-status">Could not load companies: ${esc(err.message)}</div>`;
    } finally {
      if (feed) feed.setAttribute('aria-busy', 'false');
    }
    pollBulacanScrapeStatus();
  }

  function renderBulacanProgress(st) {
    if (!st) return;
    const stateEl = document.getElementById('bulacan-progress-state');
    const stepEl = document.getElementById('bulacan-progress-step');
    const detailEl = document.getElementById('bulacan-progress-detail');
    const fillEl = document.getElementById('bulacan-progress-fill');
    const pctEl = document.getElementById('bulacan-progress-pct');
    const jobsEl = document.getElementById('bulacan-progress-jobs');
    const coEl = document.getElementById('bulacan-progress-companies');
    const emailEl = document.getElementById('bulacan-progress-emails');
    const startBtn = document.getElementById('btn-bulacan-scrape-all');
    const stopBtn = document.getElementById('btn-bulacan-scrape-stop');

    const pct = Math.max(0, Math.min(100, Number(st.pct || 0)));
    if (stateEl) stateEl.textContent = (st.state || 'idle').toUpperCase();
    if (stepEl) stepEl.textContent = st.step || 'Bulacan Scraper Ready';
    if (detailEl) detailEl.textContent = st.detail || '';
    if (fillEl) fillEl.style.width = `${pct}%`;
    if (pctEl) pctEl.textContent = `${pct}%`;
    if (jobsEl) jobsEl.textContent = `+${st.jobs_added || 0} jobs (${st.jobs_fetched || 0} found)`;
    if (coEl) coEl.textContent = `${st.companies_processed || 0} companies${st.gmaps_discovered ? ` (${st.gmaps_discovered} Maps)` : ''}`;
    if (emailEl) emailEl.textContent = `${st.emails_crawled || 0} emails`;
    if (startBtn) startBtn.disabled = Boolean(st.running);
    if (stopBtn) stopBtn.hidden = !st.running;
  }

  async function pollBulacanScrapeStatus() {
    clearTimeout(bulacanPollTimer);
    try {
      const resp = await fetch('/api/outreach/bulacan-scrape/status', { headers: authHeaders() });
      if (!resp.ok) return;
      const st = await resp.json();
      renderBulacanProgress(st);
      if (st.running) {
        wasBulacanRunning = true;
        bulacanPollTimer = setTimeout(pollBulacanScrapeStatus, 1800);
      } else if (wasBulacanRunning) {
        wasBulacanRunning = false;
        notify(`Bulacan scrape finished: +${st.jobs_added || 0} jobs, ${st.companies_processed || 0} companies, ${st.emails_crawled || 0} emails.`, 'success');
        loadBulacanOutreach();
      }
    } catch (_) {}
  }

  async function startBulacanScrape(mode) {
    const resp = await fetch('/api/outreach/bulacan-scrape/start', {
      method: 'POST',
      headers: authHeaders(),
      body: JSON.stringify({ mode: mode || 'all', include_osm: true, include_qc: true, days: 14 }),
    });
    if (!resp.ok) {
      notify('Could not start Bulacan scraper (admin login required).', 'error');
      return;
    }
    const data = await resp.json();
    if (data.status) renderBulacanProgress(data.status);
    wasBulacanRunning = true;
    notify('Started separate Bulacan scraper + OSM company harvester.', 'info');
    pollBulacanScrapeStatus();
  }

  async function stopBulacanScrape() {
    const resp = await fetch('/api/outreach/bulacan-scrape/stop', {
      method: 'POST',
      headers: authHeaders(),
    });
    if (resp.ok) {
      const st = await resp.json();
      renderBulacanProgress(st);
      notify('Stopping Bulacan scraper...', 'info');
    }
  }

  function handleBulacanSearch() {
    clearTimeout(outreachSearchTimer);
    outreachSearchTimer = setTimeout(loadBulacanOutreach, 220);
  }

  function toggleAddCompanyForm(force) {
    const form = document.getElementById('bulacan-add-company-form');
    if (!form) return;
    form.hidden = typeof force === 'boolean' ? !force : !form.hidden;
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
    toggleAddCompanyForm(false);
    notify('Company saved to Bulacan Outreach directory.', 'success');
    loadBulacanOutreach();
  }

  async function updateOutreachStatus(companyId, newStatus) {
    const resp = await fetch(`/api/outreach/companies/${companyId}`, {
      method: 'PUT',
      headers: authHeaders(),
      body: JSON.stringify({ outreach_status: newStatus }),
    });
    if (resp.ok) {
      notify(`Status updated to ${newStatus.replace('_', ' ')}`, 'success');
      loadBulacanOutreach();
    }
  }

  async function saveInlineOutreachEmail(companyId) {
    const input = document.getElementById(`inline-email-${companyId}`);
    const email = input ? input.value.trim() : '';
    const resp = await fetch(`/api/outreach/companies/${companyId}`, {
      method: 'PUT',
      headers: authHeaders(),
      body: JSON.stringify({ contact_email: email }),
    });
    if (resp.ok) {
      notify('Contact email saved.', 'success');
      loadBulacanOutreach();
    }
  }

  async function deleteOutreachCompanyRow(companyId) {
    const resp = await fetch(`/api/outreach/companies/${companyId}/delete`, {
      method: 'POST',
      headers: authHeaders(),
    });
    if (resp.ok) {
      notify('Company removed.', 'info');
      loadBulacanOutreach();
    }
  }

  async function syncOutreachCompaniesFromJobs(btn) {
    if (btn) btn.disabled = true;
    try {
      const resp = await fetch('/api/outreach/companies/sync-from-jobs', {
        method: 'POST',
        headers: authHeaders(),
        body: JSON.stringify({ include_full_qc: true }),
      });
      const data = await resp.json();
      notify(`Synced ${data.synced || 0} Near-Bulacan / QC companies from Jobs DB.`, 'success');
      loadBulacanOutreach();
    } catch (err) {
      notify('Sync failed: ' + err.message, 'error');
    } finally {
      if (btn) btn.disabled = false;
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
    if (modal) modal.hidden = false;
  }

  function closeOutreachDraftModal() {
    const modal = document.getElementById('outreach-draft-modal');
    if (modal) modal.hidden = true;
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

  window.loadBulacanOutreach = loadBulacanOutreach;
  window.handleBulacanSearch = handleBulacanSearch;
  window.toggleAddCompanyForm = toggleAddCompanyForm;
  window.submitNewOutreachCompany = submitNewOutreachCompany;
  window.updateOutreachStatus = updateOutreachStatus;
  window.saveInlineOutreachEmail = saveInlineOutreachEmail;
  window.deleteOutreachCompanyRow = deleteOutreachCompanyRow;
  window.syncOutreachCompaniesFromJobs = syncOutreachCompaniesFromJobs;
  window.openOutreachDraftModal = openOutreachDraftModal;
  window.closeOutreachDraftModal = closeOutreachDraftModal;
  window.copyOutreachDraft = copyOutreachDraft;
  window.openOutreachInGmail = openOutreachInGmail;
  window.markActiveDraftEmailed = markActiveDraftEmailed;
  window.startBulacanScrape = startBulacanScrape;
  window.stopBulacanScrape = stopBulacanScrape;
  window.pollBulacanScrapeStatus = pollBulacanScrapeStatus;
})();
