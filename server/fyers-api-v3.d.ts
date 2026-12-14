declare module 'fyers-api-v3' {
  export interface FyersSocketInstance {
    LiteMode: unknown;
    FullMode: unknown;
    on(event: 'connect' | 'close', handler: () => void): void;
    on(event: 'message' | 'error', handler: (data: unknown) => void): void;
    subscribe(symbols: string[], isDepth?: boolean): void;
    unsubscribe(symbols: string[]): void;
    mode(mode: unknown): void;
    autoreconnect(retries?: number): void;
    connect(): void;
    close(): void;
  }

  export const fyersDataSocket: {
    getInstance(accessToken: string, logPath: string, enableLogging: boolean): FyersSocketInstance;
  };
}
