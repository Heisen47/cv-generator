import { Packer } from 'docx';
import { markdownToDocxDocument } from './docx-builder.js';
import { extractDocxBlocks, patchDocxInPlace } from './docx-patcher.js';

const GROQ_API_URL = 'https://api.groq.com/openai/v1/chat/completions';
const MODEL_NAME = process.env.GROQ_MODEL || 'openai/gpt-oss-120b';

function safeParseJson(rawContent) {
  let content = rawContent.replace(/<think>[\s\S]*?<\/think>/gi, '').trim();
  content = content.replace(/^```[a-z]*\n?/gm, '').replace(/```$/gm, '').trim();

  try {
    return JSON.parse(content);
  } catch (err) {
    const firstBrace = content.indexOf('{');
    const lastBrace = content.lastIndexOf('}');
    if (firstBrace !== -1 && lastBrace !== -1 && lastBrace > firstBrace) {
      try {
        return JSON.parse(content.slice(firstBrace, lastBrace + 1));
      } catch (e2) {}
    }

    let repaired = content;
    if (firstBrace !== -1 && (lastBrace === -1 || lastBrace < firstBrace)) {
      repaired = content.slice(firstBrace);
    }
    if ((repaired.match(/"/g) || []).length % 2 !== 0) {
      repaired += '"';
    }
    const openBraces = (repaired.match(/\{/g) || []).length - (repaired.match(/\}/g) || []).length;
    const openBrackets = (repaired.match(/\[/g) || []).length - (repaired.match(/\]/g) || []).length;
    for (let i = 0; i < Math.max(0, openBrackets); i++) repaired += ']';
    for (let i = 0; i < Math.max(0, openBraces); i++) repaired += '}';
    try {
      return JSON.parse(repaired);
    } catch (e3) {
      throw new Error(`Failed to parse AI JSON response: ${err.message}`);
    }
  }
}

async function callGroq(apiKey, systemPrompt, userMessage, temperature = 0.15, maxTokens = 4000, model = MODEL_NAME) {
  const payload = {
    model,
    temperature,
    max_tokens: maxTokens,
    response_format: { type: 'json_object' },
    messages: [
      { role: 'system', content: systemPrompt },
      { role: 'user', content: userMessage }
    ]
  };

  const response = await fetch(GROQ_API_URL, {
    method: 'POST',
    headers: {
      'Authorization': `Bearer ${apiKey}`,
      'Content-Type': 'application/json'
    },
    body: JSON.stringify(payload)
  });

  if (!response.ok) {
    const errBody = await response.text();
    throw new Error(`Groq API Error (${response.status}): ${errBody}`);
  }

  const data = await response.json();
  const content = data.choices?.[0]?.message?.content || '';
  return safeParseJson(content);
}

function escapeHtml(str) {
  return String(str)
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;');
}

function linkifyEscapedText(escaped) {
  let text = escaped;
  text = text.replace(/(^|[\s(])(https?:\/\/[^\s)<]+)/g, '$1<a href="$2" target="_blank" rel="noopener noreferrer" class="cv-link">$2</a>');
  text = text.replace(/([a-zA-Z0-9._%+-]+@[a-zA-Z0-9.-]+\.[a-zA-Z]{2,})/g, '<a href="mailto:$1" class="cv-link">$1</a>');
  return text;
}

export function detectTextFormat(text) {
  const sample = String(text || '');
  const hasMdHeading = /^#{1,3}\s+\S/m.test(sample);
  const hasMdBold = /\*\*[^*\n]{2,}\*\*/.test(sample);
  const hasMdLink = /\[[^\]]+\]\(https?:\/\/[^\s)]+\)/.test(sample);
  return (hasMdHeading || (hasMdBold && hasMdLink) || (hasMdHeading && hasMdBold)) ? 'markdown' : 'plain';
}

/**
 * Sparse line-level in-place patcher for non-DOCX inputs (TXT, MD, PDF, Paste).
 * Every untouched line, blank line, line ending (\r\n vs \n), indentation,
 * heading marker, and bullet character stays 100% byte-for-byte identical to the user's input.
 */
