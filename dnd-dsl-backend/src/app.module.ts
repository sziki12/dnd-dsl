import { Module } from '@nestjs/common';
import { APP_FILTER } from '@nestjs/core';
import { ParseErrorFilter } from './common/parse-error.filter.js';
import { WorldController } from './world/world.controller.js';
import { LangiumInterpreterService } from './langium-interpreter/langium-interpreter.service.js';
import { LangiumConnectionGateway } from './langium-connection/langium-connection.service.js';
import { FileController } from './file/file.controller.js';
import { SettingsService } from './settings/settings.service.js';
import { ImageController } from './image/image.controller.js';
import { ImageService } from './image/image.service.js';
import { FileService } from './file/file.service.js';
import { WorldStateService } from './world-state/world-state.service.js';
import { CommandController } from './command/command.controller.js';
import { CommandService } from './command/command.service.js';
import { StateSyncGateway } from './state-sync/state-sync.gateway.js';
import { AdventureController } from './adventure/adventure.controller.js';
import { AdventureService } from './adventure/adventure.service.js';
import { WorldRegistry } from './adventure/world-registry.service.js';

@Module({
  imports: [],
  controllers: [WorldController, FileController, ImageController, CommandController, AdventureController],
  providers: [
    { provide: APP_FILTER, useClass: ParseErrorFilter },
    LangiumInterpreterService,
    ImageService,
    LangiumConnectionGateway,
    SettingsService,
    FileService,
    WorldStateService,
    CommandService,
    StateSyncGateway,
    AdventureService,
    WorldRegistry,
  ],
})
export class AppModule {}
