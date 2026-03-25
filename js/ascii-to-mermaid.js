/**
 * AsciiToMermaid - ASCII 图块 → Mermaid 语法 转译引擎 (v2)
 *
 * 支持：flowchart / architecture / sequence / prototype
 */
const AsciiToMermaid = (() => {

  /* ===== 工具函数 ===== */

  function san(text) {
    return text
      .replace(/"/g, '#quot;')
      .replace(/[<>{}]/g, '')
      .replace(/[\r\n]+/g, ' ')
      .trim();
  }

  function stripBorderChars(line) {
    return line.replace(/[─│┌┐└┘├┤┬┴┼╔╗╚╝║═╠╣╦╩╬┃┏┓┗┛┣┫┳┻╋]/g, ' ');
  }

  function isHorizontalBorder(line) {
    const trimmed = line.trim();
    if (trimmed.length < 4) return false;
    const borderCharCount = (trimmed.match(/[─═\-┌┐└┘┏┓┗┛╔╗╚╝+]/g) || []).length;
    return borderCharCount / trimmed.length > 0.6;
  }

  function isArrowDown(line) {
    return /^\s*[↓⬇▼∨]\s*(.*)/.test(line.trim());
  }

  function extractArrowLabel(line) {
    const m = line.trim().match(/^\s*[↓⬇▼∨]\s*(.*)/);
    if (m && m[1]?.trim()) return m[1].trim();
    const cleaned = stripBorderChars(line).trim();
    if (/^[→←↓↑⬇⬆▼▲]+$/.test(cleaned)) return '';
    if (/[→←↓↑⬇⬆]/.test(cleaned) || /自动|调用|链接|跳转|连接/.test(cleaned)) {
      return cleaned;
    }
    return '';
  }

  const ARROW_R = /[─\-═]{3,}[>→►]|──+>/;
  const ARROW_L = /[<←◄][─\-═]{3,}|<──+/;

  let _nodeCounter = 0;
  function nid() { return 'N' + (_nodeCounter++); }

  /* ===== 第一步：将 ASCII 拆分为「层块」 ===== */

  function splitIntoTopLevelBlocks(text) {
    const lines = text.split('\n');
    const blocks = [];
    let depth = 0;
    let blockLines = [];
    let blockStart = -1;

    for (let i = 0; i < lines.length; i++) {
      const line = lines[i];
      const opens = (line.match(/[┌╔┏]/g) || []).length + (line.match(/\+(?=[─\-])/g) || []).length;
      const closes = (line.match(/[┘╝┛]/g) || []).length;

      const prevDepth = depth;
      depth += opens - closes;

      if (prevDepth === 0 && depth > 0) {
        blockStart = i;
        blockLines = [line];
      } else if (depth > 0 || (prevDepth > 0 && depth === 0)) {
        blockLines.push(line);
        if (depth === 0) {
          blocks.push({ type: 'box', startLine: blockStart, lines: blockLines });
          blockLines = [];
        }
      } else {
        const trimmed = line.trim();
        if (trimmed && (isArrowDown(trimmed) || /[→←↓↑⬇⬆]/.test(trimmed) || /自动|调用|链接|跳转/.test(trimmed))) {
          blocks.push({ type: 'arrow', text: extractArrowLabel(line), line: i });
        }
      }
    }

    return blocks;
  }

  /* ===== 解析单个框体内容 ===== */

  function parseBoxContent(boxLines) {
    const strippedLines = boxLines.map(line => {
      let s = line;
      s = s.replace(/^[\s]*[│║┃|]/, '');
      s = s.replace(/[│║┃|][\s]*$/, '');
      return s;
    });

    let title = '';
    const sections = [];
    let currentSection = null;

    for (const line of strippedLines) {
      if (isHorizontalBorder(line)) {
        if (currentSection && currentSection.items.length > 0) {
          sections.push(currentSection);
        }
        currentSection = null;
        continue;
      }

      const cleaned = stripBorderChars(line).trim();
      if (!cleaned) continue;

      const segments = cleaned.split(/\s{3,}/).filter(s => s.trim().length > 1);

      if (!title && segments.length >= 1 && !cleaned.startsWith('•') && !cleaned.startsWith('├') && !cleaned.startsWith('└') && !cleaned.match(/^\|/)) {
        const possible = segments.length === 1 ? segments[0].trim() : cleaned.trim();
        if (possible.length < 60 && !/[|].*[|].*[|]/.test(possible)) {
          title = possible;
          continue;
        }
      }

      if (!currentSection) {
        currentSection = { items: [] };
      }

      if (segments.length > 2) {
        currentSection.items.push({ type: 'row', values: segments.map(s => s.trim()) });
      } else {
        let text = cleaned;
        text = text.replace(/^[├└┣┗][──━─]*\s*/, '');
        text = text.replace(/^[•·\-\*]\s+/, '');
        if (text.trim() && !/^[↓↑→←⬇⬆▼▲]+$/.test(text.trim())) {
          currentSection.items.push({ type: 'text', value: text.trim() });
        }
      }
    }

    if (currentSection && currentSection.items.length > 0) {
      sections.push(currentSection);
    }

    return { title, sections };
  }

  /* ===== 检测是否为时序图内容 ===== */

  function isSequenceContent(text) {
    const hasRightArrow = ARROW_R.test(text);
    const hasLeftArrow = ARROW_L.test(text);
    const lines = text.split('\n');
    const firstLine = lines.find(l => l.trim());
    if (!firstLine) return false;
    const cols = firstLine.trim().split(/\s{3,}/).filter(Boolean);
    return (hasRightArrow || hasLeftArrow) && cols.length >= 2;
  }

  /* ===== 时序图解析 ===== */

  function parseAndGenerateSequence(text) {
    const lines = text.split('\n');
    const firstLine = lines.find(l => l.trim());
    if (!firstLine) return null;

    const participants = firstLine.trim().split(/\s{3,}/).filter(Boolean).map(s => s.trim());
    if (participants.length < 2) return null;

    const rightColStart = firstLine.indexOf(participants[participants.length - 1]);

    let mmd = 'sequenceDiagram\n';
    mmd += `  participant L as ${san(participants[0])}\n`;
    mmd += `  participant R as ${san(participants[participants.length - 1])}\n`;

    let buffer = [];
    let phase = 'init'; // init → after-right → after-left

    function flushAsMessage(from, to) {
      if (buffer.length === 0) return;
      const text = buffer.map(b => san(b.text)).join('<br/>');
      mmd += `  ${from}->>${to}: ${text}\n`;
      buffer = [];
    }

    function flushAsNote(side, participant) {
      if (buffer.length === 0) return;
      const grouped = groupByNumber(buffer.map(b => b.text));
      for (const group of grouped) {
        const text = group.map(san).join('<br/>');
        mmd += `  Note ${side} of ${participant}: ${text}\n`;
      }
      buffer = [];
    }

    for (let i = 1; i < lines.length; i++) {
      const line = lines[i];
      const trimmed = line.trim();
      if (!trimmed) continue;

      if (ARROW_R.test(line)) {
        flushAsMessage('L', 'R');
        phase = 'after-right';
        continue;
      }

      if (ARROW_L.test(line)) {
        flushAsNote('right', 'R');
        phase = 'after-left';
        continue;
      }

      const leadingSpaces = line.search(/\S/);
      const isRightSide = leadingSpaces >= rightColStart * 0.5;

      let text = trimmed.replace(/^[─\-–]+\s*/, '').trim();
      if (!text) continue;

      buffer.push({ text, side: isRightSide ? 'right' : 'left' });
    }

    if (buffer.length > 0) {
      if (phase === 'after-left') {
        flushAsMessage('R', 'L');
      } else if (phase === 'after-right') {
        flushAsNote('right', 'R');
      } else {
        flushAsMessage('L', 'R');
      }
    }

    return mmd;
  }

  function groupByNumber(texts) {
    const groups = [];
    let current = [];

    for (const t of texts) {
      if (/^\d+[.、．]\s/.test(t) && current.length > 0) {
        groups.push(current);
        current = [t];
      } else {
        current.push(t);
      }
    }
    if (current.length > 0) groups.push(current);
    return groups;
  }

  /* ===== 架构图 / 流程图 生成 ===== */

  function generateArchitectureMermaid(topBlocks) {
    _nodeCounter = 0;
    let mmd = 'graph TD\n';

    const boxes = topBlocks.filter(b => b.type === 'box');
    const arrows = topBlocks.filter(b => b.type === 'arrow');
    const boxIds = [];

    for (const box of boxes) {
      const parsed = parseBoxContent(box.lines);
      const boxId = nid();
      boxIds.push(boxId);

      const hasContent = parsed.sections.length > 0 &&
        parsed.sections.some(s => s.items.length > 0);

      if (hasContent) {
        mmd += `  subgraph ${boxId}["${san(parsed.title || '模块')}"]\n`;
        mmd += `    direction TB\n`;

        for (const section of parsed.sections) {
          const textItems = section.items.filter(i => i.type === 'text');
          const rowItems = section.items.filter(i => i.type === 'row');

          if (rowItems.length > 0) {
            const first = rowItems[0];
            if (first.values.length >= 2) {
              for (const row of rowItems) {
                const id = nid();
                mmd += `    ${id}["${san(row.values.join(' | '))}"]\n`;
              }
            }
          }

          for (const item of textItems) {
            const id = nid();
            mmd += `    ${id}["${san(item.value)}"]\n`;
          }
        }

        mmd += `  end\n`;
      } else {
        const label = parsed.title || '...';
        mmd += `  ${boxId}["${san(label)}"]\n`;
      }
    }

    for (let i = 0; i < boxIds.length - 1; i++) {
      const arrowBetween = arrows.find(a =>
        a.line >= (boxes[i].startLine + boxes[i].lines.length - 1) &&
        a.line <= (boxes[i + 1]?.startLine ?? Infinity)
      );
      const label = arrowBetween?.text ? `|"${san(arrowBetween.text)}"|` : '';
      mmd += `  ${boxIds[i]} -->${label} ${boxIds[i + 1]}\n`;
    }

    return mmd;
  }

  /* ===== 原型图生成 ===== */

  function generatePrototypeMermaid(topBlocks) {
    _nodeCounter = 0;
    let mmd = 'graph TD\n';

    const boxes = topBlocks.filter(b => b.type === 'box');
    if (boxes.length === 0) return mmd + '  empty["无法解析"]\n';

    const outerBox = boxes[0];
    const parsed = parseBoxContent(outerBox.lines);

    const pageId = nid();
    mmd += `  subgraph ${pageId}["${san(parsed.title || '页面')}"]\n`;
    mmd += `    direction TB\n`;

    const sectionIds = [];

    for (const section of parsed.sections) {
      const secId = nid();
      sectionIds.push(secId);

      const textItems = section.items.filter(i => i.type === 'text');
      const rowItems = section.items.filter(i => i.type === 'row');

      const hasSubContent = textItems.length > 2 || rowItems.length > 0;

      if (hasSubContent) {
        const secTitle = textItems.length > 0 ? san(textItems[0].value) : '区域';
        mmd += `    subgraph ${secId}["${secTitle}"]\n`;
        mmd += `      direction TB\n`;

        const contentItems = textItems.slice(1);
        for (const item of contentItems) {
          const id = nid();
          mmd += `      ${id}["${san(item.value)}"]\n`;
        }

        if (rowItems.length > 0) {
          const tableId = nid();
          const header = rowItems[0].values.join(' | ');
          let tableContent = `<b>${san(header)}</b>`;
          for (let r = 1; r < Math.min(rowItems.length, 5); r++) {
            tableContent += `<br/>${san(rowItems[r].values.join(' | '))}`;
          }
          if (rowItems.length > 5) tableContent += `<br/>...共${rowItems.length}行`;
          mmd += `      ${tableId}["${tableContent}"]\n`;
        }

        mmd += `    end\n`;
      } else {
        const content = textItems.map(i => san(i.value)).join('<br/>');
        mmd += `    ${secId}["${content || '...'}"]\n`;
      }
    }

    for (let i = 0; i < sectionIds.length - 1; i++) {
      mmd += `    ${sectionIds[i]} --> ${sectionIds[i + 1]}\n`;
    }

    mmd += `  end\n`;

    for (let i = 1; i < boxes.length; i++) {
      const extraParsed = parseBoxContent(boxes[i].lines);
      const extraId = nid();
      const label = extraParsed.title || '模块';
      mmd += `  ${extraId}["${san(label)}"]\n`;
      mmd += `  ${pageId} --> ${extraId}\n`;
    }

    return mmd;
  }

  /* ===== 主入口 ===== */

  function translate(rawContent, diagramType) {
    _nodeCounter = 0;

    try {
      if (diagramType === 'sequence' || isSequenceContent(rawContent)) {
        const seqMmd = parseAndGenerateSequence(rawContent);
        if (seqMmd && seqMmd.split('\n').length > 3) {
          return { success: true, mermaid: seqMmd };
        }
      }

      const topBlocks = splitIntoTopLevelBlocks(rawContent);

      if (topBlocks.filter(b => b.type === 'box').length === 0) {
        if (isSequenceContent(rawContent)) {
          const seqMmd = parseAndGenerateSequence(rawContent);
          if (seqMmd) return { success: true, mermaid: seqMmd };
        }
        return fallback(rawContent);
      }

      let mermaidCode;
      switch (diagramType) {
        case 'prototype':
          mermaidCode = generatePrototypeMermaid(topBlocks);
          break;
        case 'architecture':
        case 'flowchart':
        default:
          mermaidCode = generateArchitectureMermaid(topBlocks);
          break;
      }

      return { success: true, mermaid: mermaidCode };
    } catch (err) {
      console.error('AsciiToMermaid error:', err);
      return fallback(rawContent);
    }
  }

  function fallback(rawContent) {
    const lines = rawContent.split('\n').filter(l => l.trim());
    let mmd = 'graph TD\n';
    const nodes = [];

    for (const line of lines) {
      const cleaned = stripBorderChars(line).trim();
      if (cleaned && cleaned.length > 2 && !/^[\s\-─═]+$/.test(cleaned)) {
        const id = nid();
        nodes.push(id);
        mmd += `  ${id}["${san(cleaned)}"]\n`;
        if (nodes.length > 20) break;
      }
    }

    for (let i = 0; i < nodes.length - 1; i++) {
      mmd += `  ${nodes[i]} --> ${nodes[i + 1]}\n`;
    }

    return { success: true, mermaid: mmd };
  }

  return { translate };
})();
