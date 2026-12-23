export interface CafesFieldRecordInspection {
  readonly entries: readonly ({ readonly status: 'invalid' } |
    { readonly status: 'integrity-checked-untrusted'; readonly record: Readonly<Record<string, unknown>> })[];
  readonly authority: 'none';
  readonly executed: false;
}
export function inspectCafesFieldRecords(records: unknown, signal?: AbortSignal): Promise<CafesFieldRecordInspection>;
export function inspectCafesFieldPackage(text: string, signal?: AbortSignal): Promise<{
  readonly packageSHA256: string; readonly projectId: string; readonly revision: number;
  readonly evidence: CafesFieldRecordInspection; readonly imported: false; readonly executed: false; readonly authority: 'none';
}>;
