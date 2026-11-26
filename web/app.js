// Configuration & State
const DEFAULT_WEBHOOK_URL = '/api/optimize';
const STORAGE_KEY_CV = 'cv_optimizer_saved_cv';
const STORAGE_KEY_ENDPOINT = 'cv_optimizer_webhook_url';
const MAX_DOCX_INPLACE_BYTES = 3 * 1024 * 1024; // 3 MB safe limit for serverless JSON base64

let state = {
  cvText: '',
  cvFileName: '',
  inputFormat: 'paste', // 'docx' | 'pdf' | 'md' | 'txt' | 'paste'
  originalDocxBase64: null,
  sourceStyle: null,
  jobDescription: '',
  targetRole: '',
  webhookUrl: localStorage.getItem(STORAGE_KEY_ENDPOINT) || DEFAULT_WEBHOOK_URL,
  resultData: null,
  primaryExportFormat: 'txt',
  latestDocxBase64: null,
  docxBlockEdits: {},
  originalHtml: '',
  isEditing: false
};

// DOM Elements
const settingsToggleBtn = document.getElementById('settingsToggleBtn');
const settingsPanel = document.getElementById('settingsPanel');
const webhookUrlInput = document.getElementById('webhookUrlInput');
const saveSettingsBtn = document.getElementById('saveSettingsBtn');

const tabBtns = document.querySelectorAll('.tab-btn');
const tabContents = document.querySelectorAll('.tab-content');
const dropzone = document.getElementById('dropzone');
const cvFileInput = document.getElementById('cvFileInput');
const fileInfo = document.getElementById('fileInfo');
const fileName = document.getElementById('fileName');
const removeFileBtn = document.getElementById('removeFileBtn');
const cvTextarea = document.getElementById('cvTextarea');
const rememberCvCheckbox = document.getElementById('rememberCvCheckbox');

const targetRoleInput = document.getElementById('targetRoleInput');
const jdTextarea = document.getElementById('jdTextarea');
const generateBtn = document.getElementById('generateBtn');
const statusText = document.getElementById('statusText');

const inputSection = document.getElementById('inputSection');
const processingSection = document.getElementById('processingSection');
const processingStepTitle = document.getElementById('processingStepTitle');
const processingStepDesc = document.getElementById('processingStepDesc');

const resultsSection = document.getElementById('resultsSection');
const scoreValue = document.getElementById('scoreValue');
const resultRoleTitle = document.getElementById('resultRoleTitle');
const formatPreservedBadge = document.getElementById('formatPreservedBadge');
const resultMetrics = document.getElementById('resultMetrics');

const primaryDownloadBtn = document.getElementById('primaryDownloadBtn');
const primaryDownloadLabel = document.getElementById('primaryDownloadLabel');
const downloadDropdownBtn = document.getElementById('downloadDropdownBtn');
const downloadMenu = document.getElementById('downloadMenu');
const downloadPdfBtn = document.getElementById('downloadPdfBtn');
const downloadDocxBtn = document.getElementById('downloadDocxBtn');
const downloadMdBtn = document.getElementById('downloadMdBtn');
const downloadTxtBtn = document.getElementById('downloadTxtBtn');
const copyClipboardBtn = document.getElementById('copyClipboardBtn');
const newCvBtn = document.getElementById('newCvBtn');

const editToggleBtn = document.getElementById('editToggleBtn');
const editNoticeBanner = document.getElementById('editNoticeBanner');
const discardEditsBtn = document.getElementById('discardEditsBtn');
const saveEditsBtn = document.getElementById('saveEditsBtn');

const resTabs = document.querySelectorAll('.res-tab');
const resPanels = document.querySelectorAll('.res-panel');
const documentPaper = document.getElementById('documentPaper');
const changesList = document.getElementById('changesList');
const keywordsTags = document.getElementById('keywordsTags');
const changesCount = document.getElementById('changesCount');
const keywordsCount = document.getElementById('keywordsCount');

// Initialize
document.addEventListener('DOMContentLoaded', () => {
  webhookUrlInput.value = state.webhookUrl;

  const savedCv = localStorage.getItem(STORAGE_KEY_CV);
  if (savedCv) {
    state.cvText = savedCv;
    state.inputFormat = 'paste';
    cvTextarea.value = savedCv;
    switchTab('pasteTab');
    statusText.textContent = 'Saved CV loaded from storage';
  }

  setupEventListeners();
});

