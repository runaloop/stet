/**
 * A node of the tree the tree-sitter CLI printed: its kind, the field it fills in its parent, where it is. Rows and
 * columns are 0-based; a column is a byte offset into the line, as tree-sitter counts them.
 */
export interface Node {
  kind: string;
  field?: string;
  sl: number;
  sc: number;
  el: number;
  ec: number;
  /** Offsets into the UTF-8 bytes of the file. */
  start: number;
  end: number;
  children: Node[];
  parent: Node | null;
}

export interface Tree {
  root: Node | null;
  /** ERROR, MISSING and UNEXPECTED nodes: a file that does not parse still has a tree. */
  errors: number;
}

const decoder = new TextDecoder();

/** Where each line starts in the UTF-8 bytes of a file. */
export function lineStarts(bytes: Uint8Array): number[] {
  const out = [0];
  for (let i = 0; i < bytes.length; i++) if (bytes[i] === 10) out.push(i + 1);
  return out;
}

/** The text of a node, cut from the file's bytes. */
export const textOf = (bytes: Uint8Array, n: Node): string => decoder.decode(bytes.subarray(n.start, n.end));

export function walk(n: Node, visit: (n: Node) => void): void {
  visit(n);
  for (const c of n.children) walk(c, visit);
}

const isDelim = (c: number) => c === 40 || c === 41 || c === 91 || c === 93 || c === 32 || c === 9 || c === 10 || c === 13;

/**
 * Reads the default output of `tree-sitter parse`: one named node per list, `(kind [row, col] - [row, col] …)`, a
 * field before a child (`name: (identifier …)`), and `(MISSING kind)` / `(UNEXPECTED 'x')` where the parser gave up.
 * Anonymous tokens are not printed. What follows the root, a summary line for a file with errors, is not read.
 */
export function readTree(text: string, starts: number[]): Tree {
  let i = 0;
  let field: string | undefined;
  let errors = 0;
  let root: Node | null = null;
  const stack: Node[] = [];
  const end = text.length;
  const at = (s: number) => starts[s] ?? 0;
  while (i < end) {
    const c = text.charCodeAt(i);
    if (c === 40) {
      let j = i + 1;
      while (j < end && !isDelim(text.charCodeAt(j))) j++;
      let kind = text.slice(i + 1, j);
      i = j;
      while (i < end && (text.charCodeAt(i) === 32 || text.charCodeAt(i) === 10)) i++;
      // `(MISSING ";")`, `(UNEXPECTED 'x')`: the kind is two tokens, and the second may be a bracket or a quote, in
      // quotes of its own
      if ((kind === "MISSING" || kind === "UNEXPECTED") && i < end && text[i] !== "[" && text[i] !== ")") {
        j = i + 1;
        if (text[i] === '"' || text[i] === "'") {
          while (j < end && text[j] !== text[i]) j += text[j] === "\\" ? 2 : 1;
          j++;
        } else while (j < end && !isDelim(text.charCodeAt(j))) j++;
        kind += " " + text.slice(i, j);
        i = j;
        while (i < end && (text.charCodeAt(i) === 32 || text.charCodeAt(i) === 10)) i++;
      }
      const node: Node = { kind, field, sl: 0, sc: 0, el: 0, ec: 0, start: 0, end: 0, children: [], parent: null };
      field = undefined;
      if (text[i] === "[") {
        let k = i;
        // `[row, col] - [row, col]`: each number is read where the next digit is
        const num = () => {
          while (k < end && !(text.charCodeAt(k) >= 48 && text.charCodeAt(k) <= 57)) k++;
          let v = 0;
          while (k < end && text.charCodeAt(k) >= 48 && text.charCodeAt(k) <= 57) v = v * 10 + (text.charCodeAt(k++) - 48);
          return v;
        };
        node.sl = num();
        node.sc = num();
        node.el = num();
        node.ec = num();
        i = k;
      }
      if (node.kind === "ERROR" || node.kind.startsWith("MISSING") || node.kind.startsWith("UNEXPECTED")) errors++;
      node.start = at(node.sl) + node.sc;
      node.end = at(node.el) + node.ec;
      const top = stack[stack.length - 1];
      if (top) {
        node.parent = top;
        top.children.push(node);
      } else if (!root) root = node;
      stack.push(node);
      continue;
    }
    if (c === 41) {
      stack.pop();
      i++;
      if (root && stack.length === 0) break;
      continue;
    }
    if ((c >= 65 && c <= 90) || (c >= 97 && c <= 122) || c === 95) {
      let j = i + 1;
      while (j < end && j - i < 64 && text.charCodeAt(j) !== 58) j++;
      if (j < end && text[j] === ":") {
        field = text.slice(i, j);
        i = j + 1;
        continue;
      }
    }
    i++;
  }
  return { root, errors };
}
