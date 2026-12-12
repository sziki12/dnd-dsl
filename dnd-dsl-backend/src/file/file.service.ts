import { Injectable } from '@nestjs/common';
import { basename } from 'path';
import { SettingsService } from '../settings/settings.service.js';
import { StateSyncGateway } from '../state-sync/state-sync.gateway.js';
import { EMPTY_STATE_OVERLAY, type StateOverlayFile } from '../world-state/state-overlay.types.js';
import { readStateFile } from '../world-state/state-file-store.js';
import { readLayout, writeLayout, type Layout } from './layout-store.js';
import { readMapView, writeMapView, type MapViewEntry } from './map-view-store.js';
import { addWorldFile, readAdventureFiles, readWorldFile, sidecarPath, worldFiles, writeWorldFile, type WorldFiles } from '../adventure/adventure-store.js';

@Injectable()
export class FileService {
    constructor(
            private readonly settingsService: SettingsService,
            private readonly stateSyncGateway: StateSyncGateway,
          ) { }

    /** The files the world is written in (one, or the parts in its folder). */
    getWorldFiles(adventure: string, world: string): WorldFiles
    {
        return worldFiles(this.settingsService.requireSourceFolder(), { adventure, world })
    }

    /** The names (not paths) of the files the world is written in. */
    listWorldFiles(adventure: string, world: string): { kind: 'file' | 'folder'; files: string[] }
    {
        const { kind, files } = this.getWorldFiles(adventure, world)
        return { kind, files: files.map(file => basename(file)) }
    }

    /** Every world of an adventure with the text of its files. */
    readAdventureFiles(adventure: string)
    {
        return readAdventureFiles(this.settingsService.requireSourceFolder(), adventure)
    }

    /** One of the world's files by name, or its only file when no name is given. */
    readWorldFile(adventure: string, world: string, file?: string): { name: string; content: string }
    {
        return readWorldFile(this.settingsService.requireSourceFolder(), { adventure, world }, file)
    }

    writeWorldFile(adventure: string, world: string, file: string | undefined, content: string): void
    {
        writeWorldFile(this.settingsService.requireSourceFolder(), { adventure, world }, file, content)
        this.stateSyncGateway.broadcastFilesChanged()
    }

    /** Adds a file to the world (turning a one-file world into a folder) and returns its name. */
    addWorldFile(adventure: string, world: string, file: string): string
    {
        const name = addWorldFile(this.settingsService.requireSourceFolder(), { adventure, world }, file)
        this.stateSyncGateway.broadcastFilesChanged()
        return name
    }

    private layoutFile(adventure: string, world: string): string
    {
        return sidecarPath(this.settingsService.requireSourceFolder(), { adventure, world }, 'layout')
    }

    private viewFile(adventure: string, world: string): string
    {
        return sidecarPath(this.settingsService.requireSourceFolder(), { adventure, world }, 'mapview')
    }

    readLayout(adventure: string, world: string, location: string): Layout
    {
        return readLayout(this.layoutFile(adventure, world), location)
    }

    writeLayout(adventure: string, world: string, location: string, positions: Layout): void
    {
        writeLayout(this.layoutFile(adventure, world), location, positions)
    }

    readMapView(adventure: string, world: string, location: string): MapViewEntry
    {
        return readMapView(this.viewFile(adventure, world), location)
    }

    writeMapView(adventure: string, world: string, location: string, settings: MapViewEntry): void
    {
        writeMapView(this.viewFile(adventure, world), location, settings)
    }

    /** The world's saved state, or an empty one when it has none yet. */
    readState(adventure: string, world: string): StateOverlayFile
    {
        return readStateFile(this.getStateFilePath(adventure, world)) ?? EMPTY_STATE_OVERLAY
    }

    getStateFilePath(adventure: string, world: string): string
    {
        return sidecarPath(this.settingsService.requireSourceFolder(), { adventure, world }, 'state')
    }
}
