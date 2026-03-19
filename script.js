/* ==========================================================
   QUIZMAKER – script.js
   Single-file application logic. Modules:
     1. Utils          – helper functions
     2. DataStore      – question data, localStorage, JSON I/O
     3. EditorUI       – question list rendering, form, CRUD
     4. ImportUI       – CSV / Excel import pipeline
     5. QuizUI         – settings, player, timer, results
     6. App            – bootstrap, event-binding, tab routing
   ========================================================== */

'use strict';

/* ----------------------------------------------------------
   1. UTILS
   ---------------------------------------------------------- */
const Utils = (() => {

  /** Generate a unique question ID */
  function uid() {
    return 'q_' + Date.now().toString(36) + '_' + Math.random().toString(36).slice(2, 9);
  }

  /** Fisher-Yates shuffle (returns new array) */
  function shuffle(arr) {
    const a = [...arr];
    for (let i = a.length - 1; i > 0; i--) {
      const j = Math.floor(Math.random() * (i + 1));
      [a[i], a[j]] = [a[j], a[i]];
    }
    return a;
  }

  /** Safely render text to DOM (no innerHTML injection) */
  function esc(text) {
    const d = document.createElement('div');
    d.textContent = text ?? '';
    return d.innerHTML;
  }

  /**
   * Parse CSV text into array of row-objects.
   * Handles quoted fields, commas inside quotes, escaped double-quotes ("").
   * Returns { headers: string[], rows: object[] }
   */
  function parseCSV(text) {
    const lines = text.replace(/\r\n/g, '\n').replace(/\r/g, '\n').split('\n');
    const nonEmpty = lines.filter(l => l.trim() !== '');
    if (nonEmpty.length < 1) return { headers: [], rows: [] };

    const headers = parseCSVLine(nonEmpty[0]).map(h => h.trim().toLowerCase());
    const rows = [];

    for (let i = 1; i < nonEmpty.length; i++) {
      const values = parseCSVLine(nonEmpty[i]);
      const row = {};
      headers.forEach((h, idx) => {
        row[h] = (values[idx] ?? '').trim();
      });
      rows.push(row);
    }

    return { headers, rows };
  }

  /** Parse a single CSV line, respecting quoted fields */
  function parseCSVLine(line) {
    const result = [];
    let current = '';
    let inQuotes = false;

    for (let i = 0; i < line.length; i++) {
      const ch = line[i];

      if (ch === '"') {
        if (inQuotes && line[i + 1] === '"') {
          // Escaped double-quote inside a quoted field
          current += '"';
          i++;
        } else {
          inQuotes = !inQuotes;
        }
      } else if (ch === ',' && !inQuotes) {
        result.push(current);
        current = '';
      } else {
        current += ch;
      }
    }
    result.push(current);
    return result;
  }

  /** Read a File object as text (UTF-8) */
  function readFileAsText(file) {
    return new Promise((resolve, reject) => {
      const reader = new FileReader();
      reader.onload = e => resolve(e.target.result);
      reader.onerror = () => reject(new Error('Datei konnte nicht gelesen werden.'));
      reader.readAsText(file, 'UTF-8');
    });
  }

  /** Read a File object as ArrayBuffer (for SheetJS) */
  function readFileAsBuffer(file) {
    return new Promise((resolve, reject) => {
      const reader = new FileReader();
      reader.onload = e => resolve(e.target.result);
      reader.onerror = () => reject(new Error('Datei konnte nicht gelesen werden.'));
      reader.readAsArrayBuffer(file);
    });
  }

  /** Trigger a file download in the browser */
  function downloadFile(content, filename, mimeType) {
    const blob = new Blob([content], { type: mimeType });
    const url = URL.createObjectURL(blob);
    const a = document.createElement('a');
    a.href = url;
    a.download = filename;
    document.body.appendChild(a);
    a.click();
    document.body.removeChild(a);
    URL.revokeObjectURL(url);
  }

  /** Human-readable question type label */
  function typeLabel(type) {
    const map = {
      single:   'Einfachauswahl',
      multiple: 'Mehrfachauswahl',
      boolean:  'Wahr/Falsch',
      text:     'Freitext',
    };
    return map[type] || type;
  }

  /** Human-readable difficulty label */
  function diffLabel(diff) {
    const map = { leicht: 'Leicht', mittel: 'Mittel', schwer: 'Schwer' };
    return map[diff] || '';
  }

  return { uid, shuffle, esc, parseCSV, readFileAsText, readFileAsBuffer, downloadFile, typeLabel, diffLabel };
})();


/* ----------------------------------------------------------
   2. DATA STORE
   ---------------------------------------------------------- */
const DataStore = (() => {

  const LS_KEY = 'quizmaker_data';

  /** @type {QuizQuestion[]} */
  let questions = [];

  /**
   * @typedef {Object} QuizQuestion
   * @property {string}   id
   * @property {string}   type         single | multiple | boolean | text
   * @property {string}   question
   * @property {string[]} options
   * @property {string[]} correctAnswers
   * @property {string}   category
   * @property {string}   difficulty   leicht | mittel | schwer | ''
   * @property {string}   explanation
   */

  function getAll() { return [...questions]; }

  function getById(id) { return questions.find(q => q.id === id) || null; }

  function add(q) {
    questions.push(q);
    _save();
  }

  function update(updated) {
    const idx = questions.findIndex(q => q.id === updated.id);
    if (idx !== -1) { questions[idx] = updated; _save(); }
  }

  function remove(id) {
    questions = questions.filter(q => q.id !== id);
    _save();
  }

  function clear() {
    questions = [];
    _save();
  }

  function addMany(qs) {
    questions.push(...qs);
    _save();
  }

  /** Get distinct, non-empty categories sorted alphabetically */
  function getCategories() {
    return [...new Set(questions.map(q => q.category).filter(Boolean))].sort();
  }

  // ---- JSON persistence ----

  function exportJSON() {
    return JSON.stringify({ version: 1, questions }, null, 2);
  }

  function importJSON(jsonText) {
    const data = JSON.parse(jsonText);
    if (!data.questions || !Array.isArray(data.questions)) {
      throw new Error('Ungültiges Dateiformat: "questions" Array fehlt.');
    }
    // Validate & normalise each question
    const validated = data.questions.map((q, i) => normalise(q, i));
    questions = validated;
    _save();
    return validated.length;
  }

  // ---- localStorage ----

  function _save() {
    try {
      localStorage.setItem(LS_KEY, JSON.stringify(questions));
    } catch (e) {
      // Quota exceeded – silently ignore
    }
  }

  function loadFromStorage() {
    try {
      const raw = localStorage.getItem(LS_KEY);
      if (raw) {
        const parsed = JSON.parse(raw);
        if (Array.isArray(parsed)) {
          questions = parsed.map((q, i) => normalise(q, i));
          return true;
        }
      }
    } catch (e) { /* ignore */ }
    return false;
  }

  /** Ensure a question object has all required fields */
  function normalise(q, index) {
    return {
      id:             q.id            || Utils.uid(),
      type:           ['single','multiple','boolean','text'].includes(q.type) ? q.type : 'single',
      question:       String(q.question || '').trim(),
      options:        Array.isArray(q.options) ? q.options.map(String) : [],
      correctAnswers: Array.isArray(q.correctAnswers) ? q.correctAnswers.map(String) : [],
      category:       String(q.category    || '').trim(),
      difficulty:     ['leicht','mittel','schwer'].includes(q.difficulty) ? q.difficulty : '',
      explanation:    String(q.explanation || '').trim(),
    };
  }

  return { getAll, getById, add, update, remove, clear, addMany, getCategories,
           exportJSON, importJSON, loadFromStorage, normalise };
})();


