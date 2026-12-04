import { Button } from '@/components/ui/button';
import { applyUpdate, useAvailableUpdate } from '../utils/swUpdate';

const currentVersion: string | undefined = import.meta.env.VITE_APP_VERSION;

/**
 * Header badge offering a downloaded new version (the waiting Service Worker,
 * see utils/swUpdate.ts). Pressing it reloads into the new version; ignoring it
 * is fine — the next launch picks the new version up on its own.
 *
 * Subscribes to the update store itself so App never re-renders for it.
 * Hidden while connected or while a script runs: the reload would drop the
 * serial link / kill the script, and nothing in a live session should invite it.
 */
export function UpdateBadge({ busy }: { busy: boolean }) {
  const update = useAvailableUpdate();
  if (!update || busy) return null;

  const label = update.version ? `Update v${update.version}` : 'Update';
  const detail = update.version && currentVersion ? ` (v${currentVersion} → v${update.version})` : '';

  return (
    <Button
      size="xs"
      variant="accent"
      onClick={applyUpdate}
      title={`A new version is ready${detail}. Click to reload into it now — otherwise it applies the next time the app is opened.`}
      translate="no"
    >
      {label}
    </Button>
  );
}
