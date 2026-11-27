export type CodeLanguage =
  | 'json'
  | 'yaml'
  | 'bash'
  | 'python'
  | 'typescript'
  | 'javascript'
  | 'toml'
  | 'env'
  | 'sql'
  | 'dockerfile'
  | 'markdown'
  | 'diff'
  | 'text';

export interface Token {
  text: string;
  cls?: string;
}

type Rule = [RegExp, string | ((match: RegExpExecArray) => Token[])];

const MAX_HIGHLIGHT_CHARS = 200_000;

const STRING_DQ = /"(?:[^"\\]|\\.)*"?/y;
const STRING_SQ = /'(?:[^'\\]|\\.)*'?/y;
const NUMBER = /-?\b\d+(?:\.\d+)?(?:[eE][+-]?\d+)?\b/y;

const KEYWORDS_PY =
  /\b(?:and|as|assert|async|await|break|class|continue|def|del|elif|else|except|False|finally|for|from|global|if|import|in|is|lambda|None|nonlocal|not|or|pass|raise|return|True|try|while|with|yield)\b/y;
const KEYWORDS_TS =
  /\b(?:abstract|as|async|await|break|case|catch|class|const|continue|default|delete|do|else|enum|export|extends|false|finally|for|from|function|if|implements|import|in|instanceof|interface|let|new|null|of|private|protected|public|readonly|return|static|super|switch|this|throw|true|try|type|typeof|undefined|var|void|while|yield)\b/y;
const KEYWORDS_SQL =
  /\b(?:select|from|where|and|or|not|insert|into|values|update|set|delete|join|left|right|inner|outer|on|group|by|order|limit|offset|as|in|is|null|like|ilike|between|having|distinct|count|returning|create|table|alter|drop|asc|desc)\b/iy;
const KEYWORDS_SH =
  /\b(?:export|if|then|else|fi|for|in|do|done|case|esac|while|function|return|echo|cd|set|unset|local)\b/y;
const KEYWORDS_DOCKER =
  /^\s*(?:FROM|RUN|CMD|COPY|ADD|ENV|ARG|WORKDIR|EXPOSE|ENTRYPOINT|USER|LABEL|HEALTHCHECK|VOLUME)\b/iy;