/* ----------------------------------------------------------
   3. EDITOR UI
   ---------------------------------------------------------- */
const EditorUI = (() => {

  // ---- State ----
  let currentEditId = null;  // null = new question, else ID being edited
  let optionCount   = 0;     // number of rendered option rows

  // ---- Public entry points ----

  function init() {
    _bindFormEvents();
    render();
  }

  /** Re-render the question list and update filter dropdowns */
  function render() {
    _updateCategoryFilter();
    _renderList();
    _updateCountBadge();
    QuizUI.updateCategoryOptions();
  }

  /** Open the form to add a new question */
  function openNew() {
    currentEditId = null;
    _resetForm();
    document.getElementById('form-panel-title').textContent = 'Neue Frage';
    document.getElementById('btn-save-question').textContent = 'Speichern';
    _showForm();
    document.getElementById('fld-question').focus();
  }

  /** Open the form pre-filled for editing */
  function openEdit(id) {
    const q = DataStore.getById(id);
    if (!q) return;
    currentEditId = id;
    _populateForm(q);
    document.getElementById('form-panel-title').textContent = 'Frage bearbeiten';
    document.getElementById('btn-save-question').textContent = 'Änderungen speichern';
    _showForm();
    document.getElementById('fld-question').focus();
  }

  /** Duplicate a question */
  function duplicate(id) {
    const q = DataStore.getById(id);
    if (!q) return;
    const copy = { ...JSON.parse(JSON.stringify(q)), id: Utils.uid() };
    DataStore.add(copy);
    render();
  }

  /** Delete a question (with confirmation) */
  function deleteQuestion(id) {
    const q = DataStore.getById(id);
    if (!q) return;
    const preview = q.question.length > 60 ? q.question.slice(0, 60) + '…' : q.question;
    if (!confirm(`Frage löschen?\n\n"${preview}"`)) return;
    DataStore.remove(id);
    // If deleting currently-open question, close form
    if (currentEditId === id) _hideForm();
    render();
  }

  // ---- Private helpers ----

  function _showForm() {
    document.getElementById('panel-form').style.display = '';
  }

  function _hideForm() {
    document.getElementById('panel-form').style.display = 'none';
    currentEditId = null;
  }

  function _bindFormEvents() {
    document.getElementById('btn-new-question').addEventListener('click', openNew);
    document.getElementById('btn-close-form').addEventListener('click', _hideForm);
    document.getElementById('btn-cancel-form').addEventListener('click', _hideForm);

    document.getElementById('fld-type').addEventListener('change', () => {
      _switchTypeSections();
    });

    document.getElementById('btn-add-option').addEventListener('click', () => {
      _addOptionRow('', false);
    });

    document.getElementById('question-form').addEventListener('submit', e => {
      e.preventDefault();
      _handleFormSubmit();
    });

    // Clear-all
    document.getElementById('btn-clear-all').addEventListener('click', () => {
      if (!DataStore.getAll().length) return;
      if (!confirm('Alle Fragen wirklich löschen?')) return;
      DataStore.clear();
      _hideForm();
      render();
    });

    // Live filter handlers
    document.getElementById('filter-search').addEventListener('input', _renderList);
    document.getElementById('filter-category').addEventListener('change', _renderList);
    document.getElementById('filter-type').addEventListener('change', _renderList);
  }

  function _resetForm() {
    document.getElementById('fld-id').value         = '';
    document.getElementById('fld-question').value   = '';
    document.getElementById('fld-type').value       = 'single';
    document.getElementById('fld-difficulty').value = '';
    document.getElementById('fld-category').value   = '';
    document.getElementById('fld-explanation').value = '';
    document.getElementById('fld-correct-text').value = '';

    // Clear radio buttons
    document.querySelectorAll('input[name="bool-answer"]').forEach(r => r.checked = false);

    // Reset options – start with 4 empty options
    _clearOptions();
    for (let i = 0; i < 4; i++) _addOptionRow('', false);

    _clearErrors();
    _switchTypeSections();
  }

  function _populateForm(q) {
    document.getElementById('fld-id').value         = q.id;
    document.getElementById('fld-question').value   = q.question;
    document.getElementById('fld-type').value       = q.type;
    document.getElementById('fld-difficulty').value = q.difficulty;
    document.getElementById('fld-category').value   = q.category;
    document.getElementById('fld-explanation').value = q.explanation;

    _clearOptions();
    _clearErrors();

    if (q.type === 'boolean') {
      const val = q.correctAnswers[0] || '';
      const radio = document.querySelector(`input[name="bool-answer"][value="${val}"]`);
      if (radio) radio.checked = true;

    } else if (q.type === 'text') {
      document.getElementById('fld-correct-text').value = q.correctAnswers[0] || '';

    } else {
      // single / multiple – render options
      q.options.forEach(opt => {
        _addOptionRow(opt, q.correctAnswers.includes(opt));
      });
      // Ensure at least 2 rows
      while (optionCount < 2) _addOptionRow('', false);
    }

    _switchTypeSections();
  }

  function _switchTypeSections() {
    const type = document.getElementById('fld-type').value;
    const show = id => document.getElementById(id).style.display = '';
    const hide = id => document.getElementById(id).style.display = 'none';

    hide('section-options');
    hide('section-boolean');
    hide('section-text');

    if (type === 'single' || type === 'multiple') {
      show('section-options');
      // Update hint text
      const hint = document.getElementById('hint-options');
      hint.textContent = type === 'single'
        ? 'Klicke ✓ um genau eine richtige Antwort zu markieren.'
        : 'Klicke ✓ um eine oder mehrere richtige Antworten zu markieren.';
    } else if (type === 'boolean') {
      show('section-boolean');
    } else if (type === 'text') {
      show('section-text');
    }
  }

  function _clearOptions() {
    document.getElementById('options-container').innerHTML = '';
    optionCount = 0;
  }

  function _addOptionRow(text, isCorrect) {
    optionCount++;
    const idx  = optionCount; // stable index for this row
    const container = document.getElementById('options-container');
    const row = document.createElement('div');
    row.className = 'option-row';
    row.dataset.idx = idx;

    // Correct-toggle button
    const correctBtn = document.createElement('button');
    correctBtn.type = 'button';
    correctBtn.className = 'option-correct-btn' + (isCorrect ? ' correct' : '');
    correctBtn.title = 'Als richtige Antwort markieren';
    correctBtn.textContent = '✓';
    correctBtn.addEventListener('click', () => {
      const type = document.getElementById('fld-type').value;
      if (type === 'single') {
        // Deselect all others first
        container.querySelectorAll('.option-correct-btn').forEach(b => b.classList.remove('correct'));
      }
      correctBtn.classList.toggle('correct');
    });

    // Text input
    const input = document.createElement('input');
    input.type = 'text';
    input.placeholder = `Option ${idx}`;
    input.value = text;
    input.className = 'option-text';

    // Remove button
    const removeBtn = document.createElement('button');
    removeBtn.type = 'button';
    removeBtn.className = 'option-remove-btn';
    removeBtn.title = 'Option entfernen';
    removeBtn.textContent = '✕';
    removeBtn.addEventListener('click', () => {
      row.remove();
      optionCount--;
    });

    row.appendChild(correctBtn);
    row.appendChild(input);
    row.appendChild(removeBtn);
    container.appendChild(row);
  }

  function _collectOptions() {
    const rows = document.querySelectorAll('#options-container .option-row');
    const options = [];
    const correctAnswers = [];
    rows.forEach(row => {
      const text = row.querySelector('.option-text').value.trim();
      if (!text) return; // skip blank rows
      options.push(text);
      if (row.querySelector('.option-correct-btn').classList.contains('correct')) {
        correctAnswers.push(text);
      }
    });
    return { options, correctAnswers };
  }

  function _handleFormSubmit() {
    if (!_validate()) return;

    const type = document.getElementById('fld-type').value;
    let options = [];
    let correctAnswers = [];

    if (type === 'single' || type === 'multiple') {
      const collected = _collectOptions();
      options        = collected.options;
      correctAnswers = collected.correctAnswers;
    } else if (type === 'boolean') {
      const checked = document.querySelector('input[name="bool-answer"]:checked');
      options        = ['Wahr', 'Falsch'];
      correctAnswers = [checked.value];
    } else if (type === 'text') {
      correctAnswers = [document.getElementById('fld-correct-text').value.trim()];
    }

    const question = {
      id:             document.getElementById('fld-id').value || Utils.uid(),
      type,
      question:       document.getElementById('fld-question').value.trim(),
      options,
      correctAnswers,
      category:       document.getElementById('fld-category').value.trim(),
      difficulty:     document.getElementById('fld-difficulty').value,
      explanation:    document.getElementById('fld-explanation').value.trim(),
    };

    if (currentEditId) {
      DataStore.update(question);
    } else {
      DataStore.add(question);
    }

    _hideForm();
    render();
  }

  function _validate() {
    _clearErrors();
    let ok = true;

    const question = document.getElementById('fld-question').value.trim();
    if (!question) {
      document.getElementById('err-question').textContent = 'Bitte einen Fragetext eingeben.';
      ok = false;
    }

    const type = document.getElementById('fld-type').value;

    if (type === 'single' || type === 'multiple') {
      const { options, correctAnswers } = _collectOptions();
      if (options.length < 2) {
        document.getElementById('err-options').textContent = 'Bitte mindestens 2 Optionen eingeben.';
        ok = false;
      } else if (correctAnswers.length === 0) {
        document.getElementById('err-options').textContent = 'Bitte mindestens eine richtige Antwort markieren (✓).';
        ok = false;
      } else if (type === 'single' && correctAnswers.length > 1) {
        document.getElementById('err-options').textContent = 'Einfachauswahl: nur eine richtige Antwort erlaubt.';
        ok = false;
      }
    } else if (type === 'boolean') {
      const checked = document.querySelector('input[name="bool-answer"]:checked');
      if (!checked) {
        document.getElementById('err-boolean').textContent = 'Bitte Wahr oder Falsch auswählen.';
        ok = false;
      }
    } else if (type === 'text') {
      const answer = document.getElementById('fld-correct-text').value.trim();
      if (!answer) {
        document.getElementById('err-text').textContent = 'Bitte eine Musterlösung eingeben.';
        ok = false;
      }
    }

    return ok;
  }

  function _clearErrors() {
    ['err-question','err-options','err-boolean','err-text'].forEach(id => {
      const el = document.getElementById(id);
      if (el) el.textContent = '';
    });
  }

  function _renderList() {
    const container  = document.getElementById('question-list');
    const search     = document.getElementById('filter-search').value.toLowerCase();
    const catFilter  = document.getElementById('filter-category').value;
    const typeFilter = document.getElementById('filter-type').value;

    let qs = DataStore.getAll();

    if (search)     qs = qs.filter(q => q.question.toLowerCase().includes(search) || q.category.toLowerCase().includes(search));
    if (catFilter)  qs = qs.filter(q => q.category === catFilter);
    if (typeFilter) qs = qs.filter(q => q.type === typeFilter);

    container.innerHTML = '';

    if (qs.length === 0) {
      container.appendChild(_makeEmptyState());
      return;
    }

    qs.forEach(q => container.appendChild(_makeQCard(q)));
  }

  function _makeEmptyState() {
    const div = document.createElement('div');
    div.className = 'empty-state';
    div.innerHTML = `
      <div class="empty-state-icon">📝</div>
      <p>Noch keine Fragen vorhanden.</p>
      <p>Füge Fragen manuell hinzu oder importiere eine Datei.</p>
      <button class="btn btn-primary" onclick="EditorUI.openNew()">+ Erste Frage</button>
    `;
    return div;
  }

  function _makeQCard(q) {
    const card = document.createElement('div');
    card.className = 'q-card';
    card.setAttribute('role', 'article');
    card.setAttribute('tabindex', '0');

    // Body
    const body = document.createElement('div');
    body.className = 'q-card-body';

    const text = document.createElement('div');
    text.className = 'q-card-text';
    text.textContent = q.question;
    body.appendChild(text);

    const meta = document.createElement('div');
    meta.className = 'q-card-meta';

    const typeTag = document.createElement('span');
    typeTag.className = 'tag tag-type';
    typeTag.textContent = Utils.typeLabel(q.type);
    meta.appendChild(typeTag);

    if (q.category) {
      const catTag = document.createElement('span');
      catTag.className = 'tag tag-cat';
      catTag.textContent = q.category;
      meta.appendChild(catTag);
    }

    if (q.difficulty) {
      const diffTag = document.createElement('span');
      diffTag.className = 'tag tag-diff';
      diffTag.dataset.diff = q.difficulty;
      diffTag.textContent = Utils.diffLabel(q.difficulty);
      meta.appendChild(diffTag);
    }

    body.appendChild(meta);
    card.appendChild(body);

    // Actions
    const actions = document.createElement('div');
    actions.className = 'q-card-actions';

    const editBtn = document.createElement('button');
    editBtn.className = 'btn btn-icon';
    editBtn.title = 'Bearbeiten';
    editBtn.textContent = '✏️';
    editBtn.addEventListener('click', e => { e.stopPropagation(); openEdit(q.id); });

    const dupBtn = document.createElement('button');
    dupBtn.className = 'btn btn-icon';
    dupBtn.title = 'Duplizieren';
    dupBtn.textContent = '📋';
    dupBtn.addEventListener('click', e => { e.stopPropagation(); duplicate(q.id); });

    const delBtn = document.createElement('button');
    delBtn.className = 'btn btn-icon';
    delBtn.title = 'Löschen';
    delBtn.textContent = '🗑️';
    delBtn.addEventListener('click', e => { e.stopPropagation(); deleteQuestion(q.id); });

    actions.appendChild(editBtn);
    actions.appendChild(dupBtn);
    actions.appendChild(delBtn);
    card.appendChild(actions);

    // Clicking card body opens edit
    body.addEventListener('click', () => openEdit(q.id));
    card.addEventListener('keydown', e => { if (e.key === 'Enter') openEdit(q.id); });

    return card;
  }

  function _updateCategoryFilter() {
    const sel = document.getElementById('filter-category');
    const current = sel.value;
    const cats = DataStore.getCategories();
    sel.innerHTML = '<option value="">Alle Kategorien</option>';
    cats.forEach(c => {
      const opt = document.createElement('option');
      opt.value = c;
      opt.textContent = c;
      if (c === current) opt.selected = true;
      sel.appendChild(opt);
    });
  }

  function _updateCountBadge() {
    document.getElementById('q-count-badge').textContent = DataStore.getAll().length;
  }

  return { init, render, openNew, openEdit, duplicate, deleteQuestion };
})();


