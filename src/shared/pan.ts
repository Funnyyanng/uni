export interface PanResult {
  uploaded: number;
  downloaded: number;
  imported: number;
  skipped: number;
  issues: string[];
  cancelled: boolean;
  automatic: boolean;
  periodic?: boolean;
  finishedAt: string;
  direction?: 'pull' | 'upload' | 'initialize';
  registration?: 'created' | 'existing';
  projectId?: string;
}
export interface PanProject {
  id: string;
  path: string;
  name: string;
  autoPull: boolean;
  lastSyncedAt: string | null;
}
export interface PanState {
  projects: PanProject[];
  busy: boolean;
  periodicPull: boolean;
  message: string;
  result: PanResult | null;
}
export interface PanApi {
  getState(): Promise<PanState>;
  initializeAutoPull(id: string): Promise<PanResult>;
  upload(id: string): Promise<PanResult>;
  pull(id?: string): Promise<PanResult>;
  setAutoPull(id: string, enabled: boolean): Promise<PanState>;
  setPeriodicPull(enabled: boolean): Promise<PanState>;
  cancel(): Promise<void>;
  onUpdate(listener: (state: PanState) => void): () => void;
}