function setupEventListeners() {
  // Settings
  settingsToggleBtn.addEventListener('click', () => {
    settingsPanel.classList.toggle('hidden');
  });

  saveSettingsBtn.addEventListener('click', () => {
    const val = webhookUrlInput.value.trim();
    if (val) {
      state.webhookUrl = val;
      localStorage.setItem(STORAGE_KEY_ENDPOINT, val);
      settingsPanel.classList.add('hidden');
      statusText.textContent = 'Endpoint updated';
    }
  });

  // Source CV Tabs
  tabBtns.forEach(btn => {
    btn.addEventListener('click', () => {
      switchTab(btn.dataset.tab);
      if (btn.dataset.tab === 'pasteTab' && cvTextarea.value.trim()) {
        state.inputFormat = 'paste';
        state.originalDocxBase64 = null;
        state.sourceStyle = null;
      }
    });
  });

  // File Upload Handlers
  cvFileInput.addEventListener('change', handleFileSelect);

  dropzone.addEventListener('dragover', (e) => {
    e.preventDefault();
    dropzone.classList.add('drag-over');
  });

  dropzone.addEventListener('dragleave', () => {
    dropzone.classList.remove('drag-over');
  });

  dropzone.addEventListener('drop', (e) => {
    e.preventDefault();
    dropzone.classList.remove('drag-over');
    if (e.dataTransfer.files.length) {
      cvFileInput.files = e.dataTransfer.files;
      handleFileSelect();
    }
  });

  removeFileBtn.addEventListener('click', () => {
    cvFileInput.value = '';
    state.cvText = '';
    state.cvFileName = '';
    state.inputFormat = 'paste';
    state.originalDocxBase64 = null;
    state.sourceStyle = null;
    fileInfo.classList.add('hidden');
    dropzone.classList.remove('hidden');
    statusText.textContent = 'File removed';
  });

  cvTextarea.addEventListener('input', () => {
    state.cvText = cvTextarea.value;
    state.cvFileName = '';
    state.inputFormat = 'paste';
    state.originalDocxBase64 = null;
    state.sourceStyle = null;
    if (rememberCvCheckbox.checked) {
      localStorage.setItem(STORAGE_KEY_CV, state.cvText);
    }
  });

  rememberCvCheckbox.addEventListener('change', () => {
    if (rememberCvCheckbox.checked && state.cvText) {
      localStorage.setItem(STORAGE_KEY_CV, state.cvText);
    } else {
      localStorage.removeItem(STORAGE_KEY_CV);
    }
  });

  // Action Submit
  generateBtn.addEventListener('click', handleGenerate);

  // Results View Tabs
  resTabs.forEach(tab => {
    tab.addEventListener('click', () => {
      resTabs.forEach(t => t.classList.remove('active'));
      resPanels.forEach(p => p.classList.remove('active'));
      tab.classList.add('active');
      document.getElementById(tab.dataset.resTab).classList.add('active');
    });
  });

  // Split Primary Download + Dropdown Toggle
  primaryDownloadBtn.addEventListener('click', () => {
    downloadMenu.classList.add('hidden');
    triggerExportByFormat(state.primaryExportFormat);
  });

  downloadDropdownBtn.addEventListener('click', (e) => {
    e.stopPropagation();
    downloadMenu.classList.toggle('hidden');
  });

  document.addEventListener('click', () => {
    downloadMenu.classList.add('hidden');
  });

  // Download Actions
  downloadPdfBtn.addEventListener('click', exportAsPdf);
  downloadDocxBtn.addEventListener('click', exportAsDocx);
  downloadMdBtn.addEventListener('click', exportAsMarkdown);
  downloadTxtBtn.addEventListener('click', exportAsPlainText);

  copyClipboardBtn.addEventListener('click', copyToClipboard);

  // Edit Mode Actions
  editToggleBtn.addEventListener('click', () => {
    toggleEditMode(!state.isEditing);
  });

  saveEditsBtn.addEventListener('click', () => {
    toggleEditMode(false);
  });

  discardEditsBtn.addEventListener('click', async () => {
    if (confirm('Discard all your edits and restore the original AI generation?')) {
      state.docxBlockEdits = {};
      if (isDocxInPlaceMode()) {
        state.latestDocxBase64 = state.resultData.docxBase64;
        await toggleEditMode(false, { skipSync: true });
      } else {
        documentPaper.innerHTML = state.originalHtml;
        await toggleEditMode(false);
      }
    }
  });

  newCvBtn.addEventListener('click', () => {
    resultsSection.classList.add('hidden');
    inputSection.classList.remove('hidden');
    window.scrollTo({ top: 0, behavior: 'smooth' });
  });
}

function switchTab(tabId) {
  tabBtns.forEach(b => b.classList.toggle('active', b.dataset.tab === tabId));
  tabContents.forEach(c => c.classList.toggle('active', c.id === tabId));
}

function arrayBufferToBase64(buffer) {
  const bytes = new Uint8Array(buffer);
  const chunkSize = 0x8000;
  let binary = '';
  for (let i = 0; i < bytes.length; i += chunkSize) {
    binary += String.fromCharCode(...bytes.subarray(i, i + chunkSize));
  }
  return btoa(binary);
}

function base64ToUint8Array(base64) {
  const binaryStr = atob(base64);
  const len = binaryStr.length;
  const bytes = new Uint8Array(len);
  for (let i = 0; i < len; i++) {
    bytes[i] = binaryStr.charCodeAt(i);
  }
  return bytes;
}

