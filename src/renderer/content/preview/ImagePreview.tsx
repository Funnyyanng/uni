import { useEffect, useLayoutEffect, useRef, useState } from 'react';
import { Maximize, Minus, Plus, Ratio } from 'lucide-react';
import { Button } from '../../components/ui/button';

export function ImagePreview({ src, title }: { src: string; title: string }) {
  const host = useRef<HTMLDivElement>(null);
  const image = useRef<HTMLImageElement>(null);
  const drag = useRef<{ id: number; x: number; y: number } | null>(null);
  const [natural, setNatural] = useState({ width: 0, height: 0 });
  const [area, setArea] = useState({ width: 0, height: 0 });
  const [zoom, setZoom] = useState<number | null>(null);
  const [failed, setFailed] = useState('');
  const [attempt, setAttempt] = useState(0);
  const fit = Math.min(1, area.width / natural.width || 1, area.height / natural.height || 1);
  const minimum = Math.min(fit, 0.1);
  const scale = zoom ?? fit;
  const pan = scale > fit;
  const anchor = useRef<{ left: number; top: number; x: number; y: number } | null>(null);
  useLayoutEffect(() => {
    const el = host.current!;
    function measure() {
      setArea({ width: el.clientWidth, height: el.clientHeight });
    }
    measure();
    const observer = new ResizeObserver(measure);
    observer.observe(el);
    return () => observer.disconnect();
  }, []);
  function resize(next: number | null, point?: { clientX: number; clientY: number }) {
    const frame = host.current!.getBoundingClientRect();
    const current = image.current?.getBoundingClientRect();
    if (current?.width && current.height) {
      const x = point ? point.clientX - frame.left : frame.width / 2;
      const y = point ? point.clientY - frame.top : frame.height / 2;
      anchor.current = {
        left: (x + frame.left - current.left) / current.width,
        top: (y + frame.top - current.top) / current.height,
        x,
        y,
      };
    }
    setZoom(next === null ? null : Math.max(minimum, Math.min(8, next)));
  }
  useLayoutEffect(() => {
    const point = anchor.current;
    if (!point) return;
    host.current!.scrollLeft = point.left * natural.width * scale - point.x;
    host.current!.scrollTop = point.top * natural.height * scale - point.y;
    anchor.current = null;
  }, [scale, natural]);
  useEffect(() => {
    const el = host.current!;
    const onWheel = (event: WheelEvent) => {
      if (!event.ctrlKey && !event.metaKey) return;
      event.preventDefault();
      resize(scale * Math.exp(-event.deltaY / 125), event);
    };
    el.addEventListener('wheel', onWheel, { passive: false });
    return () => el.removeEventListener('wheel', onWheel);
  }, [scale, minimum]);
  return (
    <div className="@container flex min-h-0 min-w-0 flex-1 flex-col">
      <div
        role="toolbar"
        aria-label="图片查看工具"
        className="flex shrink-0 items-center justify-center-safe gap-1 overflow-x-auto border-b px-2 py-1.5 text-xs"
      >
        <Button
          size="sm"
          variant="ghost"
          aria-label="适合窗口"
          title="适合窗口"
          aria-pressed={zoom === null}
          className="aria-pressed:bg-hover"
          onClick={() => resize(null)}
        >
          <Maximize />
          <span className="@max-[380px]:hidden">适合窗口</span>
        </Button>
        <Button
          size="sm"
          variant="ghost"
          aria-label="原始大小"
          title="原始大小"
          aria-pressed={zoom === 1}
          className="aria-pressed:bg-hover"
          onClick={() => resize(1)}
        >
          <Ratio />
          <span className="@max-[380px]:hidden">原始大小</span>
        </Button>
        <span className="mx-1 h-4 border-l border-line" />
        <Button
          size="icon-sm"
          variant="ghost"
          title="缩小图片"
          aria-label="缩小图片"
          disabled={scale <= minimum}
          onClick={() => resize(scale / 1.25)}
        >
          <Minus />
        </Button>
        <span className="min-w-10 text-center tabular-nums text-ink-2">
          {natural.width ? Math.round(scale * 100) + '%' : '…'}
        </span>
        <Button
          size="icon-sm"
          variant="ghost"
          title="放大图片"
          aria-label="放大图片"
          disabled={scale >= 8}
          onClick={() => resize(scale * 1.25)}
        >
          <Plus />
        </Button>
      </div>
      <div
        ref={host}
        className={
          'flex min-h-0 flex-1 touch-none overflow-auto overscroll-contain bg-inset [overflow-anchor:none] ' +
          (pan ? 'cursor-grab active:cursor-grabbing' : 'cursor-zoom-in')
        }
        onPointerDown={(e) => {
          if (!pan || e.button !== 0) return;
          const el = e.currentTarget;
          el.setPointerCapture(e.pointerId);
          drag.current = {
            id: e.pointerId,
            x: e.clientX + el.scrollLeft,
            y: e.clientY + el.scrollTop,
          };
        }}
        onPointerMove={(e) => {
          if (drag.current?.id !== e.pointerId) return;
          e.currentTarget.scrollLeft = drag.current.x - e.clientX;
          e.currentTarget.scrollTop = drag.current.y - e.clientY;
        }}
        onLostPointerCapture={() => {
          drag.current = null;
        }}
        onDoubleClick={(e) => resize(pan ? null : fit < 1 ? 1 : 2, e)}
      >
        {failed === src ? (
          <div role="alert" className="m-auto text-13 text-ink-2">
            图片加载失败
            <Button
              size="sm"
              variant="ghost"
              onClick={() => {
                setFailed('');
                setAttempt(attempt + 1);
              }}
            >
              重试
            </Button>
          </div>
        ) : (
          <img
            key={attempt}
            ref={image}
            alt={title}
            src={src}
            draggable={false}
            className="m-auto max-w-none shrink-0 select-none"
            style={{ width: natural.width * scale, height: natural.height * scale }}
            onLoad={(e) =>
              setNatural({
                width: e.currentTarget.naturalWidth,
                height: e.currentTarget.naturalHeight,
              })
            }
            onError={() => setFailed(src)}
          />
        )}
      </div>
    </div>
  );
}
