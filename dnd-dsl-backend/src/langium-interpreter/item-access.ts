import { applyIndex, NAMED_COLLECTION_FIELDS } from '@dnd-language/evaluation/dnd-dsl-expression-operations.js';
import { LoopEntityHandle, isLoopEntityHandle } from './eval-context.js';

export function indexInto(list: unknown, index: unknown, field: string | undefined): unknown {
    if (typeof index === 'string' && field && NAMED_COLLECTION_FIELDS.has(field)) {
        return itemByName(list, index, field);
    }
    return applyIndex(list, index);
}

/** A missing name is nearly always a typo, so unlike a position past the end it is an error, not nothing. */
export function itemByName(items: unknown, name: string, field: string): unknown {
    if (!Array.isArray(items)) throw new Error(`Only a collection can be indexed by name, not ${describeItem(items)}.`);
    const found = items.find(item => itemName(item) === name);
    if (found === undefined) {
        const available = items.map(item => itemName(item)).filter((n): n is string => n !== undefined);
        throw new Error(`There is no item named "${name}" in '.${field}'. Available: ${available.length > 0 ? available.join(', ') : '(none)'}.`);
    }
    return found;
}

export function itemName(item: unknown): string | undefined {
    if (typeof item === 'string') return item;
    if (isLoopEntityHandle(item)) {
        const last = item.path[item.path.length - 1];
        return last && 'name' in last ? last.name : undefined;
    }
    const name = (item as { name?: unknown } | null)?.name;
    return typeof name === 'string' ? name : undefined;
}

export function describeEntity(handle: LoopEntityHandle): string {
    const last = handle.path[handle.path.length - 1];
    return last && 'name' in last ? `${last.kind} "${last.name}"` : 'that entity';
}

export function describeItem(value: unknown): string {
    if (value === undefined || value === null) return 'nothing';
    return typeof value === 'string' ? JSON.stringify(value) : Array.isArray(value) ? 'a list' : typeof value === 'object' ? 'a record' : String(value);
}
