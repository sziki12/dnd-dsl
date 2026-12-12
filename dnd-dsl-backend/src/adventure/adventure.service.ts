import { Injectable, OnApplicationBootstrap } from '@nestjs/common';
import { spawn } from 'child_process';
import fs from 'fs';
import { EmptyFileSystem } from 'langium';
import { createDndDslServices } from '@dnd-language/index.js';
import { setWorldName } from '@dnd-language/world-files.js';
import os from 'os';
import path from 'path';
import { SettingsService } from '../settings/settings.service.js';
import { describeError, WorldRegistry } from './world-registry.service.js';
import { parseWorld } from '@dnd-cli/main.js';
import { locationOutline, type OutlineNode } from '@dnd-language/evaluation/dnd-dsl-outline.js';
import { FileService } from '../file/file.service.js';
import { WorldStateService } from '../world-state/world-state.service.js';
import { CommandService } from '../command/command.service.js';
import { StateSyncGateway } from '../state-sync/state-sync.gateway.js';
import { deleteStateFile } from '../world-state/state-file-store.js';
import type { StateOverlayFile } from '../world-state/state-overlay.types.js';
import {
    AdventureError, assertName, copyWorld, createWorld, listAdventures, listNamedStates, readNamedState, saveNamedState,
    statesDir, hasStateToKeep, type AdventureEntry, type NamedState, type WorldRef,
} from './adventure-store.js';
import { listFolders, windowsDrives, type FolderListing } from './folder-browser.js';

export type ActiveWorld = { adventure?: string; world?: string; loaded: boolean; sourceFolder: string | null };

/**
 * Which adventure and world the server has loaded, and everything the File menu does around it.
 * The loaded world is one for the whole server, so opening another one tells every connected page.
 */
@Injectable()
export class AdventureService implements OnApplicationBootstrap {
    private adventure: string | undefined;
    private world: string | undefined;
    private loaded = false;

    constructor(
        private readonly settingsService: SettingsService,
        private readonly fileService: FileService,
        private readonly worldStateService: WorldStateService,
        private readonly commandService: CommandService,
        private readonly stateSyncGateway: StateSyncGateway,
        private readonly worldRegistry: WorldRegistry,
    ) {}

    private get root(): string {
        return this.settingsService.requireSourceFolder();
    }

    /** Opens the world that was open when the server last ran, so a restart does not leave every page without one. */
    async onApplicationBootstrap(): Promise<void> {
        const last = this.settingsService.lastWorld;
        if (!this.settingsService.sourceFolder || !last) return;
        try {
            await this.open(last.adventure, last.world);
        } catch (e) {
            console.warn(`Could not reopen ${last.adventure} / ${last.world}:`, e instanceof Error ? e.message : e);
        }
    }

    /** Before anything is loaded the names are the remembered ones, which may not exist any more. */
    active(): ActiveWorld {
        const last = this.settingsService.lastWorld;
        return {
            adventure: this.adventure ?? last?.adventure,
            world: this.world ?? last?.world,
            loaded: this.loaded,
            sourceFolder: this.settingsService.sourceFolder ?? null,
        };
    }

    private markLoaded(adventure: string, world: string): void {
        this.adventure = adventure;
        this.world = world;
        this.loaded = true;
        this.settingsService.setLastWorld({ adventure, world });
    }

    folders(requested: string | undefined): FolderListing {
        return listFolders(requested, os.homedir(), process.platform === 'win32' ? windowsDrives : undefined);
    }

    /** Unloads the open world: its files belong to the old folder. A new folder starts with nothing open. */
    setSourceFolder(folder: string, create: boolean): void {
        if (typeof folder !== 'string' || !path.isAbsolute(folder)) throw new AdventureError('Give the full path of a folder.');
        const chosen = path.resolve(folder);
        if (!fs.existsSync(chosen)) {
            if (!create) throw new AdventureError(`"${chosen}" does not exist.`);
            try {
                fs.mkdirSync(chosen, { recursive: true });
            } catch {
                throw new AdventureError(`Could not create "${chosen}".`);
            }
        } else if (!fs.statSync(chosen).isDirectory()) {
            throw new AdventureError(`"${chosen}" is not a folder.`);
        }
        if (chosen === this.settingsService.sourceFolder) return;

        this.settingsService.setSourceFolder(chosen);
        this.worldStateService.unload();
        this.commandService.resetHistory();
        this.adventure = undefined;
        this.world = undefined;
        this.loaded = false;
        this.stateSyncGateway.broadcastSourceFolder(chosen);
    }

    list(): AdventureEntry[] {
        return listAdventures(this.root);
    }

    /** The world an adventure opens on: the one open last when it is of this adventure, else the first by name. */
    defaultWorld(adventure: string): string {
        assertName('adventure', adventure);
        const worlds = listAdventures(this.root).find(a => a.name === adventure)?.worlds;
        if (!worlds) throw new AdventureError(`There is no adventure "${adventure}".`);
        if (worlds.length === 0) throw new AdventureError(`${adventure} has no worlds yet. Add one with New.`);
        const last = this.settingsService.lastWorld;
        return last?.adventure === adventure && worlds.includes(last.world) ? last.world : worlds[0];
    }