/* ----------------------------------------------------------
   4. IMPORT UI
   ---------------------------------------------------------- */
const ImportUI = (() => {

  // Validated rows waiting to be confirmed
  let pendingImport = [];

  function init() {
    document.getElementById('input-import-csv')   .addEventListener('change', e => _handleFile(e, 'csv'));
    document.getElementById('input-import-excel') .addEventListener('change', e => _handleFile(e, 'excel'));
    document.getElementById('btn-example-csv')    .addEventListener('click',  _downloadExampleCSV);
    document.getElementById('btn-demo-data')      .addEventListener('click',  _loadDemoData);
    document.getElementById('btn-import-confirm') .addEventListener('click',  _confirmImport);
    document.getElementById('btn-import-cancel')  .addEventListener('click',  _cancelPreview);
  }

  async function _handleFile(event, format) {
    const file = event.target.files[0];
    if (!file) return;
    event.target.value = ''; // reset so same file can be picked again

    try {
      let rows;
      if (format === 'csv') {
        const text = await Utils.readFileAsText(file);
        const parsed = Utils.parseCSV(text);
        rows = parsed.rows;
      } else {
        // Excel via SheetJS
        if (typeof XLSX === 'undefined') {
          alert('SheetJS-Bibliothek nicht geladen. Bitte Internet-Verbindung prüfen.');
          return;
        }
        const buffer = await Utils.readFileAsBuffer(file);
        const wb     = XLSX.read(buffer, { type: 'array' });
        const ws     = wb.Sheets[wb.SheetNames[0]];
        const rawRows = XLSX.utils.sheet_to_json(ws, { defval: '' });
        // Normalise keys to lowercase
        rows = rawRows.map(r => {
          const norm = {};
          Object.keys(r).forEach(k => { norm[k.trim().toLowerCase()] = String(r[k]).trim(); });
          return norm;
        });
      }

      const { valid, errors } = _validateRows(rows);
      pendingImport = valid;
      _showPreview(valid, errors);

    } catch (err) {
      alert('Fehler beim Lesen der Datei:\n' + err.message);
    }
  }

  /** Validate raw row objects → array of QuizQuestion + array of error strings */
  function _validateRows(rows) {
    const valid  = [];
    const errors = [];

    rows.forEach((row, i) => {
      const lineNum = i + 2; // +2 because line 1 = header
      const rowErrors = [];

      const question = (row.question || '').trim();
      if (!question) { rowErrors.push('Kein Fragetext (Spalte "question").'); }

      const type = (row.type || '').trim().toLowerCase();
      if (!['single','multiple','boolean','text'].includes(type)) {
        rowErrors.push(`Ungültiger Typ "${row.type}". Erlaubt: single, multiple, boolean, text.`);
      }

      const correctRaw = (row.correct || '').trim();
      if (!correctRaw) { rowErrors.push('Keine richtige Antwort (Spalte "correct").'); }

      if (rowErrors.length) {
        errors.push(`Zeile ${lineNum}: ${rowErrors.join(' | ')}`);
        return;
      }

      // Build options array from option1..option6
      const options = [];
      for (let n = 1; n <= 6; n++) {
        const v = (row[`option${n}`] || '').trim();
        if (v) options.push(v);
      }

      // Parse correct answers (semicolon-separated)
      const correctAnswers = correctRaw.split(';').map(s => s.trim()).filter(Boolean);

      // For single / multiple, options must exist
      if ((type === 'single' || type === 'multiple') && options.length < 2) {
        errors.push(`Zeile ${lineNum}: Mindestens 2 Optionen erforderlich (option1, option2 …).`);
        return;
      }

      // For boolean, normalise
      let finalOptions = options;
      if (type === 'boolean') {
        finalOptions = ['Wahr', 'Falsch'];
        const ca0 = correctAnswers[0]?.toLowerCase();
        const normCA = (ca0 === 'true' || ca0 === 'wahr' || ca0 === 'ja' || ca0 === '1') ? 'Wahr' : 'Falsch';
        correctAnswers.splice(0, correctAnswers.length, normCA);
      }

      const difficulty = (row.difficulty || '').trim().toLowerCase();

      valid.push(DataStore.normalise({
        type,
        question,
        options:        finalOptions,
        correctAnswers,
        category:       (row.category    || '').trim(),
        difficulty:     ['leicht','mittel','schwer'].includes(difficulty) ? difficulty : '',
        explanation:    (row.explanation || '').trim(),
      }));
    });

    return { valid, errors };
  }

  function _showPreview(valid, errors) {
    const area = document.getElementById('import-preview-area');
    area.style.display = '';

    document.getElementById('badge-valid').textContent = `${valid.length} gültig`;

    const errBadge = document.getElementById('badge-errors');
    const errList  = document.getElementById('import-error-list');

    if (errors.length) {
      errBadge.textContent = `${errors.length} Fehler`;
      errBadge.style.display = '';
      errList.style.display = '';
      errList.innerHTML = `<ul>${errors.map(e => `<li>${Utils.esc(e)}</li>`).join('')}</ul>`;
    } else {
      errBadge.style.display = 'none';
      errList.style.display  = 'none';
    }

    // Build preview table (show first 50 valid rows)
    const wrap  = document.getElementById('import-table-wrap');
    const shown = valid.slice(0, 50);

    if (shown.length === 0) {
      wrap.innerHTML = '<p style="padding:12px;color:#6B7280">Keine gültigen Zeilen gefunden.</p>';
    } else {
      const cols = ['question','type','options','correctAnswers','category','difficulty'];
      const headers = ['Frage','Typ','Optionen','Richtige Antwort(en)','Kategorie','Schwierigkeit'];
      let html = '<table class="import-table"><thead><tr>';
      headers.forEach(h => { html += `<th>${Utils.esc(h)}</th>`; });
      html += '</tr></thead><tbody>';

      shown.forEach(q => {
        html += '<tr class="row-ok">';
        html += `<td>${Utils.esc(q.question)}</td>`;
        html += `<td>${Utils.esc(Utils.typeLabel(q.type))}</td>`;
        html += `<td>${Utils.esc(q.options.join(', '))}</td>`;
        html += `<td>${Utils.esc(q.correctAnswers.join('; '))}</td>`;
        html += `<td>${Utils.esc(q.category)}</td>`;
        html += `<td>${Utils.esc(Utils.diffLabel(q.difficulty))}</td>`;
        html += '</tr>';
      });
      if (valid.length > 50) {
        html += `<tr><td colspan="${cols.length}" style="text-align:center;color:#6B7280;font-style:italic">… und ${valid.length - 50} weitere</td></tr>`;
      }

      html += '</tbody></table>';
      wrap.innerHTML = html;
    }

    document.getElementById('btn-import-confirm').disabled = valid.length === 0;
  }

  function _cancelPreview() {
    document.getElementById('import-preview-area').style.display = 'none';
    pendingImport = [];
  }

  function _confirmImport() {
    if (!pendingImport.length) return;
    DataStore.addMany(pendingImport);
    const count = pendingImport.length;
    _cancelPreview();
    EditorUI.render();
    alert(`✅ ${count} Frage${count !== 1 ? 'n' : ''} erfolgreich importiert.`);
  }

  function _downloadExampleCSV() {
    const csv = `question,type,option1,option2,option3,option4,correct,category,difficulty,explanation
Was ist die Hauptstadt von Frankreich?,single,Berlin,Madrid,Paris,Rom,Paris,Geografie,leicht,Paris ist die Hauptstadt und größte Stadt Frankreichs.
Welche Planeten gehören zum inneren Sonnensystem?,multiple,Merkur,Venus,Jupiter,Saturn,Merkur;Venus,Astronomie,mittel,Das innere Sonnensystem umfasst Merkur, Venus, Erde und Mars.
Ist die Erde der dritte Planet von der Sonne?,boolean,,,,,Wahr,Astronomie,leicht,Die Erde ist tatsächlich der dritte Planet von der Sonne aus gesehen.
Wie viele Seiten hat ein Hexagon?,text,,,,,,6,Mathematik,leicht,Ein Hexagon ist ein regelmäßiges Sechseck mit 6 Seiten.
Welche Programmiersprache wurde von Guido van Rossum entwickelt?,single,Java,Python,C++,Ruby,Python,Informatik,mittel,Python wurde von Guido van Rossum in den späten 1980er Jahren entwickelt.
`;
    Utils.downloadFile(csv, 'quizmaker-beispiel.csv', 'text/csv;charset=utf-8;');
  }

  function _loadDemoData() {
    if (DataStore.getAll().length > 0) {
      if (!confirm('Demo-Daten hinzufügen? Bestehende Fragen bleiben erhalten.')) return;
    }
    const demo = _getDemoQuestions();
    DataStore.addMany(demo);
    EditorUI.render();
    alert(`✅ ${demo.length} Demo-Fragen geladen.`);
  }

  function _getDemoQuestions() {
    return [
      DataStore.normalise({
        type: 'single',
        question: 'Was ist die Hauptstadt von Deutschland?',
        options: ['München', 'Hamburg', 'Berlin', 'Frankfurt'],
        correctAnswers: ['Berlin'],
        category: 'Geografie',
        difficulty: 'leicht',
        explanation: 'Berlin ist seit 1990 wieder die Hauptstadt von Deutschland.',
      }),
      DataStore.normalise({
        type: 'multiple',
        question: 'Welche dieser Sprachen sind objektorientiert?',
        options: ['Java', 'Haskell', 'Python', 'C++'],
        correctAnswers: ['Java', 'Python', 'C++'],
        category: 'Informatik',
        difficulty: 'mittel',
        explanation: 'Java, Python und C++ unterstützen objektorientierte Programmierung. Haskell ist eine funktionale Sprache.',
      }),
      DataStore.normalise({
        type: 'boolean',
        question: 'Ist die Sonne ein Stern?',
        options: ['Wahr', 'Falsch'],
        correctAnswers: ['Wahr'],
        category: 'Astronomie',
        difficulty: 'leicht',
        explanation: 'Ja, die Sonne ist ein G-Typ-Hauptreihenstern (Gelber Zwerg).',
      }),
      DataStore.normalise({
        type: 'text',
        question: 'Wie viele Stunden hat ein Tag?',
        options: [],
        correctAnswers: ['24'],
        category: 'Allgemeinwissen',
        difficulty: 'leicht',
        explanation: 'Ein Tag hat 24 Stunden (eine vollständige Erdrotation).',
      }),
      DataStore.normalise({
        type: 'single',
        question: 'Welches Element hat das chemische Symbol "O"?',
        options: ['Osmium', 'Sauerstoff', 'Ozon', 'Oganesson'],
        correctAnswers: ['Sauerstoff'],
        category: 'Chemie',
        difficulty: 'leicht',
        explanation: '"O" steht für Sauerstoff (Oxygen) mit Ordnungszahl 8.',
      }),
      DataStore.normalise({
        type: 'single',
        question: 'In welchem Jahr fand die Mondlandung der Apollo 11 Mission statt?',
        options: ['1965', '1969', '1972', '1975'],
        correctAnswers: ['1969'],
        category: 'Geschichte',
        difficulty: 'mittel',
        explanation: 'Apollo 11 landete am 20. Juli 1969 auf dem Mond. Neil Armstrong war der erste Mensch auf dem Mond.',
      }),
      DataStore.normalise({
        type: 'multiple',
        question: 'Welche Kontinente liegen vollständig auf der südlichen Erdhalbkugel?',
        options: ['Antarktis', 'Afrika', 'Australien', 'Südamerika'],
        correctAnswers: ['Antarktis', 'Australien'],
        category: 'Geografie',
        difficulty: 'schwer',
        explanation: 'Nur Antarktis und Australien liegen vollständig auf der Südhalbkugel. Afrika und Südamerika werden vom Äquator geschnitten.',
      }),
      DataStore.normalise({
        type: 'boolean',
        question: 'Licht bewegt sich im Vakuum langsamer als in Glas.',
        options: ['Wahr', 'Falsch'],
        correctAnswers: ['Falsch'],
        category: 'Physik',
        difficulty: 'mittel',
        explanation: 'Licht bewegt sich im Vakuum am schnellsten (≈ 300.000 km/s). In Glas wird es verlangsamt.',
      }),
    ];
  }

  return { init };
})();