// File Text & Format Extraction (.pdf, .docx, .txt, .md)
async function handleFileSelect() {
  const file = cvFileInput.files[0];
  if (!file) return;

  state.cvFileName = file.name;
  state.originalDocxBase64 = null;
  state.sourceStyle = null;
  fileName.textContent = file.name;
  dropzone.classList.add('hidden');
  fileInfo.classList.remove('hidden');
  statusText.textContent = `Reading ${file.name}...`;

  try {
    const ext = file.name.split('.').pop().toLowerCase();
    if (ext === 'txt' || ext === 'md') {
      state.cvText = await file.text();
      state.inputFormat = ext;
      statusText.textContent = `Loaded ${ext.toUpperCase()} (${state.cvText.length} chars) — format preserved`;
    } else if (ext === 'docx') {
      const arrayBuffer = await file.arrayBuffer();
      const result = await window.mammoth.extractRawText({ arrayBuffer });
      state.cvText = result.value;
      state.inputFormat = 'docx';

      if (arrayBuffer.byteLength <= MAX_DOCX_INPLACE_BYTES) {
        state.originalDocxBase64 = arrayBufferToBase64(arrayBuffer);
        statusText.textContent = `DOCX loaded (${state.cvText.length} chars) — original layout & styling will be preserved`;
      } else {
        statusText.textContent = `DOCX loaded (${state.cvText.length} chars) — file > 3MB, preserving text structure`;
      }
    } else if (ext === 'pdf') {
      const extracted = await extractPdfWithLayout(file);
      state.cvText = extracted.text;
      state.sourceStyle = extracted.sourceStyle;
      state.inputFormat = 'pdf';
      statusText.textContent = `PDF extracted with layout (${state.cvText.length} chars)`;
    } else {
      throw new Error('Unsupported format. Please upload PDF, DOCX, TXT, or MD.');
    }

    if (rememberCvCheckbox.checked && state.cvText) {
      localStorage.setItem(STORAGE_KEY_CV, state.cvText);
    }
  } catch (err) {
    statusText.textContent = `Error reading file: ${err.message}`;
    alert(`File extraction failed: ${err.message}`);
  }
}

/**
 * Layout-aware PDF text & style extractor:
 * Reconstructs lines via Y-coordinate grouping, preserves column gaps and paragraph breaks,
 * and detects dominant font family (sans-serif / serif / monospace).
 */
