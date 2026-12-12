export interface MineruState {
  mode?: 'lite' | 'pro';
  configured: boolean;
  enabled: boolean;
}

export interface MineruApi {
  getState(): Promise<MineruState>;
  enableLite(): Promise<MineruState>;
  testConnection(): Promise<{ mode: 'lite' | 'pro'; text: string; pages: number; cached: boolean }>;
  saveToken(token: string): Promise<MineruState>;
  setEnabled(enabled: boolean): Promise<MineruState>;
  removeToken(): Promise<MineruState>;
  openTokenPage(): Promise<void>;
  clearCache(): Promise<void>;
}