export function patchTextLinesInPlace(originalText, lineUpdates = {}, { isPlainText = true } = {}) {
  const eol = originalText.includes('\r\n') ? '\r\n' : '\n';
  const rawLines = originalText.replace(/\r\n/g, '\n').split('\n');
  let patchedCount = 0;

  const updatedLines = rawLines.map((origLine, idx) => {
    const key = `L${idx}`;
    const candidate = lineUpdates[key];
    if (typeof candidate !== 'string' || !candidate.trim() || !origLine.trim()) {
      return origLine;
    }

    // Keep single-line integrity (prevent LLM from injecting unexpected extra newlines)
    let next = candidate.replace(/\r?\n/g, ' ').trimEnd();

    // If plain text input, strip any accidentally injected Markdown syntax
    if (isPlainText) {
      if (!origLine.includes('**')) {
        next = next.replace(/\*\*([^*\n]+)\*\*/g, '$1');
      }
      if (!/^\s*#{1,6}\s/.test(origLine)) {
        next = next.replace(/^(\s*)#{1,6}\s+/, '$1');
      }
      if (!/\[[^\]]+\]\(https?:\/\//.test(origLine)) {
        next = next.replace(/\[([^\]]+)\]\((https?:\/\/[^\s)]+)\)/g, '$1 ($2)');
      }
    }

    // Preserve exact original leading indentation + bullet prefix (e.g. "  • ", "- ", "* ", "▪ ")
    const origPrefixMatch = origLine.match(/^(\s*(?:(?:[•▪‣◦\-*–—]|\d+[.)])\s+)?)/);
    const origPrefix = origPrefixMatch ? origPrefixMatch[1] : '';
    const nextPrefixMatch = next.match(/^(\s*(?:(?:[•▪‣◦\-*–—]|\d+[.)])\s+)?)/);
    const nextBody = nextPrefixMatch ? next.slice(nextPrefixMatch[1].length) : next.trimStart();

    // Preserve exact heading prefix (# / ## / ###) if original line was a Markdown heading
    const origMdHeading = origLine.match(/^(\s*#{1,6}\s+)/);
    if (origMdHeading) {
      const strippedNext = next.replace(/^\s*#{1,6}\s+/, '');
      next = origMdHeading[1] + strippedNext;
    } else if (origPrefix) {
      next = origPrefix + nextBody;
    } else {
      // Original line had no bullet/indent; ensure AI didn't add a stray bullet
      const origHasBullet = /^\s*[•▪‣◦\-*–—]\s+/.test(origLine);
      if (!origHasBullet) {
        next = next.replace(/^\s*[•▪‣◦\-*–—]\s+/, '');
      }
    }

    // Never drop an original tab column split (e.g. "Role\t2022 - Present")
    if (origLine.includes('\t') && !next.includes('\t')) {
      return origLine;
    }

    if (next === origLine) return origLine;
    patchedCount++;
    return next;
  });

  return {
    content: updatedLines.join(eol),
    patchedCount
  };
}

