import type { AstNode } from 'langium';
import { Expression, isEvent, isLocationRefItem, isCurrentPartyRefItem, isFactionRefItem, isPartyRefItem, isNpcRefItem, isObjectiveRefItem, isParentRefItem, isQuestRefItem, isRefChain, isThisRefItem, isVariableRefItem, RelationRefItem, RelationVarEnd, Npc, Faction, RefChain } from '@dnd-language/index.js';
import { findRelation, queryEnd, refName, relationTarget } from '@dnd-language/evaluation/dnd-dsl-relations.js';
import { CURRENT_PARTY_MEMBER, currentPartyPath, resolveCurrentPartyName } from '@dnd-language/evaluation/dnd-dsl-party.js';
import { chainHead, statePathToNode, unwrapExpression, type StatePath } from '@dnd-language/evaluation/dnd-dsl-state-path.js';
import { readPath } from './entity-reads.js';
import { EvalContext, LoopEntityHandle, isLoopEntityHandle, makeEntityHandle } from './eval-context.js';

/** `party . current`: the pointer itself, the only form of a bare party with a fixed address. */
export function isCurrentPartyPointer(chain: RefChain): boolean {
    return isCurrentPartyRefItem(chainHead(chain))
        && chain.rest.length === 1
        && chain.rest[0].val.val.$refText === CURRENT_PARTY_MEMBER
        && !chain.field && chain.indexes.length === 0 && !chain.next;
}

/** The name of the party a bare `party` means now: the one `$party.current` names (a write earlier in this run counts), else the first. */
export function currentPartyName(ctx: EvalContext): string {
    const names = (ctx.model?.World.parties ?? []).map(party => party.name);
    const name = resolveCurrentPartyName(names, names.length ? readPath(ctx, currentPartyPath()) : undefined);
    if (name === undefined) throw new Error(`There is no party in this world.`);
    return name;
}

export function currentPartyNode(ctx: EvalContext): AstNode | undefined {
    const name = currentPartyName(ctx);
    return ctx.model?.World.parties.find(party => party.name === name);
}

/** The members after a bare `party`, by the names written, under whichever party is current. */
export function currentPartyMemberPath(ctx: EvalContext, chain: RefChain): StatePath {
    const party: StatePath = [{ kind: 'party', name: currentPartyName(ctx) }];
    return [...party, ...chain.rest.map(item => ({ kind: 'variable' as const, target: item.val.val.$refText }))];
}

export function readCurrentParty(ctx: EvalContext, chain: RefChain): unknown {
    if (isCurrentPartyPointer(chain)) return currentPartyName(ctx);
    return readPath(ctx, chain.rest.length === 0
        ? [{ kind: 'party', name: currentPartyName(ctx) }]
        : currentPartyMemberPath(ctx, chain));
}

/** The value of `set party . current to <party "Name">`: that party's name, not its variables. */
export function namedParty(ctx: EvalContext, expression: Expression): string {
    const name = entityNameOf(ctx, expression);
    if (name === undefined || !ctx.model?.World.parties.some(party => party.name === name)) {
        throw new Error(`'party . current' is set to a declared party: set party . current to party "Name".`);
    }
    return name;
}

/** Whether the fact a `relation ...` head names is written in the world. Facts are source, so the live model answers. */
export function relationExists(ctx: EvalContext, head: RelationRefItem): boolean {
    const { host, targetKind, targetName, type } = relationEnds(ctx, head);
    return findRelation(ctx.model, host, type, targetKind, targetName) !== undefined;
}

/** A head with a variable end: the member after it is read off the fact the variables pick, so its address is only known now. */
export function hasVariableEnd(head: RelationRefItem): boolean {
    return head.subject.$type === 'RelationVarEnd' || head.target.$type === 'RelationVarEnd';
}

/** The two ends of a closed query, each resolved to a node in the live model, and the relation type's name. */
export function relationEnds(ctx: EvalContext, head: RelationRefItem) {
    const type = head.predicate.ref;
    if (!type) throw new Error(`Unresolved relation type: ${head.predicate.$refText}`);
    const subject = resolveQueryEnd(ctx, head.subject);
    const target = resolveQueryEnd(ctx, head.target);
    if (!subject || !target) throw new Error(`A query with an open end can only be iterated with 'for'`);
    const host = hostNode(ctx, subject.kind, subject.name);
    return { host, hostKind: subject.kind, hostName: subject.name, targetKind: target.kind, targetName: target.name, type: type.name };
}

export function hostNode(ctx: EvalContext, kind: string, name: string): Npc | Faction {
    const nodes: (Npc | Faction)[] | undefined = kind === 'npc' ? ctx.model?.World.npcs : kind === 'faction' ? ctx.model?.World.factions : undefined;
    const node = nodes?.find(candidate => candidate.name === name);
    if (!node) throw new Error(`No ${kind} named "${name}"`);
    return node;
}

/**
 *  A query end as the (kind, name) it names right now: a written name as is, a variable through what it holds.
 *  An open end is undefined. A loop variable holds a handle to the npc or faction; an alias
 *  (`let n = npc "X"`) is the entity its own value names.
 **/