const RULES: Partial<Record<CodeLanguage, Rule[]>> = {
  json: [
    [/"(?:[^"\\]|\\.)*"(?=\s*:)/y, 'tok-key'],
    [STRING_DQ, 'tok-str'],
    [NUMBER, 'tok-num'],
    [/\b(?:true|false|null)\b/y, 'tok-bool'],
    [/[{}[\],:]/y, 'tok-punct'],
  ],
  python: [
    [/#.*/y, 'tok-comment'],
    [/[rbfu]{0,2}"""[\s\S]*?(?:"""|$)/y, 'tok-str'],
    [/[rbfu]{0,2}(?:"(?:[^"\\]|\\.)*"?|'(?:[^'\\]|\\.)*'?)/y, 'tok-str'],
    [/@[\w.]+/y, 'tok-var'],
    [KEYWORDS_PY, 'tok-kw'],
    [NUMBER, 'tok-num'],
    [/[()[\]{}:,.=]/y, 'tok-punct'],
  ],
  typescript: [
    [/\/\/.*/y, 'tok-comment'],
    [/\/\*[\s\S]*?(?:\*\/|$)/y, 'tok-comment'],
    [STRING_DQ, 'tok-str'],
    [STRING_SQ, 'tok-str'],
    [/`(?:[^`\\]|\\.)*`?/y, 'tok-str'],
    [KEYWORDS_TS, 'tok-kw'],
    [NUMBER, 'tok-num'],
    [/[()[\]{}:;,.=<>]/y, 'tok-punct'],
  ],
  bash: [
    [/#.*/y, 'tok-comment'],
    [STRING_DQ, 'tok-str'],
    [STRING_SQ, 'tok-str'],
    [/\$\{[^}]*\}|\$\w+/y, 'tok-var'],
    [/(?<=\s|^)--?[\w-]+/y, 'tok-key'],
    [KEYWORDS_SH, 'tok-kw'],
    [/[|&;\\]/y, 'tok-punct'],
  ],
  env: [
    [/#.*/y, 'tok-comment'],
    [/^[A-Z_][A-Z0-9_]*(?==)/y, 'tok-key'],
    [/=/y, 'tok-punct'],
    [STRING_DQ, 'tok-str'],
  ],
  toml: [
    [/#.*/y, 'tok-comment'],
    [/^\s*\[[^\]]*\]/y, 'tok-kw'],
    [/^\s*[\w.-]+(?=\s*=)/y, 'tok-key'],
    [STRING_DQ, 'tok-str'],
    [STRING_SQ, 'tok-str'],
    [/\b(?:true|false)\b/y, 'tok-bool'],
    [NUMBER, 'tok-num'],
    [/[=[\]{},]/y, 'tok-punct'],
  ],
  sql: [
    [/--.*/y, 'tok-comment'],
    [STRING_SQ, 'tok-str'],
    [/:\w+|\$\d+|%\(\w+\)s/y, 'tok-var'],
    [KEYWORDS_SQL, 'tok-kw'],
    [NUMBER, 'tok-num'],
    [/[(),;*=<>]/y, 'tok-punct'],
  ],
  dockerfile: [
    [/#.*/y, 'tok-comment'],
    [KEYWORDS_DOCKER, 'tok-kw'],
    [STRING_DQ, 'tok-str'],
    [/\$\{[^}]*\}|\$\w+/y, 'tok-var'],
  ],
  diff: [
    [/^\+.*/y, 'tok-str'],
    [/^-.*/y, 'tok-var'],
    [/^@@.*/y, 'tok-kw'],
  ],
};
RULES.javascript = RULES.typescript;

const YAML_VALUE_RULES: Rule[] = [
  [/(?<=\s|^)#.*/y, 'tok-comment'],
  [STRING_DQ, 'tok-str'],
  [STRING_SQ, 'tok-str'],
  [/\b(?:true|false|null|yes|no|on|off)\b(?=\s*(?:#|$))/iy, 'tok-bool'],
  [/-?\b\d+(?:\.\d+)?\b(?=\s*(?:#|$))/y, 'tok-num'],
  [/[&*][\w-]+/y, 'tok-var'],
  [/[|>][-+]?(?=\s*$)/y, 'tok-punct'],
  [/[[\]{},]/y, 'tok-punct'],
];

export function highlight(code: string, language: CodeLanguage): Token[][] {
  const lines = code.replace(/\r\n?/g, '\n').split('\n');
  if (code.length > MAX_HIGHLIGHT_CHARS || language === 'text' || language === 'markdown') {
    return lines.map((line) => [{ text: line }]);
  }
  if (language === 'yaml') return lines.map(highlightYamlLine);
  const rules = RULES[language];
  if (!rules) return lines.map((line) => [{ text: line }]);
  return lines.map((line) => tokenize(line, rules));
}

function highlightYamlLine(line: string): Token[] {
  const tokens: Token[] = [];
  const comment = /^\s*#.*$/.exec(line);
  if (comment) return [{ text: line, cls: 'tok-comment' }];
  const key = /^(\s*)(-\s+)?((?:"[^"]*"|'[^']*'|[^\s:#'"][^:#]*?))(:)(?=\s|$)/.exec(line);
  let rest = line;
  if (key) {
    if (key[1]) tokens.push({ text: key[1] });
    if (key[2]) tokens.push({ text: key[2], cls: 'tok-punct' });
    tokens.push({ text: key[3], cls: 'tok-key' });
    tokens.push({ text: key[4], cls: 'tok-punct' });
    rest = line.slice(key[0].length);
  } else {
    const dash = /^(\s*)(-)(\s|$)/.exec(line);
    if (dash) {
      if (dash[1]) tokens.push({ text: dash[1] });
      tokens.push({ text: dash[2], cls: 'tok-punct' });
      rest = line.slice(dash[1].length + 1);
    }
  }
  return tokens.concat(tokenize(rest, YAML_VALUE_RULES));
}

function tokenize(line: string, rules: Rule[]): Token[] {
  const tokens: Token[] = [];
  let plain = '';
  let pos = 0;
  outer: while (pos < line.length) {
    for (const [regex, cls] of rules) {
      regex.lastIndex = pos;
      const match = regex.exec(line);
      if (match && match[0].length > 0) {
        if (plain) {
          tokens.push({ text: plain });
          plain = '';
        }
        if (typeof cls === 'string') tokens.push({ text: match[0], cls });
        else tokens.push(...cls(match));
        pos += match[0].length;
        continue outer;
      }
    }
    plain += line[pos];
    pos++;
  }
  if (plain) tokens.push({ text: plain });
  return tokens;
}

export function languageFromPath(path: string): CodeLanguage {
  const lower = path.toLowerCase();
  if (lower.endsWith('dockerfile') || lower.includes('dockerfile.')) return 'dockerfile';
  const ext = lower.split('.').pop() ?? '';
  switch (ext) {
    case 'py':
      return 'python';
    case 'ts':
    case 'tsx':
    case 'mts':
      return 'typescript';
    case 'js':
    case 'mjs':
    case 'cjs':
      return 'javascript';
    case 'json':
      return 'json';
    case 'yaml':
    case 'yml':
      return 'yaml';
    case 'toml':
      return 'toml';
    case 'sh':
    case 'bash':
      return 'bash';
    case 'sql':
      return 'sql';
    case 'md':
      return 'markdown';
    case 'env':
    case 'example':
      return lower.includes('.env') ? 'env' : 'text';
    default:
      return 'text';
  }
}
