import { fireEvent, render, screen, waitFor } from '@testing-library/react';
import { afterEach, describe, expect, it, vi } from 'vitest';
import type { Decision } from '@control-room/shared';
import { App } from '../App';

const decision: Decision = {
  id: 'dec1',
  projectId: 'p1',
  taskId: 't1',
  agentId: 'a1',
  kind: 'question',
  from: 'Nova',
  ref: 'task #19',
  title: 'Keep the original 4:3 aspect ratio?',
  context: 'The levels were designed for 4:3.',
  options: [
    { label: 'Keep 4:3', detail: 'Letterbox on wide screens.', action: 'answer' },
    { label: 'Stretch to 16:9', detail: '', action: 'answer' },
  ],
  recommended: 0,
  status: 'open',
  answer: null,
  createdAt: new Date().toISOString(),
  answeredAt: null,
};

function mockApi() {
  const posts: { url: string; body: unknown }[] = [];
  vi.stubGlobal(
    'fetch',
    vi.fn(async (url: string, init?: RequestInit) => {
      if (init?.method === 'POST') {
        posts.push({ url, body: JSON.parse(String(init.body)) });
        return new Response(JSON.stringify({ ...decision, status: 'answered' }));
      }
      if (url.startsWith('/api/decisions')) return new Response(JSON.stringify([decision]));
      if (url === '/api/projects') return new Response(JSON.stringify([{ id: 'p1', name: 'Skyrunner' }]));
      if (url === '/api/overview') return new Response(JSON.stringify({ decisionsOpen: 1 }));
      return new Response('{}');
    }),
  );
  return posts;
}

afterEach(() => vi.unstubAllGlobals());

describe('Decisions page', () => {
  it('preselects the recommended option and sends your choice with a note', async () => {
    const posts = mockApi();
    render(<App initialPath="/decisions" />);
    expect(await screen.findByRole('heading', { name: decision.title, level: 1 })).toBeInTheDocument();
    expect(screen.getByRole('radio', { name: /Keep 4:3/ })).toBeChecked();
    expect(screen.getByText('Recommended')).toBeInTheDocument();

    fireEvent.click(screen.getByRole('radio', { name: /Stretch to 16:9/ }));
    fireEvent.change(screen.getByRole('textbox', { name: /Note for the agent/ }), {
      target: { value: 'Wide screens matter more' },
    });
    fireEvent.click(screen.getByRole('button', { name: 'Send decision' }));
    await waitFor(() => expect(posts).toHaveLength(1));
    expect(posts[0]).toEqual({
      url: '/api/decisions/dec1/answer',
      body: { optionIndex: 1, note: 'Wide screens matter more' },
    });
  });
});