async function extractPdfWithLayout(file) {
  if (!window.pdfjsLib) {
    throw new Error('PDF library failed to load.');
  }

  const arrayBuffer = await file.arrayBuffer();
  const pdf = await window.pdfjsLib.getDocument({ data: arrayBuffer }).promise;
  const allLines = [];
  const allLineStyles = [];
  const fontFamilyWeights = { 'sans-serif': 0, serif: 0, monospace: 0 };
  const fontSizeWeights = new Map();

  for (let pageNum = 1; pageNum <= pdf.numPages; pageNum++) {
    const page = await pdf.getPage(pageNum);
    const viewport = page.getViewport({ scale: 1 });
    const pageWidth = viewport.width || 612;
    const content = await page.getTextContent();
    const styles = content.styles || {};

    // Collect positioned items
    const items = [];
    for (const item of content.items) {
      if (!item.str || !item.str.trim()) continue;
      const tx = item.transform || [1, 0, 0, 1, 0, 0];
      const fontSize = Math.hypot(tx[0], tx[1]) || item.height || 10;
      const x = tx[4];
      const y = tx[5];
      const width = item.width || (item.str.length * fontSize * 0.5);

      const styleInfo = styles[item.fontName];
      const fam = (styleInfo?.fontFamily || '').toLowerCase();
      const fontNameLower = (item.fontName || '').toLowerCase();
      const isBold = /bold|black|heavy|semibold|demi/i.test(fontNameLower) || /bold/i.test(fam);
      const isItalic = /italic|oblique/i.test(fontNameLower) || /italic/i.test(fam);
      const weight = item.str.trim().length;

      if (fam.includes('mono') || fam.includes('courier')) {
        fontFamilyWeights.monospace += weight;
      } else if (fam.includes('serif') && !fam.includes('sans')) {
        fontFamilyWeights.serif += weight;
      } else if (fam) {
        fontFamilyWeights['sans-serif'] += weight;
      }

      const roundedSize = Math.round(fontSize * 2) / 2;
      fontSizeWeights.set(roundedSize, (fontSizeWeights.get(roundedSize) || 0) + weight);

      items.push({ str: item.str, x, y, width, fontSize, isBold, isItalic });
    }

    if (items.length === 0) continue;

    const minLeftX = Math.min(...items.map(i => i.x));

    if (pageNum > 1 && allLines.length > 0) {
      allLines.push('');
      allLineStyles.push(null);
    }

    // Sort top-to-bottom (descending Y), then left-to-right (ascending X)
    items.sort((a, b) => b.y - a.y || a.x - b.x);

    // Group items into visual lines by Y proximity
    const lines = [];
    for (const item of items) {
      const tolerance = Math.max(3, item.fontSize * 0.45);
      let targetLine = null;
      for (const line of lines) {
        if (Math.abs(line.y - item.y) <= tolerance) {
          targetLine = line;
          break;
        }
      }
      if (!targetLine) {
        lines.push({ y: item.y, fontSize: item.fontSize, items: [item] });
      } else {
        targetLine.items.push(item);
        targetLine.fontSize = Math.max(targetLine.fontSize, item.fontSize);
      }
    }

    lines.sort((a, b) => b.y - a.y);

    // Calculate median line gap to detect paragraph breaks
    const gaps = [];
    for (let i = 1; i < lines.length; i++) {
      const gap = lines[i - 1].y - lines[i].y;
      if (gap > 1 && gap < 60) gaps.push(gap);
    }
    gaps.sort((a, b) => a - b);
    const medianGap = gaps.length ? gaps[Math.floor(gaps.length / 2)] : 14;

    for (let i = 0; i < lines.length; i++) {
      const line = lines[i];
      line.items.sort((a, b) => a.x - b.x);

      let lineStr = '';
      let boldChars = 0;
      let italicChars = 0;
      let totalChars = 0;
      let hasRightSplit = false;

      for (let j = 0; j < line.items.length; j++) {
        const cur = line.items[j];
        if (j > 0) {
          const prev = line.items[j - 1];
          const gap = cur.x - (prev.x + prev.width);
          const spaceThreshold = Math.max(1.5, cur.fontSize * 0.22);
          if (gap > Math.max(36, cur.fontSize * 3.2) && !hasRightSplit) {
            lineStr += '\t';
            hasRightSplit = true;
          } else if (gap > cur.fontSize * 1.8) {
            lineStr += '   ';
          } else if (gap > spaceThreshold && !lineStr.endsWith(' ') && !cur.str.startsWith(' ')) {
            lineStr += ' ';
          }
        }
        lineStr += cur.str;
        const len = cur.str.trim().length;
        totalChars += len;
        if (cur.isBold) boldChars += len;
        if (cur.isItalic) italicChars += len;
      }

      if (i > 0) {
        const verticalGap = lines[i - 1].y - line.y;
        if (verticalGap > medianGap * 1.45) {
          allLines.push('');
          allLineStyles.push(null);
        }
      }

      const firstItem = line.items[0];
      const lastItem = line.items[line.items.length - 1];
      const lineLeft = firstItem.x;
      const lineRight = lastItem.x + lastItem.width;
      const lineCenter = (lineLeft + lineRight) / 2;
      const isCentered = !hasRightSplit && (lineRight - lineLeft) < pageWidth * 0.72 && (lineLeft - minLeftX) > 25 && Math.abs(lineCenter - pageWidth / 2) < pageWidth * 0.08;

      allLines.push(lineStr.trimEnd());
      allLineStyles.push({
        fontSize: Math.round(line.fontSize * 10) / 10,
        isBold: totalChars > 0 && (boldChars / totalChars) >= 0.65,
        isItalic: totalChars > 0 && (italicChars / totalChars) >= 0.65,
        align: isCentered ? 'center' : 'left',
        indentPx: Math.max(0, Math.round(lineLeft - minLeftX)),
        hasRightColumn: hasRightSplit
      });
    }
  }

  let dominantFont = 'sans-serif';
  let maxWeight = -1;
  for (const [fam, w] of Object.entries(fontFamilyWeights)) {
    if (w > maxWeight) {
      maxWeight = w;
      dominantFont = fam;
    }
  }

  let bodyFontSize = 10.5;
  let maxSizeWeight = -1;
  for (const [sz, w] of fontSizeWeights.entries()) {
    if (w > maxSizeWeight) {
      maxSizeWeight = w;
      bodyFontSize = sz;
    }
  }

  // Trim leading/trailing empty lines consistently across text & lineStyles
  while (allLines.length && !allLines[0].trim()) {
    allLines.shift();
    allLineStyles.shift();
  }
  while (allLines.length && !allLines[allLines.length - 1].trim()) {
    allLines.pop();
    allLineStyles.pop();
  }

  return {
    text: allLines.join('\n'),
    sourceStyle: {
      fontFamily: maxWeight > 0 ? dominantFont : 'sans-serif',
      bodyFontSize,
      lines: allLineStyles
    }
  };
}

// Optimization Execution
async function handleGenerate() {
  const cvText = state.cvText || cvTextarea.value.trim();
  const jdText = jdTextarea.value.trim();
  const targetRole = targetRoleInput.value.trim();

  if ((!cvText || cvText.length < 30) && !state.originalDocxBase64) {
    alert('Please upload a CV or paste your CV text (minimum 30 characters).');
    return;
  }
  if (!jdText || jdText.length < 30) {
    alert('Please paste the target job description (minimum 30 characters).');
    return;
  }

  state.cvText = cvText;
  state.jobDescription = jdText;
  state.targetRole = targetRole;

  inputSection.classList.add('hidden');
  resultsSection.classList.add('hidden');
  processingSection.classList.remove('hidden');

  let progressInterval = startProgressStages();

  try {
    const payload = {
      cvText: state.cvText,
      jobDescription: state.jobDescription,
      targetRole: state.targetRole,
      inputFormat: state.inputFormat,
      originalDocxBase64: state.inputFormat === 'docx' ? state.originalDocxBase64 : null,
      sourceStyle: state.sourceStyle
    };

    const response = await fetch(state.webhookUrl, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json'
      },
      body: JSON.stringify(payload)
    });

    clearInterval(progressInterval);

    if (!response.ok) {
      const errData = await response.json().catch(() => ({}));
      throw new Error(errData.message || `Server error: ${response.status}`);
    }

    const data = await response.json();
    if (data.status === 'error' || !data.data) {
      throw new Error(data.message || data.error || 'Optimization returned an error.');
    }

    state.resultData = data.data;
    state.latestDocxBase64 = data.data.docxBase64 || null;
    state.docxBlockEdits = {};
    await renderResults(data.data);

    processingSection.classList.add('hidden');
    resultsSection.classList.remove('hidden');
    window.scrollTo({ top: 0, behavior: 'smooth' });
  } catch (err) {
    clearInterval(progressInterval);
    processingSection.classList.add('hidden');
    inputSection.classList.remove('hidden');
    alert(`Generation failed: ${err.message}`);
    statusText.textContent = `Failed: ${err.message}`;
  }
}

