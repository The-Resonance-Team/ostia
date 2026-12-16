import { chmodSync, existsSync, mkdirSync, readFileSync, renameSync, writeFileSync } from 'node:fs';
import { dirname } from 'node:path';

/**
 * A small JSON document persisted as one file: read once at construction,
 * replaced atomically on every write.
 *
 * The quota counter, the routing pin and the Credentials file use it: state
 * that must survive a restart but is tiny enough that a database would be
 * overhead. A missing or unreadable file starts from `fallback` instead of
 * crashing, and a write goes through a temp file plus rename so a reader never
 * sees half a document.
 *
 * `strict` is for documents whose loss is worse than an outage: a parse or
 * shape error throws at construction (and the file is never overwritten with
 * `fallback`), instead of silently starting empty.
 */
export class JsonFile<T> {
  private value: T;

  constructor(
    private readonly filePath: string,
    private readonly fallback: () => T,
    private readonly parse: (raw: unknown) => T | undefined,
    private readonly options: {
      mode?: number;
      /** Text to document; defaults to JSON (pass a codec to encrypt at rest). */
      serialize?: (value: T) => string;
      /** Document to value; defaults to JSON.parse. */
      deserialize?: (raw: string) => unknown;
      /**
       * Whether a corrupt or unreadable file throws instead of falling back.
       * A strict file is never replaced after a failed read: the error is the
       * only safe answer, since `fallback` would erase what could not be read.
       */
      strict?: boolean;
    } = {},
  ) {
    this.value = this.load();
  }

  get(): T {
    return this.value;
  }

  set(value: T): void {
    this.value = value;
    this.save();
  }

  /** Replaces the value through a function and persists the result. */
  update(change: (current: T) => T): T {
    const next = change(this.value);
    this.set(next);
    return next;
  }

  private load(): T {
    if (!existsSync(this.filePath)) return this.fallback();
    try {
      const text = readFileSync(this.filePath, 'utf8');
      const raw: unknown = this.options.deserialize
        ? this.options.deserialize(text)
        : JSON.parse(text);
      const parsed = this.parse(raw);
      if (parsed !== undefined) return parsed;
      if (this.options.strict) {
        throw new Error(`${this.filePath} does not hold the expected document shape`);
      }
      return this.fallback();
    } catch (error) {
      if (!this.options.strict) return this.fallback();
      const reason = error instanceof Error ? error.message : String(error);
      throw new Error(`Cannot read ${this.filePath}: ${reason}`);
    }
  }

  private save(): void {
    // `:memory:` is the test sentinel: the value lives for this process only.
    if (this.filePath === ':memory:') return;
    mkdirSync(dirname(this.filePath), { recursive: true });
    const temp = `${this.filePath}.tmp`;
    const text = this.options.serialize
      ? this.options.serialize(this.value)
      : JSON.stringify(this.value, null, 2);
    writeFileSync(temp, text, {
      encoding: 'utf8',
      mode: this.options.mode,
    });
    renameSync(temp, this.filePath);
    // A rename keeps the temp file's mode, but an existing file may have had
    // a wider one; a secrets file must always end up 0600.
    if (this.options.mode !== undefined) chmodSync(this.filePath, this.options.mode);
  }
}
