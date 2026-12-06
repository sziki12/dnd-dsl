import { Injectable } from '@nestjs/common';
import { type CodeBlock, isVariableDeclaration, Model } from '@dnd-language/index.js';
import { parseModel, parseWorld, stringifyNode } from '@dnd-cli/main.js';
import {
  encodeStatePath,
  statePathToNode,
  type StatePath,
} from '@dnd-language/evaluation/dnd-dsl-state-path.js';
import { canonicalOverlayEntries, canonicalReminder } from '@dnd-language/evaluation/dnd-dsl-state-migration.js';
import { evaluateSerializedExpression } from '@dnd-language/evaluation/dnd-dsl-value-evaluator.js';
import { applyOverlayToServed, spliceOverlayValue as spliceOverlayInto } from '@dnd-language/evaluation/dnd-dsl-overlay.js';
import { foreignWorldNames, type ForeignWorlds } from '@dnd-language/evaluation/dnd-dsl-foreign.js';
import { LangiumInterpreterService } from '../langium-interpreter/langium-interpreter.service.js';
import { predefinedFunctionsAsMap } from '../predefined/predefined-functions.js';
import { buildHandlerIndex, emptyHandlerIndex, type HandlerIndex } from './handler-index.js';
import { ReminderClock } from './reminder-clock.js';
import { parseScript, scriptLine, type ScriptParseError } from './script-parser.js';
import { readStateFile, writeStateFile } from './state-file-store.js';
import { type StateOverlayFile } from './state-overlay.types.js';
import * as fs from 'fs';
import { basename } from 'path';
import { AstUtils, type AstNode } from 'langium';
import type { FileLine } from '@dnd-language/world-files.js';
import { renderSourceWithState, StateSourceView } from '@dnd-language/evaluation/dnd-dsl-state-source.js';

export type PredefinedFunctionSummary = {
  name: string;
  params: string[];
  description?: string;
  /** A statement-position call also stores its result into its first argument. */
  writesBack?: boolean;
  code: (...args: any[]) => any;
};

@Injectable()
export class WorldStateService {
  //Source text of the loaded world
  private _worldSource = '';

  // The parsed AST of the loaded world, without overlay
  private _model: Model | undefined = undefined;
  
  // The current world state, with overlay applied
  private _worldState: any = {};

  // Only values that differ from the source
  private _overlay: Record<string, unknown> = {};
  private _staleOverlayEntries: StatePath[] = [];
  
  private _statePath: string | undefined = undefined;

  // The other worlds of the adventure this world reads, and how to read more of them.
  private _foreign = new Map<string, ReturnType<ForeignWorlds['read']>>();
  private _foreignSource: ((worlds: string[]) => Promise<ForeignWorlds>) | undefined = undefined;
  /** The file and line of a line of `_worldSource`; its files are glued together when the world has several. */
  private _fileAt: (line: number) => FileLine = line => ({ file: 'world', line });
  /** The automatic quest pass's warnings shown since this world loaded (see EvalContext.knownRecheckWarnings). */
  readonly knownRecheckWarnings = new Set<string>();

  /** The game clock and its reminders. */
  readonly clock = new ReminderClock();
  private _handlers: HandlerIndex = emptyHandlerIndex();

  constructor(private readonly interpreterService: LangiumInterpreterService) {}

  /** One file, whatever world it declares. Used by the interpreter test harness in the language package. */
  async loadFromFile(dndFilePath: string, statePath?: string): Promise<any> {
    const model = await parseModel(dndFilePath);
    const state = this.install(model, fs.readFileSync(dndFilePath, 'utf-8'), statePath);
    this._fileAt = line => ({ file: basename(dndFilePath), line });
    return state;
  }

  /**
   * The world `worldName` from its files: one, or the equal parts of a folder, each saying `world "<worldName>"`.
   * `prepareForeign` gives the state of other worlds of the adventure that it reads or leads into; without it, it
   * cannot read them.
   */
  async loadFromFiles(
    files: string[],
    worldName: string,
    statePath?: string,
    prepareForeign?: (worlds: string[]) => Promise<ForeignWorlds>,
  ): Promise<any> {
    const { model, source, foreign, fileAt } = await parseWorld(files, worldName, prepareForeign);
    const state = this.install(model, source, statePath);
    this._fileAt = fileAt;
    this._foreignSource = prepareForeign;
    this._foreign = new Map(foreign ? foreignWorldNames(model, worldName).map(name => [name, foreign.read(name)] as const) : []);
    return state;
  }

  /** The other worlds this world can read, as they were when it loaded. */
  getForeignWorlds(): ForeignWorlds {
    return { read: world => this._foreign.get(world) ?? { problem: `"${world}" is not another world of this adventure that was read when this world loaded.` } };
  }

  /** Makes more worlds readable: a script may mention one the world itself does not. */
  async prepareForeign(worlds: string[]): Promise<void> {
    const missing = worlds.filter(name => !this._foreign.has(name));
    if (missing.length === 0 || !this._foreignSource) return;
    const prepared = await this._foreignSource(missing);
    for (const name of missing) this._foreign.set(name, prepared.read(name));
  }

  /** Where a node is: `script:line` in a script, else `file:line` in the world (a script links against a copy of its text). */
  locate(node: AstNode): string | undefined {
    const line = node.$cstNode?.range.start.line;
    if (line === undefined) return undefined;
    const inScript = scriptLine(AstUtils.findRootNode(node), line + 1);
    if (inScript !== undefined) return `script:${inScript}`;
    const at = this._fileAt(line + 1);
    return `${at.file}:${at.line}`;
  }

