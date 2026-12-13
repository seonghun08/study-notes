// Java 코드 색상 (IntelliJ 기본 테마 규칙: 키워드, 문자열, 숫자, 주석, 어노테이션, 필드, 메서드 선언)
// 사용: Highlight.java(code) → 색상 span이 들어간 HTML
window.Highlight = (() => {
  const esc = s => String(s).replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;');

  const JAVA_KW = new Set(('abstract assert boolean break byte case catch char class const continue default do double else enum extends final finally float for goto if implements import instanceof int interface long native new package private protected public return short static strictfp super switch synchronized this throw throws transient try void volatile while var record yield sealed permits true false null').split(' '));
  const DECL_PREV = new Set(['void', 'boolean', 'byte', 'char', 'short', 'int', 'long', 'float', 'double', 'var']);
  function hlJava(code) {
    // 필드: 접근제어자/static/final로 시작하는 선언에서 이름 수집
    const fields = new Set();
    for (const m of code.matchAll(/\b(?:private|protected|public|static|final)\s+(?:(?:static|final|volatile|transient)\s+)*[\w$<>\[\],.? ]+?\s+([A-Za-z_$][\w$]*)\s*(?==[^=]|;)/g)) fields.add(m[1]);
    const re = /(\/\/[^\n]*|\/\*[\s\S]*?\*\/)|("(?:\\.|[^"\\\n])*"|'(?:\\.|[^'\\\n])+')|(@[A-Za-z_]\w*)|\b(0[xX][\da-fA-F_]+[lL]?|\d[\d_]*(?:\.\d+)?(?:[eE][+-]?\d+)?[lLfFdD]?)\b|([A-Za-z_$][\w$]*)/g;
    let out = '', last = 0, prev = '', m;
    while ((m = re.exec(code))) {
      const gap = code.slice(last, m.index);
      out += esc(gap);
      if (gap.trim()) prev = gap.trim().slice(-1);
      const [tok, cmt, str, ann, num, id] = m;
      if (cmt) out += `<span class="c">${esc(tok)}</span>`;
      else if (str) { out += `<span class="s">${esc(tok)}</span>`; prev = '"'; }
      else if (ann) { out += `<span class="a">${esc(tok)}</span>`; prev = '@'; }
      else if (num) { out += `<span class="n">${esc(tok)}</span>`; prev = '0'; }
      else if (id) {
        const next = code.slice(re.lastIndex).match(/^\s*(\S)/)?.[1];
        const prevIsType = DECL_PREV.has(prev) || prev === '>' || prev === ']' || (/^[A-Za-z_$]/.test(prev) && !JAVA_KW.has(prev));
        if (JAVA_KW.has(id)) out += `<span class="k">${tok}</span>`;
        else if (next === '(' && prevIsType) out += `<span class="m">${tok}</span>`;   // 메서드 선언
        else if (fields.has(id) && next !== '(') out += `<span class="f">${tok}</span>`; // 필드
        else out += tok;
        prev = id;
      }
      last = re.lastIndex;
    }
    return out + esc(code.slice(last));
  }

  return { java: hlJava };
})();