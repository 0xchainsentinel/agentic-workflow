import { fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import { afterEach, describe, expect, it, vi } from 'vitest';
import type { ProjectRelay, ProjectStatus } from '@control-room/shared';
import { App } from '../App';
import { minutesAgo, mockFetch, project, relay, settings } from './testing';

afterEach(() => vi.unstubAllGlobals());

const RELAY = '/api/projects/p1/relay';

function open(
  state: ProjectRelay | (() => ProjectRelay),
  extra: Record<string, unknown> = {},
  status?: ProjectStatus,
) {
  const calls = mockFetch({
    'GET /api/relay/settings': settings(),
    'GET /api/projects/p1': project(status),
    [`GET ${RELAY}`]: state,
    ...extra,
  });
  render(<App initialPath="/projects/p1/claude" />);
  return calls;
}

const started = (over: Partial<ProjectRelay> = {}) =>
  relay({
    started: true,
    prNumber: 7,
    prUrl: 'https://github.com/octo/skyrunner/pull/7',
    ...over,
  });

describe('Project Claude page', () => {
  it('explains why the relay is unavailable', async () => {
    open(relay({ available: false, reason: 'Local folder projects have no GitHub PR to use as a mailbox.' }));
    expect(await screen.findByRole('heading', { name: /isn’t available/ })).toBeInTheDocument();
    expect(screen.getByText(/Local folder projects/)).toBeInTheDocument();
    expect(screen.getByText('Unavailable')).toBeInTheDocument();
    expect(screen.getByRole('link', { name: 'Open Settings' })).toHaveAttribute('href', '/settings');
    expect(screen.queryByRole('textbox', { name: 'Message to Claude' })).toBeNull();
  });

  it('starts the relay', async () => {
    let state = relay();
    const calls = open(() => state, {
      [`POST ${RELAY}/start`]: () => (state = started()),
    });
    expect(await screen.findByText('Not started')).toBeInTheDocument();
    expect(screen.getByText(/creates the branch/)).toHaveTextContent('control-room/relay');
    expect(screen.getByRole('textbox', { name: 'Message to Claude' })).toBeDisabled();
    expect(screen.queryByRole('button', { name: 'Finalise plan' })).toBeNull();

    fireEvent.click(screen.getByRole('button', { name: 'Start relay' }));
    expect(await screen.findByRole('link', { name: /PR #7/ })).toHaveAttribute(
      'href',
      'https://github.com/octo/skyrunner/pull/7',
    );
    expect(calls.some((c) => c.method === 'POST' && c.url === `${RELAY}/start`)).toBe(true);
    // Connect panel: open (no replies yet), with the setup prompt and the repo.
    expect(screen.getByLabelText('Setup prompt')).toHaveTextContent('Subscribe to PR #7');
    expect(screen.getByText('octo/skyrunner')).toBeInTheDocument();
    expect(screen.getByRole('button', { name: 'Copy prompt' })).toBeInTheDocument();
    expect(screen.getByRole('textbox', { name: 'Message to Claude' })).toBeEnabled();
  });

  it('shows the conversation, the architecture doc, and sends with Enter', async () => {
    let state = started({
      lastReplyAt: minutesAgo(3),
      messages: [
        { id: 'm1', from: 'you', body: 'Make it <b>fast</b>', at: minutesAgo(5), requestId: 'rq1' },
        {
          id: 'm2',
          from: 'claude',
          body: 'Plan:\n\n- **Vite** app\n- `canvas` renderer',
          at: minutesAgo(3),
          requestId: 'rq1',
        },
      ],
      architecture: '# Skyrunner\n\nA canvas game.',
    });
    const calls = open(() => state, {
      [`POST ${RELAY}/messages`]: ({ body }: { body: { body: string } }) =>
        (state = {
          ...state,
          messages: [
            ...state.messages,
            { id: 'm3', from: 'you', body: body.body, at: minutesAgo(0), requestId: 'rq2' },
          ],
          pending: [
            {
              id: 'rq2',
              kind: 'chat',
              title: 'Planning message',
              createdAt: minutesAgo(0),
              commentId: 1,
              answeredAt: null,
              cancelled: false,
            },
          ],
        }),
    });

    expect(await screen.findByText('Make it <b>fast</b>')).toBeInTheDocument();
    const thread = screen.getByRole('region', { name: 'Planning chat' });
    expect(within(thread).getByText('Vite').tagName).toBe('STRONG');
    expect(within(thread).getByText('canvas').tagName).toBe('CODE');
    expect(screen.getByText('Last reply 3 min ago')).toBeInTheDocument();
    expect(screen.getByText('Connected')).toBeInTheDocument();
    const arch = screen.getByRole('region', { name: 'Architecture' });
    expect(within(arch).getByRole('heading', { name: 'Skyrunner' })).toBeInTheDocument();
    // Replies have arrived: the connect panel starts collapsed.
    expect(screen.getByText('Connect Claude').closest('details')).not.toHaveAttribute('open');

    const box = screen.getByRole('textbox', { name: 'Message to Claude' });
    fireEvent.change(box, { target: { value: 'Add a level editor' } });
    fireEvent.keyDown(box, { key: 'Enter', shiftKey: true });
    expect(calls.filter((c) => c.method === 'POST')).toHaveLength(0);
    fireEvent.keyDown(box, { key: 'Enter' });

    await waitFor(() =>
      expect(calls.find((c) => c.method === 'POST')).toEqual({
        method: 'POST',
        url: `${RELAY}/messages`,
        body: { body: 'Add a level editor' },
      }),
    );
    expect(await screen.findByText(/Claude is replying/)).toBeInTheDocument();
    expect(box).toHaveValue('');
    expect(screen.getByRole('button', { name: /1 waiting on Claude/ })).toBeInTheDocument();
  });

  it('hints that the session may be gone after two minutes without a reply, and lists pending requests', async () => {
    open(
      started({
        messages: [{ id: 'm1', from: 'you', body: 'Hello?', at: minutesAgo(4), requestId: 'rq1' }],
        pending: [
          {
            id: 'rq1',
            kind: 'chat',
            title: 'Planning message',
            createdAt: minutesAgo(4),
            commentId: 1,
            answeredAt: null,
            cancelled: false,
          },
          {
            id: 'rq2',
            kind: 'develop',
            title: 'Develop #19 Save slots',
            createdAt: minutesAgo(1),
            commentId: 2,
            answeredAt: null,
            cancelled: false,
          },
        ],
      }),
    );
    expect(await screen.findByText(/No reply yet. Is the Claude session open/)).toBeInTheDocument();
    expect(screen.getByRole('button', { name: 'Copy setup prompt' })).toBeInTheDocument();
    expect(screen.getByText('No reply for 4 min')).toBeInTheDocument();

    const pending = screen.getByRole('button', { name: /2 waiting on Claude/ });
    expect(pending).toHaveTextContent('1 agent');
    fireEvent.click(pending);
    const list = screen.getByRole('dialog', { name: 'Requests waiting on Claude' });
    expect(within(list).getByText('Develop #19 Save slots')).toBeInTheDocument();
    expect(within(list).getByText('Develop')).toBeInTheDocument();
    expect(within(list).getByText('1 min')).toBeInTheDocument();
  });

  it('finalises after confirming', async () => {
    let state = started({
      lastReplyAt: minutesAgo(1),
      messages: [
        { id: 'm1', from: 'claude', body: 'Ready when you are.', at: minutesAgo(1), requestId: 'rq1' },
      ],
    });
    const calls = open(() => state, {
      [`POST ${RELAY}/finalise`]: () => (state = { ...state, finalising: true }),
    });
    fireEvent.click(await screen.findByRole('button', { name: 'Finalise plan' }));
    const dialog = screen.getByRole('dialog', { name: 'Finalise the plan?' });
    expect(dialog).toHaveTextContent('You review them before anything starts');
    fireEvent.click(within(dialog).getByRole('button', { name: 'Finalise plan' }));
    expect(await screen.findByText('Claude is writing the plan')).toBeInTheDocument();
    expect(calls.filter((c) => c.method === 'POST').map((c) => c.url)).toEqual([`${RELAY}/finalise`]);
    expect(screen.queryByRole('dialog')).toBeNull();
    expect(screen.getByRole('button', { name: 'Finalise plan' })).toBeDisabled();
  });

  it('links to the plan once it is ready for review', async () => {
    open(
      started({ messages: [{ id: 'm1', from: 'you', body: 'Go', at: minutesAgo(1), requestId: null }] }),
      {},
      'plan_review',
    );
    expect(await screen.findByText('Plan ready for your review')).toBeInTheDocument();
    expect(screen.getByRole('link', { name: 'Review plan' })).toHaveAttribute('href', '/projects/p1/tasks');
    expect(screen.getByRole('button', { name: 'Finalise again' })).toBeEnabled();
  });

  it('does not finalise an approved plan', async () => {
    open(
      started({ messages: [{ id: 'm1', from: 'you', body: 'Go', at: minutesAgo(1), requestId: null }] }),
      {},
      'active',
    );
    expect(await screen.findByText('The plan is approved')).toBeInTheDocument();
    const btn = screen.getByRole('button', { name: 'Finalise plan' });
    expect(btn).toBeDisabled();
    expect(btn).toHaveAttribute('title', expect.stringContaining('Add task'));
  });

  it('shows relay errors', async () => {
    open(started({ error: 'GitHub said 403: Resource not accessible by personal access token' }));
    expect(await screen.findByRole('alert')).toHaveTextContent('Resource not accessible');
  });
});
