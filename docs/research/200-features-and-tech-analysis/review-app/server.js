import http from 'node:http';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const PORT = Number(process.env.REVIEW_PORT || 4173);
const HOST = '127.0.0.1';
const APP_DIR = path.dirname(fileURLToPath(import.meta.url));
const DATA_DIR = path.resolve(APP_DIR, '..', 'data');
const FEATURES_PATH = path.join(DATA_DIR, 'features_200.json');
const ANALYSIS_PATH = path.join(APP_DIR, 'p0_analysis.json');
const DECISIONS_JSON = path.join(DATA_DIR, 'review_decisions.json');
const DECISIONS_MD = path.join(DATA_DIR, 'review_decisions.md');
const INDEX_HTML = path.join(APP_DIR, 'index.html');

function readJsonSafe(filePath, fallback) {
  try {
    return JSON.parse(fs.readFileSync(filePath, 'utf8'));
  } catch {
    return fallback;
  }
}

function emptyDecisions() {
  return {
    updated_at: null,
    global_comment: '',
    open_question_answers: {},
    items: {},
  };
}

function buildMarkdownSummary(features, analysis, state) {
  const byId = new Map(features.map((f) => [f.id, f]));
  const items = state.items || {};
  const groups = { keep: [], defer: [], drop: [] };
  const commentedOnly = [];

  for (const f of features) {
    const rec = items[f.id];
    if (!rec) continue;
    if (rec.decision && groups[rec.decision]) {
      groups[rec.decision].push({ f, rec });
    } else if (rec.comment && rec.comment.trim()) {
      commentedOnly.push({ f, rec });
    }
  }

  const lines = [];
  lines.push('# 弗淼（Fumiao）功能评审决策汇总');
  lines.push('');
  lines.push(`> 更新时间：${state.updated_at || '尚未保存'}`);
  lines.push(`> 决策统计：✅ 要做 **${groups.keep.length}** 项 · ⏸️ 延后 **${groups.defer.length}** 项 · ❌ 不做 **${groups.drop.length}** 项 · 💬 仅评论未决定 **${commentedOnly.length}** 项`);
  lines.push('');

  if (state.global_comment && state.global_comment.trim()) {
    lines.push('## 全局评审意见');
    lines.push('');
    lines.push(state.global_comment.trim());
    lines.push('');
  }

  const qAnswers = state.open_question_answers || {};
  if (analysis && Array.isArray(analysis.open_questions)) {
    lines.push('## 关键架构决策确认');
    lines.push('');
    for (const q of analysis.open_questions) {
      const a = qAnswers[q.id] || {};
      lines.push(`- **${q.id} · ${q.title}**：${a.choice || '（未选择，默认：' + q.default + '）'}${a.comment ? ` — 备注：${a.comment}` : ''}`);
    }
    lines.push('');
  }

  const renderSection = (title, list) => {
    lines.push(`## ${title}（${list.length} 项）`);
    lines.push('');
    if (!list.length) {
      lines.push('_暂无_');
      lines.push('');
      return;
    }
    lines.push('| 排名 | ID | 原梯队 | Wave | 功能名称 | 评审评论 |');
    lines.push('| :---: | :---: | :---: | :---: | :--- | :--- |');
    for (const { f, rec } of list) {
      const a = analysis?.features?.[f.id];
      const wave = a ? a.wave : '-';
      const comment = (rec.comment || '').replace(/\r?\n/g, ' / ').replace(/\|/g, '\\|');
      lines.push(`| #${String(f.rank).padStart(3, '0')} | ${f.id} | ${f.tier} | ${wave} | ${f.title.replace(/\|/g, '\\|')} | ${comment || '—'} |`);
    }
    lines.push('');
  };

  renderSection('✅ 决定要做（Keep）', groups.keep);
  renderSection('⏸️ 延后 / 降级（Defer）', groups.defer);
  renderSection('❌ 决定不做（Drop）', groups.drop);
  if (commentedOnly.length) {
    renderSection('💬 仅留评论待决定', commentedOnly);
  }
  return lines.join('\n');
}