function markdownToHtml(md) {
  let text = escapeHtml(md);

  text = text.replace(/\[([^\]]+)\]\((https?:\/\/[^\s)]+)\)/g, '<a href="$2" target="_blank" rel="noopener noreferrer" class="cv-link">$1</a>');
  text = text.replace(/(^|[\s(])(https?:\/\/[^\s)<]+)/g, '$1<a href="$2" target="_blank" rel="noopener noreferrer" class="cv-link">$2</a>');
  text = text.replace(/([a-zA-Z0-9._%+-]+@[a-zA-Z0-9.-]+\.[a-zA-Z]{2,})/g, '<a href="mailto:$1" class="cv-link">$1</a>');

  text = text.replace(/^# (.*$)/gim, '<h1 class="cv-name">$1</h1>');
  text = text.replace(/^## (.*$)/gim, '<h2 class="cv-section-title">$1</h2>');
  text = text.replace(/^### (.*$)/gim, '<h3 class="cv-item-title">$1</h3>');

  text = text.replace(/\*\*(.*?)\*\*/gim, '<strong>$1</strong>');
  text = text.replace(/\*(.*?)\*/gim, '<em>$1</em>');

  const lines = text.split('\n');
  const processed = [];
  let inList = false;

  for (let line of lines) {
    const trimmed = line.trim();
    if (/^[-*]\s+/.test(trimmed)) {
      if (!inList) {
        processed.push('<ul class="cv-bullet-list">');
        inList = true;
      }
      processed.push('<li class="cv-bullet">' + trimmed.replace(/^[-*]\s+/, '') + '</li>');
    } else {
      if (inList) {
        processed.push('</ul>');
        inList = false;
      }
      if (trimmed.length > 0) {
        if (!trimmed.startsWith('<h1') && !trimmed.startsWith('<h2') && !trimmed.startsWith('<h3')) {
          processed.push('<p class="cv-p">' + trimmed + '</p>');
        } else {
          processed.push(trimmed);
        }
      }
    }
  }
  if (inList) {
    processed.push('</ul>');
  }

  return '<div class="cv-document cv-format-markdown">' + processed.join('\n') + '</div>';
}

function plainTextToHtml(text, sourceStyle = null) {
  const lines = String(text || '').replace(/\r\n/g, '\n').split('\n');
  const pdfLines = Array.isArray(sourceStyle?.lines) ? sourceStyle.lines : null;

  const rendered = lines.map((line, idx) => {
    const trimmed = line.trim();
    if (!trimmed) {
      return '<div class="cv-plain-spacer" aria-hidden="true"></div>';
    }

    const lineMeta = pdfLines ? pdfLines[idx] : null;
    const inlineStyles = [];

    if (lineMeta) {
      if (lineMeta.fontSize) {
        const clamped = Math.max(9.5, Math.min(28, Number(lineMeta.fontSize)));
        inlineStyles.push(`font-size:${clamped.toFixed(1)}pt`);
      }
      if (lineMeta.isBold) inlineStyles.push('font-weight:700');
      if (lineMeta.isItalic) inlineStyles.push('font-style:italic');
      if (lineMeta.align === 'center') inlineStyles.push('text-align:center');
      if (lineMeta.indentPx && lineMeta.indentPx > 4 && lineMeta.align !== 'center') {
        inlineStyles.push(`padding-left:${Math.min(48, Math.round(lineMeta.indentPx))}px`);
      }
    }

    const styleAttr = inlineStyles.length ? ` style="${inlineStyles.join(';')}"` : '';

    // Preserve left/right split columns (e.g. Role on left, Date on right) when extracted from PDF
    if (line.includes('\t')) {
      const parts = line.split('\t');
      const leftHtml = linkifyEscapedText(escapeHtml(parts[0]));
      const rightHtml = linkifyEscapedText(escapeHtml(parts.slice(1).join('  ')));
      return `<div class="cv-plain-line cv-pdf-split" data-split="true"${styleAttr}><span class="cv-split-left">${leftHtml}</span><span class="cv-split-right">${rightHtml}</span></div>`;
    }

    const safeLine = linkifyEscapedText(escapeHtml(line));
    const isAllCapsHeading =
      !lineMeta &&
      idx > 0 &&
      trimmed.length >= 3 &&
      trimmed.length <= 60 &&
      trimmed === trimmed.toUpperCase() &&
      /[A-Z]/.test(trimmed) &&
      !/^[\s•▪‣◦\-*–—]/.test(line);

    const cls = !lineMeta && idx === 0
      ? 'cv-plain-line cv-plain-first'
      : isAllCapsHeading
        ? 'cv-plain-line cv-plain-heading'
        : 'cv-plain-line';

    return `<div class="${cls}"${styleAttr}>${safeLine}</div>`;
  });

  return '<div class="cv-document cv-format-plain">' + rendered.join('\n') + '</div>';
}

function docxBlocksToHtml(blocks) {
  const rendered = blocks.map((block) => {
    const safeText = linkifyEscapedText(escapeHtml(block.text));
    const lockedAttr = block.isProtected ? ' data-locked="true"' : '';
    const classes = ['cv-docx-block'];
    if (block.isListItem) classes.push('cv-docx-bullet');
    if (block.isProtected) classes.push('cv-docx-locked');
    if (/heading|title/i.test(block.styleName || '')) classes.push('cv-docx-heading');
    return `<div class="${classes.join(' ')}" data-block-id="${block.id}"${lockedAttr}>${safeText}</div>`;
  });

  return '<div class="cv-document cv-format-docx-blocks">' + rendered.join('\n') + '</div>';
}

function cleanHallucinatedRoleSubtitle(content, targetTitle, targetRole, originalCvText = '') {
  if (!content) return content;
  const originalHeader = String(originalCvText || '').split('\n').slice(0, 4).join('\n').toLowerCase();
  const titles = [targetTitle, targetRole]
    .filter(Boolean)
    .map(t => t.trim())
    .filter(t => t.length > 2 && !originalHeader.includes(t.toLowerCase()));

  if (titles.length === 0) return content;

  const lines = content.split('\n');
  for (let idx = 1; idx <= Math.min(2, lines.length - 1); idx++) {
    const trimmed = lines[idx].trim();
    const stripped = trimmed.replace(/^[*_#]+\s*|\s*[*_]+$/g, '').trim();
    if (titles.some(t => stripped.toLowerCase() === t.toLowerCase())) {
      lines.splice(idx, 1);
      break;
    }
  }

  return lines.join('\n');
}

export async function processOptimization({
  cvText,
  jobDescription,
  targetRole,
  apiKey,
  inputFormat,
  originalDocxBase64,
  sourceStyle
}) {
  if (!apiKey) {
    throw new Error('GROQ_API_KEY environment variable is not configured.');
  }

  const normalizedInputFormat = ['docx', 'pdf', 'md', 'txt', 'paste'].includes(inputFormat)
    ? inputFormat
    : 'paste';

  let docxExtraction = null;
  if (normalizedInputFormat === 'docx' && originalDocxBase64) {
    try {
      docxExtraction = await extractDocxBlocks(originalDocxBase64);
    } catch (err) {
      console.error('DOCX block extraction failed, falling back to text preservation:', err);
    }
  }

  const analysisCvText = (docxExtraction && docxExtraction.plainText.length >= 30)
    ? docxExtraction.plainText
    : cvText;

  // Stage 1: Gap analysis & ATS keywords
  const stage1SystemPrompt = `You are an elite ATS recruitment specialist and career strategist.
Analyze the candidate's existing CV and target Job Description.
Perform a strict gap analysis:
1. Extract essential hard skills, tools, and methodologies required by the JD that are missing or underrepresented in the CV.
2. Identify soft skills and leadership indicators emphasized in the JD.
3. Determine the primary target job title.

Return strictly valid JSON with this schema (no conversational text):
{
  "target_role": "Target Job Title",
  "initial_ats_score": 60,
  "high_priority_keywords": ["keyword1", "keyword2"],
  "medium_priority_keywords": ["keyword3", "keyword4"],
  "strategic_advice": "1-2 sentence core positioning strategy"
}`;

  const stage1UserMsg = `CANDIDATE CV:\n${analysisCvText}\n\nTARGET JOB DESCRIPTION:\n${jobDescription}\n\nTARGET ROLE HINT: ${targetRole || 'Best fit'}`;
  const stage1Result = await callGroq(
    apiKey,
    stage1SystemPrompt,
    stage1UserMsg,
    0.15,
    1800,
    process.env.GROQ_STAGE1_MODEL || 'openai/gpt-oss-120b'
  );

  const keywords = [
    ...(stage1Result.high_priority_keywords || []),
    ...(stage1Result.medium_priority_keywords || [])
  ];

  // =====================================================================
  // MODE A: DOCX In-Place XML Patching (Keyword-only surgical edits)
  // =====================================================================
  if (docxExtraction && docxExtraction.blocks.length > 0) {
    const indexedBlocksText = docxExtraction.blocks
      .map(b => {
        const flags = [];
        if (b.isProtected) flags.push('LOCKED');
        if (b.isListItem) flags.push('BULLET');
        if (b.hasTab) flags.push('TABBED');
        const tag = flags.length ? ` (${flags.join(',')})` : '';
        return `[${b.id}]${tag} ${b.text}`;
      })
      .join('\n');

    const stage2DocxSystemPrompt = `You are an ATS keyword injection engine performing MINIMAL IN-PLACE KEYWORD EDITS on a user's existing Word (.docx) CV.
The user wants the EXACT same document format, phrasing style, layout, and length—ONLY weaving missing job-description keywords into relevant existing text.

CRITICAL CONSTRAINTS:
1. KEYWORD INJECTION ONLY (MINIMAL EDITS): Keep the candidate's original sentence structure, tone, and wording as close to verbatim as possible. Only insert or substitute relevant target keywords where truthful and natural (existing summary, skills lines, and relevant experience/project bullets). Do NOT rewrite bullets from scratch or invent metrics.
2. SPARSE IN-PLACE UPDATES ONLY: Return a "block_updates" object containing ONLY the specific block IDs (e.g. "P4", "P11") where keywords were added. Omit all unchanged blocks completely.
3. NEVER TOUCH LOCKED OR STRUCTURAL BLOCKS: NEVER include blocks marked (LOCKED), nor candidate name, contact details, emails, URLs, section headings, company names, job titles, degrees, or dates.
4. PRESERVE LENGTH & INLINE SEPARATORS: Keep each updated block nearly the same character length as the original so the Word layout and page count do not shift. Keep any "Label: value" or tab (\\t) structure intact.
5. NO MARKDOWN SYNTAX OR BULLETS: Output plain text only for each block value—do NOT add **bold**, *italic*, #, or leading bullet symbols (- / •), because Word XML already stores all formatting.
6. ZERO FABRICATION: Never claim untrue jobs, degrees, dates, or unrelated tools.

Return strictly valid JSON with this schema:
{
  "target_title": "Job Title",
  "projected_ats_score": 94,
  "keywords_injected": ["keyword1", "keyword2"],
  "changes": [
    {
      "section": "Experience - Company Name",
      "original": "Original block text",
      "updated": "Minimally updated block text with target keywords woven in",
      "keywords_added": ["term1"]
    }
  ],
  "block_updates": {
    "P5": "Original summary text with target keywords naturally woven in",
    "P12": "Original bullet text with target keywords naturally woven in"
  }
}`;

    const stage2DocxUserMsg = `ORIGINAL DOCX BLOCKS:\n${indexedBlocksText}\n\nTARGET JOB DESCRIPTION:\n${jobDescription}\n\nKEYWORDS TO WEAVE IN:\n${keywords.join(', ')}\n\nTARGET POSITIONING:\n${stage1Result.strategic_advice || ''}`;

    const stage2Result = await callGroq(
      apiKey,
      stage2DocxSystemPrompt,
      stage2DocxUserMsg,
      0.15,
      3500,
      process.env.GROQ_STAGE2_MODEL || 'openai/gpt-oss-120b'
    );

    const blockUpdates = (stage2Result.block_updates && typeof stage2Result.block_updates === 'object')
      ? stage2Result.block_updates
      : {};

    const patched = await patchDocxInPlace(originalDocxBase64, blockUpdates);
    const html = docxBlocksToHtml(patched.updatedBlocks);

    return {
      targetTitle: stage2Result.target_title || targetRole || 'Target Role',
      inputFormat: 'docx',
      effectiveFormat: 'docx',
      preserveMode: 'docx-inplace',
      optimizedContent: patched.plainText,
      optimizedMarkdown: patched.plainText,
      optimizedHtml: html,
      optimizedText: patched.plainText,
      docxBase64: patched.docxBase64,
      docxBlocks: patched.updatedBlocks,
      patchedBlocksCount: patched.patchedCount,
      stats: {
        initialAtsScore: stage1Result.initial_ats_score || 60,
        projectedAtsScore: stage2Result.projected_ats_score || 94,
        keywordsCount: (stage2Result.keywords_injected || keywords).length,
        changesCount: (stage2Result.changes || []).length
      },
      keywordsInjected: stage2Result.keywords_injected || keywords,
      changes: stage2Result.changes || []
    };
  }

  // =====================================================================
  // MODE B: Sparse Line-Level In-Place Patching (PDF / MD / TXT / Paste)
  // Untouched lines, blank lines, headings, bullets, and indentation remain
  // 100% byte-for-byte identical to the user's input!
  // =====================================================================
  const effectiveFormat = normalizedInputFormat === 'md'
    ? 'markdown'
    : (normalizedInputFormat === 'txt' || normalizedInputFormat === 'pdf')
      ? 'plain'
      : detectTextFormat(cvText);

  const isPlainText = effectiveFormat === 'plain';
  const rawLines = String(cvText || '').replace(/\r\n/g, '\n').split('\n');
  const indexedLinesText = rawLines
    .map((line, idx) => (line.trim() ? `[L${idx}] ${line}` : null))
    .filter(Boolean)
    .join('\n');

  const formatSyntaxRule = isPlainText
    ? 'The document is PLAIN TEXT. Do NOT add any Markdown symbols (#, **, *, [label](url)). Keep exact plain text punctuation, spacing, and bullet characters.'
    : 'The document is MARKDOWN. Keep the exact existing Markdown syntax, heading levels, and bullet symbols on any edited line.';

  const stage2LineSystemPrompt = `You are an ATS keyword injection engine performing MINIMAL IN-PLACE LINE EDITS on a user's existing CV.
The user wants the EXACT same document format, structure, section headers, order, bullet style, and phrasing—ONLY weaving missing job-description keywords into relevant existing lines.

CRITICAL CONSTRAINTS:
1. KEYWORD INJECTION ONLY (MINIMAL EDITS): Keep the candidate's original wording, sentence structure, and length as close to verbatim as possible. Only insert or substitute relevant target keywords where truthful and natural (existing summary, skills lines, and relevant experience/project bullets). Do NOT rewrite bullets from scratch and do NOT invent metrics.
2. SPARSE LINE UPDATES ONLY: Return a "line_updates" object mapping ONLY the specific line IDs (e.g. "L5", "L14") where keywords were woven in. Omit EVERY unchanged line completely—all omitted lines will be preserved byte-for-byte from the user's original document.
3. NEVER TOUCH STRUCTURAL LINES: Do NOT include candidate name, contact details, URLs, emails, section headings, company/role/date headers, or education lines in "line_updates". Never add new lines or new sections.
4. STRICT FORMAT PRESERVATION: ${formatSyntaxRule} Keep each updated line's original leading spaces, bullet marker (•, -, *, ▪), and any tab (\\t) separator intact. Keep length very close to the original line.
5. ZERO FABRICATION: Never invent untrue jobs, dates, companies, degrees, or unrelated skills.

Return strictly valid JSON with this schema:
{
  "target_title": "Job Title",
  "projected_ats_score": 94,
  "keywords_injected": ["keyword1", "keyword2"],
  "changes": [
    {
      "section": "Section Name",
      "original": "Original line text",
      "updated": "Minimally updated line text with target keywords woven in",
      "keywords_added": ["term1"]
    }
  ],
  "line_updates": {
    "L4": "Original summary line with target keywords woven in",
    "L12": "• Original bullet line with target keywords woven in"
  }
}`;

  const stage2LineUserMsg = `ORIGINAL CV LINES (${effectiveFormat.toUpperCase()}):\n${indexedLinesText}\n\nTARGET JOB DESCRIPTION:\n${jobDescription}\n\nKEYWORDS TO WEAVE IN:\n${keywords.join(', ')}\n\nTARGET POSITIONING:\n${stage1Result.strategic_advice || ''}`;

  const stage2Result = await callGroq(
    apiKey,
    stage2LineSystemPrompt,
    stage2LineUserMsg,
    0.15,
    3500,
    process.env.GROQ_STAGE2_MODEL || 'openai/gpt-oss-120b'
  );

  let content = '';
  let patchedLinesCount = 0;

  if (stage2Result.line_updates && typeof stage2Result.line_updates === 'object' && Object.keys(stage2Result.line_updates).length > 0) {
    const patched = patchTextLinesInPlace(cvText, stage2Result.line_updates, { isPlainText });
    content = patched.content;
    patchedLinesCount = patched.patchedCount;
  } else {
    // Graceful fallback if model returned full text instead of line_updates
    const fallbackRaw = stage2Result.optimized_content || stage2Result.optimized_markdown || cvText;
    content = cleanHallucinatedRoleSubtitle(fallbackRaw, stage2Result.target_title, targetRole, cvText);
  }

  const html = isPlainText ? plainTextToHtml(content, sourceStyle) : markdownToHtml(content);
  const plainText = isPlainText ? content : content.replace(/[#*`_]/g, '');

  let docxBase64 = null;
  try {
    const docxDoc = markdownToDocxDocument(content, { isPlainText, sourceStyle });
    const docxBuffer = await Packer.toBuffer(docxDoc);
    docxBase64 = docxBuffer.toString('base64');
  } catch (docxErr) {
    console.error('Docx generation error:', docxErr);
  }

  return {
    targetTitle: stage2Result.target_title || targetRole || 'Target Role',
    inputFormat: normalizedInputFormat,
    effectiveFormat,
    preserveMode: 'line-inplace',
    sourceStyle: sourceStyle || null,
    patchedLinesCount,
    optimizedContent: content,
    optimizedMarkdown: content,
    optimizedHtml: html,
    optimizedText: plainText,
    docxBase64,
    stats: {
      initialAtsScore: stage1Result.initial_ats_score || 60,
      projectedAtsScore: stage2Result.projected_ats_score || 94,
      keywordsCount: (stage2Result.keywords_injected || keywords).length,
      changesCount: (stage2Result.changes || []).length
    },
    keywordsInjected: stage2Result.keywords_injected || keywords,
    changes: stage2Result.changes || []
  };
}

// Vercel Serverless Function Handler
export default async function handler(req, res) {
  res.setHeader('Access-Control-Allow-Origin', '*');
  res.setHeader('Access-Control-Allow-Methods', 'POST, OPTIONS');
  res.setHeader('Access-Control-Allow-Headers', 'Content-Type');

  if (req.method === 'OPTIONS') {
    return res.status(200).end();
  }

  if (req.method !== 'POST') {
    return res.status(405).json({ status: 'error', message: 'Method not allowed' });
  }

  try {
    const body = typeof req.body === 'string' ? JSON.parse(req.body) : (req.body || {});
    const { cvText, jobDescription, targetRole, inputFormat, originalDocxBase64, sourceStyle } = body;

    if ((!cvText || cvText.trim().length < 30) && !originalDocxBase64) {
      return res.status(400).json({ status: 'error', message: 'CV text is required (min 30 characters).' });
    }
    if (!jobDescription || jobDescription.trim().length < 30) {
      return res.status(400).json({ status: 'error', message: 'Job description is required (min 30 characters).' });
    }

    const apiKey = process.env.GROQ_API_KEY;
    const result = await processOptimization({
      cvText: cvText || '',
      jobDescription,
      targetRole,
      apiKey,
      inputFormat,
      originalDocxBase64,
      sourceStyle
    });

    return res.status(200).json({ status: 'success', data: result });
  } catch (err) {
    return res.status(500).json({ status: 'error', message: err.message });
  }
}
