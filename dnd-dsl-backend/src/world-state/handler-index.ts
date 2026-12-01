import { AstUtils } from 'langium';
import { isChangeOccurrence, isOnBlock, type Model, type OnBlock, type RefChain } from '@dnd-language/index.js';
import { encodeStatePath, type StatePath } from '@dnd-language/evaluation/dnd-dsl-state-path.js';

export type HandlerIndex = {
  changeHandlers: Map<string, OnBlock[]>;
  triggerHandlers: Map<string, OnBlock[]>;
};

export function emptyHandlerIndex(): HandlerIndex {
  return { changeHandlers: new Map(), triggerHandlers: new Map() };
}

/**
 * Indexes every OnBlock in the model by its resolved target, so a write or event
 * trigger can look up matching handlers in O(1) instead of walking the AST per write.
 * The model only changes on reparse, so this is built once per load.
 */
export function buildHandlerIndex(model: Model, resolveTarget: (target: RefChain) => StatePath): HandlerIndex {
  const index = emptyHandlerIndex();

  for (const node of AstUtils.streamAllContents(model)) {
    if (!isOnBlock(node)) continue;
    const occ = node.occurrence;

    if (isChangeOccurrence(occ)) {
      let path: StatePath;
      try {
        path = resolveTarget(occ.target);
      } catch {
        continue;
      }
      push(index.changeHandlers, encodeStatePath(path), node);
    } else {
      const eventName = occ.target.val.ref?.name;
      if (eventName) push(index.triggerHandlers, eventName, node);
    }
  }
  return index;
}

function push(map: Map<string, OnBlock[]>, key: string, node: OnBlock): void {
  const list = map.get(key);
  if (list) list.push(node);
  else map.set(key, [node]);
}
