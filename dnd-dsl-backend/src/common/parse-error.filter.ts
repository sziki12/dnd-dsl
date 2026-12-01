import { ArgumentsHost, Catch, ExceptionFilter } from '@nestjs/common';
import type { Response } from 'express';
import { DndDslParseError } from '@dnd-cli/main.js';

/** A world that does not parse is the caller's problem: a 400 with every message, as one line and as a list. */
@Catch(DndDslParseError)
export class ParseErrorFilter implements ExceptionFilter {
  catch(e: DndDslParseError, host: ArgumentsHost): void {
    const errors = e.diagnostics.map(d => d.message);
    host.switchToHttp().getResponse<Response>().status(400).json({
      statusCode: 400,
      error: 'Bad Request',
      message: `The world has errors: ${errors.join('; ')}`,
      errors,
    });
  }
}
