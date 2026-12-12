export interface MineruState {
  configured: boolean;
  enabled: boolean;
}

export interface MineruApi {
  getState(): Promise<MineruState>;
  saveToken(token: string): Promise<MineruState>;
  setEnabled(enabled: boolean): Promise<MineruState>;
  removeToken(): Promise<MineruState>;
  openTokenPage(): Promise<void>;
  clearCache(): Promise<void>;
}
