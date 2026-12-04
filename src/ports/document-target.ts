/**
 * Extension point for sending a stamped PDF to a document service.
 * No implementation ships in v1.
 */
export interface DocumentTarget {
  readonly id: string;
  readonly label: string;
  isAvailable(): Promise<boolean>;
  send(pdf: Uint8Array, meta: { fileName: string; title?: string }): Promise<{ url?: string }>;
}
