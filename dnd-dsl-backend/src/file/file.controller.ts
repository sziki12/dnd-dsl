import { Body, Controller, Get, Post, Query } from '@nestjs/common';
import { type FileDto } from "./dto/save-file.dto.js"
import { FileService } from './file.service.js';
import { AdventureService } from '../adventure/adventure.service.js';
import { StateSyncGateway } from '../state-sync/state-sync.gateway.js';
import type { StateOverlayFile } from '../world-state/state-overlay.types.js';
import type { MapViewEntry } from './map-view-store.js';
import type { Layout } from './layout-store.js';

@Controller('file')
export class FileController {

    constructor(
        private readonly fileService: FileService,
        private readonly adventureService: AdventureService,
        private readonly stateSyncGateway: StateSyncGateway,
      ) {}

    // A world is one file or several (see adventure-store.ts); `file` names one of them and may be left out for one file.
    @Get('list')
    listFiles(@Query('adventure') adventure: string, @Query('world') world: string): { kind: 'file' | 'folder'; files: string[] } {
        return this.fileService.listWorldFiles(adventure, world);
    }

    @Get('adventure')
    adventureFiles(@Query('adventure') adventure: string) {
        return { worlds: this.fileService.readAdventureFiles(adventure) };
    }

    @Post('save')
    saveDnDFile(@Body() dto: FileDto): { success: boolean } {
        this.fileService.writeWorldFile(dto.identifier.adventure, dto.identifier.world, dto.file, dto.content);
        this.stateSyncGateway.broadcastFilesChanged();
        return { success: true };
    }

    @Get('load')
    loadDnDFile(@Query('adventure') adventure: string, @Query('world') world: string, @Query('file') file?: string): FileDto {
        const { name, content } = this.fileService.readWorldFile(adventure, world, file);
        return { content, identifier: { adventure, world }, file: name };
    }

    @Post('new')
    newFile(@Body() body: { adventure: string; world: string; file: string }): { file: string } {
        const file = this.fileService.addWorldFile(body?.adventure, body?.world, body?.file);
        this.stateSyncGateway.broadcastFilesChanged();
        return { file };
    }

    @Post('layout/save')
    saveLayout(
        @Query('adventure') adventure: string,
        @Query('world') world: string,
        @Query('location') location: string,
        @Body() positions: Layout
    ): { success: boolean } {
        this.fileService.writeLayout(adventure, world, location, positions);
        return { success: true };
    }

    @Get('layout/load')
    loadLayout(
        @Query('adventure') adventure: string,
        @Query('world') world: string,
        @Query('location') location: string,
    ): Layout {
        return this.fileService.readLayout(adventure, world, location);
    }

    // Map view settings (colours, labels, node size, ...) per location. An empty body clears the location's entry.
    @Post('view/save')
    saveView(
        @Query('adventure') adventure: string,
        @Query('world') world: string,
        @Query('location') location: string,
        @Body() settings: MapViewEntry,
    ): { success: boolean } {
        this.fileService.writeMapView(adventure, world, location, settings);
        return { success: true };
    }

    @Get('view/load')
    loadView(
        @Query('adventure') adventure: string,
        @Query('world') world: string,
        @Query('location') location: string,
    ): MapViewEntry {
        return this.fileService.readMapView(adventure, world, location);
    }

    @Get('state/load')
    loadState(@Query('adventure') adventure: string, @Query('world') world: string): StateOverlayFile {
        return this.fileService.readState(adventure, world);
    }

    @Post('state/reset')
    resetState(@Query('adventure') adventure: string, @Query('world') world: string): { success: boolean } {
        this.adventureService.resetState(adventure, world);
        return { success: true };
    }
}