/* ----------------------------------------------------------
   5. QUIZ UI  (Settings → Player → Results)
   ---------------------------------------------------------- */
const QuizUI = (() => {

  // SVG ring circumference for r=52: 2 * π * 52 ≈ 326.73
  const RING_CIRC = 326.73;

  // ---- Quiz session state ----
  let session = {
    questions:    [],   // filtered + shuffled questions for this quiz
    current:      0,    // current question index
    answers:      [],   // user answers (array of string[] per question)
    shuffleOpts:  false,
    showExp:      false,
    timer:        0,    // seconds per question (0 = off)
    timerInterval: null,
    timerRemaining: 0,
    lastSettings: null, // store for "replay" functionality
  };

  function init() {
    document.getElementById('btn-start-quiz')     .addEventListener('click', _startQuiz);
    document.getElementById('btn-check-answer')   .addEventListener('click', _checkAnswer);
    document.getElementById('btn-next-question')  .addEventListener('click', _nextQuestion);
    document.getElementById('btn-finish-quiz')    .addEventListener('click', _showResults);
    document.getElementById('btn-quit-quiz')      .addEventListener('click', _quitQuiz);
    document.getElementById('btn-replay')         .addEventListener('click', _replay);
    document.getElementById('btn-new-settings')   .addEventListener('click', _backToSettings);

    // Enter key in text answer
    document.getElementById('play-text-answer').addEventListener('keydown', e => {
      if (e.key === 'Enter') {
        e.preventDefault();
        const checkBtn = document.getElementById('btn-check-answer');
        const nextBtn  = document.getElementById('btn-next-question');
        const endBtn   = document.getElementById('btn-finish-quiz');
        if (!checkBtn.style.display || checkBtn.style.display !== 'none') {
          _checkAnswer();
        } else if (nextBtn.style.display !== 'none') {
          _nextQuestion();
        } else if (endBtn.style.display !== 'none') {
          _showResults();
        }
      }
    });

    // Update count hint when filters change
    document.getElementById('opt-category')  .addEventListener('change', _updateCountHint);
    document.getElementById('opt-difficulty').addEventListener('change', _updateCountHint);

    _updateCountHint();
  }

  /** Called by EditorUI.render() to keep category dropdowns in sync */
  function updateCategoryOptions() {
    const cats = DataStore.getCategories();
    ['opt-category', 'filter-category'].forEach(id => {
      const sel = document.getElementById(id);
      if (!sel) return;
      const current = sel.value;
      sel.innerHTML = '<option value="">Alle Kategorien</option>';
      cats.forEach(c => {
        const opt = document.createElement('option');
        opt.value = c;
        opt.textContent = c;
        if (c === current) opt.selected = true;
        sel.appendChild(opt);
      });
    });
    _updateCountHint();
  }

  function _updateCountHint() {
    const cat  = document.getElementById('opt-category').value;
    const diff = document.getElementById('opt-difficulty').value;
    const pool = _getFilteredPool(cat, diff);
    const hint = document.getElementById('opt-count-hint');
    hint.textContent = `${pool.length} verfügbar`;
    const countInput = document.getElementById('opt-count');
    countInput.max = pool.length;
    if (parseInt(countInput.value) > pool.length) countInput.value = pool.length;

    const warn = document.getElementById('warn-no-questions');
    warn.style.display = pool.length === 0 ? '' : 'none';
    document.getElementById('btn-start-quiz').disabled = pool.length === 0;
  }

  function _getFilteredPool(cat, diff) {
    let qs = DataStore.getAll();
    if (cat)  qs = qs.filter(q => q.category  === cat);
    if (diff) qs = qs.filter(q => q.difficulty === diff);
    return qs;
  }

  function _startQuiz() {
    const cat        = document.getElementById('opt-category').value;
    const diff       = document.getElementById('opt-difficulty').value;
    const shuffleQ   = document.getElementById('opt-shuffle-q').checked;
    const shuffleA   = document.getElementById('opt-shuffle-a').checked;
    const showExp    = document.getElementById('opt-show-exp').checked;
    const timer      = parseInt(document.getElementById('opt-timer').value) || 0;
    const countInput = document.getElementById('opt-count');
    const rawCount   = parseInt(countInput.value) || 10;

    let pool = _getFilteredPool(cat, diff);
    if (pool.length === 0) { alert('Keine Fragen verfügbar.'); return; }

    const count = Math.min(rawCount, pool.length);
    let selected = shuffleQ ? Utils.shuffle(pool).slice(0, count) : pool.slice(0, count);

    session = {
      questions:     selected,
      current:       0,
      answers:       selected.map(() => []),
      shuffleOpts:   shuffleA,
      showExp:       showExp,
      timer:         timer,
      timerInterval: null,
      timerRemaining: 0,
      lastSettings: { cat, diff, shuffleQ, shuffleA, showExp, timer, count },
    };

    _showScreen('screen-play');
    _renderQuestion();
  }

  function _renderQuestion() {
    const q   = session.questions[session.current];
    const idx = session.current;
    const total = session.questions.length;

    // Progress
    document.getElementById('play-progress-text').textContent = `Frage ${idx + 1} / ${total}`;
    const pct = ((idx) / total) * 100;
    document.getElementById('play-progress-bar').style.width = pct + '%';

    // Tags
    const catEl  = document.getElementById('play-category');
    const diffEl = document.getElementById('play-difficulty');
    if (q.category) {
      catEl.textContent  = q.category;
      catEl.style.display = '';
    } else {
      catEl.style.display = 'none';
    }
    if (q.difficulty) {
      diffEl.textContent   = Utils.diffLabel(q.difficulty);
      diffEl.dataset.diff  = q.difficulty;
      diffEl.style.display = '';
    } else {
      diffEl.style.display = 'none';
    }

    // Question text
    document.getElementById('play-question').textContent = q.question;

    // Clear previous feedback
    const feedback = document.getElementById('play-feedback');
    feedback.style.display = 'none';
    feedback.className = 'play-feedback';
    feedback.innerHTML = '';

    // Navigation buttons: reset
    document.getElementById('btn-check-answer').style.display = '';
    document.getElementById('btn-check-answer').disabled = false;
    document.getElementById('btn-next-question').style.display  = 'none';
    document.getElementById('btn-finish-quiz').style.display = 'none';

    // Render answer section based on type
    const optionsEl  = document.getElementById('play-options');
    const textWrapEl = document.getElementById('play-text-wrap');
    const textInput  = document.getElementById('play-text-answer');
    optionsEl.innerHTML  = '';
    textWrapEl.style.display = 'none';
    textInput.value = '';
    textInput.disabled = false;

    if (q.type === 'text') {
      textWrapEl.style.display = '';
      textInput.focus();
    } else {
      let opts = q.options;
      if (session.shuffleOpts && (q.type === 'single' || q.type === 'multiple')) {
        opts = Utils.shuffle(opts);
      }

      const letters = 'ABCDEFGHIJ';
      opts.forEach((opt, i) => {
        const btn = document.createElement('button');
        btn.type = 'button';
        btn.className = 'play-option';
        btn.innerHTML = `<span class="option-letter">${letters[i]}</span><span>${Utils.esc(opt)}</span>`;
        btn.dataset.value = opt;

        btn.addEventListener('click', () => {
          if (btn.disabled) return;
          if (q.type === 'single' || q.type === 'boolean') {
            // Single select
            optionsEl.querySelectorAll('.play-option').forEach(b => b.classList.remove('selected'));
            btn.classList.add('selected');
          } else {
            // Multi select
            btn.classList.toggle('selected');
          }
        });

        optionsEl.appendChild(btn);
      });
    }

    // Start timer
    _stopTimer();
    if (session.timer > 0) {
      const timerWrap = document.getElementById('play-timer-wrap');
      timerWrap.style.display = '';
      session.timerRemaining = session.timer;
      _updateTimerDisplay();
      session.timerInterval = setInterval(() => {
        session.timerRemaining--;
        _updateTimerDisplay();
        if (session.timerRemaining <= 0) {
          _stopTimer();
          _checkAnswer(true); // auto-submit when time is up
        }
      }, 1000);
    } else {
      document.getElementById('play-timer-wrap').style.display = 'none';
    }
  }

  function _updateTimerDisplay() {
    const val = document.getElementById('timer-val');
    val.textContent = session.timerRemaining;
    const badge = document.getElementById('play-timer');
    if (session.timerRemaining <= 5) {
      badge.classList.add('timer-warning');
    } else {
      badge.classList.remove('timer-warning');
    }
  }

  function _stopTimer() {
    if (session.timerInterval) {
      clearInterval(session.timerInterval);
      session.timerInterval = null;
    }
  }

  function _checkAnswer(timedOut = false) {
    _stopTimer();

    const q   = session.questions[session.current];
    const idx = session.current;

    // Collect user answer
    let userAnswers = [];

    if (q.type === 'text') {
      const val = document.getElementById('play-text-answer').value.trim();
      userAnswers = val ? [val] : [];
      document.getElementById('play-text-answer').disabled = true;
    } else {
      const selected = document.querySelectorAll('#play-options .play-option.selected');
      selected.forEach(btn => userAnswers.push(btn.dataset.value));
    }

    session.answers[idx] = userAnswers;

    // Evaluate
    const correct = _isCorrect(q, userAnswers);

    // Apply visual feedback to option buttons
    if (q.type !== 'text') {
      const allBtns = document.querySelectorAll('#play-options .play-option');
      allBtns.forEach(btn => {
        btn.disabled = true;
        const val = btn.dataset.value;
        if (q.correctAnswers.includes(val)) {
          btn.classList.remove('selected');
          btn.classList.add('correct');
        } else if (btn.classList.contains('selected')) {
          btn.classList.remove('selected');
          btn.classList.add('wrong');
        }
      });
    }

    // Show feedback
    if (session.showExp || !correct || userAnswers.length === 0) {
      _showFeedback(q, correct, userAnswers, timedOut);
    }

    // Update nav buttons
    document.getElementById('btn-check-answer').style.display = 'none';
    const isLast = idx === session.questions.length - 1;
    if (isLast) {
      document.getElementById('btn-finish-quiz').style.display = '';
    } else {
      document.getElementById('btn-next-question').style.display = '';
    }
  }

  function _isCorrect(q, userAnswers) {
    if (userAnswers.length === 0) return false;

    if (q.type === 'text') {
      // Case-insensitive comparison
      const expected = q.correctAnswers[0]?.toLowerCase().trim() || '';
      return userAnswers[0]?.toLowerCase().trim() === expected;
    }

    // For single/boolean/multiple: exact set match
    const correct = [...q.correctAnswers].sort();
    const given   = [...userAnswers].sort();
    return correct.length === given.length && correct.every((c, i) => c === given[i]);
  }

  function _showFeedback(q, correct, userAnswers, timedOut) {
    const feedback = document.getElementById('play-feedback');
    feedback.style.display = '';

    let html = '';

    if (timedOut && userAnswers.length === 0) {
      feedback.className = 'play-feedback feedback-wrong';
      html += `<p class="feedback-title">⏰ Zeit abgelaufen!</p>`;
    } else if (correct) {
      feedback.className = 'play-feedback feedback-correct';
      html += `<p class="feedback-title">✅ Richtig!</p>`;
    } else {
      feedback.className = 'play-feedback feedback-wrong';
      html += `<p class="feedback-title">❌ Leider falsch.</p>`;
      if (q.type !== 'text') {
        html += `<p>Richtige Antwort: <strong>${Utils.esc(q.correctAnswers.join(', '))}</strong></p>`;
      } else {
        html += `<p>Musterlösung: <strong>${Utils.esc(q.correctAnswers[0])}</strong></p>`;
      }
    }

    if (q.explanation) {
      html += `<p style="margin-top:8px"><em>💡 ${Utils.esc(q.explanation)}</em></p>`;
    }

    feedback.innerHTML = html;
  }

  function _nextQuestion() {
    session.current++;
    _renderQuestion();
  }

  function _showResults() {
    _stopTimer();

    const total   = session.questions.length;
    let correctCount = 0;

    session.questions.forEach((q, i) => {
      if (_isCorrect(q, session.answers[i])) correctCount++;
    });

    const wrong   = total - correctCount;
    const percent = total > 0 ? Math.round((correctCount / total) * 100) : 0;

    document.getElementById('res-correct').textContent = correctCount;
    document.getElementById('res-wrong').textContent   = wrong;
    document.getElementById('res-total').textContent   = total;
    document.getElementById('res-percent').textContent = percent + ' %';

    // Animate SVG ring
    const ring = document.getElementById('result-ring');
    // Start from full offset (invisible), then animate to correct offset
    const offset = RING_CIRC * (1 - percent / 100);
    requestAnimationFrame(() => {
      ring.style.strokeDashoffset = offset;
      // Colour based on score
      ring.style.stroke = percent >= 70 ? 'var(--c-success)' : percent >= 40 ? 'var(--c-warning)' : 'var(--c-danger)';
    });

    // Render detail list
    const list = document.getElementById('results-detail-list');
    list.innerHTML = '';

    session.questions.forEach((q, i) => {
      const userAns = session.answers[i];
      const ok = _isCorrect(q, userAns);

      const item = document.createElement('div');
      item.className = 'result-item';

      const icon = document.createElement('div');
      icon.className = 'result-icon';
      icon.textContent = ok ? '✅' : '❌';

      const body = document.createElement('div');
      body.className = 'result-body';

      let answerHtml = '';
      if (userAns.length === 0) {
        answerHtml = `<p class="result-your-answer answer-wrong">Deine Antwort: <em>(keine Eingabe)</em></p>`;
      } else {
        const cls = ok ? 'answer-correct' : 'answer-wrong';
        answerHtml = `<p class="result-your-answer ${cls}">Deine Antwort: <strong>${Utils.esc(userAns.join(', '))}</strong></p>`;
      }

      if (!ok) {
        answerHtml += `<p class="result-correct-answer">Richtige Antwort: <strong>${Utils.esc(q.correctAnswers.join(', '))}</strong></p>`;
      }

      let expHtml = '';
      if (q.explanation) {
        expHtml = `<p class="result-explanation">💡 ${Utils.esc(q.explanation)}</p>`;
      }

      body.innerHTML = `
        <p class="result-q-text">${i + 1}. ${Utils.esc(q.question)}</p>
        <div class="result-answers">${answerHtml}</div>
        ${expHtml}
      `;

      item.appendChild(icon);
      item.appendChild(body);
      list.appendChild(item);
    });

    // Update progress bar to 100%
    document.getElementById('play-progress-bar').style.width = '100%';
    document.getElementById('play-progress-text').textContent = `Frage ${total} / ${total}`;

    _showScreen('screen-results');
  }

  function _quitQuiz() {
    if (!confirm('Quiz wirklich abbrechen?')) return;
    _stopTimer();
    _backToSettings();
  }

  function _replay() {
    if (session.lastSettings) {
      // Re-use same settings
      const s = session.lastSettings;
      document.getElementById('opt-category').value    = s.cat;
      document.getElementById('opt-difficulty').value  = s.diff;
      document.getElementById('opt-shuffle-q').checked = s.shuffleQ;
      document.getElementById('opt-shuffle-a').checked = s.shuffleA;
      document.getElementById('opt-show-exp').checked  = s.showExp;
      document.getElementById('opt-timer').value       = s.timer;
      document.getElementById('opt-count').value       = s.count;
    }
    // Reset SVG ring to invisible
    document.getElementById('result-ring').style.strokeDashoffset = RING_CIRC;
    _startQuiz();
  }

  function _backToSettings() {
    _stopTimer();
    // Reset SVG ring
    document.getElementById('result-ring').style.strokeDashoffset = RING_CIRC;
    _showScreen('screen-settings');
    _updateCountHint();
  }

  function _showScreen(id) {
    ['screen-settings','screen-play','screen-results'].forEach(sid => {
      document.getElementById(sid).style.display = sid === id ? '' : 'none';
    });
  }

  return { init, updateCategoryOptions };
})();


