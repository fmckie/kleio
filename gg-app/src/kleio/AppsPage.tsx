// Apps: the services Kleio and every Blob can use for you (Gmail, Calendar,
// Notion…), through Composio on the Mac mini. Sign-in happens in the browser,
// and the page notices when it's done.
//
// Loading, searching, connecting and disconnecting is useConnectedApps.ts; the
// markup is the shelf (AppsShelf.tsx).

import { useState } from "react";
import { Badge } from "../Badge";
import { SettingsHeaderStatus } from "../settings-header";
import { theme } from "../theme";
import { connectionState, type ConnectionState } from "./connectionState";
import { AppsShelf } from "./AppsShelf";
import { takeSettingsIntent } from "./settingsIntent";
import {
  appErrorText,
  categoryLabel,
  COMPOSIO_AUTH_CONFIGS_URL,
  LOGO_ORIGIN,
  logoUrl,
  useAppCatalogue,
  useConnectedApps,
} from "./useConnectedApps";

export { appErrorText, categoryLabel, COMPOSIO_AUTH_CONFIGS_URL, LOGO_ORIGIN, logoUrl };
// In its own file so Overview can read an app's state without loading this page.
export { connectionState, type ConnectionState };

export function AppsPage(): React.ReactElement {
  const apps = useConnectedApps();
  const catalogue = useAppCatalogue(apps.configured);
  // What Overview's Fix asked this page for, if it did: read once.
  const [toReconnect] = useState(() => takeSettingsIntent() === "apps-fix");
  const connected = apps.connections.filter((c) => connectionState(c.status) === "connected");
  return (
    <>
      <SettingsHeaderStatus>
        {apps.configured === true && (
          <Badge color={connected.length > 0 ? theme.success : undefined}>
            {`${connected.length} connected`}
          </Badge>
        )}
      </SettingsHeaderStatus>
      <AppsShelf
        words={{ logoUrl, categoryLabel, authConfigsUrl: COMPOSIO_AUTH_CONFIGS_URL }}
        configured={apps.configured}
        connections={apps.connections}
        listFailed={apps.listFailed}
        connectError={apps.connectError}
        searchError={catalogue.error}
        onRetrySearch={catalogue.retry}
        search={catalogue.search}
        onSearch={catalogue.setSearch}
        toolkits={catalogue.toolkits}
        hasMore={catalogue.hasMore}
        loadingMore={catalogue.loadingMore}
        onMore={catalogue.more}
        pending={apps.pending}
        noSignIn={apps.noSignIn}
        keys={apps.keys}
        focusReconnect={toReconnect}
        onConnect={(slug, target) => void apps.connect(slug, target)}
        onRetry={() => void apps.refresh()}
        onDisconnect={apps.disconnect}
        onKeySaved={apps.keySaved}
        onRemoveKey={apps.removeKey}
      />
    </>
  );
}