function startProgressStages() {
  const isDocx = state.inputFormat === 'docx' && Boolean(state.originalDocxBase64);
  const stages = [
    { title: 'Analyzing Job Description', desc: 'Extracting key competencies and missing ATS keywords...' },
    { title: 'Evaluating Candidate Profile', desc: 'Cross-referencing CV experience against target qualifications...' },
    {
      title: isDocx ? 'Applying In-Place DOCX Edits' : 'Preserving Original CV Format',
      desc: isDocx
        ? 'Strengthening bullets while keeping your exact Word fonts, tables, and layout...'
        : 'Weaving target keywords into your existing structure without altering layout...'
    },
    { title: 'Finalizing Exports', desc: 'Preparing format-matched downloads...' }
  ];

  let current = 0;
  processingStepTitle.textContent = stages[0].title;
  processingStepDesc.textContent = stages[0].desc;
  return setInterval(() => {
    current = (current + 1) % stages.length;
    processingStepTitle.textContent = stages[current].title;
    processingStepDesc.textContent = stages[current].desc;
  }, 3500);
}

function isDocxInPlaceMode() {
  return Boolean(
    state.resultData &&
    state.resultData.preserveMode === 'docx-inplace' &&
    state.originalDocxBase64
  );
}

function resolvePrimaryFormat(data) {
  const inFmt = data.inputFormat || state.inputFormat || 'paste';
  if (inFmt === 'docx') return 'docx';
  if (inFmt === 'pdf') return 'pdf';
  if (inFmt === 'md') return 'md';
  if (inFmt === 'txt') return 'txt';
  return data.effectiveFormat === 'markdown' ? 'md' : 'txt';
}

function updateDownloadControls(data) {
  const primary = resolvePrimaryFormat(data);
  state.primaryExportFormat = primary;

  const labels = {
    docx: 'Download DOCX',
    pdf: 'Download PDF',
    md: 'Download MD',
    txt: 'Download TXT'
  };
  primaryDownloadLabel.textContent = labels[primary] || 'Download CV';

  // Highlight matched format and pin it to the top of the dropdown menu
  const items = Array.from(downloadMenu.querySelectorAll('.menu-item'));
  items.forEach(item => {
    const isMatched = item.dataset.format === primary;
    item.classList.toggle('is-matched', isMatched);
    const pill = item.querySelector('.matched-pill');
    if (pill) pill.classList.toggle('hidden', !isMatched);
    if (isMatched) {
      downloadMenu.prepend(item);
    }
  });

  // Update format-preserved badge
  if (formatPreservedBadge) {
    const badgeLabels = {
      'docx-inplace': 'DOCX Styling Preserved',
      docx: 'DOCX Format Preserved',
      pdf: 'PDF Layout Preserved',
      md: 'Markdown Preserved',
      txt: 'Plain Text Preserved',
      markdown: 'Markdown Preserved',
      plain: 'Original Format Preserved'
    };
    const key = data.preserveMode === 'docx-inplace'
      ? 'docx-inplace'
      : (data.inputFormat !== 'paste' ? data.inputFormat : (data.effectiveFormat || 'plain'));
    formatPreservedBadge.textContent = badgeLabels[key] || 'Format Preserved';
    formatPreservedBadge.classList.remove('hidden');
  }
}

function applyPaperFontClass(data) {
  documentPaper.classList.remove('cv-font-sans', 'cv-font-serif', 'cv-font-mono', 'is-docx-visual');
  const fam = (data.sourceStyle?.fontFamily || state.sourceStyle?.fontFamily || '').toLowerCase();
  if (fam.includes('mono')) {
    documentPaper.classList.add('cv-font-mono');
  } else if (fam.includes('serif') && !fam.includes('sans')) {
    documentPaper.classList.add('cv-font-serif');
  } else if (data.effectiveFormat === 'plain' || fam.includes('sans')) {
    documentPaper.classList.add('cv-font-sans');
  }
}

async function renderDocxVisualPreview(docxBase64) {
  if (!docxBase64 || !window.docx || typeof window.docx.renderAsync !== 'function') {
    documentPaper.classList.remove('is-docx-visual');
    documentPaper.innerHTML = state.originalHtml;
    return false;
  }

  try {
    const bytes = base64ToUint8Array(docxBase64);
    const host = document.createElement('div');
    host.className = 'docx-preview-host';
    documentPaper.innerHTML = '';
    documentPaper.classList.add('is-docx-visual');
    documentPaper.appendChild(host);

    await window.docx.renderAsync(bytes.buffer, host, null, {
      className: 'docx-rendered',
      inWrapper: false,
      ignoreWidth: false,
      ignoreHeight: false,
      ignoreFonts: false,
      breakPages: true,
      useBase64URL: true
    });
    return true;
  } catch (err) {
    console.warn('docx-preview render failed, using structured block preview:', err);
    documentPaper.classList.remove('is-docx-visual');
    documentPaper.innerHTML = state.originalHtml;
    return false;
  }
}

