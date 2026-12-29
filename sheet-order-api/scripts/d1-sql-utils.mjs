/**
 * Pure SQL literal & parameter-inlining helpers for remote Cloudflare D1 CLI execution.
 * Supports both positional (`?`) and 1-based numbered (`?1`, `?2`) SQLite placeholders
 * while leaving `?` inside single-quoted SQL string literals untouched.
 */

export function formatSqlLiteral(value) {
  if (value === null || value === undefined) return 'NULL';
  if (typeof value === 'boolean') return value ? '1' : '0';
  if (typeof value === 'number') {
    if (!Number.isFinite(value)) throw new Error(`Non-finite SQL number: ${value}`);
    return String(value);
  }
  const str = String(value);
  if (str.includes('\0')) {
    throw new Error('SQL string parameter contains NUL byte');
  }
  return `'${str.replace(/'/g, "''")}'`;
}

export function inlineSqlParams(sql, values = []) {
  let out = '';
  let inSingleQuote = false;
  let posIndex = 0;

  for (let i = 0; i < sql.length; i++) {
    const ch = sql[i];
    if (inSingleQuote) {
      out += ch;
      if (ch === "'") {
        if (sql[i + 1] === "'") {
          out += "'";
          i++;
        } else {
          inSingleQuote = false;
        }
      }
      continue;
    }

    if (ch === "'") {
      inSingleQuote = true;
      out += ch;
      continue;
    }

    if (ch === '?') {
      let j = i + 1;
      while (j < sql.length && sql[j] >= '0' && sql[j] <= '9') j++;
      if (j > i + 1) {
        const idx = Number(sql.slice(i + 1, j)) - 1;
        if (idx < 0 || idx >= values.length) {
          throw new Error(`Missing SQL parameter ?${idx + 1}`);
        }
        out += formatSqlLiteral(values[idx]);
        i = j - 1;
      } else {
        if (posIndex >= values.length) {
          throw new Error(`Missing positional SQL parameter #${posIndex + 1}`);
        }
        out += formatSqlLiteral(values[posIndex++]);
      }
      continue;
    }

    out += ch;
  }

  return out;
}