function writeAtomic(filePath, content) {
  const tmp = `${filePath}.${process.pid}.tmp`;
  fs.writeFileSync(tmp, content, 'utf8');
  fs.renameSync(tmp, filePath);
}

function sendJson(res, status, data) {
  const body = Buffer.from(JSON.stringify(data), 'utf8');
  res.writeHead(status, {
    'Content-Type': 'application/json; charset=utf-8',
    'Content-Length': body.length,
    'Cache-Control': 'no-store',
  });
  res.end(body);
}

const server = http.createServer((req, res) => {
  const url = new URL(req.url || '/', `http://${HOST}:${PORT}`);

  if (req.method === 'GET' && (url.pathname === '/' || url.pathname === '/index.html')) {
    const html = fs.readFileSync(INDEX_HTML);
    res.writeHead(200, {
      'Content-Type': 'text/html; charset=utf-8',
      'Content-Length': html.length,
      'Cache-Control': 'no-store',
    });
    res.end(html);
    return;
  }

  if (req.method === 'GET' && url.pathname === '/api/data') {
    const features = readJsonSafe(FEATURES_PATH, []);
    const analysis = readJsonSafe(ANALYSIS_PATH, { waves: [], open_questions: [], features: {} });
    const decisions = readJsonSafe(DECISIONS_JSON, emptyDecisions());
    sendJson(res, 200, {
      features,
      analysis,
      decisions,
      files: {
        json: DECISIONS_JSON,
        markdown: DECISIONS_MD,
      },
    });
    return;
  }

  if (req.method === 'POST' && url.pathname === '/api/decisions') {
    const chunks = [];
    let size = 0;
    req.on('data', (c) => {
      size += c.length;
      if (size > 4 * 1024 * 1024) {
        res.writeHead(413);
        res.end('Payload too large');
        req.destroy();
        return;
      }
      chunks.push(c);
    });
    req.on('end', () => {
      try {
        const payload = JSON.parse(Buffer.concat(chunks).toString('utf8'));
        const next = {
          updated_at: new Date().toISOString(),
          global_comment: typeof payload.global_comment === 'string' ? payload.global_comment : '',
          open_question_answers: payload.open_question_answers && typeof payload.open_question_answers === 'object' ? payload.open_question_answers : {},
          items: payload.items && typeof payload.items === 'object' ? payload.items : {},
        };
        const features = readJsonSafe(FEATURES_PATH, []);
        const analysis = readJsonSafe(ANALYSIS_PATH, { waves: [], open_questions: [], features: {} });
        const md = buildMarkdownSummary(features, analysis, next);
        writeAtomic(DECISIONS_JSON, JSON.stringify(next, null, 2) + '\n');
        writeAtomic(DECISIONS_MD, md);
        sendJson(res, 200, { ok: true, updated_at: next.updated_at, markdown: md });
      } catch (err) {
        sendJson(res, 400, { ok: false, error: err instanceof Error ? err.message : String(err) });
      }
    });
    return;
  }

  if (req.method === 'GET' && url.pathname === '/api/export.md') {
    const features = readJsonSafe(FEATURES_PATH, []);
    const analysis = readJsonSafe(ANALYSIS_PATH, { waves: [], open_questions: [], features: {} });
    const decisions = readJsonSafe(DECISIONS_JSON, emptyDecisions());
    const md = buildMarkdownSummary(features, analysis, decisions);
    const buf = Buffer.from(md, 'utf8');
    res.writeHead(200, {
      'Content-Type': 'text/markdown; charset=utf-8',
      'Content-Disposition': 'attachment; filename="fumiao-feature-review.md"',
      'Content-Length': buf.length,
    });
    res.end(buf);
    return;
  }

  res.writeHead(404, { 'Content-Type': 'text/plain; charset=utf-8' });
  res.end('Not Found');
});

server.listen(PORT, HOST, () => {
  console.log(`Fumiao Feature Review Workbench running at http://${HOST}:${PORT}`);
});
