import { Body, Controller, Headers, Post, UseFilters } from '@nestjs/common';
import { CommandService } from './command.service.js';
import { CommandErrorFilter } from '../common/command-error.filter.js';
import type { Command, CommandResponse } from '@dnd-language/evaluation/dnd-dsl-commands.js';

// CommandService throws plain Errors for client-fixable problems; the filter makes them a readable 400.
@Controller('command')
@UseFilters(CommandErrorFilter)
export class CommandController {
  constructor(private readonly commandService: CommandService) {}

  @Post('execute')
  execute(@Body() cmd: Command): Promise<CommandResponse> {
    return this.commandService.execute(cmd);
  }

  // The client-generated id identifying which page is asking.
  // CommandService checks it against StateSyncGateway's current controller before allowing the rewind.
  @Post('undo')
  undo(@Headers('x-client-id') clientId: string): CommandResponse {
    return this.commandService.undo(clientId);
  }

  @Post('redo')
  redo(@Headers('x-client-id') clientId: string): CommandResponse {
    return this.commandService.redo(clientId);
  }
}
