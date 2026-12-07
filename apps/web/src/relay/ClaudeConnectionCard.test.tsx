import { fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { App } from '../App';
import { ClaudeConnectionCard, parseLogins } from './ClaudeConnectionCard';
import { mockFetch, project, settings } from './testing';

afterEach(() => vi.unstubAllGlobals());

describe('ClaudeConnectionCard', () => {
  it('switches to the relay and saves with the extra reply authors', async () => {
    let current = settings({ connection: 'direct' });
    const calls = mockFetch({
      'GET /api/relay/settings': () => current,
      'PUT /api/relay/settings': ({ body }) => (current = { ...current, ...(body as object) }),
    });
    render(<ClaudeConnectionCard />);

    const direct = await screen.findByRole('radio', { name: /Direct login/ });
    expect(direct).toBeChecked();
    expect(screen.getByRole('button', { name: 'Save' })).toBeDisabled();
    expect(screen.queryByLabelText('Accept replies from')).toBeNull();

    fireEvent.click(screen.getByRole('radio', { name: /Relay: Claude on the web/ }));
    expect(screen.getByText('@octo')).toBeInTheDocument();
    expect(screen.getByText(/token owner · always accepted/)).toBeInTheDocument();
    fireEvent.change(screen.getByLabelText('Accept replies from'), {
      target: { value: '@helper, octo\nother-bot helper' },
    });
    fireEvent.click(screen.getByRole('button', { name: 'Save' }));

    await waitFor(() => expect(screen.getByRole('status')).toHaveTextContent('Saved'));
    const put = calls.find((c) => c.method === 'PUT');
    expect(put?.body).toEqual({ connection: 'relay', replyAuthors: ['helper', 'other-bot'] });
    expect(screen.getByRole('radio', { name: /Relay: Claude on the web/ })).toBeChecked();
    expect(screen.getByLabelText('Accept replies from')).toHaveValue('helper, other-bot');
    expect(screen.getByRole('button', { name: 'Save' })).toBeDisabled();
  });

  it('warns that the relay needs live GitHub with a token', async () => {
    mockFetch({ 'GET /api/relay/settings': settings({ githubLive: false, githubLogin: null }) });
    render(<ClaudeConnectionCard />);
    const alert = await screen.findByRole('alert');
    expect(alert).toHaveTextContent('GITHUB_MODE=live');
    expect(alert).toHaveTextContent('GITHUB_TOKEN');
    expect(screen.getByText('Relay · needs GitHub')).toBeInTheDocument();
  });

  it('shows the server error when saving fails', async () => {
    mockFetch({
      'GET /api/relay/settings': settings({ connection: 'direct' }),
      'PUT /api/relay/settings': () => new Response(JSON.stringify({ error: 'Nope' }), { status: 400 }),
    });
    render(<ClaudeConnectionCard />);
    fireEvent.click(await screen.findByRole('radio', { name: /Relay/ }));
    fireEvent.click(screen.getByRole('button', { name: 'Save' }));
    expect(await screen.findByText('Nope')).toBeInTheDocument();
  });

  it('is rendered on the Settings page', async () => {
    mockFetch({
      'GET /api/relay/settings': settings(),
      'GET /api/settings': {
        telegramBotToken: '',
        telegramChatId: '',
        appUrl: '',
        github: { mode: 'live', tokenConfigured: true },
        providerOverride: '',
        telegram: { enabled: false },
      },
    });
    render(<App initialPath="/settings" />);
    const card = await screen.findByRole('form', { name: /Claude connection/ });
    expect(within(card).getByRole('radio', { name: /Relay/ })).toBeChecked();
  });

  it('parses logins from commas, spaces and lines', () => {
    expect(parseLogins(' a, @b\n\nc;a  B ')).toEqual(['a', 'b', 'c']);
  });
});

describe('Claude tab', () => {
  it('is only shown in relay mode', async () => {
    mockFetch({
      'GET /api/relay/settings': settings({ connection: 'direct' }),
      'GET /api/projects/p1': project(),
    });
    render(<App initialPath="/projects/p1/tasks" />);
    await screen.findByRole('link', { name: 'Tasks' });
    await waitFor(() => expect(fetch).toHaveBeenCalledWith('/api/relay/settings', expect.anything()));
    expect(screen.queryByRole('link', { name: 'Claude' })).toBeNull();
  });

  it('links to the project’s Claude page in relay mode', async () => {
    mockFetch({ 'GET /api/relay/settings': settings(), 'GET /api/projects/p1': project() });
    render(<App initialPath="/projects/p1/tasks" />);
    const tabs = await screen.findByRole('navigation', { name: 'Views' });
    expect(await within(tabs).findByRole('link', { name: 'Claude' })).toHaveAttribute(
      'href',
      '/projects/p1/claude',
    );
  });
});
