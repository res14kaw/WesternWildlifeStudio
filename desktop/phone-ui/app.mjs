const byId = id => document.getElementById(id);
const modes = {
  auto: 'Auto',
  wildlife_youtube: 'Wildlife',
  universal_studio: 'Universal',
  kids_story: 'Kids Story',
};
const statusLabels = {
  queued: 'Queued',
  preparing: 'Preparing',
  ready: 'Prepared',
  rendering: 'Rendering',
  finished: 'Finished',
  failed: 'Needs attention',
  interrupted: 'Interrupted',
};
const activeStatuses = new Set(['queued', 'preparing', 'rendering']);
const projectIdPattern = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
const shaPattern = /^[0-9a-f]{64}$/i;
const tokenPattern = /^[A-Za-z0-9_-]{32,128}$/;
const sessionStorageKey = 'western-wildlife-phone-session';

function savedSession() {
  try {
    const value = localStorage.getItem(sessionStorageKey);
    return tokenPattern.test(value || '') ? value : '';
  } catch {
    return '';
  }
}

let paired = false;
let checkingSession = false;
let authVersion = 0;
let activeTab = 'create';
let currentProject = null;
let projects = [];
let projectsFingerprint = '';
let listVersion = 0;
let listRequest = false;
let pollTimer = null;
let pendingCreate = null;
let sessionToken = savedSession();

function setSessionToken(value) {
  sessionToken = value;
  try {
    if (value) localStorage.setItem(sessionStorageKey, value);
    else localStorage.removeItem(sessionStorageKey);
  } catch {
    // Safari can disable storage. The current tab can still pair in memory.
  }
}

class RequestError extends Error {
  constructor(message, status) {
    super(message);
    this.status = status;
  }
}

async function request(endpoint, body) {
  const controller = new AbortController();
  const deadline = setTimeout(() => controller.abort(), body === undefined ? 18000 : 125000);
  try {
    const headers = {
      ...(sessionToken ? {Authorization: 'Bearer ' + sessionToken} : {}),
      ...(body === undefined ? {} : {'Content-Type': 'application/json'}),
    };
    const response = await fetch('/api/' + endpoint, {
      credentials: 'omit',
      cache: 'no-store',
      headers,
      signal: controller.signal,
      ...(body === undefined ? {} : {
        method: 'POST', body: JSON.stringify(body),
      }),
    });
    const data = await response.json().catch(() => null);
    if (!response.ok || !data) {
      throw new RequestError(data?.error || 'Studio returned an unexpected response.', response.status);
    }
    return data;
  } catch (error) {
    if (error instanceof RequestError) throw error;
    throw new RequestError('Studio did not respond. Check that the Windows app is open and Tailscale is connected.', 0);
  } finally {
    clearTimeout(deadline);
  }
}

function setText(node, text) {
  if (node.textContent !== text) node.textContent = text;
}

function feedback(id, message = '') {
  const node = byId(id);
  setText(node, message);
  node.hidden = !message;
}

function connection(state, label) {
  const node = byId('connection');
  node.dataset.state = state;
  setText(node, label);
}

function setGate(view) {
  byId('connect-view').hidden = view !== 'connect';
  byId('pair-view').hidden = view !== 'pair';
  byId('paired-view').hidden = view !== 'studio';
  byId('tab-bar').hidden = view !== 'studio';
}

function closeDetail() {
  if (!currentProject) return;
  currentProject = null;
  const video = byId('video');
  video.pause();
  video.removeAttribute('src');
  video.load();
  byId('download').removeAttribute('href');
  byId('download').hidden = true;
  byId('reload-video').hidden = true;
  byId('project-detail').hidden = true;
  byId('projects-list-view').hidden = false;
  feedback('video-status');
  feedback('video-feedback');
}

function selectTab(tab, moveFocus = true) {
  if (tab === 'create') closeDetail();
  activeTab = tab;
  byId('create-view').hidden = tab !== 'create';
  byId('projects-view').hidden = tab !== 'projects';
  for (const name of ['create', 'projects']) {
    const button = byId('tab-' + name);
    if (tab === name) button.setAttribute('aria-current', 'page');
    else button.removeAttribute('aria-current');
  }
  if (moveFocus) {
    window.scrollTo(0, 0);
    byId(tab === 'projects' && currentProject ? 'detail-title' : tab + '-title').focus({preventScroll: true});
  }
}

