/**
 * MDperfect - 主应用逻辑
 *
 * 流程：
 *  1. 用户上传/拖拽 MD 文件
 *  2. 立即渲染 Markdown（表格、标题、格式）
 *  3. 检测 ASCII 图块 → 异步转译为 Mermaid → 渲染
 */
(function () {
  'use strict';

  const fileInput = document.getElementById('file-input');
  const dropZone = document.getElementById('drop-zone');
  const workspace = document.getElementById('workspace');
  const sourcePanel = document.getElementById('source-panel');
  const sourceContent = document.getElementById('source-content');
  const sourceGutter = document.getElementById('source-gutter');
  const previewContent = document.getElementById('preview-content');
  const diagramStatus = document.getElementById('diagram-status');
  const toggleSourceBtn = document.getElementById('toggle-source');

  let currentDiagramBlocks = [];

  /* ===== 编辑器初始化 ===== */
  if (sourceContent.contentEditable !== 'plaintext-only') {
    sourceContent.contentEditable = 'true';
  }

  sourceContent.addEventListener('keydown', (e) => {
    if (e.key === 'Tab') {
      e.preventDefault();
      document.execCommand('insertText', false, '  ');
    }
  });

  /* ===== Mermaid 初始化 ===== */
  mermaid.initialize({
    startOnLoad: false,
    theme: 'default',
    securityLevel: 'loose',
    fontFamily: '-apple-system, BlinkMacSystemFont, "Segoe UI", Roboto, "Noto Sans SC", sans-serif',
    flowchart: { useMaxWidth: true, htmlLabels: true, curve: 'basis' },
    sequence: { useMaxWidth: true, actorMargin: 80, messageFontSize: 13 },
  });

  /* ===== Marked 配置 ===== */
  marked.use({
    gfm: true,
    breaks: false,
    renderer: {
      code(token) {
        const text = token.text || token || '';
        const lang = token.lang || '';

        if (lang && lang.startsWith('ascii-diagram-')) {
          const diagramId = lang.replace('ascii-diagram-', '');
          return `<div class="diagram-container" id="${diagramId}">` +
            `<div class="diagram-header">` +
            `<span class="diagram-type">图表转译中</span>` +
            `<div class="diagram-toggle-group">` +
            `<button class="diagram-toggle active" data-view="visual" onclick="MDApp.toggleView('${diagramId}','visual')">可视化</button>` +
            `<button class="diagram-toggle" data-view="mermaid" onclick="MDApp.toggleView('${diagramId}','mermaid')">Mermaid</button>` +
            `<button class="diagram-toggle" data-view="raw" onclick="MDApp.toggleView('${diagramId}','raw')">原文</button>` +
            `</div></div>` +
            `<div class="diagram-body loading" id="${diagramId}-body">` +
            `<div class="diagram-spinner"></div>` +
            `<span>正在转译为 Mermaid...</span>` +
            `</div>` +
            `<pre class="diagram-raw" id="${diagramId}-raw"></pre>` +
            `<pre class="diagram-mermaid-src" id="${diagramId}-mermaid-src"></pre>` +
            `</div>`;
        }

        if (lang === 'mermaid') {
          const mermaidId = 'mermaid_' + Math.random().toString(36).slice(2, 8);
          setTimeout(() => renderMermaidBlock(mermaidId, text), 0);
          return `<div class="diagram-container">` +
            `<div class="diagram-header"><span class="diagram-type">Mermaid</span></div>` +
            `<div class="diagram-body" id="${mermaidId}-body"></div>` +
            `</div>`;
        }

        const escaped = String(text).replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;');
        return `<pre><code class="language-${lang}">${escaped}</code></pre>`;
      }
    }
  });

  /* ===== 文件处理 ===== */

  function handleFile(file) {
    if (!file) return;
    const reader = new FileReader();
    reader.onload = function (e) {
      const mdText = e.target.result;
      processMarkdown(mdText);
    };
    reader.readAsText(file, 'UTF-8');
  }

  function processMarkdown(mdText) {
    sourceContent.textContent = mdText;
    dropZone.style.display = 'none';
    workspace.style.display = 'flex';
    refreshPreview(true);
  }

  function refreshPreview(withDiagrams) {
    const startTime = performance.now();
    const mdText = sourceContent.textContent;

    const { processedMD, diagramBlocks } = DiagramDetector.detect(mdText);
    currentDiagramBlocks = diagramBlocks;

    const html = marked.parse(processedMD);
    const scrollPos = previewContent.scrollTop;
    previewContent.innerHTML = html;
    previewContent.scrollTop = scrollPos;

    injectSyncAnchors();

    const renderTime = Math.round(performance.now() - startTime);
    console.log(`[MDperfect] 预览更新: ${renderTime}ms, 图块 ${diagramBlocks.length}`);

    if (withDiagrams && diagramBlocks.length > 0) {
      showDiagramStatus(`发现 ${diagramBlocks.length} 个图块，转译中...`, 'processing');
      translateDiagrams(diagramBlocks);
    }
  }

  /* ===== 实时预览（debounce） ===== */
  let livePreviewTimer = null;
  let liveDiagramTimer = null;

  sourceContent.addEventListener('input', () => {
    clearTimeout(livePreviewTimer);
    clearTimeout(liveDiagramTimer);

    livePreviewTimer = setTimeout(() => {
      refreshPreview(false);

      if (currentDiagramBlocks.length > 0) {
        liveDiagramTimer = setTimeout(() => {
          showDiagramStatus(`发现 ${currentDiagramBlocks.length} 个图块，转译中...`, 'processing');
          translateDiagrams(currentDiagramBlocks);
        }, 900);
      }
    }, 300);
  });

  /* ===== 异步转译图块 ===== */

  async function translateDiagrams(blocks) {
    let completed = 0;
    const total = blocks.length;
    const TIMEOUT_MS = 2000;

    for (const block of blocks) {
      const bodyEl = document.getElementById(`${block.id}-body`);
      const rawEl = document.getElementById(`${block.id}-raw`);
      const mermaidSrcEl = document.getElementById(`${block.id}-mermaid-src`);
      const headerType = document.querySelector(`#${block.id} .diagram-type`);

      if (rawEl) {
        rawEl.textContent = block.rawContent;
      }

      try {
        const translationPromise = new Promise((resolve) => {
          setTimeout(() => {
            const result = AsciiToMermaid.translate(block.rawContent, block.type);
            resolve(result);
          }, 0);
        });

        const timeoutPromise = new Promise((resolve) => {
          setTimeout(() => resolve({ success: false, error: 'timeout' }), TIMEOUT_MS);
        });

        const result = await Promise.race([translationPromise, timeoutPromise]);

        if (result.success && result.mermaid) {
          if (mermaidSrcEl) {
            mermaidSrcEl.textContent = result.mermaid;
          }

          if (headerType) {
            const typeNames = {
              flowchart: '流程图',
              architecture: '架构图',
              sequence: '时序图',
              prototype: '原型图',
            };
            headerType.textContent = typeNames[block.type] || '图表';
          }

          await renderMermaidBlock(block.id, result.mermaid);
        } else {
          showDiagramError(bodyEl, '转译超时，显示原文');
          if (rawEl) rawEl.classList.add('visible');
        }
      } catch (err) {
        console.error(`[MDperfect] 图块 ${block.id} 转译失败:`, err);
        showDiagramError(bodyEl, `转译失败: ${err.message}`);
        if (rawEl) rawEl.classList.add('visible');
      }

      completed++;
      showDiagramStatus(`转译进度: ${completed}/${total}`, 'processing');
    }

    showDiagramStatus(`${total} 个图块转译完成`, 'done');
    setTimeout(() => { diagramStatus.textContent = ''; diagramStatus.className = 'diagram-status'; }, 3000);
  }

  async function renderMermaidBlock(blockId, mermaidCode) {
    const bodyEl = document.getElementById(`${blockId}-body`);
    if (!bodyEl) return;

    try {
      const renderableId = 'mmd_' + blockId.replace(/[^a-zA-Z0-9]/g, '_');
      const { svg } = await mermaid.render(renderableId, mermaidCode);
      bodyEl.className = 'diagram-body';
      bodyEl.innerHTML = svg;
    } catch (err) {
      console.error(`[MDperfect] Mermaid 渲染失败 (${blockId}):`, err);
      bodyEl.className = 'diagram-body';
      bodyEl.innerHTML = `<pre style="font-size:12px;color:#888;white-space:pre-wrap;">${mermaidCode}</pre>`;
    }
  }

  /* ===== UI 工具 ===== */

  function showDiagramError(el, msg) {
    if (!el) return;
    el.className = 'diagram-body error';
    el.innerHTML = `<span>${msg}</span>`;
  }

  function showDiagramStatus(text, type) {
    diagramStatus.textContent = text;
    diagramStatus.className = `diagram-status ${type}`;
  }

  function toggleView(diagramId, view) {
    const bodyEl = document.getElementById(`${diagramId}-body`);
    const rawEl = document.getElementById(`${diagramId}-raw`);
    const mermaidSrcEl = document.getElementById(`${diagramId}-mermaid-src`);
    const container = document.getElementById(diagramId);

    if (!container) return;

    const toggles = container.querySelectorAll('.diagram-toggle');
    toggles.forEach(t => t.classList.toggle('active', t.dataset.view === view));

    if (bodyEl) bodyEl.style.display = view === 'visual' ? '' : 'none';
    if (rawEl) rawEl.classList.toggle('visible', view === 'raw');
    if (mermaidSrcEl) mermaidSrcEl.classList.toggle('visible', view === 'mermaid');
  }

  /* ===== 事件绑定 ===== */

  fileInput.addEventListener('change', (e) => {
    if (e.target.files[0]) handleFile(e.target.files[0]);
  });

  dropZone.addEventListener('dragover', (e) => {
    e.preventDefault();
    dropZone.classList.add('drag-over');
  });

  dropZone.addEventListener('dragleave', () => {
    dropZone.classList.remove('drag-over');
  });

  dropZone.addEventListener('drop', (e) => {
    e.preventDefault();
    dropZone.classList.remove('drag-over');
    const file = e.dataTransfer.files[0];
    if (file && (file.name.endsWith('.md') || file.name.endsWith('.markdown') || file.name.endsWith('.txt'))) {
      handleFile(file);
    }
  });

  toggleSourceBtn.addEventListener('click', () => {
    sourcePanel.classList.toggle('hidden');
  });

  /* ===== 可拖拽分隔条 ===== */
  const resizeHandle = document.getElementById('resize-handle');
  let isResizing = false;

  resizeHandle.addEventListener('mousedown', (e) => {
    e.preventDefault();
    isResizing = true;
    resizeHandle.classList.add('dragging');
    document.body.style.cursor = 'col-resize';
    document.body.style.userSelect = 'none';
  });

  document.addEventListener('mousemove', (e) => {
    if (!isResizing) return;
    const workspaceRect = workspace.getBoundingClientRect();
    const offsetX = e.clientX - workspaceRect.left;
    const totalWidth = workspaceRect.width;
    const minPx = 120;
    const clamped = Math.max(minPx, Math.min(offsetX, totalWidth - minPx));
    sourcePanel.style.width = clamped + 'px';
  });

  document.addEventListener('mouseup', () => {
    if (!isResizing) return;
    isResizing = false;
    resizeHandle.classList.remove('dragging');
    document.body.style.cursor = '';
    document.body.style.userSelect = '';
    if (workspace.style.display !== 'none') injectSyncAnchors();
  });

  window.addEventListener('resize', () => {
    if (workspace.style.display !== 'none') injectSyncAnchors();
  });

  /* ===== 标题定位触点（按源码实际排版测量，支持自动换行） ===== */

  /** 每个 Markdown 标题行在源码中的起始字符偏移（与预览 h1–h6 顺序对应） */
  function getHeadingCharOffsets() {
    const text = sourceContent.textContent;
    const lines = text.split('\n');
    const result = [];
    let inCodeBlock = false;
    let charOff = 0;
    for (let i = 0; i < lines.length; i++) {
      const line = lines[i];
      if (/^```/.test(line)) inCodeBlock = !inCodeBlock;
      else if (!inCodeBlock && /^#{1,6}\s/.test(line)) result.push(charOff);
      charOff += line.length;
      if (i < lines.length - 1) charOff += 1;
    }
    return result;
  }

  function setRangeAtTextOffset(root, offset) {
    const range = document.createRange();
    const max = root.textContent.length;
    const o = Math.max(0, Math.min(offset, max));
    if (o === max) {
      let last = null;
      (function findLast(n) {
        if (n.nodeType === Node.TEXT_NODE) last = n;
        else if (n.nodeType === Node.ELEMENT_NODE) {
          for (let c = n.lastChild; c; c = c.previousSibling) findLast(c);
        }
      })(root);
      if (last) {
        range.setStart(last, last.textContent.length);
        range.collapse(true);
        return range;
      }
      return null;
    }
    let remaining = o;
    let found = false;
    function walk(node) {
      if (found) return;
      if (node.nodeType === Node.TEXT_NODE) {
        const len = node.textContent.length;
        if (remaining < len) {
          range.setStart(node, remaining);
          range.collapse(true);
          found = true;
          return;
        }
        if (remaining === len) {
          range.setStart(node, len);
          range.collapse(true);
          found = true;
          return;
        }
        remaining -= len;
      } else if (node.nodeType === Node.ELEMENT_NODE) {
        for (let c = node.firstChild; c; c = c.nextSibling) walk(c);
      }
    }
    walk(root);
    return found ? range : null;
  }

  /** 标题行第一个字符处的纵向位置（相对可滚动内容顶端），用于 gutter 与滚动 */
  function measureHeadingLineY(offset) {
    const range = setRangeAtTextOffset(sourceContent, offset);
    if (!range) return { center: 0, top: 0, lineHeight: 18 };

    const sc = range.startContainer;
    const so = range.startOffset;
    const r = document.createRange();
    r.setStart(sc, so);
    if (sc.nodeType === Node.TEXT_NODE && so < sc.textContent.length) {
      r.setEnd(sc, so + 1);
    } else if (sc.nodeType === Node.TEXT_NODE && so > 0) {
      r.setStart(sc, so - 1);
      r.setEnd(sc, so);
    } else {
      r.collapse(true);
    }

    const rects = r.getClientRects();
    const box = rects.length ? rects[0] : r.getBoundingClientRect();
    const elRect = sourceContent.getBoundingClientRect();
    const lh = box.height || parseFloat(getComputedStyle(sourceContent).lineHeight) || 18;
    const top = box.top - elRect.top + sourceContent.scrollTop;
    return { center: top + lh / 2, top, lineHeight: lh };
  }

  function injectSyncAnchors() {
    sourceGutter.innerHTML = '';
    previewContent.querySelectorAll('.sync-dot').forEach(el => el.remove());

    const headingOffsets = getHeadingCharOffsets();
    const prvHeadings = previewContent.querySelectorAll('h1,h2,h3,h4,h5,h6');
    const count = Math.min(headingOffsets.length, prvHeadings.length);
    if (count === 0) return;

    sourceGutter.style.height = sourceContent.scrollHeight + 'px';

    for (let i = 0; i < count; i++) {
      const { center } = measureHeadingLineY(headingOffsets[i]);
      const srcDot = document.createElement('span');
      srcDot.className = 'sync-dot sync-dot-src';
      srcDot.dataset.idx = i;
      srcDot.title = '定位到预览';
      srcDot.style.top = (center - 9) + 'px';
      sourceGutter.appendChild(srcDot);

      const prvDot = document.createElement('span');
      prvDot.className = 'sync-dot sync-dot-prv';
      prvDot.dataset.idx = i;
      prvDot.title = '定位到源码';
      prvHeadings[i].style.position = 'relative';
      prvHeadings[i].appendChild(prvDot);
    }

    sourceGutter.style.transform = `translateY(${-sourceContent.scrollTop}px)`;
  }

  /* gutter 跟随源码滚动 */
  sourceContent.addEventListener('scroll', () => {
    sourceGutter.style.transform = `translateY(${-sourceContent.scrollTop}px)`;
  }, { passive: true });

  /* 源码侧触点点击 → 预览定位 */
  sourceGutter.addEventListener('click', (e) => {
    const dot = e.target.closest('.sync-dot');
    if (!dot) return;
    const idx = parseInt(dot.dataset.idx);
    const prvHeadings = previewContent.querySelectorAll('h1,h2,h3,h4,h5,h6');
    if (idx < prvHeadings.length) {
      prvHeadings[idx].scrollIntoView({ behavior: 'smooth', block: 'start' });
      prvHeadings[idx].classList.add('sync-flash');
      setTimeout(() => prvHeadings[idx].classList.remove('sync-flash'), 1800);
    }
  });

  /* 预览侧触点点击 → 源码定位 */
  previewContent.addEventListener('click', (e) => {
    const dot = e.target.closest('.sync-dot');
    if (!dot) return;
    const idx = parseInt(dot.dataset.idx);
    const headingOffsets = getHeadingCharOffsets();
    if (idx < headingOffsets.length) {
      const { top } = measureHeadingLineY(headingOffsets[idx]);
      sourceContent.scrollTo({
        top: Math.max(0, top - 12),
        behavior: 'smooth',
      });
      const srcDot = sourceGutter.querySelector(`.sync-dot-src[data-idx="${idx}"]`);
      if (srcDot) {
        srcDot.classList.add('sync-flash');
        setTimeout(() => srcDot.classList.remove('sync-flash'), 1800);
      }
    }
  });

  document.addEventListener('paste', (e) => {
    const text = e.clipboardData?.getData('text');
    if (text && text.length > 10 && workspace.style.display === 'none') {
      processMarkdown(text, 'clipboard.md');
    }
  });

  document.getElementById('load-demo').addEventListener('click', async () => {
    try {
      const resp = await fetch('sample/demo.md');
      if (!resp.ok) throw new Error('Failed to load demo');
      const text = await resp.text();
      processMarkdown(text);
    } catch (err) {
      alert('无法加载示例文件: ' + err.message);
    }
  });

  window.MDApp = { toggleView };
})();
