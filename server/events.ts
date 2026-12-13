import type { Response } from 'express';
import type {
  ConsoleLogEvent,
  ConsoleLogLevel,
  DiagnosticErrorEntry,
  StockRowView,
  SystemStatusPayload,
} from './types.ts';

const MAX_LOGS = 250;
const MAX_ERRORS = 100;

class TelemetryHub {
  private clients = new Set<Response>();
  private logs: ConsoleLogEvent[] = [];
  private errors: DiagnosticErrorEntry[] = [];
  private seq = 0;

  public addClient(res: Response): () => void {
    this.clients.add(res);
    // Send recent log backlog on connect
    const snapshotPayload = JSON.stringify({
      logs: this.logs.slice(-80),
      errors: this.errors,
    });
    res.write(`event: init\ndata: ${snapshotPayload}\n\n`);

    const heartbeat = setInterval(() => {
      try {
        res.write(': heartbeat\n\n');
      } catch {
        clearInterval(heartbeat);
        this.clients.delete(res);
      }
    }, 20_000);

    return () => {
      clearInterval(heartbeat);
      this.clients.delete(res);
    };
  }

  public log(level: ConsoleLogLevel, message: string, symbol?: string): ConsoleLogEvent {
    const entry: ConsoleLogEvent = {
      id: `log-${Date.now()}-${++this.seq}`,
      timestamp: new Date().toISOString(),
      level,
      symbol,
      message,
    };
    this.logs.push(entry);
    if (this.logs.length > MAX_LOGS) {
      this.logs.splice(0, this.logs.length - MAX_LOGS);
    }
    this.broadcast('log', entry);
    return entry;
  }

  public recordError(entry: Omit<DiagnosticErrorEntry, 'id' | 'timestamp'>): DiagnosticErrorEntry {
    const full: DiagnosticErrorEntry = {
      id: `err-${Date.now()}-${++this.seq}`,
      timestamp: new Date().toISOString(),
      ...entry,
    };
    // Deduplicate same symbol+message consecutively or replace older entry for same symbol
    this.errors = this.errors.filter((e) => e.symbol !== full.symbol || e.severity !== full.severity);
    this.errors.unshift(full);
    if (this.errors.length > MAX_ERRORS) {
      this.errors.length = MAX_ERRORS;
    }
    this.broadcast('diagnostic', full);
    return full;
  }

  public clearSymbolErrors(symbol: string): void {
    this.errors = this.errors.filter((e) => e.symbol !== symbol);
  }

  public clearAllErrors(): void {
    this.errors = [];
  }

  public getErrors(): DiagnosticErrorEntry[] {
    return [...this.errors];
  }

  public getLogs(): ConsoleLogEvent[] {
    return [...this.logs];
  }

  public emitStatus(status: SystemStatusPayload): void {
    this.broadcast('status', status);
  }

  public emitStockUpdate(row: StockRowView): void {
    this.broadcast('stock_update', row);
  }

  public broadcastEvent(eventName: string, payload: unknown): void {
    this.broadcast(eventName, payload);
  }

  private broadcast(eventName: string, payload: unknown): void {
    const line = `event: ${eventName}\ndata: ${JSON.stringify(payload)}\n\n`;
    for (const client of this.clients) {
      try {
        client.write(line);
      } catch {
        this.clients.delete(client);
      }
    }
  }
}

export const telemetry = new TelemetryHub();