// Render Results View
async function renderResults(data) {
  resultRoleTitle.textContent = data.targetTitle || 'Optimized CV';
  scoreValue.textContent = `${data.stats.projectedAtsScore || 92}%`;

  const keywordsLen = (data.keywordsInjected || []).length;
  const changesLen = (data.changes || []).length;
  resultMetrics.textContent = `${keywordsLen} keywords integrated • ${changesLen} enhancements applied`;

  changesCount.textContent = changesLen;
  keywordsCount.textContent = keywordsLen;

  updateDownloadControls(data);
  applyPaperFontClass(data);

  // Tab 1: Formatted Document
  state.originalHtml = data.optimizedHtml || '<p>No preview available.</p>';
  state.isEditing = false;
  documentPaper.contentEditable = 'false';
  documentPaper.classList.remove('is-editing');
  editNoticeBanner.classList.add('hidden');
  editToggleBtn.classList.remove('active');
  const editSpan = editToggleBtn.querySelector('span');
  if (editSpan) editSpan.textContent = 'Edit CV';

  if (data.preserveMode === 'docx-inplace' && data.docxBase64) {
    await renderDocxVisualPreview(data.docxBase64);
  } else {
    documentPaper.innerHTML = state.originalHtml;
  }

  // Tab 2: Enhancements Diff
  changesList.innerHTML = '';
  if (data.changes && data.changes.length) {
    data.changes.forEach(c => {
      const item = document.createElement('div');
      item.className = 'change-item';
      item.innerHTML = `
        <div class="change-section">${escapeHtml(c.section || 'Experience')}</div>
        <div class="change-diff">
          <div class="diff-original">${escapeHtml(c.original || '')}</div>
          <div class="diff-updated">${escapeHtml(c.updated || '')}</div>
        </div>
        ${c.keywords_added && c.keywords_added.length ? `
          <div class="change-keywords-row">
            <span>Keywords:</span>
            ${c.keywords_added.map(k => `<span class="kw-badge">${escapeHtml(k)}</span>`).join('')}
          </div>
        ` : ''}
      `;
      changesList.appendChild(item);
    });
  } else {
    changesList.innerHTML = '<p class="hint">No specific bullet diffs recorded.</p>';
  }

  // Tab 3: Keywords Chips
  keywordsTags.innerHTML = '';
  if (data.keywordsInjected && data.keywordsInjected.length) {
    data.keywordsInjected.forEach(k => {
      const chip = document.createElement('span');
      chip.className = 'keyword-chip';
      chip.textContent = k;
      keywordsTags.appendChild(chip);
    });
  }
}

function buildEditableDocxBlocksHtml() {
  const blocks = (state.resultData && state.resultData.docxBlocks) || [];
  if (!blocks.length) return state.originalHtml;

  const html = blocks.map(block => {
    const text = state.docxBlockEdits[block.id] !== undefined ? state.docxBlockEdits[block.id] : block.text;
    const locked = Boolean(block.isProtected);
    const classes = ['cv-docx-block'];
    if (block.isListItem) classes.push('cv-docx-bullet');
    if (locked) classes.push('cv-docx-locked');
    if (/heading|title/i.test(block.styleName || '')) classes.push('cv-docx-heading');
    return `<div class="${classes.join(' ')}" data-block-id="${block.id}" contenteditable="${locked ? 'false' : 'true'}"${locked ? ' title="Contains hyperlinks or Word fields (preserved untouched)"' : ''}>${escapeHtml(text)}</div>`;
  }).join('\n');

  return `<div class="cv-document cv-format-docx-blocks">${html}</div>`;
}

function collectDocxBlockUpdatesFromDom() {
  const updates = {};
  const nodes = documentPaper.querySelectorAll('[data-block-id]');
  nodes.forEach(node => {
    if (node.getAttribute('contenteditable') === 'false') return;
    const id = node.dataset.blockId;
    const text = node.innerText.replace(/\r/g, '').trim();
    if (id && text) {
      updates[id] = text;
    }
  });
  return updates;
}

async function syncDocxEditsToBackend() {
  if (!isDocxInPlaceMode()) return;
  const currentMap = collectDocxBlockUpdatesFromDom();
  if (Object.keys(currentMap).length === 0) return;

  state.docxBlockEdits = { ...state.docxBlockEdits, ...currentMap };

  // Build full block updates map against original DOCX (AI edits + user edits)
  const fullUpdates = {};
  const blocks = state.resultData.docxBlocks || [];
  for (const b of blocks) {
    if (b.isProtected) continue;
    fullUpdates[b.id] = state.docxBlockEdits[b.id] !== undefined ? state.docxBlockEdits[b.id] : b.text;
  }

  try {
    const res = await fetch('/api/export-docx', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        originalDocxBase64: state.originalDocxBase64,
        blockUpdates: fullUpdates
      })
    });
    if (res.ok) {
      const data = await res.json();
      if (data.docxBase64) {
        state.latestDocxBase64 = data.docxBase64;
      }
      if (Array.isArray(data.updatedBlocks)) {
        state.resultData.docxBlocks = data.updatedBlocks;
      }
    }
  } catch (err) {
    console.warn('Failed syncing live DOCX edits:', err);
  }
}

