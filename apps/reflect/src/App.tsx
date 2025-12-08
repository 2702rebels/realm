import "@fontsource-variable/figtree";
import "@fontsource-variable/kode-mono";

import { useEffect } from "react";

import { Toaster } from "@2702rebels/shared-ui/components/sonner";
import { useIcons } from "@2702rebels/shared-ui/hooks/useIcons";
import { ThemeProvider } from "@2702rebels/shared-ui/theme-provider";

import { useRobotNetworkAddress, useRobotPingTimeoutMilliseconds, useSyncWindowTitle } from "./hooks";
import { Dashboard } from "./parts/Dashboard";
import { ModalManager } from "./parts/ModalManager";
import { NavBar } from "./parts/NavBar";
import { SettingsModal } from "./parts/Settings";
import { WidgetPropsEditorModal } from "./parts/WidgetPropsEditor";
import { dataActions } from "./stores/Data";
import { useDashboard, useWorkspaceStore } from "./stores/Workspace";

import "./global.css";

const { connect, disconnect, subscribe, setPingTimeoutMilliseconds } = dataActions;

export const App = () => {
  useIcons();
  useSyncWindowTitle();

  const address = useRobotNetworkAddress();
  useEffect(() => {
    if (address) {
      connect(address);
      subscribe(useWorkspaceStore.getState().slots);
    }
    return () => disconnect();
  }, [address]);

  const pingTimeoutMilliseconds = useRobotPingTimeoutMilliseconds();
  useEffect(() => {
    setPingTimeoutMilliseconds(pingTimeoutMilliseconds);
  }, [pingTimeoutMilliseconds]);

  const slots = useWorkspaceStore((store) => store.slots);
  useEffect(() => {
    subscribe(slots);
  }, [slots]);

  const dashboard = useDashboard();
  return (
    <ThemeProvider defaultTheme="dark">
      <ModalManager
        slot="default"
        side="right"
      />
      <SettingsModal />
      <WidgetPropsEditorModal />
      <div className="min-h-screen w-full bg-background">
        <div className="overflow-none relative z-0 flex h-screen w-full">
          <aside className="w-14 flex-none border-r bg-background">
            <NavBar />
          </aside>
          {dashboard && <Dashboard dashboard={dashboard} />}
        </div>
      </div>
      <Toaster position="bottom-right" />
    </ThemeProvider>
  );
};
