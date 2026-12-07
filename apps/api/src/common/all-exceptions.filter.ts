import { Catch, HttpException, HttpStatus, Logger, type ArgumentsHost, type ExceptionFilter } from '@nestjs/common';

interface Res {
  status(code: number): Res;
  json(body: unknown): void;
  headersSent?: boolean;
}

/**
 * One error shape for every failure. HTTP exceptions keep their status and message; anything else is a 500
 * with a generic message (no stack, no driver text in the response) and a log line.
 */
@Catch()
export class AllExceptionsFilter implements ExceptionFilter {
  private readonly logger = new Logger('Exceptions');

  catch(exception: unknown, host: ArgumentsHost): void {
    const res = host.switchToHttp().getResponse<Res>();
    if (res.headersSent) return;
    if (exception instanceof HttpException) {
      const status = exception.getStatus();
      const body = exception.getResponse();
      res.status(status).json(typeof body === 'string' ? { statusCode: status, message: body } : body);
      return;
    }
    this.logger.error(
      `unhandled: ${exception instanceof Error ? exception.message : String(exception)}`,
    );
    res.status(HttpStatus.INTERNAL_SERVER_ERROR).json({ statusCode: 500, message: 'Internal error' });
  }
}
