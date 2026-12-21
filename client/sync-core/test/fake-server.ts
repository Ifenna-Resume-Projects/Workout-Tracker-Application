import type {
  Conflict,
  EntityState,
  ExercisePayload,
  MutationResult,
  PullOutcome,
  PushOutcome,
  PushRequest,
  PushResponse,
  Transport,
  WireMutation,
} from "../src/index.js";
import { referencesOf, type EntityType } from "../src/index.js";

interface Row {
  type: EntityType;
  changeSeq: number;
  version: number;
  deleted: boolean;
  data: WireMutation["payload"];
}

export type Fault =
  | { kind: "offline" }
  | { kind: "lostResponse" } // the server applies the batch, but the answer never arrives
  | { kind: "status"; status: number; retryAfterSeconds?: number }
  | { kind: "unauthorized" };

/**
 * An in-memory server following docs/sync-protocol.md closely enough to test the engine:
 * versions, tombstones, the mutation ledger, Idempotency-Key replay, missing_reference and
 * duplicate_name.
 */
export class FakeServer implements Transport {
  readonly rows = new Map<string, Row>();
  readonly ledger = new Map<string, { hash: string; result: MutationResult }>();
  readonly keys = new Map<string, { body: string; response: PushResponse }>();
  readonly calls: { key: string; body: string; token: string }[] = [];
  readonly faults: Fault[] = [];
  validTokens = new Set(["token-1"]);
  maxMutations = 100;
  pageSize = 200;
  pullCalls = 0;
  pullFaults: Fault[] = [];
  private changeSeq = 0;
  healthCalls = 0;
  up = true;

  async health(): Promise<boolean> {
    this.healthCalls++;
    return this.up;
  }

  async push(key: string, body: string, token: string): Promise<PushOutcome> {
    this.calls.push({ key, body, token });
    const fault = this.faults.shift();
    if (fault?.kind === "offline" || !this.up) {
      return { kind: "retry", retryAfterMs: null, reason: "offline", reachedServer: false };
    }
    if (fault?.kind === "unauthorized" || !this.validTokens.has(token)) return { kind: "unauthorized" };
    if (fault?.kind === "status") {
      const retryAfterMs = fault.retryAfterSeconds === undefined ? null : fault.retryAfterSeconds * 1000;
      if (fault.status === 413) return { kind: "split" };
      if (fault.status === 422 || fault.status === 400) return { kind: "fatal", status: fault.status, detail: "bad" };
      return { kind: "retry", retryAfterMs, reason: `HTTP ${fault.status}`, reachedServer: true };
    }

    const stored = this.keys.get(key);
    if (stored !== undefined) {
      if (stored.body !== body) return { kind: "fatal", status: 422, detail: "key reused with another body" };
      return { kind: "ok", response: stored.response };
    }
    const request = JSON.parse(body) as PushRequest;
    if (request.mutations.length > this.maxMutations) return { kind: "split" };
    const response: PushResponse = { results: request.mutations.map((m) => this.apply(m)), server_time: "" };
    this.keys.set(key, { body, response });
    if (fault?.kind === "lostResponse") {
      return { kind: "retry", retryAfterMs: null, reason: "timeout", reachedServer: true };
    }
    return { kind: "ok", response };
  }

  async pull(cursor: number, token: string): Promise<PullOutcome> {
    this.pullCalls++;
    const fault = this.pullFaults.shift();
    if (fault?.kind === "offline" || !this.up) return { kind: "retry", retryAfterMs: null, reason: "offline", reachedServer: false };
    if (fault?.kind === "unauthorized" || !this.validTokens.has(token)) return { kind: "unauthorized" };
    if (fault?.kind === "status") return { kind: "retry", retryAfterMs: null, reason: `HTTP ${fault.status}`, reachedServer: true };
    const changed = [...this.rows]
      .filter(([, row]) => row.changeSeq > cursor)
      .sort(([, a], [, b]) => a.changeSeq - b.changeSeq);
    const page = changed.slice(0, this.pageSize);
    return {
      kind: "ok",
      response: {
        changes: page.map(([id, row]) => ({
          entity: row.type,
          change_seq: row.changeSeq,
          state: { id, version: row.version, deleted: row.deleted, updated_at: "", data: row.data },
        })),
        cursor: page.length === 0 ? cursor : page.at(-1)![1].changeSeq,
        has_more: changed.length > page.length,
        server_time: "",
      },
    };
  }

