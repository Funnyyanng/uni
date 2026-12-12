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
  const [pending, setPending] = useState('');
  const busy = !!pending;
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
  const lite = state?.mode === 'lite';
  const hasToken = state?.configured && !lite;
  async function run(
    operation: () => Promise<MineruState | void | string>,
    message = '',
    progress = '处理中…',
  ) {
    if (busy) return;
    setPending(progress);
    setRemoving(false);
    setError('');
    setNotice('');
    try {
      const value = await operation();
      if (typeof value === 'string') {
        setNotice(value);
        return;
      }
      if (value) {
        setToken('');
        setState(value);
        setEditing(false);
      }
      setNotice(message);
    } catch (cause) {
      setError(errorText(cause));
    } finally {
      setPending('');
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
          <h3 className="text-13 font-medium text-ink">
            {state?.configured
              ? lite
                ? '轻量版 · 逐页识别 PDF'
                : '精准版 · 识别扫描件、公式和表格'
              : '选择解析方式'}
          </h3>
          {state && (
            <span className="text-xs text-ink-3">
              {state.enabled ? '已启用' : state.configured ? '已暂停' : '未配置'}
            </span>
          )}
        </div>
        <p className="text-xs leading-relaxed text-ink-2">
          确认解析后会将整份文件上传至 MinerU。普通检索不上传，Agent 上传前会请求确认。
        </p>
        {state && !hasToken && (
          <div className="flex flex-wrap items-center justify-between gap-3">
            <p className="min-w-48 flex-1 text-xs leading-relaxed text-ink-2">
              轻量版无需 Token，支持 PDF、DOCX、PPTX 和 XLSX，每份最多 10 MB、20 页。PDF
              逐页上传，识别出的公式、表格和插图可能不完整。
            </p>
            {!state.configured && (
              <Button
                size="sm"
                disabled={busy}
                onClick={() =>
                  void run(() => api.enableLite(), '已启用轻量解析，可用内置示例测试。')
                }
              >
                启用轻量解析
              </Button>
            )}
          </div>
        )}
        {(!lite || editing) && state && (
          <p className="text-xs leading-relaxed text-ink-2">
            精准版需个人 Token，支持 PDF、Word、PowerPoint 和 Excel，每份最多 200 MB、200 页。
          </p>
        )}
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
                  'Token 已验证并加密保存在本机，精准版已启用。',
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
                {lite ? '切换到精准版' : '更换 Token'}
              </Button>
              {hasToken &&
                (removing ? (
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
                        void run(
                          () => api.removeToken(),
                          'Token 已移除，已保存的课程内容不受影响。',
                        )
                      }
                    >
                      确认移除 Token
                    </Button>
                  </>
                ) : (
                  <Button
                    variant="ghost"
                    size="sm"
                    disabled={busy}
                    onClick={() => setRemoving(true)}
                  >
                    移除 Token
                  </Button>
                ))}
            </div>
          )
        )}
        {state?.enabled && !editing && !removing && (
          <div className="flex flex-wrap items-center justify-between gap-2 border-t border-line pt-3">
            <p className="text-xs leading-relaxed text-ink-2" id="mineru-test-notice">
              测试会向 MinerU 上传一份内置 PDF，不含个人信息或课程资料。
            </p>
            <Button
              size="sm"
              variant="outline"
              disabled={busy}
              aria-describedby="mineru-test-notice"
              onClick={() =>
                void run(
                  async () => {
                    const result = await api.testConnection();
                    const mode = result.mode === 'lite' ? '轻量版' : '精准版';
                    const status = result.cached ? '读取缓存，未验证当前连接' : '在线解析成功';
                    return `${mode} · ${status} · ${result.pages} 页\n${result.text}`;
                  },
                  '',
                  '正在解析内置测试 PDF…',
                )
              }
            >
              测试解析
            </Button>
          </div>
        )}
        {busy && (
          <p role="status" className="text-xs text-ink-3">
            {pending}
          </p>
        )}
        {notice && (
          <p
            role="status"
            className="max-h-36 overflow-auto whitespace-pre-wrap break-words rounded-control bg-surface px-3 py-2 text-xs leading-relaxed text-ink-2"
          >
            {notice}
          </p>
        )}
        <div className="flex flex-wrap items-center justify-between gap-2 border-t border-line pt-2">
          <span className="min-w-48 flex-1 text-xs text-ink-3">
            缓存保留 7 天，清理后再次解析需重新上传。已加入课程索引的正文会单独保留。
          </span>
          <Button
            size="sm"
            variant="ghost"
            disabled={busy}
            onClick={() => void run(() => api.clearCache(), '已清理 MinerU 解析缓存。')}
          >
            清理解析缓存
          </Button>
        </div>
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
