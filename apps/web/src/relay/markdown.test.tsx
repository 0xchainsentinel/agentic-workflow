import { render } from '@testing-library/react';
import { describe, expect, it } from 'vitest';
import { Markdown, safeHref } from './markdown';

const html = (source: string) => render(<Markdown source={source} />).container.firstElementChild!;

describe('Markdown', () => {
  it('escapes HTML instead of rendering it', () => {
    const el = html('<img src=x onerror="alert(1)"> **<script>alert(2)</script>**\n\n<b>hi</b>');
    expect(el.querySelector('img')).toBeNull();
    expect(el.querySelector('script')).toBeNull();
    expect(el.querySelector('b')).toBeNull();
    expect(el.textContent).toContain('<img src=x onerror="alert(1)">');
    expect(el.querySelector('strong')?.textContent).toBe('<script>alert(2)</script>');
  });

  it('only links http(s) and mailto URLs', () => {
    const el = html('[ok](https://example.com) [bad](javascript:alert(1)) [data](data:text/html,x)');
    const links = el.querySelectorAll('a');
    expect(links).toHaveLength(1);
    expect(links[0]).toHaveAttribute('href', 'https://example.com');
    expect(links[0]).toHaveAttribute('rel', 'noreferrer noopener');
    expect(el.textContent).toContain('[bad](javascript:alert(1))');
    expect(safeHref(' JavaScript:alert(1)')).toBeNull();
    expect(safeHref('mailto:a@b.c')).toBe('mailto:a@b.c');
  });

  it('renders paragraphs, headings, lists and nested lists', () => {
    const el = html(
      '# Architecture\n\nFirst line\nsecond line.\n\n- one\n- two\n  - two.a\n- three\n\n1. first\n2. second',
    );
    expect(el.querySelector('h2')?.textContent).toBe('Architecture');
    expect(el.querySelectorAll('p')[0]?.innerHTML).toBe('First line<br>second line.');
    const ul = el.querySelector('ul')!;
    expect(ul.children).toHaveLength(3);
    expect(ul.querySelector('li ul li')?.textContent).toBe('two.a');
    const ol = el.querySelector('ol')!;
    expect([...ol.children].map((li) => li.textContent)).toEqual(['first', 'second']);
  });

  it('renders code fences verbatim and inline formatting', () => {
    const el = html(
      'Use `npm test` and *care*, **bold**, _also em_.\n\n```ts\nconst a = 1 < 2 && "<b>";\n- not a list\n```',
    );
    expect(el.querySelector('p code')?.textContent).toBe('npm test');
    expect([...el.querySelectorAll('em')].map((e) => e.textContent)).toEqual(['care', 'also em']);
    expect(el.querySelector('strong')?.textContent).toBe('bold');
    const pre = el.querySelector('pre')!;
    expect(pre).toHaveAttribute('data-lang', 'ts');
    expect(pre.textContent).toBe('const a = 1 < 2 && "<b>";\n- not a list');
    expect(el.querySelector('ul')).toBeNull();
  });

  it('keeps snake_case words and renders tables and quotes', () => {
    const el = html('Call save_plan_now here.\n\n| A | B |\n|---|---|\n| 1 | `x` |\n\n> quoted');
    expect(el.querySelector('em')).toBeNull();
    expect(el.querySelectorAll('th')).toHaveLength(2);
    expect(el.querySelector('td code')?.textContent).toBe('x');
    expect(el.querySelector('blockquote')?.textContent).toBe('quoted');
  });
});
