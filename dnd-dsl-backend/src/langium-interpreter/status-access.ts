import { isObjective, isQuest, Objective, Quest } from '@dnd-language/index.js';
import { statePathToNode, type StatePath } from '@dnd-language/evaluation/dnd-dsl-state-path.js';
import { objectiveStatusPath, questStatusPath, STATUS_VARIABLE, statusOrDefault, type StatusKind } from '@dnd-language/evaluation/dnd-dsl-status.js';
import { readPath } from './entity-reads.js';
import { EvalContext } from './eval-context.js';

/** The quest or objective `path` is the Status of, or undefined for any other path. */
export function statusOwner(ctx: EvalContext, path: StatePath): Quest | Objective | undefined {
    const [owner, variable] = path;
    if (path.length !== 2 || variable.kind !== 'variable' || variable.target !== STATUS_VARIABLE) return undefined;
    if (owner.kind !== 'quest' && owner.kind !== 'objective') return undefined;
    const node = ctx.model && statePathToNode(ctx.model, [owner]);
    return isQuest(node) || isObjective(node) ? node : undefined;
}

export function statusKindOf(entity: Quest | Objective): StatusKind {
    return isQuest(entity) ? 'quest' : 'objective';
}

export function statusPathOf(entity: Quest | Objective): StatePath {
    return isQuest(entity) ? questStatusPath(entity.name) : objectiveStatusPath(entity.$container.name, entity.name);
}

/** The current status, seeing this command's own earlier writes. */
export function statusOf(ctx: EvalContext, entity: Quest | Objective): string {
    return statusOrDefault(statusKindOf(entity), readPath(ctx, statusPathOf(entity)));
}
