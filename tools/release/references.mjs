import path from 'node:path';

export const HASHABLE = /\.(?:m?js|css|png|jpe?g|gif|webp|avif|ico|svg)$/i;
export const TEXT = /\.(?:html?|m?js|css|json|svg|txt|xml)$/i;
const STATIC = /\.(?:m?js|css|png|jpe?g|gif|webp|avif|ico|svg|woff2?|ttf|otf|wasm|json|pdf|mp[34]|ogg|wav)$/i;
export const isDynamicRoles = (name) => ['js/roles.js', 'js/animal-history-summary.js', 'data/animal-history.json'].includes(name);
// These assets are served by dedicated same-site/access-controlled handlers.
// Their public URLs are part of the Oracle handshake and CSP contract.
export const isProtectedStatic = (name) => ['js/oracle-gate.js', 'css/oracle-gate.css', 'js/oracle-cap-runner.js'].includes(name) || name.startsWith('vendor/cap/');
const SERVER_ALIASES = { 'oracle-assets/runner.js': 'js/oracle-cap-runner.js', 'oracle-assets/runner.html': 'oracle-cap-runner.html' };
export const sourceForReference = (name) => SERVER_ALIASES[name] || (name.startsWith('oracle-assets/') ? 'vendor/cap/' + name.slice('oracle-assets/'.length) : name);

