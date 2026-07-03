const DEFAULT_MAPPINGS = [];

let currentTabId = null;

// --- Helpers ---

function isValidGlob(str) {
  return str.startsWith('http://') || str.startsWith('https://');
}

function isValidRegex(str) {
  try { new RegExp(str); return true; }
  catch { return false; }
}

async function getMappings() {
  const { mappings = DEFAULT_MAPPINGS } = await chrome.storage.sync.get('mappings');
  return mappings;
}

async function saveMappings(mappings) {
  await chrome.storage.sync.set({ mappings });
}

// --- Render ---

function makeRow(m = {}) {
  const row = document.createElement('div');
  row.className = 'pattern-row';

  const isRegex = !!m.isRegex;

  const fromInput = document.createElement('input');
  fromInput.type = 'text';
  fromInput.value = m.from ?? '';
  fromInput.dataset.field = 'from';

  const toInput = document.createElement('input');
  toInput.type = 'text';
  toInput.value = m.to ?? '';
  toInput.dataset.field = 'to';
  toInput.placeholder = 'http://localhost:3000/path/$1';
  toInput.addEventListener('input', markDirty);

  const enabledBox = document.createElement('input');
  enabledBox.type = 'checkbox';
  enabledBox.checked = m.enabled !== false;
  enabledBox.title = 'Enabled';
  enabledBox.dataset.field = 'enabled';
  enabledBox.addEventListener('change', markDirty);

  const regexBtn = document.createElement('button');
  regexBtn.className = 'btn-mode';
  regexBtn.dataset.field = 'isRegex';
  regexBtn.title = 'Toggle glob / regex mode';

  function applyMode(rxMode) {
    regexBtn.textContent = rxMode ? '.*' : '*';
    regexBtn.classList.toggle('active', rxMode);
    fromInput.placeholder = rxMode
      ? 'https://example\.com/path/(.+)'
      : 'https://example.com/path/*';
    const validate = rxMode ? isValidRegex : isValidGlob;
    fromInput.classList.toggle('invalid', fromInput.value !== '' && !validate(fromInput.value));
  }

  applyMode(isRegex);

  regexBtn.addEventListener('click', () => {
    const nowRegex = regexBtn.dataset.field === 'isRegex' && !regexBtn.classList.contains('active');
    applyMode(nowRegex);
    markDirty();
  });

  fromInput.addEventListener('input', () => {
    const rxMode = regexBtn.classList.contains('active');
    const validate = rxMode ? isValidRegex : isValidGlob;
    fromInput.classList.toggle('invalid', !validate(fromInput.value));
    markDirty();
  });

  const delBtn = document.createElement('button');
  delBtn.className = 'btn-del';
  delBtn.textContent = '×';
  delBtn.title = 'Remove';
  delBtn.addEventListener('click', () => { row.remove(); markDirty(); });

  row.appendChild(fromInput);
  row.appendChild(toInput);
  row.appendChild(enabledBox);
  row.appendChild(regexBtn);
  row.appendChild(delBtn);
  return row;
}

function renderPatterns(mappings) {
  const list = document.getElementById('patterns-list');
  list.innerHTML = '';
  mappings.forEach(m => list.appendChild(makeRow(m)));
}

function readRows() {
  const rows = document.querySelectorAll('.pattern-row');
  return Array.from(rows).map((row, i) => ({
    id: String(i + 1),
    from: row.querySelector('[data-field="from"]').value.trim(),
    to: row.querySelector('[data-field="to"]').value.trim(),
    enabled: row.querySelector('[data-field="enabled"]').checked,
    isRegex: row.querySelector('[data-field="isRegex"]').classList.contains('active')
  }));
}

let dirty = false;

function markDirty() {
  dirty = true;
  document.getElementById('save-btn').disabled = false;
}

function showSaved() {
  const el = document.getElementById('save-status');
  el.classList.add('visible');
  setTimeout(() => el.classList.remove('visible'), 1500);
}

// --- Toggle ---

async function updateToggleBtn(isActive) {
  const btn = document.getElementById('toggle-btn');
  const status = document.getElementById('tab-status');
  if (isActive) {
    btn.textContent = 'Disable';
    btn.className = 'on';
    status.textContent = 'active';
  } else {
    btn.textContent = 'Enable';
    btn.className = 'off';
    status.textContent = 'inactive';
  }
}

// --- Init ---

async function init() {
  const [tab] = await chrome.tabs.query({ active: true, currentWindow: true });
  currentTabId = tab?.id;

  // Estado actual del tab
  const state = await chrome.runtime.sendMessage({ action: 'getState', tabId: currentTabId });
  await updateToggleBtn(state?.attached);

  // Cargar patterns
  const mappings = await getMappings();
  renderPatterns(mappings);
  document.getElementById('save-btn').disabled = true;
}

document.getElementById('toggle-btn').addEventListener('click', async () => {
  const btn = document.getElementById('toggle-btn');
  const isOn = btn.classList.contains('on');
  const response = await chrome.runtime.sendMessage({
    action: isOn ? 'detach' : 'attach',
    tabId: currentTabId
  });
  await updateToggleBtn(response?.attached);
});

document.getElementById('add-btn').addEventListener('click', () => {
  const list = document.getElementById('patterns-list');
  const row = makeRow();
  list.appendChild(row);
  row.querySelector('[data-field="from"]').focus();
  markDirty();
});

document.getElementById('save-btn').addEventListener('click', async () => {
  const mappings = readRows();
  const hasInvalid = mappings.some(m =>
    m.isRegex ? !isValidRegex(m.from) : !isValidGlob(m.from)
  );
  if (hasInvalid) return;

  await saveMappings(mappings);
  await chrome.runtime.sendMessage({ action: 'reloadMappings' });
  document.getElementById('save-btn').disabled = true;
  dirty = false;
  showSaved();
});

init();
