import {
  TOOL_NAMES,
  type AgentName,
  type ExecutionTask,
  type GeoPoint,
  type TaskStatus,
  type ToolName,
} from '@saagardrishti/shared';
import { z } from 'zod';

import type { TimeWindow } from '../agents/types';
import { ZONE_CAPABILITIES } from '../llm/capabilities';
import type { QueryPlan } from '../llm/planner';

/**
 * The execution plan: which tools run for this question, on what arguments, in
 * what order, and how long each may take.
 *
 * Built by code from a validated set of capabilities. The language model never
 * writes a task, a tool name or an argument; the most it can do is name a
 * capability from a closed list (see `llm/planner.ts`).
 */

const latitude = z.number().min(-90).max(90);
const longitude = z.number().min(-180).max(180);
const isoTime = z.iso.datetime();
const radiusKm = z.number().positive().max(250);

const At = { latitude, longitude };
const Window = { fromIso: isoTime, toIso: isoTime };

/** The allowlist, with the only arguments each tool accepts. */
const TOOL_ARGS = {
  weather_agent: z.strictObject({ ...At, ...Window }),
  pfz_agent: z.strictObject({ ...At, radiusKm }),
  ocean_data_agent: z.strictObject({ ...At, survey: z.boolean() }),
  community_agent: z.strictObject({ ...At, radiusKm }),
  gis_risk_agent: z.strictObject({ ...At, radiusKm }),
  zone_comparison: z.strictObject({ ...Window, maxZones: z.number().int().min(1).max(4) }),
  route_agent: z.strictObject({
    ...At,
    destination: z.string().max(80).nullable(),
    zoneId: z.string().max(200).nullable(),
    compare: z.boolean(),
  }),
  safety_validation: z.strictObject({}),
  response_agent: z.strictObject({ locale: z.string().regex(/^[a-z]{2,3}$/) }),
} as const satisfies Record<ToolName, z.ZodType>;

interface ToolSpec {
  timeoutMs: number;
  /** Findings it must produce for the answer to rest on it. */
  evidence: string[];
  after: ToolName[];
  /** Of `after`, what it cannot do without. */
  requires: ToolName[];
}

export const TOOL_SPECS: Readonly<Record<ToolName, ToolSpec>> = {
  weather_agent: { timeoutMs: 30_000, evidence: ['marine', 'weather'], after: [], requires: [] },
  pfz_agent: { timeoutMs: 30_000, evidence: ['pfz'], after: [], requires: [] },
  ocean_data_agent: { timeoutMs: 35_000, evidence: ['ocean'], after: [], requires: [] },
  community_agent: {
    timeoutMs: 10_000,
    evidence: ['community'],
    after: ['pfz_agent'],
    requires: [],
  },
  gis_risk_agent: {
    timeoutMs: 15_000,
    evidence: ['risk', 'geofence'],
    after: ['weather_agent'],
    requires: [],
  },
  zone_comparison: {
    timeoutMs: 20_000,
    evidence: ['pfz.conditions'],
    after: ['pfz_agent'],
    requires: ['pfz_agent'],
  },
  route_agent: {
    timeoutMs: 35_000,
    evidence: ['route'],
    after: ['weather_agent', 'pfz_agent', 'zone_comparison'],
    requires: [],
  },
  safety_validation: { timeoutMs: 5_000, evidence: [], after: [], requires: [] },
  response_agent: { timeoutMs: 40_000, evidence: [], after: ['safety_validation'], requires: [] },
};

/** More tasks than tools means something is planning in a loop. */
export const MAX_TASKS = TOOL_NAMES.length;

export class PlanError extends Error {}

/**
 * Rejects anything the graph must not run: an unknown tool, arguments outside
 * a tool's schema, a repeated or missing dependency, or a cycle.
 */
