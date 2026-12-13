import React, { useEffect, useRef, useState } from 'react';
import { ChevronDown, ChevronUp, RotateCw, Trash2 } from 'lucide-react';
import type { ConsoleLogEvent, ConsoleLogLevel, DiagnosticErrorEntry } from '../types';
import { formatIstClock } from '../lib/formatters';

interface ActivityDrawerProps {
  logs: ConsoleLogEvent[];
  errors: DiagnosticErrorEntry[];
  onRetryFailed: () => Promise<void>;
  onClearErrors: () => Promise<void>;
}

function getLevelColor(level: ConsoleLogLevel): string {
  switch (level) {
    case 'SUCCESS':
      return 'var(--status-success)';
    case 'WARNING':
    case 'RATE-LIMIT':
      return 'var(--status-warning)';
    case 'ERROR':
      return 'var(--status-error)';
    case 'CHUNK':
      return 'var(--accent-primary)';
    default:
      return 'var(--text-secondary)';
  }
}

export const ActivityDrawer: React.FC<ActivityDrawerProps> = ({
  logs,
  errors,
  onRetryFailed,
  onClearErrors,
}) => {
  const [expanded, setExpanded] = useState(true);
  const [activeTab, setActiveTab] = useState<'console' | 'errors'>('console');
  const [autoScroll, setAutoScroll] = useState(true);
  const consoleBoxRef = useRef<HTMLDivElement | null>(null);

  useEffect(() => {
    if (expanded && activeTab === 'console' && autoScroll && consoleBoxRef.current) {
      consoleBoxRef.current.scrollTop = consoleBoxRef.current.scrollHeight;
    }
  }, [logs, expanded, activeTab, autoScroll]);

  return (
    <section id="diagnostics" className="surface-card overflow-hidden">
      <div
        className="flex flex-wrap items-center justify-between gap-4 border-b px-6 py-4"
        style={{ borderColor: 'var(--border-subtle)' }}
      >
        <div className="flex items-center gap-2" role="tablist" aria-label="Diagnostics Views">
          <button
            type="button"
            role="tab"
            aria-selected={activeTab === 'console'}
            onClick={() => {
              setActiveTab('console');
              setExpanded(true);
            }}
            className={`md-chip ${activeTab === 'console' ? 'is-selected' : ''}`}
          >
            <span>Real-Time Event Console ({logs.length})</span>
          </button>

          <button
            type="button"
            role="tab"
            aria-selected={activeTab === 'errors'}
            onClick={() => {
              setActiveTab('errors');
              setExpanded(true);
            }}
            className={`md-chip ${activeTab === 'errors' ? 'is-selected' : ''}`}
          >
            <span>Error &amp; Anomaly Inspector ({errors.length})</span>
          </button>
        </div>

        <div className="flex items-center gap-3">
          {activeTab === 'console' && expanded && (
            <label
              className="inline-flex items-center gap-2 text-xs cursor-pointer"
              style={{ color: 'var(--text-secondary)' }}
            >
              <input
                type="checkbox"
                checked={autoScroll}
                onChange={(e) => setAutoScroll(e.target.checked)}
                className="accent-[var(--accent-primary)]"
              />
              <span>Auto-scroll</span>
            </label>
          )}

          {activeTab === 'errors' && errors.length > 0 && (
            <>
              <button
                type="button"
                onClick={() => void onRetryFailed()}
                className="md-btn md-btn-tonal md-btn-compact"
              >
                <RotateCw className="h-3.5 w-3.5" />
                <span>Retry Failed Stocks</span>
              </button>
              <button
                type="button"
                onClick={() => void onClearErrors()}
                className="md-btn md-btn-outlined md-btn-compact"
                aria-label="Clear diagnostics"
              >
                <Trash2 className="h-3.5 w-3.5" />
                <span>Clear</span>
              </button>
            </>
          )}

          <button
            type="button"
            onClick={() => setExpanded((e) => !e)}
            aria-expanded={expanded}
            aria-label={expanded ? 'Collapse activity drawer' : 'Expand activity drawer'}
            className="md-btn md-btn-outlined md-btn-compact"
          >
            {expanded ? <ChevronDown className="h-4 w-4" /> : <ChevronUp className="h-4 w-4" />}
            <span>{expanded ? 'Collapse' : 'Expand'}</span>
          </button>
        </div>
      </div>

      {expanded && (
        <div className="p-6">
          {activeTab === 'console' ? (
            <div
              ref={consoleBoxRef}
              className="max-h-72 overflow-y-auto rounded-xl border p-4 font-mono text-xs leading-[1.7]"
              style={{
                backgroundColor: 'var(--bg-canvas)',
                borderColor: 'var(--border-subtle)',
              }}
            >
              {logs.length === 0 ? (
                <div style={{ color: 'var(--text-secondary)' }}>
                  Waiting for live SSE events from Fyers 1m Historical Engine...
                </div>
              ) : (
                logs.map((entry) => (
                  <div key={entry.id} className="flex flex-wrap items-baseline gap-2">
                    <span style={{ color: 'var(--text-secondary)' }}>
                      {formatIstClock(entry.timestamp)} IST
                    </span>
                    <span
                      className="font-semibold"
                      style={{ color: getLevelColor(entry.level) }}
                    >
                      [{entry.level}]
                    </span>
                    {entry.symbol && (
                      <span className="font-semibold" style={{ color: 'var(--text-primary)' }}>
                        {entry.symbol}
                      </span>
                    )}
                    <span style={{ color: 'var(--text-primary)' }}>{entry.message}</span>
                  </div>
                ))
              )}
            </div>
          ) : errors.length === 0 ? (
            <div
              className="rounded-xl border px-5 py-8 text-center text-sm"
              style={{
                backgroundColor: 'var(--bg-canvas)',
                borderColor: 'var(--border-subtle)',
                color: 'var(--text-secondary)',
              }}
            >
              No active API errors or split anomalies detected.
            </div>
          ) : (
            <div className="flex flex-col gap-3">
              {errors.map((err) => {
                const isWarning = err.severity === 'WARNING';
                return (
                  <div
                    key={err.id}
                    className="flex flex-col gap-2 rounded-xl border p-4"
                    style={{
                      backgroundColor: 'var(--bg-canvas)',
                      borderColor: 'var(--border-subtle)',
                    }}
                  >
                    <div className="flex flex-wrap items-center justify-between gap-2">
                      <div className="flex flex-wrap items-center gap-2.5">
                        <span
                          className="rounded-md px-2 py-0.5 font-mono text-xs font-semibold"
                          style={{
                            color: isWarning ? 'var(--status-warning)' : 'var(--status-error)',
                            backgroundColor: isWarning
                              ? 'var(--status-warning-bg)'
                              : 'var(--status-error-bg)',
                          }}
                        >
                          {err.severity}
                        </span>
                        <span className="font-mono text-sm font-semibold">{err.symbol}</span>
                        {(err.http_status || err.fyers_code !== null) && (
                          <span className="font-mono text-xs" style={{ color: 'var(--text-secondary)' }}>
                            {err.http_status ? `HTTP ${err.http_status}` : ''}
                            {err.http_status && err.fyers_code !== null ? ' · ' : ''}
                            {err.fyers_code !== null ? `Code ${err.fyers_code}` : ''}
                          </span>
                        )}
                      </div>
                      <span className="font-mono text-xs" style={{ color: 'var(--text-secondary)' }}>
                        {formatIstClock(err.timestamp)} IST
                      </span>
                    </div>

                    <div className="font-mono text-xs" style={{ color: 'var(--text-primary)' }}>
                      {err.message}
                    </div>

                    <div className="text-xs" style={{ color: 'var(--text-secondary)' }}>
                      <strong style={{ color: 'var(--text-primary)' }}>Diagnosis:</strong>{' '}
                      {err.diagnosis}{' '}
                      <strong style={{ color: 'var(--text-primary)' }}>Next step:</strong>{' '}
                      {err.actionable_fix}
                    </div>
                  </div>
                );
              })}
            </div>
          )}
        </div>
      )}
    </section>
  );
};
