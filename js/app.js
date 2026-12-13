// 화면 동작: 노트 읽기, 트리 다이어그램, 라우팅(#id, #read/id), 목차, 폭 조절, 줌, 검색, 키보드
// 노트 데이터는 index.html의 <script type="text/markdown"> 블록에서 읽음
(() => {
  const { render: md, dedent, esc, attr } = Markdown;
  const ROOT = 'all', ROOT_TITLE = '공부 저장소';
  const SIDE_DEFAULT = 280, SIDE_MIN = 180, SIDE_MAX = 520, PEEK_MIN = 380;
  const $ = id => document.getElementById(id);
  const body = document.body;
  const treeEl = $('tree'), canvas = $('canvas'), canvasBox = document.querySelector('.canvas-box');
  const sideTree = $('side-tree'), reader = $('reader'), peek = $('peek'), searchEl = $('search'), toastEl = $('toast');
  const store = { get: (k, d) => { try { return JSON.parse(localStorage.getItem('study-' + k)) ?? d; } catch { return d; } },
                  set: (k, v) => localStorage.setItem('study-' + k, JSON.stringify(v)) };
  const collapsed = new Set(store.get('collapsed', []));

  const notes = [...document.querySelectorAll('script[type="text/markdown"]')].map(el => ({
    id: el.dataset.id, parent: el.dataset.parent || null, title: el.dataset.title || el.dataset.id,
    date: el.dataset.date || '', tags: (el.dataset.tags || '').split(',').map(t => t.trim()).filter(Boolean),
    body: dedent(el.textContent), children: []
  }));
  const byId = Object.fromEntries(notes.map(n => [n.id, n]));
  Markdown.setLinkResolver(id => byId[id] ? byId[id].title : null);
  const roots = [];
  notes.forEach(n => (n.parent && byId[n.parent] ? byId[n.parent].children : roots).push(n));

  let sel = null, lastSel = null, mode = 'overview'; // overview: 트리 + 옆 패널, read: 목차 + 전체 화면 본문
  let zoom = store.get('zoom', 1), focusOn = store.get('focus', true), memoOn = store.get('memo', false);
  let layout = store.get('layout', 'h') === 'v' ? 'v' : 'h'; // h: 가로(왼쪽 → 오른쪽), v: 세로(위 → 아래)
  const isMobile = () => matchMedia('(max-width: 720px)').matches;

  // ───────── 데이터 ─────────
  const descendants = n => n.children.flatMap(c => [c, ...descendants(c)]);
  const ancestors = n => { const a = []; for (let x = byId[n.parent]; x; x = byId[x.parent]) a.unshift(x); return a; };
  const allInOrder = () => roots.flatMap(r => [r, ...descendants(r)]);
  const descSetOf = id => new Set(id === ROOT ? notes.map(n => n.id) : byId[id] ? descendants(byId[id]).map(d => d.id) : []);
  function searchState() {
    const q = searchEl.value.trim().toLowerCase();
    if (!q) return { hits: null, open: new Set() };
    const hits = new Set(notes.filter(n => (n.title + ' ' + n.body + ' ' + n.tags.join(' ')).toLowerCase().includes(q)).map(n => n.id));
    const open = new Set(); hits.forEach(id => ancestors(byId[id]).forEach(a => open.add(a.id)));
    return { hits, open };
  }

  // ───────── 개요 모드: 트리 다이어그램 ─────────
  function renderDiagram() {
    const { hits, open } = searchState(), descSet = descSetOf(lastSel);
    // 포커스: 패널이 열린 개념의 조상 경로 + 자신 + 하위만 진하게
    const pathSet = new Set(sel && byId[sel] ? [ROOT, ...ancestors(byId[sel]).map(a => a.id)] : []);
    const focusSet = focusOn && sel && byId[sel] ? new Set([...pathSet, sel, ...descSet]) : null;
    const node = (id, title, kids, depth) => {
      const isRoot = id === ROOT;
      const total = isRoot ? notes.length : descendants(byId[id]).length;
      const closed = !isRoot && kids.length && collapsed.has(id) && !open.has(id);
      const off = focusSet && !focusSet.has(id);
      const cls = ['node', isRoot ? 'root' : depth === 1 ? 'cat' : '', lastSel === id ? 'sel' : descSet.has(id) ? 'desc' : '',
        focusSet && pathSet.has(id) ? 'path' : '', off ? 'faded' : '',
        hits && !isRoot ? (hits.has(id) ? 'hit' : 'dim') : ''].join(' ');
      return `<li${off ? ' class="off"' : ''}><div class="node-box">
          <div class="${cls}" data-id="${attr(id)}"><span>${esc(title)}</span>${total ? `<span class="cnt">${total}</span>` : ''}</div>
          ${!isRoot && kids.length ? `<button class="fold${closed ? ' closed' : ''}" data-fold="${attr(id)}" title="${closed ? '펼치기' : '접기'}">${closed ? '+' + total : '−'}</button>` : ''}
        </div>
        ${kids.length && !closed ? '<ul>' + kids.map(k => node(k.id, k.title, k.children, depth + 1)).join('') + '</ul>' : ''}</li>`;
    };
    treeEl.innerHTML = '<ul>' + node(ROOT, '📚 ' + ROOT_TITLE, roots, 0) + '</ul>';
    renderDepth(); layoutLines();
  }

  // 연결선 맞춤: 부모 노드를 자식들 가운데(가까운 자식이 있으면 그 자식과 같은 줄)에 정수 px로 놓음
  // CSS 가운데 정렬만 쓰면 자식 높이가 조금씩 달라 부모 선과 자식 선이 1~2px 어긋남
  function layoutLines() {
    if (mode !== 'overview' || !treeEl.firstElementChild) return;
    // 실제 그려진 크기로 계산 (줌에 따라 글자 폭이 비율대로 줄지 않으므로 줌 100% 값으로 계산하면 안 됨)
    // 1) 초기화(쓰기) → 2) 전부 측정(읽기) → 3) 계산 → 4) 한꺼번에 적용(쓰기)
    //    읽기와 쓰기를 섞으면 노드마다 화면 배치를 다시 계산해서 화면이 멈춘 것처럼 느려짐
    const lis = [...treeEl.querySelectorAll('li')];
    lis.forEach(li => { li.classList.remove('snap'); li.firstElementChild.style.transform = ''; });
    treeEl.querySelectorAll('ul.snap').forEach(u => u.classList.remove('snap'));

    const z = zoom || 1, v = layout === 'v';
    const start = r => v ? r.left : r.top, len = r => (v ? r.width : r.height) / z;
    const box = new Map(); // 요소 → getBoundingClientRect (한 번에 측정)
    lis.forEach(li => {
      box.set(li, li.getBoundingClientRect());
      box.set(li.firstElementChild, li.firstElementChild.getBoundingClientRect());
      const ul = li.lastElementChild; if (ul.tagName === 'UL') box.set(ul, ul.getBoundingClientRect());
    });
    const rel = (el, ref) => (start(box.get(el)) - start(box.get(ref))) / z; // ref 기준 CSS px

    const writes = [];
    const place = li => {
      const nb = li.firstElementChild, ul = li.lastElementChild.tagName === 'UL' ? li.lastElementChild : null;
      const natural = rel(nb, li) + len(box.get(nb)) / 2;
      let target;
      if (ul) {
        const kids = [...ul.children];
        const centers = kids.map(k => Math.round(rel(k, li) + place(k)));
        const mid = (centers[0] + centers[centers.length - 1]) / 2;
        const ni = centers.reduce((a, c, i) => Math.abs(c - mid) < Math.abs(centers[a] - mid) ? i : a, 0);
        const snap = Math.abs(centers[ni] - mid) <= 12; // 가운데 근처 자식이 있으면 그 자식과 같은 줄
        target = Math.round(snap ? centers[ni] : mid);
        const m = target - rel(ul, li);
        writes.push(() => { if (snap) { ul.classList.add('snap'); kids[ni].classList.add('snap'); } ul.style.setProperty('--m', m + 'px'); });
      } else target = Math.round(natural);
      const d = target - natural;
      writes.push(() => {
        nb.style.transform = d ? (v ? `translateX(${d}px)` : `translateY(${d}px)`) : '';
        li.style.setProperty('--c', target + 'px');
      });
      return target;
    };
    treeEl.querySelectorAll(':scope > ul > li').forEach(place);
    writes.forEach(w => w());
  }
  document.fonts?.ready.then(() => layoutLines());

  // ───────── 읽기 모드: 목차 ─────────
  function renderSide() {
    const { hits, open } = searchState(), descSet = descSetOf(sel);
    const row = (n, depth) => {
      if (hits && !hits.has(n.id) && !open.has(n.id)) return '';
      const total = descendants(n).length;
      const closed = n.children.length && collapsed.has(n.id) && !open.has(n.id);
      const cls = ['srow', sel === n.id ? 'active' : descSet.has(n.id) ? 'desc' : '', hits && hits.has(n.id) ? 'hit' : ''].join(' ');
      return `<li><div class="${cls}" data-id="${attr(n.id)}" style="padding-left:${6 + depth * 16}px">
          ${n.children.length ? `<span class="caret" data-fold="${attr(n.id)}">${closed ? '▶' : '▼'}</span>` : '<span class="caret"></span>'}
          <span class="t" title="${attr(n.title)}">${esc(n.title)}</span>${total ? `<span class="cnt">${total}</span>` : ''}
        </div>${n.children.length && !closed ? '<ul>' + n.children.map(c => row(c, depth + 1)).join('') + '</ul>' : ''}</li>`;
    };
    sideTree.innerHTML = `<ul><li><div class="srow root${sel === ROOT ? ' active' : ''}" data-id="${ROOT}" style="padding-left:6px"><span class="caret">📚</span><span class="t">전체 내용 보기</span><span class="cnt">${notes.length}</span></div></li>
      ${roots.map(r => row(r, 0)).join('')}</ul>`;
    renderDepth();
  }

  // ───────── 본문 (옆 패널과 전체 화면이 같이 사용) ─────────
  const chips = n => (n.date || n.tags.length)
    ? `<div class="chips">${n.date ? `<span class="date">${esc(n.date)}</span>` : ''}${n.tags.map(t => `<span class="chip">#${esc(t)}</span>`).join('')}</div>` : '';

  function section(n, parent) {
    return `<section class="sec" id="sec-${attr(n.id)}">
      <div class="sec-head">
        ${parent ? `<span class="sec-badge">${esc(parent.title)} ›</span>` : ''}
        <button class="sec-title" data-go="${attr(n.id)}" title="이 개념으로 이동">${esc(n.title)}</button>
      </div>
      ${chips(n)}
      <div class="md">${md(n.body)}</div>
      ${n.children.map(c => section(c, n)).join('')}
    </section>`;
  }

  function renderContent(target, isPeek) {
    const isRoot = sel === ROOT, n = byId[sel];
    const all = isRoot ? allInOrder() : descendants(n);
    const baseDepth = isRoot ? 0 : ancestors(n).length + 1;
    const crumbs = isRoot ? '전체 내용' : [{ id: ROOT, title: ROOT_TITLE }, ...ancestors(n)].map(a => `<a href="#${attr(a.id)}">${esc(a.title)}</a>`).join(' › ');
    target.innerHTML = `<div class="reader-head">${isPeek ? '<div class="sheet-handle" data-act="close" title="닫기"></div>' : ''}<div class="reader-head-inner">
        ${isPeek ? '' : `<button class="icon-btn expand" data-act="expand" title="목차 펼치기 (Ctrl+\\)">»</button>`}
        <div class="crumbs">${crumbs}</div>
        ${isPeek ? `<button class="btn gray xs" data-act="full" title="더블클릭으로도 열 수 있어요">전체 화면으로</button>
                    <button class="close" data-act="close" title="닫기 (Esc)">✕</button>` : ''}
      </div></div>
      <div class="reader-body">
        <h1>${esc(isRoot ? ROOT_TITLE : n.title)}</h1>
        ${isRoot ? '' : chips(n)}
        ${all.length ? `<div class="toc"><div class="toc-label">포함된 하위 개념 ${all.length}개</div>
          ${all.map(d => `<a class="toc-item" data-jump="${attr(d.id)}" style="padding-left:${10 + (ancestors(d).length - baseDepth) * 18}px"><span class="dot">${ancestors(d).length > baseDepth ? '└' : '•'}</span>${esc(d.title)}</a>`).join('')}
        </div>` : ''}
        ${isRoot ? '' : `<div class="md">${md(n.body)}</div>`}
        ${(isRoot ? roots : n.children).map(c => section(c, isRoot ? null : n)).join('')}
      </div>`;
  }

  // ───────── 라우팅 ─────────
  // 주소: #id → 트리 + 옆 패널, #read/id → 전체 화면, # → 트리만
  let firstRoute = true;
  function route() {
    const raw = decodeURIComponent(location.hash.slice(1));
    const wantRead = raw.startsWith('read/'), h = wantRead ? raw.slice(5) : raw;
    const prevMode = mode;
    sel = h === ROOT || byId[h] ? h : null;
    if (sel) { lastSel = sel; if (byId[sel]) ancestors(byId[sel]).forEach(a => collapsed.delete(a.id)); }
    else if (lastSel === ROOT) lastSel = null; // 전체 읽기에서 돌아오면 모든 노드가 파랗게 표시되지 않게
    mode = wantRead && sel ? 'read' : 'overview';
    body.classList.toggle('mode-read', mode === 'read');
    body.classList.toggle('mode-overview', mode === 'overview');
    body.classList.remove('side-open');
    updateTabs(firstRoute);
    document.title = (sel ? (sel === ROOT ? '전체 내용' : byId[sel].title) + ' - ' : '') + ROOT_TITLE;

    if (mode === 'read') {
      renderSide(); renderContent(reader, false);
      reader.scrollTop = 0; spyId = null;
      sideTree.querySelector('.srow.active')?.scrollIntoView({ block: 'nearest' });
      updateSpy();
    } else {
      renderDiagram();
      if (sel) { renderContent(peek, true); peek.scrollTop = 0; }
      peek.classList.toggle('open', !!sel);
      canvasBox.classList.toggle('peeking', !!sel);
      if (firstRoute || prevMode === 'read') { // 처음 열 때, 전체 화면에서 돌아올 때: 위치 즉시 맞춤
        const el = lastSel && nodeEl(lastSel);
        if (el) { el.scrollIntoView({ block: 'center', inline: 'center' }); if (sel) setTimeout(() => revealNode(sel), 340); } // 패널 여백이 다 늘어난 뒤
        else centerRoot();
      } else if (sel) setTimeout(() => revealNode(sel), 340); // 패널이 다 열린 뒤 노드가 가려지면 살짝 이동
    }
    firstRoute = false;
  }
  // 상단 탭: 지금 모드의 탭으로 표시 배경을 미끄러지듯 이동 (처음 열 때는 애니메이션 없이)
  function updateTabs(instant) {
    const btn = $('tabs').querySelector(`[data-tab="${mode}"]`), ind = $('tab-ind');
    $('tabs').querySelectorAll('[data-tab]').forEach(b => b.classList.toggle('on', b === btn));
    ind.classList.toggle('instant', !!instant);
    ind.style.width = btn.offsetWidth + 'px';
    ind.style.transform = `translateX(${btn.offsetLeft}px)`;
  }
  document.fonts?.ready.then(() => updateTabs(true)); // 글꼴이 늦게 로드되면 버튼 폭이 바뀜
  const nodeEl = id =>treeEl.querySelector(`.node[data-id="${CSS.escape(id)}"]`);
  function revealNode(id, behavior = 'smooth') {
    const el = nodeEl(id); if (!el) return;
    const r = el.getBoundingClientRect(), c = canvas.getBoundingClientRect(), m = 32;
    const open = peek.classList.contains('open'), sheet = isMobile(); // 모바일은 패널이 아래에서 올라옴
    const right = c.right - (open && !sheet ? peek.offsetWidth : 0) - m;
    const bottom = c.bottom - (open && sheet ? peek.offsetHeight : 0) - m;
    const dx = r.right > right ? r.right - right : r.left < c.left + m ? r.left - c.left - m : 0;
    const dy = r.bottom > bottom ? r.bottom - bottom : r.top < c.top + m ? r.top - c.top - m : 0;
    if (dx || dy) canvas.scrollBy({ left: dx, top: dy, behavior });
  }
  // 지금 모드를 유지한 채 이동 (m으로 모드 지정 가능)
  const go = (id, m = mode) => {
    const h = (m === 'read' ? 'read/' : '') + id;
    if (decodeURIComponent(location.hash.slice(1)) === h) route(); else location.hash = h;
  };
  const closePeek = () => { location.hash = ''; };
  // 전체 화면 → 트리 + 패널. 전체 읽기(루트)에서 올 때는 패널 없이 트리만 (패널에 모든 노트를 그리면 무거움)
  const toOverview = () => sel && sel !== ROOT ? go(sel, 'overview') : closePeek();
  // ───────── 전체 화면: 본문 스크롤에 목차가 따라감 ─────────
  // 화면 위쪽을 지난 마지막 섹션 = 지금 읽는 개념 → 목차를 펼쳐 그 줄을 선택 상태(파란 배경)로, 보이게 스크롤
  let spyId = null, spyRaf = 0;
  function updateSpy() {
    if (mode !== 'read') return;
    const top = reader.getBoundingClientRect().top + 96; // 고정 머리글 아래
    let id = sel;
    for (const s of reader.querySelectorAll('.sec')) {
      if (s.getBoundingClientRect().top <= top) id = s.id.slice(4); else break;
    }
    // 끝까지 내렸으면 마지막 섹션
    if (reader.scrollTop + reader.clientHeight >= reader.scrollHeight - 2) { const all = reader.querySelectorAll('.sec'); if (all.length) id = all[all.length - 1].id.slice(4); }
    if (spyId === id) return;
    spyId = id;
    // 접혀 있으면 상위 개념을 펼침 (개념을 선택할 때와 같이, 저장은 하지 않음)
    let opened = false;
    if (byId[id]) ancestors(byId[id]).forEach(a => { if (collapsed.delete(a.id)) opened = true; });
    if (opened) renderSide();
    // 검색 등으로 목차에 없으면 보이는 조상으로
    let row = null;
    for (let x = byId[id]; x && !(row = sideTree.querySelector(`.srow[data-id="${CSS.escape(x.id)}"]`)); x = byId[x.parent]);
    if (!row) row = sideTree.querySelector(`.srow[data-id="${CSS.escape(sel)}"]`);
    if (!row) return;
    sideTree.querySelectorAll('.srow.active').forEach(r => r.classList.remove('active'));
    row.classList.add('active');
    const st = sideTree.getBoundingClientRect(), rr = row.getBoundingClientRect();
    if (rr.top < st.top + 8 || rr.bottom > st.bottom - 8) // 목차 영역 안에서만 스크롤 (페이지는 그대로)
      sideTree.scrollTo({ top: sideTree.scrollTop + rr.top - st.top - st.height / 3, behavior: 'smooth' });
  }
  reader.addEventListener('scroll', () => { cancelAnimationFrame(spyRaf); spyRaf = requestAnimationFrame(updateSpy); }, { passive: true });

  function rerender() {
    if (mode === 'read') { renderSide(); renderContent(reader, false); spyId = null; updateSpy(); }
    else { renderDiagram(); if (sel) renderContent(peek, true); }
  }
  function toggleFold(id) {
    collapsed.has(id) ? collapsed.delete(id) : collapsed.add(id);
    store.set('collapsed', [...collapsed]);
    if (mode === 'read') { renderSide(); spyId = null; updateSpy(); } else renderDiagram();
  }

  // ───────── 단계(depth)별 펼치기 ─────────
  // 가지마다 깊이가 달라서 숫자 깊이 대신 3단계로 묶음
  //  1 분류: 최상위 분류만
  //  2 주요: 하위가 있는 개념까지 (마지막 잎 개념만 접힘)
  //  3 전체: 모두 펼침
  const LEVELS = [
    { label: '분류', title: '1단계: 최상위 분류만' },
    { label: '주요', title: '2단계: 주요 개념까지 (마지막 세부 개념은 접기)' },
    { label: '전체', title: '3단계: 모두 펼치기' },
  ];
  const isLeaf = n => !n.children.length;
  const foldSetFor = d => new Set(notes.filter(n => n.children.length && (
    d === 1 ? true : d === 2 ? n.children.every(isLeaf) : false)).map(n => n.id));
  function currentDepth() {
    for (let d = 1; d <= LEVELS.length; d++) {
      const s = foldSetFor(d);
      if (s.size === collapsed.size && [...s].every(id => collapsed.has(id))) return d;
    }
    return null;
  }
  function renderDepth() {
    const cur = currentDepth();
    const btns = LEVELS.map((lv, i) =>
      `<button data-depth="${i + 1}" class="${cur === i + 1 ? 'on' : ''}" title="${lv.title}">${lv.label}</button>`).join('');
    $('depth').innerHTML = `<div class="depth-label">단계</div>${btns}`;
    $('side-depth').innerHTML = `<span class="depth-label">단계</span>${btns}`;
  }
  function setDepth(d) {
    collapsed.clear(); foldSetFor(d).forEach(id => collapsed.add(id));
    store.set('collapsed', [...collapsed]);
    rerender();
  }
  const onDepthClick = e => { const b = e.target.closest('[data-depth]'); if (b) setDepth(+b.dataset.depth); };

  // ───────── 폭 조절: 전체 화면 목차 ─────────
  function setSideWidth(w) {
    w = Math.round(Math.min(SIDE_MAX, Math.max(SIDE_MIN, w)));
    body.style.setProperty('--side-w', w + 'px'); return w;
  }
  function setSideCollapsed(v) { body.classList.toggle('side-collapsed', v); store.set('side-collapsed', v); }
  setSideWidth(store.get('side-w', SIDE_DEFAULT));
  setSideCollapsed(store.get('side-collapsed', false));
  // 드래그 공통 처리
  function dragResize(handle, holder, onMove, onEnd) {
    handle.addEventListener('pointerdown', e => {
      e.preventDefault(); handle.setPointerCapture(e.pointerId);
      handle.classList.add('active'); holder.classList.add('resizing');
      const start = onMove.start(e);
      const move = ev => onMove(ev, start);
      const up = ev => {
        onEnd(onMove(ev, start));
        handle.classList.remove('active'); holder.classList.remove('resizing');
        handle.removeEventListener('pointermove', move); handle.removeEventListener('pointerup', up);
      };
      handle.addEventListener('pointermove', move); handle.addEventListener('pointerup', up);
    });
  }
  const sideMove = (ev, left) => setSideWidth(ev.clientX - left);
  sideMove.start = () => $('sidebar').getBoundingClientRect().left;
  dragResize($('resizer'), body, sideMove, w => store.set('side-w', w));
  $('resizer').addEventListener('dblclick', () => store.set('side-w', setSideWidth(SIDE_DEFAULT)));
  // 모바일: 목차는 서랍처럼 열고 닫기 (접힘 상태 저장값은 건드리지 않음)
  const openSide = () => isMobile() ? body.classList.add('side-open') : setSideCollapsed(false);
  const closeSide = () => isMobile() ? body.classList.remove('side-open') : setSideCollapsed(true);
  $('side-fold').addEventListener('click', closeSide);
  $('backdrop').addEventListener('click', () => body.classList.remove('side-open'));

  // ───────── 폭 조절: 옆 패널 ─────────
  function setPeekWidth(w) {
    if (w == null) { canvasBox.style.removeProperty('--peek-w'); return null; } // 기본 폭 (CSS)
    const max = canvasBox.clientWidth ? Math.max(PEEK_MIN, canvasBox.clientWidth - 160) : Infinity; // 트리가 최소 160px은 보이게
    w = Math.round(Math.min(max, Math.max(PEEK_MIN, w)));
    canvasBox.style.setProperty('--peek-w', w + 'px'); return w;
  }
  setPeekWidth(store.get('peek-w', null));
  window.addEventListener('resize', () => { setPeekWidth(store.get('peek-w', null)); updateTabs(true); });
  const peekMove = (ev, s) => setPeekWidth(s.w + (s.x - ev.clientX));
  peekMove.start = e => ({ x: e.clientX, w: peek.offsetWidth });
  dragResize($('peek-resizer'), canvasBox, peekMove, w => store.set('peek-w', w));
  $('peek-resizer').addEventListener('dblclick', () => { localStorage.removeItem('study-peek-w'); setPeekWidth(null); });

  // ───────── 줌, 드래그 이동 (개요 모드) ─────────
  const ZOOM_MIN = 0.3, ZOOM_MAX = 1.6;
  function applyZoom() {
    zoom = Math.round(Math.min(ZOOM_MAX, Math.max(ZOOM_MIN, zoom)) * 100) / 100;
    treeEl.style.zoom = zoom; $('zoom-label').textContent = Math.round(zoom * 100) + '%';
    store.set('zoom', zoom);
    layoutLines(); // 줌에 따라 글자 폭이 달라지므로 다시 맞춤
  }
  // 전체 트리가 (패널을 뺀) 보이는 영역에 다 들어오게
  function fitTree() {
    treeEl.style.zoom = 1;
    const ul = treeEl.firstElementChild, cs = getComputedStyle(treeEl);
    const w = ul.offsetWidth + parseFloat(cs.paddingLeft) + 64, h = ul.offsetHeight + 96;
    const open = peek.classList.contains('open'), sheet = isMobile();
    const cw = canvas.clientWidth - (open && !sheet ? peek.offsetWidth : 0);
    const ch = canvas.clientHeight - (open && sheet ? peek.offsetHeight : 0);
    zoom = Math.floor(Math.min(1, cw / w, ch / h) * 100) / 100; applyZoom();
    canvas.scrollTo({ left: 0, top: 0 });
  }
  document.querySelector('.zoom').addEventListener('click', e => {
    const z = e.target.closest('[data-zoom]')?.dataset.zoom; if (!z) return;
    if (z === 'fit') { fitTree(); return; }
    zoom = z === '+' ? zoom + 0.1 : z === '-' ? zoom - 0.1 : 1; applyZoom();
  });
  function applyFocus() {
    const b = $('focus-btn'); b.classList.toggle('on', focusOn); b.classList.toggle('off', !focusOn);
    b.textContent = focusOn ? '포커스 켬' : '포커스 끔';
  }
  // 트리 방향: 가로 / 세로 (localStorage에 저장)
  function centerRoot() { // 루트가 보이는 위치로
    if (layout === 'h') { canvas.scrollLeft = 0; canvas.scrollTop = (canvas.scrollHeight - canvas.clientHeight) / 2; }
    else { canvas.scrollTop = 0; canvas.scrollLeft = (canvas.scrollWidth - canvas.clientWidth) / 2; }
  }
  function applyLayout() {
    treeEl.classList.toggle('h', layout === 'h'); treeEl.classList.toggle('v', layout === 'v');
    $('layout-btn').textContent = layout === 'h' ? '가로 트리' : '세로 트리';
    $('layout-btn').title = layout === 'h' ? '세로 트리로 바꾸기' : '가로 트리로 바꾸기';
  }
  $('layout-btn').addEventListener('click', () => {
    layout = layout === 'h' ? 'v' : 'h'; store.set('layout', layout); applyLayout(); layoutLines();
    const el = lastSel && nodeEl(lastSel);
    if (el) { el.scrollIntoView({ block: 'center', inline: 'center' }); if (sel) revealNode(sel, 'instant'); } else centerRoot();
  });
  $('focus-btn').addEventListener('click',() => { focusOn = !focusOn; store.set('focus', focusOn); applyFocus(); renderDiagram(); });
  canvas.addEventListener('wheel', e => { if (!e.ctrlKey) return; e.preventDefault(); zoom += e.deltaY < 0 ? 0.1 : -0.1; applyZoom(); }, { passive: false });
  // 모바일: 두 손가락으로 확대, 축소
  let pinch = null;
  const dist = t => Math.hypot(t[0].clientX - t[1].clientX, t[0].clientY - t[1].clientY);
  canvas.addEventListener('touchstart', e => { if (e.touches.length === 2) pinch = { d: dist(e.touches), z: zoom }; }, { passive: true });
  canvas.addEventListener('touchmove', e => {
    if (!pinch || e.touches.length !== 2) return;
    e.preventDefault(); zoom = pinch.z * dist(e.touches) / pinch.d; applyZoom();
  }, { passive: false });
  canvas.addEventListener('touchend', e => { if (e.touches.length < 2) pinch = null; });
  let drag = null;
  canvas.addEventListener('pointerdown', e => {
    if (e.button !== 0 || e.target.closest('.node, .fold')) return;
    drag = { x: e.clientX, y: e.clientY, l: canvas.scrollLeft, t: canvas.scrollTop, touch: e.pointerType === 'touch' };
    if (drag.touch) return; // 터치는 브라우저 기본 스크롤 사용
    canvas.setPointerCapture(e.pointerId); canvas.classList.add('grabbing');
  });
  canvas.addEventListener('pointermove', e => { if (drag && !drag.touch) { canvas.scrollLeft = drag.l - (e.clientX - drag.x); canvas.scrollTop = drag.t - (e.clientY - drag.y); } });
  const endDrag = e => {
    // 끌지 않고 빈 곳을 눌렀다면 옆 패널 닫기
    if (drag && e.type === 'pointerup' && Math.hypot(e.clientX - drag.x, e.clientY - drag.y) < 5 && sel) closePeek();
    drag = null; canvas.classList.remove('grabbing');
  };
  canvas.addEventListener('pointerup', endDrag); canvas.addEventListener('pointercancel', endDrag);

  // ───────── 토스트 ─────────
  let toastTimer;
  function toast(msg) {
    toastEl.textContent = msg; toastEl.classList.add('show');
    clearTimeout(toastTimer); toastTimer = setTimeout(() => toastEl.classList.remove('show'), 2000);
  }

  // ───────── 이벤트 ─────────
  treeEl.addEventListener('click', e => {
    const fold = e.target.closest('[data-fold]'); if (fold) { toggleFold(fold.dataset.fold); return; }
    const n = e.target.closest('.node'); if (n) go(n.dataset.id, 'overview');
  });
  treeEl.addEventListener('dblclick', e => { const n = e.target.closest('.node'); if (n) go(n.dataset.id, 'read'); });
  sideTree.addEventListener('click', e => {
    const fold = e.target.closest('[data-fold]'); if (fold) { toggleFold(fold.dataset.fold); return; }
    const r = e.target.closest('.srow'); if (r) { body.classList.remove('side-open'); go(r.dataset.id); }
  });
  function onContentClick(e) {
    const box = e.currentTarget;
    const link = e.target.closest('a[href^="#"]');
    if (link) { e.preventDefault(); go(decodeURIComponent(link.getAttribute('href').slice(1))); return; } // 모드 유지한 채 이동
    const jump = e.target.closest('[data-jump]');
    if (jump) { box.querySelector('#sec-' + CSS.escape(jump.dataset.jump))?.scrollIntoView({ behavior: 'smooth', block: 'start' }); return; }
    const goEl = e.target.closest('[data-go]'); if (goEl) { go(goEl.dataset.go); return; }
    const act = e.target.closest('[data-act]')?.dataset.act;
    if (act === 'full') go(sel, 'read');
    if (act === 'close') closePeek();
    if (act === 'expand') openSide();
  }
  reader.addEventListener('click', onContentClick);
  peek.addEventListener('click', onContentClick);
  document.addEventListener('click', async e => {
    const b = e.target.closest('[data-copy]'); if (!b) return;
    try { await navigator.clipboard.writeText(b.closest('.code').querySelector('code').textContent); toast('코드를 복사했어요'); }
    catch { toast('복사하지 못했어요'); }
  });
  searchEl.addEventListener('input', rerender);
  searchEl.addEventListener('keydown', e => {
    if (e.key === 'Enter') {
      const { hits } = searchState(); const first = hits && allInOrder().find(n => hits.has(n.id));
      if (first) go(first.id); else if (hits) toast('찾는 개념이 없어요');
    }
    if (e.key === 'Escape') { searchEl.value = ''; rerender(); searchEl.blur(); }
  });
  $('brand').addEventListener('click', closePeek);
  $('tabs').addEventListener('click', e => {
    const t = e.target.closest('[data-tab]')?.dataset.tab; if (!t) return;
    if (t === 'overview') { if (mode === 'read') toOverview(); }
    else go(ROOT, 'read');
  });
  $('depth').addEventListener('click', onDepthClick);
  $('side-depth').addEventListener('click', onDepthClick);
  document.addEventListener('keydown', e => {
    if ((e.ctrlKey || e.metaKey) && e.key === '\\' && mode === 'read') { e.preventDefault(); setSideCollapsed(!body.classList.contains('side-collapsed')); return; }
    if (e.key === 'Escape' && e.target !== searchEl) {
      if (mode === 'read') toOverview();   // 전체 화면 → 트리 + 패널
      else if (sel) closePeek();           // 패널 닫기
    }
  });
  window.addEventListener('hashchange', route);

  // ───────── 암기 모드: 정의 문장 가리기 ─────────
  // 각 노트 맨 위 '> **정의**'를 가림. 눌러서 보고, 다시 누르면 가림. 화면을 다시 그리면 다시 가려짐
  function applyMemo() {
    body.classList.toggle('memo', memoOn);
    $('memo-btn').title = memoOn ? '암기 모드 끄기 (M)' : '정의 문장을 가리고 떠올려 보기 (M)';
    if (!memoOn) document.querySelectorAll('.md > blockquote.shown').forEach(b => b.classList.remove('shown'));
  }
  const toggleMemo = () => { memoOn = !memoOn; store.set('memo', memoOn); applyMemo(); toast(memoOn ? '암기 모드: 정의를 눌러서 확인해요' : '암기 모드 끔'); };
  $('memo-btn').addEventListener('click', toggleMemo);
  document.addEventListener('click', e => {
    if (!memoOn || e.target.closest('a, button')) return;
    const q = e.target.closest('.md > blockquote:first-child'); if (q) q.classList.toggle('shown');
  });
  document.addEventListener('keydown', e => {
    if ((e.key === 'm' || e.key === 'M') && !e.ctrlKey && !e.metaKey && !e.altKey && !e.target.closest('input, textarea')) toggleMemo();
  });

  // ───────── 시작 ─────────
  applyLayout(); applyZoom(); applyFocus(); applyMemo(); route();
})();
