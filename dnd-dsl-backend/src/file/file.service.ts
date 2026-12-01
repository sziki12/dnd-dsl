import { Injectable } from '@nestjs/common';
import { SettingsService } from '../settings/settings.service.js';
import { addWorldFile, readAdventureFiles, readWorldFile, sidecarPath, worldFiles, writeWorldFile, type WorldFiles } from '../adventure/adventure-store.js';

@Injectable()
export class FileService {
    constructor(
            private readonly settingsService: SettingsService
          ) { }

    /** The files the world is written in (one, or the parts in its folder). */
    getWorldFiles(adventure: string, world: string): WorldFiles
    {
        return worldFiles(this.settingsService.requireSourceFolder(), { adventure, world })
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
    }

    /** Adds a file to the world (turning a one-file world into a folder) and returns its name. */
    addWorldFile(adventure: string, world: string, file: string): string
    {
        return addWorldFile(this.settingsService.requireSourceFolder(), { adventure, world }, file)
    }

    getLayoutFilePath(adventure: string, world: string): string
    {
        return sidecarPath(this.settingsService.requireSourceFolder(), { adventure, world }, 'layout')
    }

    getViewFilePath(adventure: string, world: string): string
    {
        return sidecarPath(this.settingsService.requireSourceFolder(), { adventure, world }, 'mapview')
    }

    getStateFilePath(adventure: string, world: string): string
    {
        return sidecarPath(this.settingsService.requireSourceFolder(), { adventure, world }, 'state')
    }
}