  /** A row created by another device. */
  add(type: EntityType, id: string, data: WireMutation["payload"]): void {
    this.rows.set(id, { type, changeSeq: ++this.changeSeq, version: 1, deleted: false, data });
  }

  /** A change made by another device. */
  edit(id: string, data: WireMutation["payload"]): void {
    const row = this.rows.get(id)!;
    row.changeSeq = ++this.changeSeq;
    row.version++;
    row.data = data;
    row.deleted = false;
  }

  remove(id: string): void {
    const row = this.rows.get(id)!;
    row.changeSeq = ++this.changeSeq;
    row.version++;
    row.deleted = true;
    row.data = null;
  }

  private apply(m: WireMutation): MutationResult {
    const { mutation_id: _id, client_created_at: _at, ...rest } = m;
    const hash = JSON.stringify(rest);
    const replay = this.ledger.get(m.mutation_id);
    if (replay !== undefined) {
      if (replay.hash !== hash) {
        return { mutation_id: m.mutation_id, status: "REJECTED", error: { code: "mutation_id_reused", message: "" } };
      }
      return replay.result.status === "APPLIED" ? { ...replay.result, status: "DUPLICATE" } : replay.result;
    }
    const result = this.decide(m);
    this.ledger.set(m.mutation_id, { hash, result });
    return result;
  }

  private decide(m: WireMutation): MutationResult {
    const id = m.mutation_id;
    const row = this.rows.get(m.entity_id);
    const conflict = (c: Conflict): MutationResult => ({ mutation_id: id, status: "CONFLICT", conflict: c });
    const state = (r: Row): EntityState => ({ id: m.entity_id, version: r.version, deleted: r.deleted, updated_at: "", data: r.data });

    if (m.payload !== null) {
      const missing = referencesOf(m.entity, m.payload)
        .map((ref) => ref.id)
        .filter((ref) => !this.rows.has(ref));
      if (missing.length > 0) return conflict({ reason: "missing_reference", server_version: null, server_entity: null, missing_ids: missing });
      if (m.entity === "exercise") {
        const name = (m.payload as ExercisePayload).name.toLowerCase();
        for (const [otherId, other] of this.rows) {
          if (otherId !== m.entity_id && other.type === "exercise" && !other.deleted && (other.data as ExercisePayload).name.toLowerCase() === name) {
            return conflict({ reason: "duplicate_name", server_version: other.version, server_entity: { ...state(other), id: otherId } });
          }
        }
      }
    }

    switch (m.op) {
      case "create":
        if (row !== undefined) return conflict({ reason: "already_exists", server_version: row.version, server_entity: state(row) });
        this.rows.set(m.entity_id, { type: m.entity, changeSeq: ++this.changeSeq, version: 1, deleted: false, data: m.payload });
        return { mutation_id: id, status: "APPLIED", entity_version: 1 };
      case "update":
        if (row === undefined) return conflict({ reason: "not_found", server_version: null, server_entity: null });
        if (row.version !== m.base_version) {
          return row.deleted
            ? conflict({ reason: "deleted", server_version: row.version, server_entity: null })
            : conflict({ reason: "version_mismatch", server_version: row.version, server_entity: state(row) });
        }
        row.changeSeq = ++this.changeSeq;
        row.version++;
        row.deleted = false;
        row.data = m.payload;
        return { mutation_id: id, status: "APPLIED", entity_version: row.version };
      case "delete":
        if (row === undefined) return { mutation_id: id, status: "APPLIED" };
        if (row.deleted) return { mutation_id: id, status: "APPLIED", entity_version: row.version };
        if (row.version !== m.base_version) return conflict({ reason: "version_mismatch", server_version: row.version, server_entity: state(row) });
        row.changeSeq = ++this.changeSeq;
        row.version++;
        row.deleted = true;
        row.data = null;
        return { mutation_id: id, status: "APPLIED", entity_version: row.version };
    }
  }
}

/** Tokens that refresh by moving to the next number, counting refreshes. */
export class FakeTokens {
  current: string | null = "token-1";
  refreshes = 0;
  constructor(private readonly server: FakeServer) {}

  async accessToken(): Promise<string | null> {
    return this.current;
  }

  async refresh(rejected: string): Promise<string | null> {
    if (this.current !== rejected) return this.current;
    this.refreshes++;
    this.current = `token-${this.refreshes + 1}`;
    this.server.validTokens.add(this.current);
    return this.current;
  }
}
