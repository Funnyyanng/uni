import { useEffect, useState } from 'react';
import { ExternalLink } from 'lucide-react';
import type { MineruState } from '../../../../shared/mineru';
import { Switch } from '../../../components/ui/beautifului/atoms/Switch';
import { Button } from '../../../components/ui/button';
import { Input } from '../../../components/ui/input';
import { errorText } from '../../../workspace/store';
import { SettingsGroup } from '../SettingsGroup';

export function MineruSection() {
  const api = window.dela?.mineru;
  const [state, setState] = useState<MineruState>();
  const [token, setToken] = useState('');
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  const [notice, setNotice] = useState('');
  const [editing, setEditing] = useState(false);
  const [removing, setRemoving] = useState(false);

  useEffect(() => {
    if (!api) return;
    let active = true;
    void api.getState().then(
      (value) => {
        if (active) setState(value);
      },
      (cause) => {
        if (active) setError(errorText(cause));
      },
    );
    return () => {
      active = false;
    };
  }, [api]);

  if (!api) return null;
  async function run(operation: () => Promise<MineruState | void>, message = '') {
    if (busy) return;
    setBusy(true);
    setRemoving(false);
    setError('');
    setNotice('');
    try {
      const value = await operation();
      if (value) {
        setToken('');
        setState(value);
        setEditing(false);
      }
      setNotice(message);
    } catch (cause) {
      setError(errorText(cause));
    } finally {
      setBusy(false);
    }
  }
  return (
    <SettingsGroup
      title="文档解析 · MinerU"
      settingId="mineru"
      action={
        <Switch
          label="启用 MinerU 文档解析"
          checked={state?.enabled ?? false}
          disabled={busy || !state?.configured}
          onChange={(next) => void run(() => api.setEnabled(next))}
        />
      }
    >
      <div className="grid gap-3 py-3.5">
        <div className="flex flex-wrap items-center justify-between gap-2">
          <h3 className="text-13 font-medium text-ink">识别扫描件、公式、表格与插图</h3>
          {state && (
            <span className="text-xs text-ink-3">
              {state.enabled ? '已启用' : state.configured ? '已暂停' : '未配置'}
            </span>
          )}
        </div>
        <p className="text-xs leading-relaxed text-ink-2">
          支持 PDF、Word、PowerPoint 和 Excel。使用时会将整份文件上传至 MinerU，每份最多 200 MB、200
          页。Agent 在上传前会请求确认。解析缓存 7 天后过期。已加入课程索引的正文会单独保留。
        </p>
        {!state && !error && (
          <p className="text-xs text-ink-3" role="status">
            正在读取配置…
          </p>
        )}
        {(state && !state.configured) || editing || (!state && error) ? (
          <form
            className="grid gap-2"
            onSubmit={(event) => {
              event.preventDefault();
              if (token.trim())
                void run(
                  () => api.saveToken(token.trim()),
                  'Token 已验证并加密保存在本机，MinerU 已启用。',
                );
            }}
          >
            <Input
              type="password"
              autoComplete="off"
              aria-label="MinerU Token"
              placeholder="粘贴 MinerU Token"
              required
              disabled={busy}
              value={token}
              onChange={(event) => setToken(event.target.value)}
            />
            <div className="flex flex-wrap items-center gap-2">
              <Button
                type="button"
                variant="ghost"
                size="sm"
                disabled={busy}
                onClick={() => void run(() => api.openTokenPage())}
              >
                <ExternalLink aria-hidden="true" /> 获取 Token
              </Button>
              <div className="ml-auto flex gap-2">
                {editing && (
                  <Button
                    type="button"
                    size="sm"
                    variant="ghost"
                    disabled={busy}
                    onClick={() => {
                      setEditing(false);
                      setToken('');
                      setError('');
                    }}
                  >
                    取消
                  </Button>
                )}
                <Button type="submit" size="sm" disabled={busy || !token.trim()}>
                  验证并启用
                </Button>
              </div>
            </div>
          </form>
        ) : (
          state?.configured && (
            <div className="flex flex-wrap items-center gap-2">
              <Button
                variant="outline"
                size="sm"
                disabled={busy}
                onClick={() => {
                  setEditing(true);
                  setRemoving(false);
                  setNotice('');
                }}
              >
                更换 Token
              </Button>
              {removing ? (
                <>
                  <Button
                    size="sm"
                    variant="ghost"
                    disabled={busy}
                    onClick={() => setRemoving(false)}
                  >
                    取消
                  </Button>
                  <Button
                    size="sm"
                    variant="outline"
                    disabled={busy}
                    onClick={() =>
                      void run(() => api.removeToken(), 'Token 已移除，已保存的课程内容不受影响。')
                    }
                  >
                    确认移除 Token
                  </Button>
                </>
              ) : (
                <Button variant="ghost" size="sm" disabled={busy} onClick={() => setRemoving(true)}>
                  移除 Token
                </Button>
              )}
            </div>
          )
        )}
        <div className="flex flex-wrap items-center justify-between border-t border-line pt-2">
          <span className="text-xs text-ink-3">清理后再次解析需要重新上传</span>
          <Button
            size="sm"
            variant="ghost"
            disabled={busy}
            onClick={() => void run(() => api.clearCache(), '已清理 MinerU 解析缓存。')}
          >
            清理解析缓存
          </Button>
        </div>
        {busy && (
          <p role="status" className="text-xs text-ink-3">
            处理中…
          </p>
        )}
        {notice && (
          <p role="status" className="text-xs text-ink-2">
            {notice}
          </p>
        )}
        {error && (
          <p role="alert" className="text-xs text-red">
            {error}
            {!state && (
              <Button
                variant="ghost"
                size="sm"
                disabled={busy}
                onClick={() => void run(() => api.getState())}
              >
                重新读取
              </Button>
            )}
          </p>
        )}
      </div>
    </SettingsGroup>
  );
}
