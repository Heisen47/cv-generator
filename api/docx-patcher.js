import JSZip from 'jszip';

function decodeXmlEntities(str) {
  return str
    .replace(/&#x([0-9a-fA-F]+);/g, (_, hex) => String.fromCodePoint(parseInt(hex, 16)))
    .replace(/&#(\d+);/g, (_, dec) => String.fromCodePoint(parseInt(dec, 10)))
    .replace(/&apos;/g, "'")
    .replace(/&quot;/g, '"')
    .replace(/&gt;/g, '>')
    .replace(/&lt;/g, '<')
    .replace(/&amp;/g, '&');
}

function escapeXml(str) {
  return String(str)
    // Remove XML 1.0 illegal control characters
    .replace(/[\x00-\x08\x0B\x0C\x0E-\x1F]/g, '')
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;');
}

/**
 * Scan XML into balanced element spans for a specific tag name (e.g. 'w:p').
 * Tracks whether each matched element is inside <mc:Fallback>.
 */
function findElementSpans(xml, targetTag) {
  const results = [];
  const stack = [];
  let fallbackDepth = 0;

  // Match comments, CDATA, processing instructions, or XML tags
  const tokenRegex = /<!--[\s\S]*?-->|<!\[CDATA\[[\s\S]*?\]\]>|<\?[\s\S]*?\?>|<\/?([a-zA-Z_][\w:.-]*)(?:\s[^<>]*?)?\/?>/g;
  let match;

  while ((match = tokenRegex.exec(xml)) !== null) {
    const raw = match[0];
    const tagName = match[1];
    if (!tagName) continue;

    const isClosing = raw.startsWith('</');
    const isSelfClosing = raw.endsWith('/>');

    if (tagName === 'mc:Fallback') {
      if (isClosing) {
        fallbackDepth = Math.max(0, fallbackDepth - 1);
      } else if (!isSelfClosing) {
        fallbackDepth++;
      }
      continue;
    }

    if (tagName !== targetTag) continue;

    if (isSelfClosing) continue;

    if (!isClosing) {
      stack.push({
        start: match.index,
        openEnd: match.index + raw.length,
        inFallback: fallbackDepth > 0,
        hasNestedTarget: false
      });
      if (stack.length > 1) {
        stack[stack.length - 2].hasNestedTarget = true;
      }
    } else if (stack.length > 0) {
      const top = stack.pop();
      results.push({
        start: top.start,
        openEnd: top.openEnd,
        closeStart: match.index,
        end: match.index + raw.length,
        inFallback: top.inFallback,
        hasNestedTarget: top.hasNestedTarget
      });
    }
  }

  // Sort by document appearance order (start offset)
  results.sort((a, b) => a.start - b.start);
  return results;
}

/**
 * Parse direct child elements of a <w:p> inner XML string.
 * Returns array of segments: { type: 'run' | 'other', tag, raw, start, end, ... }
 * Only treats top-level <w:r> elements as editable runs; nested <w:p> inside
 * drawings/textboxes are preserved untouched as 'other' when patching the outer paragraph.
 */
function parseDirectParagraphChildren(innerXml) {
  const children = [];
  const tokenRegex = /<!--[\s\S]*?-->|<!\[CDATA\[[\s\S]*?\]\]>|<\?[\s\S]*?\?>|<\/?([a-zA-Z_][\w:.-]*)(?:\s[^<>]*?)?\/?>/g;
  let match;
  let depth = 0;
  let currentStart = 0;
  let currentTag = null;
  let cursor = 0;

  while ((match = tokenRegex.exec(innerXml)) !== null) {
    const raw = match[0];
    const tagName = match[1];

    if (!tagName) continue;

    const isClosing = raw.startsWith('</');
    const isSelfClosing = raw.endsWith('/>');

    if (depth === 0) {
      if (match.index > cursor) {
        children.push({ type: 'raw', raw: innerXml.slice(cursor, match.index) });
      }
      if (isSelfClosing) {
        children.push({ type: 'other', tag: tagName, raw });
        cursor = match.index + raw.length;
      } else if (!isClosing) {
        depth = 1;
        currentStart = match.index;
        currentTag = tagName;
      }
    } else {
      if (isSelfClosing) continue;
      if (!isClosing) {
        depth++;
      } else {
        depth--;
        if (depth === 0) {
          const end = match.index + raw.length;
          const elemRaw = innerXml.slice(currentStart, end);
          children.push({
            type: currentTag === 'w:r' ? 'run' : 'other',
            tag: currentTag,
            raw: elemRaw
          });
          cursor = end;
        }
      }
    }
  }

  if (cursor < innerXml.length) {
    children.push({ type: 'raw', raw: innerXml.slice(cursor) });
  }

  return children;
}

/**
 * Inspect a single <w:r>...</w:r> element.
 */
function inspectRun(runXml) {
  // Check if run contains non-text structural elements that must NEVER be dropped
  const hasProtectedContent = /<(?:w:drawing|w:pict|w:object|mc:AlternateContent|w:fldChar|w:instrText|w:footnoteReference|w:endnoteReference|w:commentReference|w:sym|w:pgNum|w:lastRenderedPageBreak)\b/.test(runXml);
  const hasTab = /<w:tab(?:\s[^>]*)?\/>/.test(runXml);
  const hasBreak = /<w:(?:br|cr)(?:\s[^>]*)?\/>/.test(runXml);
  const hasDelText = /<w:delText\b/.test(runXml);

  // Extract <w:rPr>...</w:rPr>
  const rPrMatch = runXml.match(/<w:rPr(?:\s[^>]*)?>[\s\S]*?<\/w:rPr>/);
  const rPr = rPrMatch ? rPrMatch[0] : '';

  // Extract opening <w:r ...> tag
  const openTagMatch = runXml.match(/^<w:r(?:\s[^>]*)?>/);
  const openTag = openTagMatch ? openTagMatch[0] : '<w:r>';

  // Extract visible text (preserving tabs and breaks in order)
  let text = '';
  if (!hasDelText) {
    const partRegex = /<w:t(?:\s[^>]*)?>([\s\S]*?)<\/w:t>|<w:tab(?:\s[^>]*)?\/>|<w:(?:br|cr)(?:\s[^>]*)?\/>/g;
    let m;
    while ((m = partRegex.exec(runXml)) !== null) {
      if (m[1] !== undefined) {
        text += decodeXmlEntities(m[1]);
      } else if (m[0].startsWith('<w:tab')) {
        text += '\t';
      } else {
        text += '\n';
      }
    }
  }

  // Check if bold is explicitly enabled in rPr
  const isBold = /<w:b(?:\s+w:val="(?:true|1|on)")?\s*\/>/.test(rPr) && !/<w:b\s+w:val="(?:false|0|off)"\s*\/>/.test(rPr);

  const isPlainTextRun = !hasProtectedContent && !hasDelText && (text.length > 0 || /<w:t\b/.test(runXml));
  const isPureTabRun = !hasProtectedContent && hasTab && text === '\t';

  return {
    raw: runXml,
    openTag,
    rPr,
    text,
    isBold,
    hasProtectedContent,
    hasTab,
    hasBreak,
    isPlainTextRun,
    isPureTabRun
  };
}

/**
 * Extract full visible text of a paragraph's direct children (including hyperlinks, excluding deleted revisions & nested textboxes).
 */
function analyzeParagraph(pXml) {
  const openMatch = pXml.match(/^<w:p(?:\s[^>]*)?>/);
  if (!openMatch) return null;
  const openTag = openMatch[0];
  const innerXml = pXml.slice(openTag.length, pXml.length - '</w:p>'.length);
  const children = parseDirectParagraphChildren(innerXml);

  let text = '';
  let hasHyperlink = false;
  let hasField = false;
  let hasNestedTextbox = false;
  let hasTab = false;
  let isListItem = false;
  let styleName = '';

  const runs = [];

  for (const child of children) {
    if (child.tag === 'w:pPr') {
      if (/<w:numPr\b/.test(child.raw)) isListItem = true;
      const pStyle = child.raw.match(/<w:pStyle\s+w:val="([^"]+)"/);
      if (pStyle) styleName = pStyle[1];
      continue;
    }

    if (child.type === 'run') {
      const info = inspectRun(child.raw);
      if (/<w:txbxContent\b/.test(child.raw)) hasNestedTextbox = true;
      if (/<w:(?:fldChar|instrText)\b/.test(child.raw)) hasField = true;
      if (info.hasTab) hasTab = true;
      if (!info.hasProtectedContent) {
        text += info.text;
      } else if (!/<w:txbxContent\b/.test(child.raw)) {
        // Protected run (e.g. drawing) might still contain non-textbox text, ignore textbox text since inner <w:p> handles it
        const withoutTxbx = child.raw.replace(/<w:txbxContent\b[\s\S]*?<\/w:txbxContent>/g, '');
        const tMatches = withoutTxbx.matchAll(/<w:t(?:\s[^>]*)?>([\s\S]*?)<\/w:t>/g);
        for (const tm of tMatches) text += decodeXmlEntities(tm[1]);
      }
      runs.push({ child, info });
    } else if (child.tag === 'w:hyperlink') {
      hasHyperlink = true;
      const tMatches = child.raw.matchAll(/<w:t(?:\s[^>]*)?>([\s\S]*?)<\/w:t>/g);
      for (const tm of tMatches) text += decodeXmlEntities(tm[1]);
    } else if (child.tag === 'w:ins') {
      const tMatches = child.raw.matchAll(/<w:t(?:\s[^>]*)?>([\s\S]*?)<\/w:t>/g);
      for (const tm of tMatches) text += decodeXmlEntities(tm[1]);
    } else if (child.tag === 'w:fldSimple') {
      hasField = true;
      const tMatches = child.raw.matchAll(/<w:t(?:\s[^>]*)?>([\s\S]*?)<\/w:t>/g);
      for (const tm of tMatches) text += decodeXmlEntities(tm[1]);
    }
  }

  return {
    openTag,
    children,
    runs,
    text,
    hasHyperlink,
    hasField,
    hasNestedTextbox,
    hasTab,
    isListItem,
    styleName
  };
}

/**
 * Build XML for a <w:r> element containing arbitrary text (supporting \n as <w:br/> and \t as <w:tab/>).
 */
function buildTextRunXml(text, rPr = '', openTag = '<w:r>') {
  if (!text) return '';
  let content = '';
  const parts = text.split(/(\n|\t)/);
  for (const part of parts) {
    if (part === '\n') {
      content += '<w:br/>';
    } else if (part === '\t') {
      content += '<w:tab/>';
    } else if (part.length > 0) {
      content += `<w:t xml:space="preserve">${escapeXml(part)}</w:t>`;
    }
  }
  return `${openTag}${rPr}${content}</w:r>`;
}

/**
 * Find the dominant <w:rPr> from a list of run infos (weighted by non-whitespace character count).
 */
function pickDominantRPr(runInfos) {
  const counts = new Map();
  let fallback = '';

  for (const info of runInfos) {
    if (info.hasProtectedContent) continue;
    const weight = info.text.replace(/\s+/g, '').length;
    if (!fallback && info.text.length > 0) fallback = info.rPr;
    if (weight > 0) {
      counts.set(info.rPr, (counts.get(info.rPr) || 0) + weight);
    }
  }

  let bestRPr = fallback;
  let bestWeight = -1;
  for (const [rPr, weight] of counts.entries()) {
    if (weight > bestWeight) {
      bestWeight = weight;
      bestRPr = rPr;
    }
  }
  return bestRPr;
}

/**
 * Patch a single <w:p>...</w:p> XML string with newText while preserving:
 * - <w:pPr> (paragraph alignment, bullets, spacing, borders, style)
 * - <w:rPr> (font, size, color, bold/italic)
 * - Tab-separated column layouts (e.g. Role\tDate)
 * - Bold label prefixes (e.g. **Languages:** Python, Go)
 * - Any protected non-text elements (drawings, bookmarks, nested textboxes)
 */
function patchParagraphXml(pXml, newText) {
  const analysis = analyzeParagraph(pXml);
  if (!analysis) return pXml;

  // Never clobber paragraphs with hyperlinks, fields, or no editable text runs
  const editableRuns = analysis.runs.filter(r => r.info.isPlainTextRun && !r.info.hasProtectedContent);
  if (analysis.hasHyperlink || analysis.hasField || editableRuns.length === 0) {
    return pXml;
  }

  const normalizedOld = analysis.text.trim();
  const normalizedNew = String(newText).trim();
  if (!normalizedNew || normalizedNew === normalizedOld) {
    return pXml;
  }

  // Case 1: Tab-separated segments (e.g. "Senior Engineer\t2022 - Present")
  if (analysis.hasTab && normalizedNew.includes('\t')) {
    const oldSegs = analysis.text.split('\t');
    const newSegs = newText.split('\t');
    if (oldSegs.length === newSegs.length) {
      const tabPatched = patchTabSegmentedParagraph(analysis, newSegs);
      if (tabPatched) return tabPatched;
    }
  }

  // Case 2: Bold label prefix ending in ":" (e.g. "Technical Skills: Python, React, ...")
  const boldPrefixResult = tryBuildBoldPrefixRuns(editableRuns, newText);

  // Case 3: Standard single-style or dominant-style replacement
  const dominantRPr = pickDominantRPr(editableRuns.map(r => r.info));
  const firstRunOpenTag = editableRuns[0].info.openTag;
  const replacementXml = boldPrefixResult || buildTextRunXml(newText, dominantRPr, firstRunOpenTag);

  let inserted = false;
  const rebuiltChildren = [];

  for (const child of analysis.children) {
    if (child.type === 'run') {
      const info = inspectRun(child.raw);
      if (info.isPlainTextRun && !info.hasProtectedContent) {
        if (!inserted) {
          rebuiltChildren.push(replacementXml);
          inserted = true;
        }
        // Drop redundant fragmented text runs
        continue;
      }
    }
    rebuiltChildren.push(child.raw);
  }

  if (!inserted) {
    rebuiltChildren.push(replacementXml);
  }

  return `${analysis.openTag}${rebuiltChildren.join('')}</w:p>`;
}

function patchTabSegmentedParagraph(analysis, newSegs) {
  // Group direct children into tab-separated buckets
  const buckets = [[]];
  const tabRunXmls = [];

  for (const child of analysis.children) {
    if (child.type === 'run') {
      const info = inspectRun(child.raw);
      if (info.isPureTabRun) {
        tabRunXmls.push(child.raw);
        buckets.push([]);
        continue;
      }
      if (info.hasTab && !info.hasProtectedContent && info.text.includes('\t')) {
        // Run contains inline text + tab(s): split conceptually
        const parts = info.text.split('\t');
        for (let i = 0; i < parts.length; i++) {
          if (parts[i]) {
            buckets[buckets.length - 1].push({
              type: 'run',
              raw: buildTextRunXml(parts[i], info.rPr, info.openTag),
              syntheticInfo: { ...info, text: parts[i], hasTab: false, isPlainTextRun: true }
            });
          }
          if (i < parts.length - 1) {
            tabRunXmls.push(`${info.openTag}${info.rPr}<w:tab/></w:r>`);
            buckets.push([]);
          }
        }
        continue;
      }
    }
    buckets[buckets.length - 1].push(child);
  }

  if (buckets.length !== newSegs.length) {
    // Fallback if tab split didn't align cleanly
    return null;
  }

  const rebuilt = [];
  for (let i = 0; i < buckets.length; i++) {
    const bucket = buckets[i];
    const segText = newSegs[i];
    const bucketRunInfos = bucket
      .filter(c => c.type === 'run')
      .map(c => c.syntheticInfo || inspectRun(c.raw))
      .filter(info => info.isPlainTextRun && !info.hasProtectedContent);

    const domRPr = pickDominantRPr(bucketRunInfos);
    const openTag = bucketRunInfos[0]?.openTag || '<w:r>';
    let inserted = false;

    for (const child of bucket) {
      if (child.type === 'run') {
        const info = child.syntheticInfo || inspectRun(child.raw);
        if (info.isPlainTextRun && !info.hasProtectedContent) {
          if (!inserted) {
            rebuilt.push(buildTextRunXml(segText, domRPr, openTag));
            inserted = true;
          }
          continue;
        }
      }
      rebuilt.push(child.raw);
    }

    if (!inserted && segText) {
      rebuilt.push(buildTextRunXml(segText, domRPr, openTag));
    }

    if (i < tabRunXmls.length) {
      rebuilt.push(tabRunXmls[i]);
    }
  }

  return `${analysis.openTag}${rebuilt.join('')}</w:p>`;
}

function tryBuildBoldPrefixRuns(editableRuns, newText) {
  if (editableRuns.length < 2) return null;

  // Check if leading text run(s) are bold and followed by non-bold run(s)
  let boldText = '';
  let boldRPr = null;
  let regularRPr = null;
  let openTag = editableRuns[0].info.openTag;
  let inBoldPrefix = true;

  for (const { info } of editableRuns) {
    if (!info.text) continue;
    if (inBoldPrefix) {
      if (info.isBold) {
        if (boldRPr === null) boldRPr = info.rPr;
        boldText += info.text;
      } else if (boldText.trim().length > 0) {
        inBoldPrefix = false;
        regularRPr = info.rPr;
      } else {
        return null;
      }
    } else if (regularRPr === null && !info.isBold) {
      regularRPr = info.rPr;
    }
  }

  if (!boldRPr || regularRPr === null) return null;
  const trimmedBold = boldText.trim();
  if (!trimmedBold.endsWith(':')) return null;

  const colonIdx = newText.indexOf(':');
  if (colonIdx <= 0 || colonIdx > 60) return null;

  const newPrefix = newText.slice(0, colonIdx + 1);
  const newRest = newText.slice(colonIdx + 1);

  return (
    buildTextRunXml(newPrefix, boldRPr, openTag) +
    buildTextRunXml(newRest, regularRPr, openTag)
  );
}

function isStructuralNonEditableForAi(text, styleName, isListItem, index) {
  const trimmed = text.trim();
  if (!trimmed) return true;
  if (index === 0) return true; // Candidate name line
  if (/heading|title|subtitle/i.test(styleName || '')) return true;
  if (/@|https?:\/\/|linkedin\.com|github\.com/i.test(trimmed)) return true;
  // Short ALL-CAPS section headers (e.g. "EXPERIENCE", "EDUCATION", "TECHNICAL SKILLS")
  if (!isListItem && trimmed.length <= 45 && trimmed === trimmed.toUpperCase() && /[A-Z]/.test(trimmed) && !trimmed.includes(':')) {
    return true;
  }
  return false;
}

/**
 * Extract structured paragraph blocks from a base64-encoded .docx file.
 */
export async function extractDocxBlocks(docxBase64) {
  const buffer = Buffer.from(docxBase64, 'base64');
  const zip = await JSZip.loadAsync(buffer);
  const docFile = zip.file('word/document.xml');
  if (!docFile) {
    throw new Error('Invalid DOCX file: missing word/document.xml');
  }

  const xml = await docFile.async('string');
  const spans = findElementSpans(xml, 'w:p');
  const blocks = [];

  for (const span of spans) {
    if (span.inFallback) continue;
    const pXml = xml.slice(span.start, span.end);
    const analysis = analyzeParagraph(pXml);
    if (!analysis) continue;

    const cleanText = analysis.text.replace(/\r/g, '').trim();
    if (!cleanText) continue;

    const editableRuns = analysis.runs.filter(r => r.info.isPlainTextRun && !r.info.hasProtectedContent);
    const isProtected = analysis.hasHyperlink || analysis.hasField || span.hasNestedTarget || editableRuns.length === 0;
    const isAiLocked = isProtected || isStructuralNonEditableForAi(cleanText, analysis.styleName, analysis.isListItem, blocks.length);

    blocks.push({
      id: `P${blocks.length}`,
      text: analysis.text,
      trimmedText: cleanText,
      isListItem: analysis.isListItem,
      styleName: analysis.styleName,
      hasTab: analysis.hasTab,
      isProtected,
      isAiLocked,
      spanStart: span.start,
      spanEnd: span.end
    });
  }

  const plainText = blocks.map(b => (b.isListItem ? `• ${b.trimmedText}` : b.trimmedText)).join('\n');
  return { blocks, plainText };
}

/**
 * Patch an original .docx file in-place with a map of { P4: "Updated text", ... }.
 * Unchanged paragraphs remain byte-for-byte identical.
 * Returns { docxBase64, updatedBlocks, plainText }.
 */
export async function patchDocxInPlace(docxBase64, updatesMap = {}) {
  const buffer = Buffer.from(docxBase64, 'base64');
  const zip = await JSZip.loadAsync(buffer);
  const docFile = zip.file('word/document.xml');
  if (!docFile) {
    throw new Error('Invalid DOCX file: missing word/document.xml');
  }

  const xml = await docFile.async('string');
  const spans = findElementSpans(xml, 'w:p');

  // Re-index non-fallback non-empty paragraphs identically to extractDocxBlocks
  const primaryBlocks = [];
  const fallbackSpans = [];
  const textChangeLookup = new Map();

  for (const span of spans) {
    const pXml = xml.slice(span.start, span.end);
    const analysis = analyzeParagraph(pXml);
    if (!analysis) continue;
    const cleanText = analysis.text.replace(/\r/g, '').trim();
    if (!cleanText) continue;

    if (span.inFallback) {
      fallbackSpans.push({ span, pXml, cleanText });
      continue;
    }

    const id = `P${primaryBlocks.length}`;
    const editableRuns = analysis.runs.filter(r => r.info.isPlainTextRun && !r.info.hasProtectedContent);
    const isProtected = analysis.hasHyperlink || analysis.hasField || span.hasNestedTarget || editableRuns.length === 0;

    primaryBlocks.push({
      id,
      span,
      pXml,
      originalText: analysis.text,
      cleanText,
      isListItem: analysis.isListItem,
      styleName: analysis.styleName,
      isProtected
    });
  }

  // Collect patches as non-overlapping offset replacements
  const replacements = [];
  const updatedBlocks = [];

  for (const block of primaryBlocks) {
    const requested = updatesMap[block.id];
    let finalText = block.originalText;

    if (
      typeof requested === 'string' &&
      requested.trim().length > 0 &&
      !block.isProtected
    ) {
      let sanitized = requested;
      // Word list items store bullets in <w:numPr>; strip accidental leading bullet added by AI
      if (block.isListItem && !/^[\s•▪‣◦\-*–—]+\s/.test(block.cleanText)) {
        sanitized = sanitized.replace(/^\s*[-*•▪‣◦]\s+/, '');
      }
      // Strip accidental Markdown bold/heading markers if original Word text didn't use them
      if (!block.cleanText.includes('**')) {
        sanitized = sanitized.replace(/\*\*([^*\n]+)\*\*/g, '$1');
      }
      if (!block.cleanText.startsWith('#')) {
        sanitized = sanitized.replace(/^#{1,6}\s+/, '');
      }

      if (sanitized.trim().length > 0 && sanitized.trim() !== block.cleanText) {
        const patchedXml = patchParagraphXml(block.pXml, sanitized);
        if (patchedXml && patchedXml !== block.pXml) {
          replacements.push({
            start: block.span.start,
            end: block.span.end,
            xml: patchedXml
          });
          textChangeLookup.set(block.cleanText, sanitized);
          finalText = sanitized;
        }
      }
    }

    updatedBlocks.push({
      id: block.id,
      text: finalText,
      isListItem: block.isListItem,
      styleName: block.styleName,
      isProtected: block.isProtected
    });
  }

  // Also keep <mc:Fallback> mirrors synchronized if their original text matched a patched block
  for (const fb of fallbackSpans) {
    const mirrored = textChangeLookup.get(fb.cleanText);
    if (mirrored) {
      const patchedFb = patchParagraphXml(fb.pXml, mirrored);
      if (patchedFb && patchedFb !== fb.pXml) {
        replacements.push({
          start: fb.span.start,
          end: fb.span.end,
          xml: patchedFb
        });
      }
    }
  }

  // Apply replacements from end to start so earlier offsets remain valid
  replacements.sort((a, b) => b.start - a.start);
  let patchedXml = xml;
  let lastAppliedStart = Infinity;
  for (const rep of replacements) {
    // Guard against nested/overlapping spans
    if (rep.end > lastAppliedStart) continue;
    patchedXml = patchedXml.slice(0, rep.start) + rep.xml + patchedXml.slice(rep.end);
    lastAppliedStart = rep.start;
  }

  zip.file('word/document.xml', patchedXml);
  const outBuffer = await zip.generateAsync({ type: 'nodebuffer', compression: 'DEFLATE' });

  const plainText = updatedBlocks
    .map(b => (b.isListItem ? `• ${b.text.trim()}` : b.text.trim()))
    .join('\n');

  return {
    docxBase64: outBuffer.toString('base64'),
    updatedBlocks,
    plainText,
    patchedCount: replacements.length
  };
}
