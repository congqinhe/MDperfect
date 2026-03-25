/**
 * DiagramDetector
 * 检测 Markdown 中的 ASCII 图块，为转译做准备。
 *
 * 策略：
 *  1. 扫描标题，识别含"图"关键字的标题（流程图/架构图/原型图/时序图 等）
 *  2. 标题后紧跟的 ``` 代码块视为图块
 *  3. 对无标题但含大量 box-drawing 字符的代码块也做检测
 */
const DiagramDetector = (() => {

  const DIAGRAM_KEYWORDS = [
    '流程图', '架构图', '原型图', '时序图', '系统图',
    '组织图', '拓扑图', '部署图', '结构图', '示意图',
    '交互图', '模块图', '层次图', '关系图', '网络图',
  ];

  const HEADING_DIAGRAM_RE = new RegExp(
    `^(#{1,6})\\s+(.*(${DIAGRAM_KEYWORDS.join('|')}).*)$`
  );

  const BOX_CHARS = /[─│┌┐└┘├┤┬┴┼╔╗╚╝║═╠╣╦╩╬┃┏┓┗┛┣┫┳┻╋]/;
  const SIMPLE_BOX_RE = /[+\-|]{4,}/;

  function hasSignificantBoxDrawing(text) {
    let boxCharCount = 0;
    for (const ch of text) {
      if (BOX_CHARS.test(ch) || ch === '+') boxCharCount++;
    }
    return boxCharCount > 15;
  }

  function hasTableLikeStructure(text) {
    const lines = text.split('\n');
    let pipeLines = 0;
    for (const line of lines) {
      const pipeCount = (line.match(/\|/g) || []).length;
      if (pipeCount >= 3) pipeLines++;
    }
    return pipeLines >= 3;
  }

  function classifyDiagramType(headingText, content) {
    const ht = headingText || '';

    // 内容模式优先——避免"流程图"标题下实际是时序图的误判
    if (hasSequencePattern(content)) return 'sequence';

    if (/时序|序列/.test(ht)) return 'sequence';
    if (/原型/.test(ht)) return 'prototype';
    if (/架构|系统|层次|分层/.test(ht)) return 'architecture';
    if (/流程/.test(ht)) return 'flowchart';

    if (hasLayeredPattern(content)) return 'architecture';
    if (hasTableLikeStructure(content)) return 'prototype';

    return 'flowchart';
  }

  function hasSequencePattern(text) {
    const hasHArrow = /[─\-]{3,}[>→]/.test(text) || /[<←][─\-]{3,}/.test(text);
    const hasColumns = (text.split('\n')[0] || '').trim().split(/\s{4,}/).length >= 2;
    return hasHArrow && hasColumns;
  }

  function hasLayeredPattern(text) {
    const lines = text.split('\n');
    let boxTopCount = 0;
    for (const line of lines) {
      if (/^[\s]*[┌╔+][─═\-]{5,}[┐╗+]/.test(line)) boxTopCount++;
    }
    return boxTopCount >= 3;
  }

  /**
   * 预处理 MD 文本：识别图块并打上标记。
   * 返回 { processedMD, diagramBlocks }
   *
   * diagramBlocks: [{ id, type, headingText, rawContent }]
   */
  function detect(mdText) {
    const lines = mdText.split('\n');
    const diagramBlocks = [];
    let blockId = 0;

    let pendingHeading = null;
    let inCodeBlock = false;
    let codeBlockStart = -1;
    let codeBlockLang = '';
    let codeBlockContent = [];

    for (let i = 0; i < lines.length; i++) {
      const line = lines[i];
      const trimmed = line.trimEnd();

      if (!inCodeBlock) {
        const headingMatch = trimmed.match(HEADING_DIAGRAM_RE);
        if (headingMatch) {
          pendingHeading = { line: i, text: headingMatch[2], level: headingMatch[1].length };
          continue;
        }

        if (/^```/.test(trimmed)) {
          inCodeBlock = true;
          codeBlockStart = i;
          codeBlockLang = trimmed.slice(3).trim();
          codeBlockContent = [];
          continue;
        }

        if (trimmed && !trimmed.startsWith('#')) {
          // empty or regular paragraph between heading and code block -> keep pending
        }
      } else {
        if (/^```\s*$/.test(trimmed)) {
          inCodeBlock = false;

          const raw = codeBlockContent.join('\n');
          const isDiagram = pendingHeading
            || (codeBlockLang === '' && hasSignificantBoxDrawing(raw))
            || (codeBlockLang === '' && hasTableLikeStructure(raw) && hasSignificantBoxDrawing(raw));

          if (isDiagram && codeBlockLang === '') {
            const id = `diagram_${blockId++}`;
            const type = classifyDiagramType(pendingHeading?.text, raw);

            diagramBlocks.push({
              id,
              type,
              headingText: pendingHeading?.text || '',
              rawContent: raw,
            });

            lines[codeBlockStart] = `\`\`\`ascii-diagram-${id}`;
          }

          pendingHeading = null;
          codeBlockContent = [];
          continue;
        }

        codeBlockContent.push(line);
      }
    }

    return {
      processedMD: lines.join('\n'),
      diagramBlocks,
    };
  }

  return { detect, classifyDiagramType, DIAGRAM_KEYWORDS };
})();