// Edit Mode Manager
async function toggleEditMode(enable, { skipSync = false } = {}) {
  state.isEditing = enable;
  const span = editToggleBtn.querySelector('span');

  if (enable) {
    if (isDocxInPlaceMode()) {
      documentPaper.classList.remove('is-docx-visual');
      documentPaper.innerHTML = buildEditableDocxBlocksHtml();
      documentPaper.contentEditable = 'false';
    } else {
      documentPaper.contentEditable = 'true';
    }
    documentPaper.classList.add('is-editing');
    editNoticeBanner.classList.remove('hidden');
    editToggleBtn.classList.add('active');
    if (span) span.textContent = 'Done Editing';
  } else {
    documentPaper.contentEditable = 'false';
    documentPaper.classList.remove('is-editing');
    editNoticeBanner.classList.add('hidden');
    editToggleBtn.classList.remove('active');
    if (span) span.textContent = 'Edit CV';

    if (isDocxInPlaceMode()) {
      if (!skipSync) {
        await syncDocxEditsToBackend();
      }
      await renderDocxVisualPreview(state.latestDocxBase64 || state.resultData.docxBase64);
    }
  }
}

function getEditedPlainText() {
  if (isDocxInPlaceMode()) {
    const blocks = (state.resultData && state.resultData.docxBlocks) || [];
    if (state.isEditing) {
      const liveMap = collectDocxBlockUpdatesFromDom();
      return blocks
        .map(b => {
          const t = liveMap[b.id] !== undefined ? liveMap[b.id] : b.text;
          return b.isListItem ? `• ${t.trim()}` : t.trim();
        })
        .join('\n');
    }
    if (blocks.length) {
      return blocks
        .map(b => {
          const t = state.docxBlockEdits[b.id] !== undefined ? state.docxBlockEdits[b.id] : b.text;
          return b.isListItem ? `• ${t.trim()}` : t.trim();
        })
        .join('\n');
    }
  }

  const plainRoot = documentPaper.querySelector('.cv-format-plain');
  if (plainRoot) {
    const lines = [];
    plainRoot.childNodes.forEach(node => {
      if (node.nodeType === Node.TEXT_NODE) {
        if (node.textContent.trim()) lines.push(node.textContent);
      } else if (node.nodeType === Node.ELEMENT_NODE) {
        if (node.classList.contains('cv-plain-spacer')) {
          lines.push('');
        } else if (node.dataset.split === 'true') {
          const left = node.querySelector('.cv-split-left')?.innerText.replace(/\r/g, '') || '';
          const right = node.querySelector('.cv-split-right')?.innerText.replace(/\r/g, '') || '';
          lines.push(right ? `${left}\t${right}` : left);
        } else {
          lines.push(node.innerText.replace(/\r/g, ''));
        }
      }
    });
    const joined = lines.join('\n').trim();
    if (joined.length > 0) return joined;
  }

  return documentPaper.innerText.trim();
}

// Convert Live Edited DOM to Clean Markdown (only for markdown format or explicit MD export)
function getEditedMarkdown() {
  if (isDocxInPlaceMode()) {
    return getEditedPlainText();
  }

  if (state.resultData && state.resultData.effectiveFormat === 'plain') {
    return getEditedPlainText();
  }

  const paper = document.getElementById('documentPaper');
  if (!paper) return (state.resultData && (state.resultData.optimizedContent || state.resultData.optimizedMarkdown)) || '';

  function processNode(node) {
    if (node.nodeType === Node.TEXT_NODE) {
      return node.textContent;
    }
    if (node.nodeType !== Node.ELEMENT_NODE) {
      return '';
    }

    const tag = node.tagName.toUpperCase();

    if (tag === 'H1') return '# ' + node.textContent.trim() + '\n\n';
    if (tag === 'H2') return '## ' + node.textContent.trim() + '\n\n';
    if (tag === 'H3') return '### ' + node.textContent.trim() + '\n\n';
    if (tag === 'UL') {
      let ulText = '';
      node.childNodes.forEach(child => {
        if (child.tagName && child.tagName.toUpperCase() === 'LI') {
          ulText += '- ' + processInline(child).trim() + '\n';
        }
      });
      return ulText + '\n';
    }
    if (tag === 'P') {
      const text = processInline(node).trim();
      return text ? text + '\n\n' : '';
    }
    if (tag === 'LI') {
      return '- ' + processInline(node).trim() + '\n';
    }

    let text = '';
    node.childNodes.forEach(child => {
      text += processNode(child);
    });
    return text;
  }

  function processInline(el) {
    let result = '';
    el.childNodes.forEach(child => {
      if (child.nodeType === Node.TEXT_NODE) {
        result += child.textContent;
      } else if (child.nodeType === Node.ELEMENT_NODE) {
        const ctag = child.tagName.toUpperCase();
        if (ctag === 'STRONG' || ctag === 'B') {
          result += '**' + processInline(child) + '**';
        } else if (ctag === 'EM' || ctag === 'I') {
          result += '*' + processInline(child) + '*';
        } else if (ctag === 'A') {
          const href = child.getAttribute('href') || '';
          const linkText = processInline(child);
          result += href.startsWith('mailto:') ? linkText : `[${linkText}](${href})`;
        } else if (ctag === 'BR') {
          result += '\n';
        } else {
          result += processInline(child);
        }
      }
    });
    return result;
  }

  const generated = processNode(paper).trim();
  return generated.length > 20 ? generated : ((state.resultData && state.resultData.optimizedMarkdown) || '');
}

