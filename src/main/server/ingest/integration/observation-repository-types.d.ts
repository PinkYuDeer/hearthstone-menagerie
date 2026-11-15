export type ObservationJson = null | boolean | number | string | ObservationJson[]
  | { [key: string]: ObservationJson };
export type ObservationSourceKind = 'sealed_snapshot' | 'direct_companion' | 'legacy_automatic' | 'legacy_unique_formal'
  | 'penalty_inputs' | 'registration_inputs' | 'source_inputs';
export interface ObservationSourceRef { kind: ObservationSourceKind; documentHash: string }
/** The original body is external to room records. Its own seals and timestamps are never rewritten. */
export interface ObservationDocument { kind: ObservationSourceKind; payload: ObservationJson }
export interface ObservationResolver { resolve(reference: ObservationSourceRef): ObservationDocument | null }
export interface ObservationSourceTransaction extends ObservationResolver {
  stage<Kind extends ObservationSourceKind>(document: {kind: Kind; payload: unknown}): ObservationSourceRef & {kind: Kind};
  commit(): void;
}
export interface ObservationRepository extends ObservationResolver {
  begin(): ObservationSourceTransaction;
  checkpoint(): number;
  rollback(checkpoint: number): void;
  /** Called inside the same SQLite transaction that persists room references. */
  persistReferences(references: readonly ObservationSourceRef[]): void;
}
export interface ObservationSqlite {
  exec(sql: string): unknown;
  prepare(sql: string): {
    get(...values: (string | number | null)[]): unknown;
    run(...values: (string | number | null)[]): unknown;
  };
}