/* ----------------------------------------------------------
   6. APP – bootstrap, tab routing, JSON I/O
   ---------------------------------------------------------- */
const App = (() => {

  function init() {
    // Load persisted data
    DataStore.loadFromStorage();

    // Init modules
    EditorUI.init();
    ImportUI.init();
    QuizUI.init();

    // Tab switching
    document.querySelectorAll('.tab-btn').forEach(btn => {
      btn.addEventListener('click', () => {
        const tab = btn.dataset.tab;
        document.querySelectorAll('.tab-btn').forEach(b => {
          b.classList.toggle('active', b.dataset.tab === tab);
          b.setAttribute('aria-selected', String(b.dataset.tab === tab));
        });
        document.getElementById('tab-editor').style.display = tab === 'editor' ? '' : 'none';
        document.getElementById('tab-quiz')  .style.display = tab === 'quiz'   ? '' : 'none';
        document.getElementById('tab-editor').classList.toggle('active', tab === 'editor');
        if (tab === 'quiz') QuizUI.updateCategoryOptions();
      });
    });

    // JSON Save
    document.getElementById('btn-save-json').addEventListener('click', () => {
      const json = DataStore.exportJSON();
      Utils.downloadFile(json, 'quizmaker-daten.json', 'application/json');
    });

    // JSON Load
    document.getElementById('btn-load-json').addEventListener('click', () => {
      document.getElementById('input-load-json').click();
    });

    document.getElementById('input-load-json').addEventListener('change', async e => {
      const file = e.target.files[0];
      if (!file) return;
      e.target.value = '';
      try {
        const text  = await Utils.readFileAsText(file);
        const count = DataStore.importJSON(text);
        EditorUI.render();
        alert(`✅ ${count} Frage${count !== 1 ? 'n' : ''} geladen.`);
      } catch (err) {
        alert('Fehler beim Laden:\n' + err.message);
      }
    });
  }

  return { init };
})();

// Start the application once the DOM is ready
document.addEventListener('DOMContentLoaded', () => App.init());