function setUnpaired() {
  paired = false;
  authVersion++;
  clearTimeout(pollTimer);
  closeDetail();
  projects = [];
  projectsFingerprint = '';
  pendingCreate = null;
  setSessionToken('');
  byId('project-list').replaceChildren();
  byId('create-form').reset();
  feedback('create-feedback');
  feedback('network-warning');
}

function pairingScreen(message = '') {
  setUnpaired();
  connection('waiting', 'Pairing required');
  setGate('pair');
  feedback('pair-feedback', message);
}

function connectionScreen(message) {
  setUnpaired();
  connection('offline', 'Disconnected');
  setGate('connect');
  setText(byId('connect-message'), message);
  byId('reconnect').hidden = false;
}

function authenticatedScreen() {
  const wasPaired = paired;
  paired = true;
  connection('online', 'Connected');
  setGate('studio');
  selectTab(wasPaired ? activeTab : 'create', false);
  if (!wasPaired) setText(byId('queue-summary'), 'Loading your queue…');
  feedback('network-warning');
  schedulePoll(0);
}

async function connect() {
  if (checkingSession) return;
  checkingSession = true;
  byId('reconnect').disabled = true;
  try {
    const result = await request('session');
    if (result.paired === true && sessionToken) authenticatedScreen();
    else pairingScreen(paired ? 'The pairing expired. Generate a fresh code on your PC.' : '');
  } catch (error) {
    if (error.status === 401) {
      pairingScreen('The pairing expired. Generate a fresh code on your PC.');
    } else if (error.status === 403) {
      connectionScreen('Connect this iPhone to the same Tailscale account as your PC, then try again.');
    } else if (paired) {
      markOffline(error.message);
    } else {
      connectionScreen(error.message);
    }
  } finally {
    checkingSession = false;
    byId('reconnect').disabled = false;
  }
}

function markOffline(message) {
  connection('offline', 'Disconnected');
  feedback('network-warning', message);
}

function handleSessionError(error) {
  if (error.status === 401) {
    pairingScreen('The pairing expired or was removed. Generate a fresh code on your PC.');
    return true;
  }
  if (error.status === 403) {
    connectionScreen('Studio could not verify this iPhone. Check the Tailscale connection, then try again.');
    return true;
  }
  return false;
}

function make(tag, className, text) {
  const node = document.createElement(tag);
  if (className) node.className = className;
  if (text) node.textContent = text;
  return node;
}

function duration(value) {
  if (!Number.isFinite(value) || value <= 0) return '';
  const seconds = Math.round(value);
  const minutes = Math.floor(seconds / 60);
  return minutes + ':' + String(seconds % 60).padStart(2, '0');
}

function projectMetadata(project) {
  return [
    modes[project.productionMode],
    project.format === 'short' ? 'Short' : project.format === 'long' ? 'Full video' : '',
    duration(project.durationSeconds),
  ].filter(Boolean).join(' · ');
}

function playable(project) {
  return project.status === 'finished' && shaPattern.test(project.videoSha || '');
}

function nativeMediaUrl(raw, expectedPath) {
  if (typeof raw !== 'string' || !raw.startsWith('/') || raw.startsWith('//')) return null;
  const url = new URL(raw, location.origin);
  return url.origin === location.origin && url.pathname === expectedPath && url.search &&
    !url.hash && !url.username && !url.password ? url.href : null;
}

async function getMediaTicket(selection) {
  if (!paired || currentProject !== selection || selection.requesting) return;
  selection.requesting = true;
  const base = '/api/projects/' + encodeURIComponent(selection.id);
  byId('reload-video').hidden = true;
  feedback('video-feedback');
  feedback('video-status', 'Opening video…');
  try {
    const result = await request(base.slice('/api/'.length) + '/media-ticket', {sha: selection.sha});
    if (currentProject !== selection) return;
    const playback = nativeMediaUrl(result.playbackUrl, base + '/playback');
    const download = nativeMediaUrl(result.downloadUrl, base + '/download');
    const expiry = Number.isFinite(result.expiresAt) ? result.expiresAt : Date.parse(result.expiresAt);
    if (!playback || !download || !Number.isFinite(expiry) || expiry <= Date.now()) {
      throw new RequestError('Studio did not return a valid playback link.', 0);
    }
    selection.expiresAt = expiry;
    byId('video').src = playback;
    byId('download').href = download;
    byId('download').hidden = false;
  } catch (error) {
    if (currentProject === selection && !handleSessionError(error)) {
      feedback('video-feedback', error.message);
      byId('reload-video').hidden = false;
    }
  } finally {
    selection.requesting = false;
    if (currentProject === selection) feedback('video-status');
  }
}

