import { useState } from 'react';
import { createBrowserRouter, createMemoryRouter, Navigate, RouterProvider } from 'react-router';
import type { RouteObject } from 'react-router';
import { AppLayout } from './layouts/AppLayout';
import { ProjectLayout } from './layouts/ProjectLayout';
import { CanvasPage } from './pages/Canvas';
import { DecisionsPage } from './pages/Decisions';
import { NewProjectPage } from './pages/NewProject';
import { ProjectsPage } from './pages/Projects';
import { SettingsPage } from './pages/Settings';
import { TasksPage } from './pages/Tasks';
import { ProjectSettingsPage } from './pages/ProjectSettings';
import { LiveProvider } from './lib/live';
import { ProjectClaudePage } from './relay/ProjectClaudePage';

export const routes: RouteObject[] = [
  {
    element: <AppLayout />,
    children: [
      { index: true, element: <Navigate to="/projects" replace /> },
      { path: 'projects', element: <ProjectsPage /> },
      { path: 'new', element: <NewProjectPage /> },
      { path: 'decisions', element: <DecisionsPage /> },
      { path: 'settings', element: <SettingsPage /> },
      {
        path: 'projects/:projectId',
        element: <ProjectLayout />,
        children: [
          { index: true, element: <Navigate to="canvas" replace /> },
          { path: 'canvas', element: <CanvasPage /> },
          { path: 'tasks', element: <TasksPage /> },
          { path: 'decisions', element: <DecisionsPage /> },
          { path: 'settings', element: <ProjectSettingsPage /> },
          { path: 'claude', element: <ProjectClaudePage /> },
        ],
      },
    ],
  },
];

export function App({ initialPath }: { initialPath?: string }) {
  const [router] = useState(() =>
    initialPath ? createMemoryRouter(routes, { initialEntries: [initialPath] }) : createBrowserRouter(routes),
  );
  return (
    <LiveProvider>
      <RouterProvider router={router} />
    </LiveProvider>
  );
}
