export interface DelegatedTask {
  id: string;
  parentId: string;
  projectId: string | null;
  remote: boolean;
  title: string;
  started: number;
  finished?: number;
  status: 'running' | 'completed' | 'stopped' | 'failed' | 'interrupted';
  background: boolean;
  steps: string[];
  result?: string;
  tokens?: number;
}
export interface DelegationApi {
  limit(): Promise<number>;
  setLimit(limit: number): Promise<number>;
  list(parentId?: string): Promise<DelegatedTask[]>;
  stop(id: string): Promise<void>;
  onUpdate(listener: (item: DelegatedTask) => void): () => void;
}