function showProject(project) {
  if (!projectIdPattern.test(project.id) || !playable(project)) return;
  closeDetail();
  currentProject = {id: project.id, sha: project.videoSha, expiresAt: 0, requesting: false};
  setText(byId('detail-title'), project.title || 'Finished video');
  setText(byId('detail-meta'), projectMetadata(project));
  byId('projects-list-view').hidden = true;
  byId('project-detail').hidden = false;
  selectTab('projects');
  void getMediaTicket(currentProject);
}

function projectCard(project) {
  const node = make('li', 'project');
  const heading = make('div', 'project-heading');
  const title = make('h2', '', project.title || 'Untitled video');
  const badge = make('span', 'project-state', statusLabels[project.status] || 'In Studio');
  badge.dataset.status = project.status;
  heading.append(title, badge);
  node.append(heading);

  const meta = projectMetadata(project);
  if (meta) node.append(make('p', 'meta', meta));
  if (project.message && !playable(project)) node.append(make('p', '', project.message));
  if (activeStatuses.has(project.status) && Number.isFinite(project.progress)) {
    const progress = make('progress');
    progress.max = 100;
    progress.value = Math.max(0, Math.min(100, project.progress));
    progress.setAttribute('aria-label', 'Render progress for ' + (project.title || 'video'));
    node.append(progress);
  }
  if (playable(project)) {
    const watch = make('button', 'button secondary watch', 'Watch');
    watch.type = 'button';
    watch.dataset.project = project.id;
    watch.setAttribute('aria-label', 'Watch ' + (project.title || 'video'));
    node.append(watch);
  }
  return node;
}

function updateProjects(result) {
  projects = Array.isArray(result) ? result.filter(item => item && projectIdPattern.test(item.id)) : [];
  if (currentProject && !projects.some(item => item.id === currentProject.id && item.videoSha === currentProject.sha && playable(item))) {
    closeDetail();
    if (activeTab === 'projects') {
      byId('projects-title').focus({preventScroll: true});
    }
  }
  const active = projects.filter(project => activeStatuses.has(project.status)).length;
  const count = projects.length;
  const countLabel = count + (count === 1 ? ' project' : ' projects');
  setText(byId('queue-summary'), active ? active + ' in progress · ' + countLabel : countLabel);
  byId('queue-empty').hidden = count !== 0;
  const fingerprint = JSON.stringify(projects);
  if (fingerprint === projectsFingerprint) return;
  projectsFingerprint = fingerprint;
  const focusedId = document.activeElement?.dataset.project;
  byId('project-list').replaceChildren(...projects.map(projectCard));
  if (focusedId && activeTab === 'projects' && !currentProject) {
    [...byId('project-list').querySelectorAll('button[data-project]')]
      .find(button => button.dataset.project === focusedId)?.focus({preventScroll: true});
  }
}

function schedulePoll(delay) {
  clearTimeout(pollTimer);
  if (paired && !document.hidden) pollTimer = setTimeout(refreshProjects, delay);
}

async function refreshProjects() {
  if (!paired || document.hidden || listRequest) return;
  listRequest = true;
  const version = authVersion;
  const revision = listVersion;
  try {
    const result = await request('projects');
    if (version === authVersion && revision === listVersion) {
      updateProjects(result.projects);
      connection('online', 'Connected');
      feedback('network-warning');
    }
  } catch (error) {
    if (version === authVersion && !handleSessionError(error)) markOffline(error.message);
  } finally {
    listRequest = false;
    schedulePoll(projects.some(project => activeStatuses.has(project.status)) ? 2800 : 6500);
  }
}

