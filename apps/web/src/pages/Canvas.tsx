import { useEffect, useMemo, useState } from 'react';
import { Link } from 'react-router';
import {
  Background,
  BackgroundVariant,
  ReactFlow,
  ReactFlowProvider,
  useReactFlow,
  type Edge,
} from '@xyflow/react';
import '@xyflow/react/dist/base.css';
import type { Tone } from '@control-room/shared';
import { buildGraph, type PanelInfo } from '../canvas/graph';
import { FlowNode, type FlowNodeType } from '../canvas/FlowNode';
import { CloseIcon, FitIcon, ZoomInIcon, ZoomOutIcon } from '../components/icons';
import { useProject } from '../layouts/ProjectLayout';
import { PlanBanner } from '../components/PlanBanner';
import { money } from '../lib/format';

const nodeTypes = { cr: FlowNode };

export function CanvasPage() {
  return (
    <ReactFlowProvider>
      <CanvasInner />
    </ReactFlowProvider>
  );
}

function CanvasInner() {
  const { detail, base } = useProject();
  const [sel, setSel] = useState<string | null>(null);
  const graph = useMemo(() => buildGraph(detail, base), [detail, base]);
  const flow = useReactFlow();

  const nodes: FlowNodeType[] = useMemo(
    () =>
      graph.nodes.map((n) => ({
        id: n.id,
        type: 'cr',
        position: { x: n.x, y: n.y },
        data: { ...n, selected: n.id === sel, onPick: setSel },
        draggable: false,
        selectable: false,
      })),
    [graph, sel],
  );

  const edges: Edge[] = useMemo(
    () =>
      graph.edges.map((e) => ({
        id: e.id,
        source: e.source,
        target: e.target,
        sourceHandle: e.sourceHandle,
        targetHandle: e.targetHandle,
        type: e.variant === 'sub' ? 'straight' : 'default',
        label: e.label,
        labelBgPadding: [4, 2] as [number, number],
        className: e.variant,
        ariaLabel: e.description,
        focusable: false,
      })),
    [graph],
  );

  const panel = sel ? graph.panels[sel] : undefined;

  // Keep the whole flow visible beside the side panel.
  const hasPanel = Boolean(panel);
  useEffect(() => {
    void flow.fitView({
      padding: hasPanel
        ? { top: '24px', bottom: '80px', left: '24px', right: '380px' }
        : { top: '24px', bottom: '80px', left: '24px', right: '24px' },
      maxZoom: 1,
      duration: 200,
    });
  }, [hasPanel, flow]);
  const { stats, project } = detail;

  return (
    <div className="canvas-wrap">
      <ReactFlow
        nodes={nodes}
        edges={edges}
        nodeTypes={nodeTypes}
        fitView
        fitViewOptions={{ padding: 0.15, maxZoom: 1 }}
        minZoom={0.3}
        maxZoom={1.8}
        nodesConnectable={false}
        proOptions={{ hideAttribution: true }}
        onNodeClick={(_, n) => setSel(n.id)}
        onPaneClick={() => setSel(null)}
      >
        <Background variant={BackgroundVariant.Dots} gap={20} size={1} color="#3D3D3D" />
      </ReactFlow>

      {project.status !== 'active' && project.status !== 'done' ? (
        <PlanBanner detail={detail} base={base} />
      ) : project.status === 'done' ? (
        <div className="canvas-banner" role="status">
          <span className="status-dot" style={{ background: 'var(--done)' }} />
          <div className="grow">
            <b>Project done</b>
            <span className="muted">Every task is merged. Add a task to put the team back to work.</span>
          </div>
          <Link className="btn ghost" to={`${base}/tasks`}>
            Add a task
          </Link>
        </div>
      ) : (
        !sel && <div className="canvas-hint">Click any node to see what it’s doing</div>
      )}

      <div className="canvas-zoom">
        <button
          type="button"
          className="icon-btn"
          aria-label="Fit to view"
          onClick={() => flow.fitView({ padding: 0.15, maxZoom: 1 })}
        >
          <FitIcon size={16} />
        </button>
        <button type="button" className="icon-btn" aria-label="Zoom in" onClick={() => flow.zoomIn()}>
          <ZoomInIcon size={16} />
        </button>
        <button type="button" className="icon-btn" aria-label="Zoom out" onClick={() => flow.zoomOut()}>
          <ZoomOutIcon size={16} />
        </button>
      </div>

      <div className="status-pill" role="status">
        <span className="item">
          <span className="status-dot" style={{ width: 8, height: 8, background: 'var(--working)' }} />
          {stats.agentsWorking} {stats.agentsWorking === 1 ? 'agent' : 'agents'} working
        </span>
        <span className="sep">·</span>
        <Link
          to={`${base}/decisions`}
          className="item"
          style={{ color: stats.decisionsOpen ? 'var(--attention-fg)' : undefined }}
        >
          <span
            className="status-dot"
            style={{
              width: 8,
              height: 8,
              background: stats.decisionsOpen ? 'var(--attention)' : 'var(--idle)',
            }}
          />
          {stats.decisionsOpen} waiting on you
        </Link>
        {stats.currentMilestone && (
          <>
            <span className="sep">·</span>
            <span>
              Milestone {stats.currentMilestone.position} · {stats.currentMilestone.percent}%
            </span>
          </>
        )}
        <span className="sep">·</span>
        <span>
          {money(stats.spendThisWeekUsd)} of {money(project.settings.weeklyBudgetUsd)} this week
        </span>
      </div>

      {panel && <NodePanel panel={panel} onClose={() => setSel(null)} />}
    </div>
  );
}

const TONE_CLASS: Record<Tone, string> = {
  working: 'tone-working',
  review: 'tone-review',
  attention: 'tone-attention',
  done: 'tone-done',
  idle: 'tone-idle',
};

function NodePanel({ panel, onClose }: { panel: PanelInfo; onClose: () => void }) {
  return (
    <aside className="node-panel" aria-label="Node details">
      <div style={{ display: 'flex', alignItems: 'flex-start', justifyContent: 'space-between', gap: 12 }}>
        <div>
          <div style={{ fontSize: 12, color: 'var(--text-muted)' }}>{panel.kind}</div>
          <h2>{panel.name}</h2>
        </div>
        <button type="button" className="icon-btn" aria-label="Close panel" onClick={onClose}>
          <CloseIcon size={14} />
        </button>
      </div>
      <div className={`pill ${TONE_CLASS[panel.tone]}`}>{panel.status}</div>
      <div className="section">
        <div>Right now</div>
        <div>{panel.now}</div>
      </div>
      <div className="section">
        <div>Owns</div>
        <div>{panel.owns}</div>
      </div>
      {panel.recent.length > 0 && (
        <div className="section">
          <div>Recent</div>
          {panel.recent.map((r, i) => (
            <div key={i} className="log-line">
              {r}
            </div>
          ))}
        </div>
      )}
      {panel.action && (
        <div style={{ marginTop: 'auto' }}>
          <Link className="btn primary lg" to={panel.action.to}>
            {panel.action.label}
          </Link>
        </div>
      )}
    </aside>
  );
}