export function validateExecutionPlan(tasks: readonly ExecutionTask[]): ExecutionTask[] {
  if (tasks.length === 0 || tasks.length > MAX_TASKS) {
    throw new PlanError(`A plan needs 1-${MAX_TASKS} tasks, got ${tasks.length}`);
  }
  const ids = new Set<string>();
  for (const task of tasks) {
    if (!(TOOL_NAMES as readonly string[]).includes(task.tool)) {
      throw new PlanError(`"${task.tool}" is not a tool this platform has`);
    }
    if (ids.has(task.id)) {
      throw new PlanError(`Task "${task.id}" is planned twice`);
    }
    const args = TOOL_ARGS[task.tool].safeParse(task.args);
    if (!args.success) {
      const issue = args.error.issues[0];
      throw new PlanError(
        `Invalid arguments for ${task.tool}: ${issue?.path.join('.') || 'args'} ${issue?.message ?? ''}`,
      );
    }
    // Tasks are listed in running order, so a dependency that has not been
    // seen yet is either missing or part of a cycle.
    for (const dependency of [...task.dependsOn, ...task.requires]) {
      if (!ids.has(dependency)) {
        throw new PlanError(
          `Task "${task.id}" depends on "${dependency}", which does not run first`,
        );
      }
    }
    if (!(task.timeoutMs > 0)) {
      throw new PlanError(`Task "${task.id}" has no time limit`);
    }
    ids.add(task.id);
  }
  return [...tasks];
}

/** Running order. A tool only ever reads from tools before it. */
const ORDER: readonly ToolName[] = [
  'weather_agent',
  'pfz_agent',
  'ocean_data_agent',
  'community_agent',
  'gis_risk_agent',
  'zone_comparison',
  'route_agent',
  'safety_validation',
  'response_agent',
];

export interface PlanInput {
  plan: QueryPlan;
  location: GeoPoint;
  window: TimeWindow;
  locale: string;
  zoneId: string | null;
}

const rounded = (value: number): number => Math.round(value * 100) / 100;

/** Tools this question needs, and nothing else. */
export function selectTools(plan: QueryPlan): ToolName[] {
  const planned = new Set<AgentName>(plan.agents);
  const comparesZones =
    planned.has('pfz_agent') &&
    (plan.zoneReference !== null ||
      plan.capabilities.some((capability) => ZONE_CAPABILITIES.has(capability)));
  return ORDER.filter(
    (tool) =>
      tool === 'safety_validation' ||
      tool === 'response_agent' ||
      (tool === 'zone_comparison' ? comparesZones : planned.has(tool)),
  );
}

export function buildExecutionPlan(input: PlanInput): ExecutionTask[] {
  const { plan, location, window, locale, zoneId } = input;
  const tools = selectTools(plan);
  // ~1 km is all a plan needs to show; agents use the exact position.
  const at = { latitude: rounded(location.latitude), longitude: rounded(location.longitude) };
  const span = { fromIso: window.fromIso, toIso: window.toIso };

  const argsFor: Record<ToolName, ExecutionTask['args']> = {
    weather_agent: { ...at, ...span },
    pfz_agent: { ...at, radiusKm: 200 },
    ocean_data_agent: { ...at, survey: plan.surveyRegion },
    community_agent: { ...at, radiusKm: 25 },
    gis_risk_agent: { ...at, radiusKm: 250 },
    zone_comparison: { ...span, maxZones: 4 },
    route_agent: {
      ...at,
      destination: plan.destinationHint?.slice(0, 80) ?? null,
      zoneId,
      compare: plan.capabilities.includes('COMPARE_ROUTES'),
    },
    safety_validation: {},
    response_agent: { locale },
  };

  return validateExecutionPlan(
    tools.map((tool) => {
      const spec = TOOL_SPECS[tool];
      const ran = tools.slice(0, tools.indexOf(tool));
      return {
        id: tool,
        tool,
        args: argsFor[tool],
        // Safety reads everything gathered before it.
        dependsOn: tool === 'safety_validation' ? ran : spec.after.filter((t) => ran.includes(t)),
        requires: spec.requires.filter((t) => ran.includes(t)),
        timeoutMs: spec.timeoutMs,
        evidence: spec.evidence,
        status: 'pending',
        attempts: 0,
        durationMs: null,
        note: null,
      };
    }),
  );
}

export interface TaskResult {
  id: string;
  status: TaskStatus;
  attempts: number;
  durationMs: number;
  note: string | null;
}

/** Why a task cannot run, when something it needs did not deliver. */
export function blockedBy(
  task: ExecutionTask,
  results: Readonly<Record<string, TaskResult>>,
): string | null {
  return (
    task.requires.find((id) => {
      const status = results[id]?.status;
      return status === undefined || status === 'failed' || status === 'skipped';
    }) ?? null
  );
}

export function withResults(
  tasks: readonly ExecutionTask[],
  results: Readonly<Record<string, TaskResult>>,
): ExecutionTask[] {
  return tasks.map((task) => {
    const result = results[task.id];
    return result
      ? {
          ...task,
          status: result.status,
          attempts: result.attempts,
          durationMs: result.durationMs,
          note: result.note,
        }
      : task;
  });
}
