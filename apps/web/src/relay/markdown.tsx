import type { ReactNode } from 'react';

/**
 * A tiny, safe Markdown renderer for Claude's replies and docs/architecture.md. It builds React
 * elements (never an HTML string), so any HTML in the input is shown as text. Supports paragraphs,
 * headings, (nested) lists, code fences, block quotes, rules, simple tables, inline code,
 * bold/italic/strikethrough and http(s)/mailto links.
 */
export function Markdown({ source, className }: { source: string; className?: string }) {
  return <div className={className ? `md ${className}` : 'md'}>{renderBlocks(parseBlocks(source))}</div>;
}

type Block =
  | { t: 'p'; text: string }
  | { t: 'h'; level: number; text: string }
  | { t: 'code'; lang: string; text: string }
  | { t: 'quote'; children: Block[] }
  | { t: 'hr' }
  | { t: 'list'; ordered: boolean; start: number; items: Block[][] }
  | { t: 'table'; head: string[]; rows: string[][] };

const FENCE = /^ {0,3}(```+|~~~+)\s*([\w+#.-]*)/;
const HEADING = /^ {0,3}(#{1,6})\s+(.*?)\s*#*\s*$/;
const HR = /^ {0,3}([-*_])(\s*\1){2,}\s*$/;
const LIST_ITEM = /^( *)([-*+]|\d{1,9}[.)])\s+(.*)$/;
const QUOTE = /^ {0,3}>\s?(.*)$/;
const TABLE_SEP = /^\s*\|?\s*:?-{2,}:?\s*(\|\s*:?-{2,}:?\s*)*\|?\s*$/;

const isBlank = (l: string) => l.trim() === '';

export function parseBlocks(source: string): Block[] {
  const lines = source.replace(/\r\n?/g, '\n').split('\n');
  const blocks: Block[] = [];
  let i = 0;

  while (i < lines.length) {
    const line = lines[i]!;
    if (isBlank(line)) {
      i++;
      continue;
    }

    const fence = FENCE.exec(line);
    if (fence) {
      const marker = fence[1]!;
      const body: string[] = [];
      i++;
      while (i < lines.length && !lines[i]!.trimStart().startsWith(marker)) body.push(lines[i++]!);
      i++; // closing fence (or end of input)
      blocks.push({ t: 'code', lang: fence[2] ?? '', text: body.join('\n') });
      continue;
    }

    const heading = HEADING.exec(line);
    if (heading) {
      blocks.push({ t: 'h', level: heading[1]!.length, text: heading[2]! });
      i++;
      continue;
    }

    if (HR.test(line)) {
      blocks.push({ t: 'hr' });
      i++;
      continue;
    }

    if (QUOTE.test(line)) {
      const body: string[] = [];
      while (i < lines.length && !isBlank(lines[i]!)) {
        const q = QUOTE.exec(lines[i]!);
        body.push(q ? q[1]! : lines[i]!);
        i++;
      }
      blocks.push({ t: 'quote', children: parseBlocks(body.join('\n')) });
      continue;
    }

    const item = LIST_ITEM.exec(line);
    if (item) {
      const [list, next] = parseList(lines, i);
      blocks.push(list);
      i = next;
      continue;
    }

    if (line.includes('|') && i + 1 < lines.length && TABLE_SEP.test(lines[i + 1]!)) {
      const head = splitRow(line);
      const rows: string[][] = [];
      i += 2;
      while (i < lines.length && lines[i]!.includes('|') && !isBlank(lines[i]!))
        rows.push(splitRow(lines[i++]!));
      blocks.push({ t: 'table', head, rows });
      continue;
    }

    // Paragraph: until a blank line or the start of another block.
    const text: string[] = [line.trim()];
    i++;
    while (
      i < lines.length &&
      !isBlank(lines[i]!) &&
      !FENCE.test(lines[i]!) &&
      !HEADING.test(lines[i]!) &&
      !QUOTE.test(lines[i]!) &&
      !HR.test(lines[i]!) &&
      !LIST_ITEM.test(lines[i]!)
    )
      text.push(lines[i++]!.trim());
    blocks.push({ t: 'p', text: text.join('\n') });
  }
  return blocks;
}

/** A list starting at `start`: items at the first item's indent; deeper lines belong to the item. */
function parseList(lines: string[], start: number): [Block, number] {
  const first = LIST_ITEM.exec(lines[start]!)!;
  const indent = first[1]!.length;
  const ordered = /\d/.test(first[2]!);
  const items: string[][] = [];
  let i = start;

  while (i < lines.length) {
    const line = lines[i]!;
    const m = LIST_ITEM.exec(line);
    if (m && m[1]!.length === indent && /\d/.test(m[2]!) === ordered) {
      items.push([m[3]!]);
      i++;
      continue;
    }
    if (isBlank(line)) {
      // A blank line ends the list unless the next line continues it (indented or another item).
      const next = lines[i + 1];
      const nm = next !== undefined ? LIST_ITEM.exec(next) : null;
      const continues =
        next !== undefined &&
        !isBlank(next) &&
        (leading(next) > indent ||
          (nm !== null && nm[1]!.length === indent && /\d/.test(nm[2]!) === ordered));
      if (!continues) break;
      items[items.length - 1]!.push('');
      i++;
      continue;
    }
    if (leading(line) > indent) {
      items[items.length - 1]!.push(line.slice(Math.min(leading(line), indent + 2)));
      i++;
      continue;
    }
    if (m || FENCE.test(line) || HEADING.test(line) || QUOTE.test(line)) break;
    // Lazy continuation of the item's paragraph.
    items[items.length - 1]!.push(line.trim());
    i++;
  }

  return [
    {
      t: 'list',
      ordered,
      start: ordered ? parseInt(first[2]!, 10) : 1,
      items: items.map((body) => parseBlocks(body.join('\n'))),
    },
    i,
  ];
}

const leading = (l: string) => l.length - l.trimStart().length;

function splitRow(line: string): string[] {
  return line
    .trim()
    .replace(/^\|/, '')
    .replace(/\|$/, '')
    .split('|')
    .map((c) => c.trim());
}

function renderBlocks(blocks: Block[]): ReactNode[] {
  return blocks.map((b, k) => {
    switch (b.t) {
      case 'p':
        return <p key={k}>{renderInline(b.text)}</p>;
      case 'h': {
        const H = `h${Math.min(6, b.level + 1)}` as 'h2';
        return (
          <H key={k} className={`md-h md-h${b.level}`}>
            {renderInline(b.text)}
          </H>
        );
      }
      case 'code':
        return (
          <pre key={k} className="md-code" data-lang={b.lang || undefined}>
            <code>{b.text}</code>
          </pre>
        );
      case 'quote':
        return <blockquote key={k}>{renderBlocks(b.children)}</blockquote>;
      case 'hr':
        return <hr key={k} />;
      case 'list': {
        const items = b.items.map((item, j) => <li key={j}>{renderListItem(item)}</li>);
        return b.ordered ? (
          <ol key={k} start={b.start === 1 ? undefined : b.start}>
            {items}
          </ol>
        ) : (
          <ul key={k}>{items}</ul>
        );
      }
      case 'table':
        return (
          <div key={k} className="md-table">
            <table>
              <thead>
                <tr>
                  {b.head.map((c, j) => (
                    <th key={j}>{renderInline(c)}</th>
                  ))}
                </tr>
              </thead>
              <tbody>
                {b.rows.map((r, j) => (
                  <tr key={j}>
                    {b.head.map((_, c) => (
                      <td key={c}>{renderInline(r[c] ?? '')}</td>
                    ))}
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        );
    }
  });
}

/** A tight list item (a single paragraph) renders without a <p> wrapper. */
function renderListItem(blocks: Block[]): ReactNode {
  if (blocks[0]?.t === 'p') {
    const [first, ...rest] = blocks;
    return (
      <>
        {renderInline(first.text)}
        {renderBlocks(rest)}
      </>
    );
  }
  return renderBlocks(blocks);
}

/** Only these URL schemes become links; anything else (javascript:, data:, relative) stays text. */
export function safeHref(url: string): string | null {
  const u = url.trim();
  return /^(https?:\/\/|mailto:)/i.test(u) ? u : null;
}

const INLINE =
  /(`+)([\s\S]*?[^`])\1(?!`)|\*\*(?=\S)([\s\S]*?\S)\*\*|__(?=\S)([\s\S]*?\S)__|~~(?=\S)([\s\S]*?\S)~~|\*(?=[^\s*])([\s\S]*?[^\s*])\*|(?<![\w])_(?=[^\s_])([\s\S]*?[^\s_])_(?![\w])|\[([^\]\n]+)\]\(\s*([^)\s]+)(?:\s+"[^"]*")?\s*\)|(https?:\/\/[^\s<>()]*[^\s<>().,;:!?'"])/;

