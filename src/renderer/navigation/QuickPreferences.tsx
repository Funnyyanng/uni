import { Popover } from 'radix-ui';
import { Minus, Plus, SlidersHorizontal } from 'lucide-react';
import { zoomLevels, type ThemePreference, type ZoomPreference } from '../../shared/api';
import { Button } from '../components/ui/button';
import { SegmentedControl } from '../components/ui/beautifului/atoms/SegmentedControl';
import { Switch } from '../components/ui/beautifului/atoms/Switch';
import { menuPanel } from '../components/ui/menu-styles';
import { cn } from '../lib/utils';
import { navEntries, useNavEntryAvailable, useNavEntryPrefs } from './entries';
import { chromeIconButton } from './nav-styles';

export function QuickPreferences({
  theme,
  onThemeChange,
  zoom,
  stepZoom,
}: {
  theme: ThemePreference;
  onThemeChange: (theme: ThemePreference) => void;
  zoom: ZoomPreference;
  stepZoom: (direction: 1 | -1 | 0) => void;
}) {
  const { hidden, setVisible } = useNavEntryPrefs();
  const available = useNavEntryAvailable();
  return (
    <Popover.Root>
      <Popover.Trigger asChild>
        <button
          type="button"
          title="快捷设置与自定义导航"
          aria-label="快捷设置与自定义导航"
          className={cn(chromeIconButton, 'data-[state=open]:bg-hover-2')}
        >
          <SlidersHorizontal className="size-4" strokeWidth={1.8} />
        </button>
      </Popover.Trigger>
      <Popover.Portal>
        <Popover.Content
          side="top"
          align="end"
          sideOffset={8}
          collisionPadding={12}
          aria-label="快捷设置"
          className={cn(
            menuPanel,
            'grid w-72 max-h-[var(--radix-popover-content-available-height)] gap-3 p-4 text-13',
          )}
        >
          <h2 className="font-semibold">外观</h2>
          <SegmentedControl<ThemePreference>
            options={['light', 'system', 'dark']}
            value={theme}
            labels={{ light: '浅色', system: '跟随系统', dark: '深色' }}
            onChange={onThemeChange}
          />
          <div className="flex items-center justify-between">
            <span className="text-ink-2">界面缩放</span>
            <div className="flex items-center gap-1" role="group" aria-label="界面缩放">
              <Button
                variant="ghost"
                size="icon-sm"
                disabled={zoom === zoomLevels[0]}
                aria-label="缩小界面"
                onClick={() => stepZoom(-1)}
              >
                <Minus />
              </Button>
              <Button
                className="w-16 tabular-nums"
                variant="outline"
                size="sm"
                title="恢复默认缩放"
                aria-label="恢复默认缩放"
                onClick={() => stepZoom(0)}
              >
                {Math.round(zoom * 100)}%
              </Button>
              <Button
                variant="ghost"
                size="icon-sm"
                disabled={zoom === zoomLevels.at(-1)}
                aria-label="放大界面"
                onClick={() => stepZoom(1)}
              >
                <Plus />
              </Button>
            </div>
          </div>
          <h2 className="border-t border-line pt-3 font-semibold">自定义导航</h2>
          <div className="grid gap-2.5">
            {navEntries
              .filter(({ id }) => id !== 'today' && id !== 'jobs' && available(id))
              .map(({ id, label, icon: Icon }) => (
                <div key={id} className="flex items-center gap-2">
                  <Icon aria-hidden className="size-4 text-ink-3" />
                  <span className="flex-1 text-ink-2">{label}</span>
                  <Switch
                    label={`在导航中显示${label}`}
                    checked={!hidden.includes(id)}
                    onChange={(checked) => setVisible(id, checked)}
                  />
                </div>
              ))}
          </div>
        </Popover.Content>
      </Popover.Portal>
    </Popover.Root>
  );
}
