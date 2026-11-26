import { Document, Paragraph, TextRun, HeadingLevel, AlignmentType, ExternalHyperlink } from 'docx';

function resolveDocxFont(sourceStyle) {
  const family = (sourceStyle?.fontFamily || '').toLowerCase();
  if (family.includes('mono') || family.includes('courier') || family.includes('consolas')) {
    return 'Consolas';
  }
  if (family.includes('serif') && !family.includes('sans')) {
    return 'Times New Roman';
  }
  if (family.includes('sans') || family.includes('arial') || family.includes('helvetica') || family.includes('inter') || family.includes('calibri')) {
    return 'Calibri';
  }
  return undefined;
}

export function markdownToDocxDocument(content, options = {}) {
  const isPlainText = Boolean(options.isPlainText);
  const font = resolveDocxFont(options.sourceStyle);
  const lines = String(content || '').split('\n');
  const children = [];

  if (isPlainText) {
    for (let i = 0; i < lines.length; i++) {
      const rawLine = lines[i].replace(/\r$/, '');
      if (!rawLine.trim()) {
        children.push(new Paragraph({ text: '', spacing: { before: 20, after: 20 } }));
        continue;
      }

      // Preserve leading bullet lines as clean paragraphs keeping user's bullet symbol & spacing
      const isAllCapsHeading =
        rawLine.trim().length >= 3 &&
        rawLine.trim().length <= 60 &&
        rawLine.trim() === rawLine.trim().toUpperCase() &&
        /[A-Z]/.test(rawLine) &&
        !/^[\s•▪‣◦\-*–—]/.test(rawLine);

      children.push(new Paragraph({
        children: parsePlainInline(rawLine, { font, bold: i === 0 || isAllCapsHeading }),
        spacing: {
          before: isAllCapsHeading ? 160 : 20,
          after: isAllCapsHeading ? 60 : 40
        }
      }));
    }

    return new Document({
      sections: [{
        properties: {
          page: {
            margin: { top: 720, right: 720, bottom: 720, left: 720 }
          }
        },
        children
      }]
    });
  }

  for (let i = 0; i < lines.length; i++) {
    const rawLine = lines[i].trimEnd();
    if (!rawLine.trim()) {
      children.push(new Paragraph({ text: '' }));
      continue;
    }

    // Title (# Name)
    if (rawLine.startsWith('# ')) {
      const text = rawLine.replace(/^#\s+/, '').trim();
      children.push(new Paragraph({
        children: [new TextRun({ text, bold: true, font })],
        alignment: AlignmentType.CENTER,
        heading: HeadingLevel.TITLE,
        spacing: { after: 120 }
      }));
      continue;
    }

    // Section Header (## Section)
    if (rawLine.startsWith('## ')) {
      const text = rawLine.replace(/^##\s+/, '').trim();
      children.push(new Paragraph({
        children: [new TextRun({ text, bold: true, font })],
        heading: HeadingLevel.HEADING_1,
        spacing: { before: 240, after: 120 },
        border: {
          bottom: { color: '333333', space: 1, style: 'single', size: 6 }
        }
      }));
      continue;
    }

    // Sub-item Header (### Role/Company)
    if (rawLine.startsWith('### ')) {
      const text = rawLine.replace(/^###\s+/, '').trim();
      children.push(new Paragraph({
        children: parseInlineFormatting(text, font),
        heading: HeadingLevel.HEADING_2,
        spacing: { before: 140, after: 60 }
      }));
      continue;
    }

    // Bullet points (- Bullet or * Bullet)
    if (/^\s*[-*•]\s+/.test(rawLine)) {
      const bulletText = rawLine.replace(/^\s*[-*•]\s+/, '').trim();
      children.push(new Paragraph({
        children: parseInlineFormatting(bulletText, font),
        bullet: { level: 0 },
        spacing: { before: 40, after: 40 }
      }));
      continue;
    }

    // Regular paragraph
    children.push(new Paragraph({
      children: parseInlineFormatting(rawLine, font),
      spacing: { before: 40, after: 60 }
    }));
  }

  return new Document({
    sections: [{
      properties: {
        page: {
          margin: {
            top: 720,    // 0.5 inch
            right: 720,
            bottom: 720,
            left: 720
          }
        }
      },
      children
    }]
  });
}

function parsePlainInline(text, { font, bold = false } = {}) {
  const elements = [];
  const urlRegex = /(https?:\/\/[^\s)<>]+)/g;
  let lastIndex = 0;
  let match;

  while ((match = urlRegex.exec(text)) !== null) {
    if (match.index > lastIndex) {
      elements.push(new TextRun({ text: text.slice(lastIndex, match.index), font, bold }));
    }
    const url = match[1];
    elements.push(new ExternalHyperlink({
      children: [
        new TextRun({
          text: url,
          color: '0066CC',
          underline: { type: 'single' },
          font,
          bold
        })
      ],
      link: url
    }));
    lastIndex = urlRegex.lastIndex;
  }

  if (lastIndex < text.length) {
    elements.push(new TextRun({ text: text.slice(lastIndex), font, bold }));
  }

  return elements.length > 0 ? elements : [new TextRun({ text, font, bold })];
}

// Parse markdown bold, italic, and links into docx TextRuns and ExternalHyperlinks
function parseInlineFormatting(text, font) {
  const elements = [];
  // Regex to match [link](url), **bold**, *italic*
  const tokenRegex = /(\[([^\]]+)\]\(([^)]+)\))|(\*\*([^*]+)\*\*)|(\*([^*]+)\*)/g;
  let lastIndex = 0;
  let match;

  while ((match = tokenRegex.exec(text)) !== null) {
    if (match.index > lastIndex) {
      elements.push(new TextRun({ text: text.slice(lastIndex, match.index), font }));
    }

    if (match[1]) {
      // Hyperlink [text](url)
      const linkText = match[2];
      const linkUrl = match[3];
      elements.push(new ExternalHyperlink({
        children: [
          new TextRun({
            text: linkText,
            color: '0066CC',
            underline: { type: 'single' },
            font
          })
        ],
        link: linkUrl
      }));
    } else if (match[4]) {
      // Bold **text**
      elements.push(new TextRun({ text: match[5], bold: true, font }));
    } else if (match[6]) {
      // Italic *text*
      elements.push(new TextRun({ text: match[7], italics: true, font }));
    }

    lastIndex = tokenRegex.lastIndex;
  }

  if (lastIndex < text.length) {
    elements.push(new TextRun({ text: text.slice(lastIndex), font }));
  }

  return elements.length > 0 ? elements : [new TextRun({ text, font })];
}