export function renderInline(text: string): ReactNode[] {
  const out: ReactNode[] = [];
  let rest = text;
  let key = 0;
  while (rest) {
    const m = INLINE.exec(rest);
    if (!m) {
      pushText(out, rest, key);
      break;
    }
    if (m.index > 0) pushText(out, rest.slice(0, m.index), key++);
    const k = key++;
    if (m[1] !== undefined) {
      out.push(<code key={k}>{m[2]!.replace(/^ (.*) $/, '$1')}</code>);
    } else if (m[3] !== undefined || m[4] !== undefined) {
      out.push(<strong key={k}>{renderInline(m[3] ?? m[4]!)}</strong>);
    } else if (m[5] !== undefined) {
      out.push(<del key={k}>{renderInline(m[5])}</del>);
    } else if (m[6] !== undefined || m[7] !== undefined) {
      out.push(<em key={k}>{renderInline(m[6] ?? m[7]!)}</em>);
    } else if (m[8] !== undefined) {
      const href = safeHref(m[9]!);
      out.push(
        href ? (
          <a key={k} href={href} target="_blank" rel="noreferrer noopener" className="link">
            {renderInline(m[8])}
          </a>
        ) : (
          <span key={k}>{m[0]}</span>
        ),
      );
    } else if (m[10] !== undefined) {
      out.push(
        <a key={k} href={m[10]} target="_blank" rel="noreferrer noopener" className="link">
          {m[10]}
        </a>,
      );
    }
    rest = rest.slice(m.index + m[0].length);
  }
  return out;
}

/** Soft line breaks inside a paragraph are kept (chat replies use them deliberately). */
function pushText(out: ReactNode[], text: string, key: number) {
  const parts = text.split('\n');
  parts.forEach((p, i) => {
    if (i > 0) out.push(<br key={`${key}-br${i}`} />);
    if (p) out.push(p);
  });
}