export function localReference(value, owner, kind) {
  if (!value || /^(?:[a-z][\w+.-]*:|\/\/|#)/i.test(value) || /[\s<>]|\$\{|\\/.test(value)) return null;
  const match = value.match(/^([^?#]*)(.*)$/s);
  if (!match?.[1]) return null;
  if (!STATIC.test(match[1])) return null;
  if (kind === 'module' && !/^(?:\/|\.\.?\/)/.test(match[1])) return null;
  let pathname;
  try { pathname = decodeURIComponent(match[1].replaceAll('&amp;', '&')); }
  catch { throw new Error(`Invalid URL encoding in ${owner}: ${value}`); }
  if (pathname.startsWith('/api/') || pathname.startsWith('/uploads/')) return null;
  if (!STATIC.test(pathname)) return null;
  if (kind === 'runtime' && !/^(?:\/|\.?\/?(?:assets|js|css|data)\/)/.test(pathname)) return null;
  // Import specifiers and CSS URLs are file-relative. Browser runtime URL
  // strings are document-relative; these sites serve entry HTML at root.
  const base = kind === 'module' || kind === 'css' || kind === 'html' ? path.posix.dirname(owner) : '.';
  const target = path.posix.normalize(pathname.startsWith('/') ? pathname.slice(1) : path.posix.join(base, pathname));
  if (target === '..' || target.startsWith('../') || path.posix.isAbsolute(target)) throw new Error(`Escaping static URL in ${owner}: ${value}`);
  return { target, suffix: match[2], absolute: pathname.startsWith('/'), explicitRelative: pathname.startsWith('./'), base };
}

function attributes(text, replace) {
  return text.replace(/\b(src|href|poster|data-static-src|data-animated-src)\s*=\s*(["'])(.*?)\2/gi,
    (whole, name, quote, value) => whole.replace(`${quote}${value}${quote}`, `${quote}${replace(value, 'html')}${quote}`))
    .replace(/\bsrcset\s*=\s*(["'])(.*?)\1/gi, (whole, quote, value) => {
      if (value.trim().startsWith('data:')) return whole;
      const next = value.split(',').map((item) => item.replace(/^(\s*)(\S+)/, (_, space, url) => space + replace(url, 'html'))).join(',');
      return whole.replace(`${quote}${value}${quote}`, `${quote}${next}${quote}`);
    });
}

function css(text, replace) {
  return text.replace(/url\(\s*(?:(["'])(.*?)\1|([^\s)'";]+))\s*\)/gi,
    (whole, quote, quoted, plain) => {
      const original = quoted ?? plain;
      return whole.replace(original, replace(original, 'css'));
    }).replace(/(@import\s*)(["'])(.*?)\2/gi, (_, prefix, quote, value) => prefix + quote + replace(value, 'css') + quote);
}

// A conservative lexical walk: rewrite only unescaped string literals, static
// template URLs, and static attributes inside templates. Comments/regexes stay
// untouched. Unknown/dynamic paths keep compatibility aliases in the build.
function javascript(text, replace, warn) {
  let output = '', index = 0, expressionAllowed = true;
  while (index < text.length) {
    const start = index, char = text[index], next = text[index + 1];
    if (char === '/' && (next === '/' || next === '*')) {
      const end = next === '/' ? text.indexOf('\n', index + 2) : text.indexOf('*/', index + 2);
      index = end < 0 ? text.length : end + (next === '/' ? 0 : 2);
    } else if (char === '/' && expressionAllowed) {
      index++;
      let bracket = false;
      while (index < text.length) {
        const c = text[index++];
        if (c === '\\') index++;
        else if (c === '[') bracket = true;
        else if (c === ']') bracket = false;
        else if (c === '/' && !bracket) break;
        else if (c === '\n') break;
      }
      while (/[a-z]/i.test(text[index] || '0')) index++;
      expressionAllowed = false;
    } else if (char === '"' || char === "'" || char === '`') {
      index++;
      while (index < text.length) {
        if (text[index] === '\\') index += 2;
        else if (text[index++] === char) break;
      }
      const raw = text.slice(start + 1, index - 1);
      let value = raw;
      if (!raw.includes('\\')) {
        const before = text.slice(Math.max(0, start - 180), start);
        const after = text.slice(index, index + 80);
        const module = /(?:\bfrom\s*|\bimport\s*(?:\(\s*)?)$/.test(before) || /\bnew\s+URL\(\s*$/.test(before) && /^\s*,\s*import\.meta\.url/.test(after);
        if (raw.includes('${')) {
          if (/(?:assets|js|css)\//.test(raw)) warn('dynamic static URL uses compatibility aliases');
          value = attributes(raw, (url) => replace(url, 'runtime'));
        } else {
          value = replace(raw, module ? 'module' : 'runtime');
          value = attributes(value, (url) => replace(url, 'runtime'));
          value = css(value, (url) => replace(url, 'runtime'));
        }
      }
      output += text.slice(start, start + 1) + value + text.slice(index - 1, index);
      expressionAllowed = false;
      continue;
    } else if (/[a-zA-Z_$]/.test(char)) {
      index++;
      while (/[\w$]/.test(text[index] || '-')) index++;
      expressionAllowed = /^(?:return|throw|case|delete|void|typeof|instanceof|in|of|yield|await|new)$/.test(text.slice(start, index));
    } else {
      index++;
      if (!/\s/.test(char)) expressionAllowed = !/[\w\])}]/.test(char);
    }
    output += text.slice(start, index);
  }
  return output;
}

export function rewriteText(owner, text, visit, warn = () => {}) {
  const replace = (value, kind) => {
    const reference = localReference(value, owner, kind);
    if (!reference || isDynamicRoles(reference.target)) return value;
    const target = sourceForReference(reference.target);
    const mapped = visit(target, { owner, value, kind, serverAlias: target !== reference.target });
    if (target !== reference.target) return value;
    if (!mapped) return value;
    let url = reference.absolute ? '/' + mapped : path.posix.relative(reference.base, mapped);
    if (reference.explicitRelative && !url.startsWith('.')) url = './' + url;
    return url + reference.suffix;
  };
  if (/\.css$/i.test(owner)) return css(text, replace);
  if (/\.m?js$/i.test(owner)) return javascript(text, replace, warn);
  if (/\.html?$/i.test(owner)) {
    const blocks = [];
    // Avoid interpreting HTML-looking strings inside an inline script twice.
    let next = text.replace(/(<script\b[^>]*>)([\s\S]*?)(<\/script>)/gi, (_, open, body, close) => {
      const marker = `__ZOO_RELEASE_SCRIPT_${blocks.length}__`;
      blocks.push(javascript(body, replace, warn));
      return open + marker + close;
    });
    next = attributes(next, replace);
    next = next.replace(/\bstyle\s*=\s*(["'])(.*?)\1/gi, (whole, quote, body) => whole.replace(`${quote}${body}${quote}`, `${quote}${css(body, replace)}${quote}`));
    next = next.replace(/(<style\b[^>]*>)([\s\S]*?)(<\/style>)/gi, (_, open, body, close) => open + css(body, replace) + close);
    return next.replace(/__ZOO_RELEASE_SCRIPT_(\d+)__/g, (_, index) => blocks[Number(index)]);
  }
  return text;
}