  /** The source of the loaded world: its files glued together when it has several. */
  getWorldSource(): string {
    return this._worldSource;
  }

  private install(model: Model, source: string, statePath: string | undefined): any {
    this._model = model;
    this._worldSource = source;
    this._statePath = statePath;
    this._foreign = new Map();
    this._foreignSource = undefined;
    this.knownRecheckWarnings.clear();
    const overlayFile = statePath ? readStateFile(statePath) : undefined;
    this.applyOverlayFile(overlayFile);
    this._handlers = buildHandlerIndex(model, chain => this.interpreterService.resolveStaticRefChainToStatePath(chain));
    return this._worldState;
  }

  /** Forgets the loaded world, so nothing more is written to its files. */
  unload(): void {
    this._model = undefined;
    this._worldSource = '';
    this._statePath = undefined;
    this._overlay = {};
    this.clock.reset();
    this._handlers = emptyHandlerIndex();
    this._foreign = new Map();
    this._foreignSource = undefined;
    this.rebuildWorldState();
  }

  /** Replaces the whole runtime state (overrides, clock, reminders) with a saved one and rebuilds the served world. */
  applyOverlayFile(overlayFile: StateOverlayFile | undefined): void {
    // State saved before sublocations were addressed through their parents carries the old, name-only form.
    this._overlay = canonicalOverlayEntries(this._model!, overlayFile?.entries ?? {});
    this.clock.now = overlayFile?.clock ?? 0;
    this.clock.reminders = (overlayFile?.reminders ?? []).map(reminder => canonicalReminder(this._model!, reminder));
    this.clock.fired = (overlayFile?.firedReminders ?? []).map(reminder => canonicalReminder(this._model!, reminder));
    this.rebuildWorldState();
  }

  /** The runtime state in the shape of the `.state.json` file. */
  snapshotOverlayFile(): StateOverlayFile {
    return {
      version: 1,
      entries: this._overlay,
      clock: this.clock.now,
      reminders: this.clock.reminders,
      firedReminders: this.clock.fired,
    };
  }

  /** Parses a script against the loaded world; see `parseScript` in script-parser.ts. */
  async parseScript(source: string): Promise<{ codeBlock?: CodeBlock; errors: ScriptParseError[] }> {
    if (!this._model || !this._worldSource) {
      return { errors: [{ message: 'No world is loaded.', line: 0 }] };
    }
    return parseScript(this._model.World.name, this._worldSource, source);
  }

  getRenderedWorld(): StateSourceView {
    if (!this._model) return { text: '', changes: [], stale: [] };
    const state = this.getWorldState();
    return renderSourceWithState(this._model, this._worldSource, this._overlay, path => this.computedValueAt(state, path));
  }

  /** The current value of a computed variable, read off the served state; undefined when it cannot be evaluated. */
  private computedValueAt(state: any, path: StatePath): unknown {
    try {
      const node = statePathToNode(state, path);
      return evaluateSerializedExpression(state, isVariableDeclaration(node) ? node.value : node);
    } catch {
      return undefined;
    }
  }

  /** 
   * Writes the current overlay to the `.state.json` file it was loaded with. 
   * Called by CommandService after every mutating command. 
   */
  persistOverlay(): void {
    if (!this._statePath) return;
    writeStateFile(this._statePath, this.snapshotOverlayFile());
  }

  getHandlerIndex(): HandlerIndex {
    return this._handlers;
  }

  getModel(): Model | undefined {
    return this._model;
  }

  getWorldState(): any {
    this._worldState.clock = this.clock.now;
    return this._worldState;
  }

  getOverlay(): Record<string, unknown> {
    return this._overlay;
  }

  getStaleOverlayEntries(): StatePath[] {
    return this._staleOverlayEntries;
  }

  /** 
   *  Writes one overlay entry and immediately re-splices `_worldState` so
   *  `getWorldState()` reflects it without a full reload. 
   *  This is meant to be the only way `_worldState`'s variable values change post-load.
   **/
  setOverlayEntry(path: StatePath, value: unknown): void {
    this._overlay[encodeStatePath(path)] = value;
    this.spliceOverlayValue(path, value);
  }

  /** 
   *  Replaces the whole overlay (undo/redo) and rebuilds `_worldState` from scratch against it
   **/
  restoreOverlay(overlay: Record<string, unknown>): void {
    this._overlay = overlay;
    this.rebuildWorldState();
  }

  /** 
   *  Drops all overlay entries and clock/reminder state, reverting `_worldState` to the declared defaults of the `.dnd` file. 
   **/
  resetOverlay(): void {
    this._overlay = {};
    this.clock.reset();
    this.rebuildWorldState();
  }

  private rebuildWorldState(): void {
    if (!this._model) {
      this._worldState = {};
      this._staleOverlayEntries = [];
      return;
    }
    this._worldState = JSON.parse(stringifyNode(this._model));
    this._worldState.predefinedFunctions = predefinedFunctionsAsMap;
    this._staleOverlayEntries = this.applyOverlay();
  }

  private applyOverlay(): StatePath[] {
    return applyOverlayToServed(this._worldState, this._overlay);
  }

  private spliceOverlayValue(path: StatePath, value: unknown): boolean {
    return spliceOverlayInto(this._worldState, path, value);
  }
}
