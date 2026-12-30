import { useAtomValue } from "@effect/atom-react";
import {
  collectLimitAccounts,
  collectLimitPools,
  displayLimitWindows,
  usageLimitDisplayPercent,
} from "@t3tools/shared/usageLimits";
import { useNavigate } from "@tanstack/react-router";
import { useGT } from "gt-react";
import { CalendarDaysIcon, ChevronDownIcon, ClockIcon } from "lucide-react";
import { useState } from "react";

import { ProviderInstanceIcon } from "../components/chat/ProviderInstanceIcon";
import { providerClients } from "../components/settings/providerDriverMeta";
import { updateClientSettings, useClientSettings } from "../hooks/useSettings";
import { environmentPresentations } from "../state/presentation";

export function SidebarUsageLimits() {
  const gt = useGT();
  const navigate = useNavigate();
  const hidden = useClientSettings((settings) => settings.sidebarHiddenItems.includes("limits"));
  const showUsed = useClientSettings((settings) => settings.usageLimitsShowUsed);
  const collapsed = useClientSettings((settings) => settings.sidebarLimitsCollapsed);
  const presentations = useAtomValue(environmentPresentations.presentationsWithProvidersAtom);
  const [now] = useState(() => Date.now());
  if (hidden) return null;
  const pools = collectLimitPools(collectLimitAccounts(presentations), now)
    .map((pool) => ({
      driver: pool.driver,
      // The first window of a kind is the plan's own; later ones are per-model.
      windows: (["session", "weekly"] as const).flatMap((kind) => {
        const window = displayLimitWindows(pool).find((candidate) => candidate.kind === kind);
        return window ? [window] : [];
      }),
    }))
    .filter((pool) => pool.windows.length > 0);
  if (pools.length === 0) return null;
  return (
    <div data-sidebar-usage-limits="" className="flex flex-col">
      <button
        type="button"
        aria-expanded={!collapsed}
        onClick={() => void updateClientSettings({ sidebarLimitsCollapsed: !collapsed })}
        className="mb-1.5 flex h-8 w-full cursor-pointer items-center justify-between rounded-md px-2 text-left text-xs font-medium text-sidebar-muted-foreground hover:text-sidebar-foreground"
      >
        {gt`Usage`}
        <ChevronDownIcon
          aria-hidden
          data-sidebar-usage-chevron=""
          data-collapsed={collapsed || undefined}
          className="size-3.5"
        />
      </button>
      <div data-sidebar-usage-body="" data-collapsed={collapsed || undefined} inert={collapsed}>
        <button
          type="button"
          aria-label={gt`Open usage`}
          onClick={() => void navigate({ to: "/usage" })}
          className="flex min-h-0 w-full cursor-pointer flex-col gap-1 overflow-hidden rounded-md px-2 text-left text-xs hover:bg-sidebar-row-hover"
        >
          {pools.map((pool) => (
            <span key={pool.driver} className="flex items-center gap-x-2.5 py-0.5">
              <ProviderInstanceIcon
                driverKind={pool.driver}
                displayName={providerClients.get(pool.driver)?.label ?? String(pool.driver)}
                indicatorBackground="var(--sidebar)"
                className="size-4"
                iconClassName="size-3.5 text-sidebar-foreground/80"
              />
              <span className="-ms-1 min-w-0 flex-1 truncate font-medium text-sidebar-foreground">
                {providerClients.get(pool.driver)?.label ?? String(pool.driver)}
              </span>
              {pool.windows.map((window) => (
                <span
                  key={`${window.kind}:${window.id}`}
                  className="flex items-center gap-1 text-sidebar-muted-foreground"
                >
                  {window.kind === "session" ? (
                    <ClockIcon aria-label={window.label} className="size-3" />
                  ) : (
                    <CalendarDaysIcon aria-label={window.label} className="size-3" />
                  )}
                  <span className="w-[4ch] text-right text-sidebar-foreground tabular-nums">
                    {usageLimitDisplayPercent(window.remainingPercent, showUsed)}%
                  </span>
                </span>
              ))}
            </span>
          ))}
        </button>
      </div>
    </div>
  );
}