byId('pair-form').addEventListener('submit', async event => {
  event.preventDefault();
  const code = byId('pair-code').value.replace(/[\s-]/g, '');
  if (!/^\d{8}$/.test(code)) {
    feedback('pair-feedback', 'Enter the 8 digits from Phone access on your PC.');
    return;
  }
  const button = byId('pair-submit');
  if (button.disabled) return;
  button.disabled = true;
  setText(button, 'Pairing…');
  feedback('pair-feedback');
  try {
    const result = await request('pair', {code});
    if (result.paired !== true || typeof result.token !== 'string' || !tokenPattern.test(result.token)) {
      throw new RequestError('This iPhone could not pair with Studio.', 409);
    }
    setSessionToken(result.token);
    byId('pair-code').value = '';
    authenticatedScreen();
    byId('create-title').focus({preventScroll: true});
  } catch (error) {
    feedback('pair-feedback', error.message);
  } finally {
    button.disabled = false;
    setText(button, 'Pair with Studio');
  }
});

byId('create-form').addEventListener('submit', async event => {
  event.preventDefault();
  const button = byId('create-submit');
  if (!paired || button.disabled) return;
  const prompt = byId('prompt').value.trim();
  if (!prompt) {
    feedback('create-feedback', 'Describe the video you want to generate.');
    byId('prompt').focus();
    return;
  }
  const productionMode = new FormData(event.currentTarget).get('productionMode');
  const version = authVersion;
  feedback('create-feedback');
  button.disabled = true;
  setText(button.querySelector('span'), 'Sending to Studio…');
  try {
    if (pendingCreate?.prompt !== prompt || pendingCreate?.productionMode !== productionMode) {
      pendingCreate = {prompt, productionMode, requestId: crypto.randomUUID()};
    }
    const result = await request('projects', pendingCreate);
    if (!paired || version !== authVersion) return;
    if (!projectIdPattern.test(result.project?.id || '')) {
      throw new RequestError('Studio did not confirm a project. Try the same request again.', 0);
    }
    pendingCreate = null;
    byId('prompt').value = '';
    listVersion++;
    updateProjects([result.project, ...projects.filter(item => item.id !== result.project.id)]);
    feedback('network-warning');
    selectTab('projects');
    schedulePoll(0);
  } catch (error) {
    if (version === authVersion && !handleSessionError(error)) {
      feedback('create-feedback', error.message || 'Studio could not receive this video.');
    }
  } finally {
    button.disabled = false;
    setText(button.querySelector('span'), 'Generate video');
  }
});

byId('sign-out').addEventListener('click', async event => {
  const button = event.currentTarget;
  button.disabled = true;
  feedback('signout-feedback');
  try {
    await request('logout', {});
    pairingScreen();
  } catch (error) {
    if (!handleSessionError(error)) feedback('signout-feedback', error.message);
  } finally {
    button.disabled = false;
  }
});

byId('reconnect').addEventListener('click', connect);
byId('tab-create').addEventListener('click', () => selectTab('create'));
byId('tab-projects').addEventListener('click', () => {
  selectTab('projects');
  schedulePoll(0);
});
byId('empty-create').addEventListener('click', () => selectTab('create'));
byId('project-list').addEventListener('click', event => {
  const id = event.target.closest('button[data-project]')?.dataset.project;
  const project = projects.find(item => item.id === id);
  if (project) showProject(project);
});
byId('back-to-projects').addEventListener('click', () => {
  closeDetail();
  selectTab('projects');
});
byId('video').addEventListener('error', () => {
  if (currentProject && byId('video').getAttribute('src')) {
    feedback('video-feedback', 'This MP4 could not play. Reload the video or check the export on your PC.');
    byId('reload-video').hidden = false;
  }
});
byId('reload-video').addEventListener('click', () => {
  if (currentProject) void getMediaTicket(currentProject);
});
byId('download').addEventListener('click', event => {
  if (currentProject?.expiresAt <= Date.now()) {
    event.preventDefault();
    void getMediaTicket(currentProject);
    feedback('video-feedback', 'Tap Download MP4 again after the video reloads.');
  }
});
window.addEventListener('online', connect);
window.addEventListener('offline', () => {
  if (paired) markOffline('Reconnect Tailscale and leave Studio open on your PC.');
});
window.addEventListener('pageshow', event => {
  if (event.persisted) connect();
});
document.addEventListener('visibilitychange', () => {
  if (document.hidden) clearTimeout(pollTimer);
  else {
    connect();
    if (currentProject && !currentProject.requesting && currentProject.expiresAt <= Date.now()) {
      void getMediaTicket(currentProject);
    }
  }
});

connect();
