// 노트 본문용 작은 마크다운 렌더러
// 지원: ## 소제목, - 목록(2칸 들여쓰기 중첩), ```java 코드```, ```flow 흐름도```, > 콜아웃, | 표 |, **굵게**, `코드`,
//       [[노트id]] / [[노트id|표시 텍스트]] 노트 링크, [텍스트](https://...) 외부 링크, [텍스트](visuals/x.html) 저장소 안 페이지 (둘 다 새 탭)
// 사용: Markdown.render(text), 링크 제목은 Markdown.setLinkResolver(id => 제목 또는 null)로 연결
window.Markdown = (() => {
  let resolveTitle = () => null; // 노트 id → 제목 (없는 노트면 null → 취소선 표시)

  function dedent(s) {
    const lines = s.replace(/^\n+|\s+$/g, '').split('\n');
    const ind = lines.filter(l => l.trim()).map(l => l.match(/^ */)[0].length);
    const min = ind.length ? Math.min(...ind) : 0;
    return lines.map(l => l.slice(min)).join('\n');
  }
  const esc = s => String(s).replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;');
  const attr = s => esc(s).replace(/"/g, '&quot;');
  function inline(s) {
    const codes = [];
    s = esc(s).replace(/`([^`]+)`/g, (_, c) => `\u0000${codes.push(c) - 1}\u0000`);
    s = s.replace(/\*\*(.+?)\*\*/g, '<strong>$1</strong>')
      .replace(/\[\[([^\]|]+)(?:\|([^\]]+))?\]\]/g, (_, id, label) => resolveTitle(id) != null
        ? `<a href="#${id}">${label || esc(resolveTitle(id))}</a>` : `<span class="broken" title="없는 노트">${label || id}</span>`)
      .replace(/\[([^\]]+)\]\(((?:https?:|[\w-]+\/)[^)\s]*)\)/g, '<a class="ext" href="$2" target="_blank" rel="noopener">$1</a>');
    return s.replace(/\u0000(\d+)\u0000/g, (_, i) => `<code>${codes[i]}</code>`);
  }
  function md(src) {
    const lines = src.split('\n'); let out = '', i = 0;
    while (i < lines.length) {
      const l = lines[i];
      if (l.startsWith('```')) {
        const lang = l.slice(3).trim().toLowerCase(), buf = []; i++;
        while (i < lines.length && !lines[i].startsWith('```')) buf.push(lines[i++]);
        i++; out += lang === 'flow' ? flow(buf.join('\n')) : codeBlock(buf.join('\n'), lang); continue;
      }
      const h = l.match(/^(#{1,3}) (.*)/);
      if (h) { const lv = Math.min(h[1].length + 1, 4); out += `<h${lv}>${inline(h[2])}</h${lv}>`; i++; continue; }
      if (l.startsWith('>')) {
        const buf = []; while (i < lines.length && lines[i].startsWith('>')) buf.push(lines[i++].replace(/^> ?/, ''));
        out += `<blockquote>${md(buf.join('\n'))}</blockquote>`; continue;
      }
      if (l.startsWith('|')) {
        const rows = []; while (i < lines.length && lines[i].startsWith('|')) rows.push(lines[i++]);
        const cells = r => r.replace(/^\||\|$/g, '').split('|').map(c => c.trim());
        const tb = rows.filter((_, k) => k !== 1 || !/^[\s|:-]+$/.test(rows[1]));
        out += '<table><tr>' + cells(tb[0]).map(c => `<th>${inline(c)}</th>`).join('') + '</tr>' +
          tb.slice(1).map(r => '<tr>' + cells(r).map(c => `<td>${inline(c)}</td>`).join('') + '</tr>').join('') + '</table>';
        continue;
      }
      if (/^\s*([-*]|\d+\.) /.test(l)) {
        const buf = []; while (i < lines.length && (/^\s*([-*]|\d+\.) /.test(lines[i]) || /^\s{2,}\S/.test(lines[i]))) buf.push(lines[i++]);
        out += list(buf); continue;
      }
      if (!l.trim()) { i++; continue; }
      const buf = []; while (i < lines.length && lines[i].trim() && !/^(#|>|\||```|\s*([-*]|\d+\.) )/.test(lines[i])) buf.push(lines[i++]);
      out += `<p>${inline(buf.join(' '))}</p>`;
    }
    return out;
  }
  function list(lines) {
    const base = lines[0].match(/^\s*/)[0].length, tag = /^\s*\d+\./.test(lines[0]) ? 'ol' : 'ul';
    let out = `<${tag}>`, k = 0;
    while (k < lines.length) {
      const text = lines[k].replace(/^\s*([-*]|\d+\.) /, ''); k++;
      const sub = []; while (k < lines.length && lines[k].match(/^\s*/)[0].length > base) sub.push(lines[k++]);
      out += `<li>${inline(text)}${sub.length ? list(sub) : ''}</li>`;
    }
    return out + `</${tag}>`;
  }


  function codeBlock(code, lang) {
    const html = lang === 'java' ? Highlight.java(code) : esc(code);
    return `<div class="code"><div class="code-bar"><span>${esc(lang)}</span><button class="copy" data-copy title="코드 복사">복사</button></div><pre><code>${html}</code></pre></div>`;
  }

  // ```flow 흐름도: 한 줄 = 한 구간 '구간 이름: 단계 > 단계 > 단계'
  //  단계 끝의 '(설명)'은 아래 작은 글씨로, 구간마다 색이 바뀌고 구간 사이는 ↓로 이어짐
  function flow(src) {
    const lanes = src.split('\n').filter(l => l.trim()).map(l => {
      const m = l.match(/^\s*([^:>]{1,20}):\s+(.*)$/);
      return { label: m ? m[1].trim() : '', steps: (m ? m[2] : l).split(/\s+>\s+/).map(s => s.trim()).filter(Boolean) };
    });
    const step = s => {
      const m = s.match(/^(.*?)\s+\(([^()]+)\)$/);
      return `<span class="flow-step">${inline(m ? m[1] : s)}${m ? `<small>${inline(m[2])}</small>` : ''}</span>`;
    };
    return '<div class="flow">' + lanes.map((ln, i) => `<div class="flow-lane c${i % 4}">` +
      (ln.label ? `<div class="flow-label">${inline(ln.label)}</div>` : '') +
      `<div class="flow-steps">${ln.steps.map(step).join('<span class="flow-arrow">→</span>')}</div></div>`
    ).join('<div class="flow-down">↓</div>') + '</div>';
  }


  return { render: md, dedent, esc, attr, setLinkResolver: fn => { resolveTitle = fn; } };
})();