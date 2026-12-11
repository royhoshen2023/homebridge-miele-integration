/**
 * The Miele server-sent event stream (GET /devices/all/events), after pymiele's listen_events.
 *
 * Miele sends a `devices` event with the full state of every appliance that changed, an
 * `actions` event when the allowed actions change, and a `ping` about every 20 seconds.
 * When nothing arrives for two minutes the connection is treated as dead and reopened,
 * with a backoff of 5 seconds doubling to 5 minutes.
 */

import { EventEmitter } from 'node:events';

import type { MieleApi } from './api.js';
import type { RawDevices } from './device.js';

export interface SseMessage {
  event: string;
  data: string;
}

/** Incremental parser for a text/event-stream body. */
export class SseParser {
  private buffer = '';
  private event = '';
  private data: string[] = [];

  /** Feeds a chunk of the body and returns the messages it completed. */
  push(chunk: string): SseMessage[] {
    this.buffer += chunk;
    const messages: SseMessage[] = [];
    let newline: number;
    while ((newline = this.buffer.search(/\r\n|\r|\n/)) >= 0) {
      const line = this.buffer.slice(0, newline);
      const width = this.buffer.startsWith('\r\n', newline) ? 2 : 1;
      // A lone \r at the very end might be the first half of \r\n: wait for more.
      if (width === 1 && this.buffer[newline] === '\r' && newline === this.buffer.length - 1) {
        break;
      }
      this.buffer = this.buffer.slice(newline + width);
      if (line === '') {
        if (this.event || this.data.length) {
          messages.push({ event: this.event || 'message', data: this.data.join('\n') });
        }
        this.event = '';
        this.data = [];
        continue;
      }
      if (line.startsWith(':')) {
        continue;
      }
      const colon = line.indexOf(':');
      const field = colon < 0 ? line : line.slice(0, colon);
      let value = colon < 0 ? '' : line.slice(colon + 1);
      if (value.startsWith(' ')) {
        value = value.slice(1);
      }
      if (field === 'event') {
        this.event = value;
      } else if (field === 'data') {
        this.data.push(value);
      }
    }
    return messages;
  }
}

export interface EventStreamOptions {
  initialBackoffMs?: number;
  maxBackoffMs?: number;
  /** Silence after which the connection is reopened. Miele pings every 20 s. */
  idleTimeoutMs?: number;
  random?: () => number;
}

export interface EventStreamEvents {
  devices: [RawDevices];
  actions: [Record<string, unknown>];
  /** The stream is open. `reconnect` is true after an earlier connection was lost. */
  connected: [boolean];
  /** The stream failed or closed; it will retry after `delayMs`. */
  disconnected: [Error, number];
  /** An event could not be handled. The stream keeps running. */
  error: [Error];
}

export class MieleEventStream extends EventEmitter<EventStreamEvents> {
  private abort: AbortController | null = null;
  private stopped = true;
  private retryTimer: NodeJS.Timeout | null = null;
  private backoff: number;
  private everConnected = false;
  private readonly initialBackoffMs: number;
  private readonly maxBackoffMs: number;
  private readonly idleTimeoutMs: number;
  private readonly random: () => number;

  constructor(private readonly api: MieleApi, options: EventStreamOptions = {}) {
    super();
    this.initialBackoffMs = options.initialBackoffMs ?? 5_000;
    this.maxBackoffMs = options.maxBackoffMs ?? 300_000;
    this.idleTimeoutMs = options.idleTimeoutMs ?? 120_000;
    this.random = options.random ?? Math.random;
    this.backoff = this.initialBackoffMs;
  }

  start(): void {
    if (!this.stopped) {
      return;
    }
    this.stopped = false;
    void this.run();
  }

  stop(): void {
    this.stopped = true;
    if (this.retryTimer) {
      clearTimeout(this.retryTimer);
      this.retryTimer = null;
    }
    this.abort?.abort();
  }

  private async run(): Promise<void> {
    try {
      await this.connectOnce();
      if (!this.stopped) {
        this.scheduleRetry(new Error('The event stream closed'));
      }
    } catch (error) {
      if (!this.stopped) {
        this.scheduleRetry(error as Error);
      }
    }
  }

  private scheduleRetry(error: Error): void {
    const delay = this.backoff + Math.round(this.random() * 2_000 * (this.initialBackoffMs / 5_000));
    this.backoff = Math.min(this.backoff * 2, this.maxBackoffMs);
    this.emit('disconnected', error, delay);
    this.retryTimer = setTimeout(() => {
      this.retryTimer = null;
      if (!this.stopped) {
        void this.run();
      }
    }, delay);
  }

  private async connectOnce(): Promise<void> {
    const abort = new AbortController();
    this.abort = abort;
    let idle: NodeJS.Timeout | null = null;
    const armIdle = () => {
      if (idle) {
        clearTimeout(idle);
      }
      idle = setTimeout(() => abort.abort(new Error(`No data from the event stream for ${this.idleTimeoutMs / 1000} s`)),
        this.idleTimeoutMs);
    };
    try {
      armIdle();
      let res = await this.open(await this.api.auth.getAccessToken(), abort.signal);
      if (res.status === 401) {
        await res.body?.cancel().catch(() => undefined);
        res = await this.open(await this.api.auth.refresh(), abort.signal);
      }
      if (!res.ok || !res.body) {
        const text = await res.text().catch(() => '');
        throw new Error(`Event stream refused (${res.status}) ${text.slice(0, 200)}`.trim());
      }
      const reconnect = this.everConnected;
      this.everConnected = true;
      this.emit('connected', reconnect);
      const parser = new SseParser();
      const decoder = new TextDecoder();
      for await (const chunk of res.body) {
        armIdle();
        for (const message of parser.push(decoder.decode(chunk as Uint8Array, { stream: true }))) {
          this.backoff = this.initialBackoffMs;
          this.dispatch(message);
        }
      }
    } catch (error) {
      if (abort.signal.aborted && abort.signal.reason instanceof Error) {
        throw abort.signal.reason;
      }
      throw error;
    } finally {
      if (idle) {
        clearTimeout(idle);
      }
      if (this.abort === abort) {
        this.abort = null;
      }
    }
  }

  private open(token: string, signal: AbortSignal): Promise<Response> {
    return this.api.fetchFn(this.api.withLanguage('/devices/all/events'), {
      headers: {
        Accept: 'text/event-stream; charset=utf-8',
        Authorization: `Bearer ${token}`,
        'User-Agent': this.api.userAgent,
      },
      signal,
    });
  }

  private dispatch(message: SseMessage): void {
    if (message.event === 'ping') {
      return;
    }
    if (message.event !== 'devices' && message.event !== 'actions') {
      return;
    }
    let data: unknown;
    try {
      data = JSON.parse(message.data);
    } catch (error) {
      this.emit('error', new Error(`Bad JSON in "${message.event}" event: ${(error as Error).message}`));
      return;
    }
    if (!data || typeof data !== 'object') {
      return;
    }
    try {
      if (message.event === 'devices') {
        this.emit('devices', data as RawDevices);
      } else {
        this.emit('actions', data as Record<string, unknown>);
      }
    } catch (error) {
      this.emit('error', error as Error);
    }
  }
}
