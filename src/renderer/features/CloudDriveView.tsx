import { useState } from 'react';
import { Cloud } from 'lucide-react';
import { Button } from '../components/ui/button';
import { errorText } from '../workspace/store';

export function CloudDriveView() {
  const [opening, setOpening] = useState(false);
  const [error, setError] = useState('');
  const open = async () => {
    if (opening) return;
    setOpening(true);
    setError('');
    try {
      if (!window.dela?.learning) throw new Error('请在 Dela 桌面版打开交大云盘');
      await window.dela.learning.openCloudDrive();
    } catch (cause) {
      setError(errorText(cause));
    } finally {
      setOpening(false);
    }
  };
  return (
    <section className="mx-auto max-w-3xl space-y-4 p-8">
      <h1 className="flex items-center gap-2 text-xl font-semibold">
        <Cloud size={22} /> 交大云盘
      </h1>
      <p className="text-13 text-ink-2">
        在云盘窗口使用 jAccount 登录后，可以浏览、搜索、上传和下载文件。
      </p>
      <Button disabled={opening} onClick={() => void open()}>
        {opening ? '正在打开…' : '打开交大云盘'}
      </Button>
      {error && (
        <p role="alert" className="text-xs text-red">
          {error}
        </p>
      )}
    </section>
  );
}