    /**
     * Opens a world, or with no world named the one the adventure opens on. A world that fails to parse throws before
     * anything changes, so the previous one stays loaded.
     */
    async open(adventure: string, world?: string): Promise<void> {
        assertName('adventure', adventure);
        world ??= this.defaultWorld(adventure);
        await this.load(adventure, world);
        this.commandService.resetHistory();
        this.stateSyncGateway.broadcastActiveWorld(adventure, world);
        this.commandService.notifyWorldReloaded();
    }

    /** Parses the world again after its files were edited: the same world stays active and undo history is kept. */
    async reload(adventure: string, world: string): Promise<void> {
        await this.load(adventure, world);
        this.commandService.notifyWorldReloaded();
    }

    private async load(adventure: string, world: string): Promise<void> {
        const { files } = this.fileService.getWorldFiles(adventure, world);
        await this.worldStateService.loadFromFiles(files, world, this.fileService.getStateFilePath(adventure, world), this.worldRegistry.preparer(adventure, world));
        this.markLoaded(adventure, world);
    }

    /**
     * Puts a world's state back to the declared defaults. What is replaced is kept as a named state; for the open world
     * the reset is also one undo step, which brings back the script variables a named state does not hold.
     */
    async resetState(adventure: string, world: string): Promise<void> {
        const statePath = this.fileService.getStateFilePath(adventure, world);
        const dir = statesDir(this.root, { adventure, world });
        const now = new Date();
        const name = `before reset ${now.toLocaleString('sv-SE').replaceAll(':', '-')}-${String(now.getMilliseconds()).padStart(3, '0')}`;

        if (!this.loaded || adventure !== this.adventure || world !== this.world) {
            // Copied unread, so a state file too broken to load can still be reset.
            if (fs.existsSync(statePath)) {
                fs.mkdirSync(dir, { recursive: true });
                fs.copyFileSync(statePath, path.join(dir, `${name}.json`));
            }
            deleteStateFile(statePath);
            return;
        }
        await this.commandService.execute({ type: 'RESET_STATE' }, () => {
            const state = this.worldStateService.snapshotOverlayFile();
            if (hasStateToKeep(state)) saveNamedState(dir, name, state);
        });
    }

    async create(target: WorldRef): Promise<void> {
        createWorld(this.root, target);
        await this.open(target.adventure, target.world);
    }

    /** Copies the open world, with its state, layout, map views, saved states and images, and opens the copy. */
    async saveAs(target: WorldRef): Promise<void> {
        assertName('world', target.world);
        copyWorld(this.root, this.openWorld(), target, text => setWorldName(this.parserServices(), text, target.world));
        await this.open(target.adventure, target.world);
    }

    listStates(): NamedState[] {
        return listNamedStates(statesDir(this.root, this.openWorld()));
    }

    saveState(name: string): void {
        saveNamedState(statesDir(this.root, this.openWorld()), name, this.worldStateService.snapshotOverlayFile());
    }

    /** Replaces the current state; undo and redo start over because their steps belong to the state that was replaced. */
    loadState(name: string): void {
        const saved = readNamedState(statesDir(this.root, this.openWorld()), name) as StateOverlayFile;
        if (typeof saved !== 'object' || saved === null || typeof saved.entries !== 'object' || saved.entries === null) {
            throw new AdventureError(`The saved state "${name}" is not a state file.`);
        }
        this.worldStateService.applyOverlayFile(saved);
        this.worldStateService.persistOverlay();
        this.commandService.resetHistory();
        this.commandService.notifyWorldReloaded();
    }

    /** Shows the source folder in the machine's file explorer: the server runs on the DM's own machine. */
    reveal(): Promise<void> {
        if (!fs.existsSync(this.root)) throw new AdventureError('The source folder does not exist.');
        const [command, args] = process.platform === 'win32' ? ['explorer.exe', [this.root]]
            : process.platform === 'darwin' ? ['open', [this.root]]
            : ['xdg-open', [this.root]];
        return new Promise((resolve, reject) => {
            const child = spawn(command, args, { detached: true, stdio: 'ignore' });
            child.once('error', () => reject(new AdventureError(`Could not start "${command}".`)));
            child.once('spawn', () => { child.unref(); resolve(); });
        });
    }

    private parser: ReturnType<typeof createDndDslServices>['DndDsl'] | undefined;

    /** Only the parser is needed, to find the world line of a file. */
    private parserServices() {
        return (this.parser ??= createDndDslServices(EmptyFileSystem).DndDsl);
    }

    /** The locations of every world of the adventure but `skip` (the open one, whose locations the pages already show), each with its file and line. */
    async outline(adventure: string, skip: string | undefined): Promise<{ world: string; locations: OutlineNode[]; problem?: string }[]> {
        assertName('adventure', adventure);
        const worlds = listAdventures(this.root).find(a => a.name === adventure)?.worlds;
        if (!worlds) throw new AdventureError(`There is no adventure "${adventure}".`);

        const outlines: { world: string; locations: OutlineNode[]; problem?: string }[] = [];
        for (const world of worlds.filter(name => name !== skip)) {
            try {
                const { model, fileAt } = await parseWorld(this.fileService.getWorldFiles(adventure, world).files, world);
                outlines.push({ world, locations: locationOutline(model, fileAt) });
            } catch (e) {
                outlines.push({ world, locations: [], problem: describeError(e) });
            }
        }
        return outlines;
    }

    private openWorld(): WorldRef {
        const { adventure, world, loaded } = this.active();
        if (!loaded || !adventure || !world || !this.worldStateService.getModel()) throw new AdventureError('No world is open.');
        return { adventure, world };
    }
}