export function resolveQueryEnd(ctx: EvalContext, end: RelationRefItem['subject']): { kind: string; name: string } | undefined {
    const resolved = queryEnd(ctx.model, end);
    if (!resolved || resolved.form === 'open') return undefined;
    if (resolved.form === 'named') return { kind: resolved.kind, name: resolved.name };

    const decl = (end as RelationVarEnd).var.val.ref;
    if (!decl) throw new Error(`Unresolved variable: ${resolved.variable}`);
    const held = ctx.scope[decl.target ?? decl.name ?? ''];
    if (isLoopEntityHandle(held)) {
        const only = held.path.length === 1 ? held.path[0] : undefined;
        if (only && only.kind === resolved.kind && 'name' in only) return { kind: resolved.kind, name: only.name };
        throw new Error(`'${resolved.variable}' does not hold a ${resolved.kind}`);
    }
    const value = unwrapExpression(decl.value);
    const named = isRefChain(value) && value.rest.length === 0 ? chainHead(value) : undefined;
    if ((isNpcRefItem(named) || isFactionRefItem(named)) && named.val.val.ref && queryEnd(ctx.model, named)?.kind === resolved.kind) {
        return { kind: resolved.kind, name: named.val.val.ref.name };
    }
    throw new Error(`'${resolved.variable}' does not hold a ${resolved.kind}`);
}

/** The address of the fact a closed query with a variable end picks; it has to be written, since its variables live on it. */
export function relationFactPath(ctx: EvalContext, head: RelationRefItem): StatePath {
    const { host, hostKind, hostName, targetKind, targetName, type } = relationEnds(ctx, head);
    if (!findRelation(ctx.model, host, type, targetKind, targetName)) {
        throw new Error(`No "${type}" relation from ${hostKind} "${hostName}" to ${targetKind} "${targetName}"`);
    }
    return [{ kind: hostKind as 'npc' | 'faction', name: hostName }, { kind: 'relation', predicate: type, targetKind, targetName }];
}

/**
 *  The name of the entity a printed expression is, when it is nothing but an entity: a written `npc "X"`, `this`,
 *  `parent`, a loop variable bound to one, or a variable whose value is one of those. Anything with a member,
 *  field or index after it is a value, not the entity, and has no name to show.
 **/
export function entityNameOf(ctx: EvalContext, expression: Expression, depth = 0): string | undefined {
    const chain = unwrapExpression(expression);
    if (!isRefChain(chain) || chain.rest.length > 0 || chain.field || chain.indexes.length > 0 || chain.next || depth > 4) return undefined;
    const head = chainHead(chain);
    if (isCurrentPartyRefItem(head)) return currentPartyName(ctx);
    if (isLocationRefItem(head) || isQuestRefItem(head) || isObjectiveRefItem(head) || isNpcRefItem(head) || isFactionRefItem(head) || isPartyRefItem(head)) {
        return head.val.val.ref?.name;
    }
    const named = (node: AstNode | undefined) => node && !isEvent(node) ? (node as { name?: string }).name : undefined;
    if (isThisRefItem(head)) return named(ctx.thisEntity);
    if (isParentRefItem(head)) return named(ctx.parentEntity);
    if (!isVariableRefItem(head)) return undefined;

    const decl = head.val.val.ref;
    if (!decl) return undefined;
    const held = ctx.scope[decl.target ?? decl.name ?? ''];
    if (isLoopEntityHandle(held)) return named(ctx.model ? statePathToNode(ctx.model, held.path) as AstNode | undefined : undefined);
    return decl.value ? entityNameOf(ctx, decl.value, depth + 1) : undefined;
}

/** What `for x in relation ...` iterates: the npcs or factions on the open side, as entity handles. */
export function relationMatches(ctx: EvalContext, head: RelationRefItem): LoopEntityHandle[] {
    const type = head.predicate.ref;
    if (!type) throw new Error(`Unresolved relation type: ${head.predicate.$refText}`);
    const subject = resolveQueryEnd(ctx, head.subject);
    const target = resolveQueryEnd(ctx, head.target);
    const nodes: AstNode[] = [];

    if (subject && !target) {
        const host = hostNode(ctx, subject.kind, subject.name);
        for (const fact of host.relations) {
            const to = relationTarget(ctx.model, fact);
            if (refName(ctx.model, fact.predicate) === type.name && to?.kind === queryEnd(ctx.model, head.target)?.kind) {
                const node = (fact.target as { val: { val: { ref?: AstNode } } }).val.val.ref;
                if (node) nodes.push(node);
            }
        }
    } else if (target && !subject) {
        const kind = queryEnd(ctx.model, head.subject)!.kind;
        const hosts: (Npc | Faction)[] = (kind === 'npc' ? ctx.model?.World.npcs : ctx.model?.World.factions) ?? [];
        for (const host of hosts) {
            if (findRelation(ctx.model, host, type.name, target.kind, target.name)) nodes.push(host);
        }
    } else {
        throw new Error(`'for ... in' over a relation needs exactly one open end`);
    }
    return nodes.map(node => makeEntityHandle(node)).filter((handle): handle is LoopEntityHandle => handle !== undefined);
}