function downloadBase64Docx(base64) {
  const bytes = base64ToUint8Array(base64);
  const blob = new Blob([bytes.buffer], {
    type: 'application/vnd.openxmlformats-officedocument.wordprocessingml.document'
  });
  triggerDownload(blob, getExportFileName('docx'));
}

function triggerExportByFormat(fmt) {
  if (fmt === 'docx') return exportAsDocx();
  if (fmt === 'pdf') return exportAsPdf();
  if (fmt === 'md') return exportAsMarkdown();
  return exportAsPlainText();
}

// Export Handlers (Fully Live-Synced with User Edits & Preserved Input Format)
async function exportAsPdf() {
  if (!state.resultData) return;
  if (state.isEditing) await toggleEditMode(false);

  const element = document.getElementById('documentPaper');
  if (window.html2pdf) {
    const prevLabel = primaryDownloadLabel.textContent;
    primaryDownloadLabel.textContent = 'Generating PDF...';
    const isVisualDocx = element.classList.contains('is-docx-visual');
    const opt = {
      margin: isVisualDocx ? [0, 0, 0, 0] : [10, 10, 10, 10],
      filename: getExportFileName('pdf'),
      image: { type: 'jpeg', quality: 0.98 },
      html2canvas: { scale: 2, useCORS: true, letterRendering: true },
      jsPDF: { unit: 'mm', format: 'a4', orientation: 'portrait' }
    };
    window.html2pdf()
      .set(opt)
      .from(element)
      .save()
      .then(() => {
        primaryDownloadLabel.textContent = prevLabel;
      })
      .catch((err) => {
        console.error('html2pdf error, fallback to print:', err);
        primaryDownloadLabel.textContent = prevLabel;
        window.print();
      });
  } else {
    window.print();
  }
}

async function exportAsDocx() {
  if (!state.resultData) return;
  if (state.isEditing) await toggleEditMode(false);

  // If DOCX in-place preservation mode, download the patched original Word file directly!
  if (isDocxInPlaceMode() && state.latestDocxBase64) {
    downloadBase64Docx(state.latestDocxBase64);
    return;
  }

  const isPlainText = state.resultData.effectiveFormat === 'plain';
  const currentContent = isPlainText ? getEditedPlainText() : getEditedMarkdown();
  const prevLabel = primaryDownloadLabel.textContent;
  primaryDownloadLabel.textContent = 'Generating DOCX...';

  try {
    const res = await fetch('/api/export-docx', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        content: currentContent,
        markdown: currentContent,
        isPlainText,
        sourceStyle: state.resultData.sourceStyle || state.sourceStyle || null
      })
    });
    if (res.ok) {
      const data = await res.json();
      if (data.docxBase64) {
        downloadBase64Docx(data.docxBase64);
        primaryDownloadLabel.textContent = prevLabel;
        return;
      }
    }
  } catch (err) {
    console.warn('Live DOCX export failed, using fallback:', err);
  }

  if (state.resultData.docxBase64) {
    downloadBase64Docx(state.resultData.docxBase64);
  }
  primaryDownloadLabel.textContent = prevLabel;
}

function exportAsMarkdown() {
  if (!state.resultData) return;
  const md = getEditedMarkdown();
  const blob = new Blob([md], { type: 'text/markdown;charset=utf-8' });
  triggerDownload(blob, getExportFileName('md'));
}

function exportAsPlainText() {
  if (!state.resultData) return;
  const text = getEditedPlainText();
  const blob = new Blob([text], { type: 'text/plain;charset=utf-8' });
  triggerDownload(blob, getExportFileName('txt'));
}

function copyToClipboard() {
  if (!state.resultData) return;
  const text = state.resultData.effectiveFormat === 'markdown'
    ? getEditedMarkdown()
    : getEditedPlainText();
  navigator.clipboard.writeText(text).then(() => {
    const original = copyClipboardBtn.textContent;
    copyClipboardBtn.textContent = 'Copied!';
    setTimeout(() => {
      copyClipboardBtn.textContent = original;
    }, 2000);
  });
}

function triggerDownload(blob, filename) {
  const url = URL.createObjectURL(blob);
  const a = document.createElement('a');
  a.href = url;
  a.download = filename;
  document.body.appendChild(a);
  a.click();
  document.body.removeChild(a);
  URL.revokeObjectURL(url);
}

function getExportFileName(ext) {
  if (state.cvFileName) {
    const stem = state.cvFileName
      .replace(/\.[^/.]+$/, '')
      .replace(/[^\w\- ]+/g, '')
      .trim()
      .replace(/\s+/g, '_');
    if (stem) return `${stem}_optimized.${ext}`;
  }
  return `resume.${ext}`;
}

function escapeHtml(str) {
  return String(str)
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
    .replace(/'/g, '&#039;');
}
